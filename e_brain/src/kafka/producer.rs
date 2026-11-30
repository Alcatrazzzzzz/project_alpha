//! Confirmations published after a scheduler event becomes durable.

use std::time::Duration;

use chrono::{DateTime, Utc};
use rdkafka::ClientConfig;
use rdkafka::producer::{FutureProducer, FutureRecord};
use serde::Serialize;
use uuid::Uuid;

use crate::kafka::schedule_event::ScheduleEventType;
use crate::kafka::store::ApplyOutcome;
use crate::shared::error::AppError;

/// Upper bound for delivering one acknowledgement.
const ACK_TIMEOUT: Duration = Duration::from_secs(5);

/// Producer namespace used in acknowledgements.
pub(crate) const ACK_SOURCE: &str = "e_brain.schedule";

/// Confirmation that a scheduler event was stored in memory.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScheduleAck {
    /// Identifier of the original `schedule.events` message.
    pub(crate) event_id: Uuid,
    /// Kind of the original change.
    pub(crate) event_type: ScheduleEventType,
    /// Producer namespace of the acknowledgement.
    pub(crate) source: &'static str,
    /// Identifier of the schedule entry inside the scheduler.
    pub(crate) source_ref: String,
    /// Moment when the memory event became durable.
    pub(crate) stored_at: DateTime<Utc>,
    /// What happened to the memory event.
    pub(crate) outcome: ApplyOutcome,
}

/// Creates a producer that does not need a reachable broker up front.
///
/// # Errors
///
/// Returns [`AppError::Kafka`] when the client configuration is invalid.
pub(crate) fn build_producer(brokers: &str) -> Result<FutureProducer, AppError> {
    ClientConfig::new()
        .set("bootstrap.servers", brokers)
        .set("message.timeout.ms", ACK_TIMEOUT.as_millis().to_string())
        .set("allow.auto.create.topics", "false")
        .create()
        .map_err(|error| AppError::Kafka(error.to_string()))
}

/// Publishes one acknowledgement and awaits broker confirmation.
///
/// # Errors
///
/// Returns [`AppError::Kafka`] when delivery fails or times out, and
/// [`AppError::Serialization`] when the acknowledgement cannot be serialized.
pub(crate) async fn publish_ack(
    producer: &FutureProducer,
    topic: &str,
    ack: &ScheduleAck,
) -> Result<(), AppError> {
    let payload = serde_json::to_string(ack)?;
    producer
        .send(
            FutureRecord::to(topic)
                .payload(&payload)
                .key(&ack.source_ref),
            ACK_TIMEOUT,
        )
        .await
        .map(|_| ())
        .map_err(|(error, _)| AppError::Kafka(error.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn producer_config_is_valid() {
        let _producer =
            build_producer("localhost:9092").expect("producer configuration is accepted");
    }

    #[test]
    fn ack_serializes_with_camel_case_fields() {
        let ack = ScheduleAck {
            event_id: Uuid::now_v7(),
            event_type: ScheduleEventType::Created,
            source: ACK_SOURCE,
            source_ref: "entry".to_owned(),
            stored_at: Utc::now(),
            outcome: ApplyOutcome::Inserted,
        };

        let json = serde_json::to_value(&ack).expect("ack serializes");

        assert_eq!(json["eventType"], "created");
        assert_eq!(json["outcome"], "inserted");
        assert_eq!(json["source"], ACK_SOURCE);
        assert_eq!(json["sourceRef"], "entry");
        assert!(json["storedAt"].is_string());
    }
}
