//! Kafka consumer loop with exponential backoff.

use std::sync::atomic::Ordering;
use std::time::Duration;

use rdkafka::ClientConfig;
use rdkafka::client::ClientContext;
use rdkafka::config::RDKafkaLogLevel;
use rdkafka::consumer::{CommitMode, Consumer, ConsumerContext, StreamConsumer};
use rdkafka::error::KafkaError;
use rdkafka::message::{BorrowedMessage, Message};

use crate::kafka::config::KafkaConfig;
use crate::kafka::schedule_event::handle_schedule_event;
use crate::shared::error::AppError;
use crate::shared::state::AppState;

/// First reconnect delay.
const INITIAL_BACKOFF: Duration = Duration::from_secs(1);
/// Upper bound for the reconnect delay.
const MAX_BACKOFF: Duration = Duration::from_secs(30);

/// Routes librdkafka diagnostics to debug so retry warnings stay the only Kafka noise.
struct ScheduleConsumerContext;

impl ClientContext for ScheduleConsumerContext {
    fn log(&self, level: RDKafkaLogLevel, facility: &str, message: &str) {
        tracing::debug!(target: "rdkafka", ?level, facility, message, "librdkafka");
    }

    fn error(&self, error: KafkaError, reason: &str) {
        tracing::debug!(target: "rdkafka", %error, reason, "librdkafka client error");
    }
}

impl ConsumerContext for ScheduleConsumerContext {}

/// Runs the Kafka consumer forever, reconnecting with exponential backoff.
pub(crate) async fn run_consumer(state: AppState, config: KafkaConfig) {
    let mut backoff = Backoff::new(INITIAL_BACKOFF, MAX_BACKOFF);

    loop {
        match consume_session(&state, &config, &mut backoff).await {
            Ok(()) => {
                // A session has no normal termination; treat it as a broker-side stop.
                tracing::warn!("kafka consumer session ended; reconnecting");
            }
            Err(error) => {
                state.kafka_connected.store(false, Ordering::Relaxed);
                let delay = backoff.failure();
                tracing::warn!(
                    %error,
                    retry_in_ms = delay.as_millis(),
                    "kafka consumer failed; retrying"
                );
                tokio::time::sleep(delay).await;
            }
        }
    }
}

/// Consumes one connection session until a broker or database error occurs.
async fn consume_session(
    state: &AppState,
    config: &KafkaConfig,
    backoff: &mut Backoff,
) -> Result<(), AppError> {
    let consumer: StreamConsumer<ScheduleConsumerContext> = ClientConfig::new()
        .set("bootstrap.servers", config.brokers.as_str())
        .set("group.id", config.group_id.as_str())
        .set("enable.auto.commit", "false")
        .set("enable.auto.offset.store", "false")
        .set("auto.offset.reset", "earliest")
        .set("session.timeout.ms", "10000")
        .set("enable.partition.eof", "false")
        .create_with_context(ScheduleConsumerContext)
        .map_err(|error| AppError::Kafka(error.to_string()))?;

    consumer
        .subscribe(&[config.topic.as_str()])
        .map_err(|error| AppError::Kafka(error.to_string()))?;

    // Subscribe only records intent; metadata proves the broker is reachable.
    consumer
        .fetch_metadata(Some(config.topic.as_str()), Duration::from_secs(10))
        .map_err(|error| AppError::Kafka(error.to_string()))?;
    state.kafka_connected.store(true, Ordering::Relaxed);
    tracing::info!(
        topic = %config.topic,
        group = %config.group_id,
        brokers = %config.brokers,
        "kafka consumer connected"
    );

    loop {
        let message = consumer
            .recv()
            .await
            .map_err(|error| AppError::Kafka(error.to_string()))?;

        let Some(payload) = message.payload() else {
            tracing::error!(
                partition = message.partition(),
                offset = message.offset(),
                "skipping schedule event without payload"
            );
            commit(&consumer, &message)?;
            continue;
        };

        match handle_schedule_event(state, payload).await {
            Ok(outcome) => {
                tracing::info!(
                    ?outcome,
                    partition = message.partition(),
                    offset = message.offset(),
                    "schedule event handled"
                );
                commit(&consumer, &message)?;
                backoff.reset();
            }
            Err(error) if is_poison(&error) => {
                // A malformed message must not block the partition forever.
                tracing::error!(
                    %error,
                    partition = message.partition(),
                    offset = message.offset(),
                    "skipping malformed schedule event"
                );
                commit(&consumer, &message)?;
            }
            Err(error) => return Err(error),
        }
    }
}

/// Commits the offset of a handled message.
fn commit(
    consumer: &StreamConsumer<ScheduleConsumerContext>,
    message: &BorrowedMessage<'_>,
) -> Result<(), AppError> {
    consumer
        .commit_message(message, CommitMode::Sync)
        .map_err(|error| AppError::Kafka(error.to_string()))
}

/// Whether the error describes an input that must be skipped instead of retried.
fn is_poison(error: &AppError) -> bool {
    matches!(error, AppError::BadRequest(_) | AppError::Serialization(_))
}

/// Exponential reconnect delay with a reset on success.
struct Backoff {
    initial: Duration,
    current: Duration,
    max: Duration,
}

impl Backoff {
    /// Creates a backoff that starts at `initial` and never exceeds `max`.
    fn new(initial: Duration, max: Duration) -> Self {
        Self {
            initial,
            current: initial,
            max,
        }
    }

    /// Returns the delay to wait after a failure and doubles the next one.
    fn failure(&mut self) -> Duration {
        let delay = self.current;
        self.current = self.current.saturating_mul(2).min(self.max);
        delay
    }

    /// Restores the initial delay after a successful operation.
    fn reset(&mut self) {
        self.current = self.initial;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_doubles_and_caps() {
        let mut backoff = Backoff::new(INITIAL_BACKOFF, MAX_BACKOFF);

        assert_eq!(backoff.failure(), Duration::from_secs(1));
        assert_eq!(backoff.failure(), Duration::from_secs(2));
        assert_eq!(backoff.failure(), Duration::from_secs(4));
        assert_eq!(backoff.failure(), Duration::from_secs(8));
        assert_eq!(backoff.failure(), Duration::from_secs(16));
        assert_eq!(backoff.failure(), Duration::from_secs(30));
        assert_eq!(backoff.failure(), Duration::from_secs(30));

        backoff.reset();
        assert_eq!(backoff.failure(), Duration::from_secs(1));
    }
}
