//! Kafka consumer settings read from the environment.

use std::env;

/// Default broker list used when `KAFKA_BROKERS` is not set.
const DEFAULT_BROKERS: &str = "localhost:9092";
/// Default topic used when `KAFKA_TOPIC` is not set.
const DEFAULT_TOPIC: &str = "schedule.events";
/// Default acknowledgement topic used when `KAFKA_SYNC_TOPIC` is not set.
const DEFAULT_SYNC_TOPIC: &str = "schedule.sync";
/// Default consumer group used when `KAFKA_GROUP_ID` is not set.
const DEFAULT_GROUP_ID: &str = "e_brain";

/// Kafka connection settings.
#[derive(Debug, Clone)]
pub(crate) struct KafkaConfig {
    /// Comma-separated bootstrap broker list.
    pub(crate) brokers: String,
    /// Topic consumed by the service.
    pub(crate) topic: String,
    /// Topic the service publishes synchronization acknowledgements to.
    pub(crate) sync_topic: String,
    /// Consumer group identifier used for committed offsets.
    pub(crate) group_id: String,
}

impl KafkaConfig {
    /// Reads the `KAFKA_*` variables, falling back to defaults.
    pub(crate) fn from_env() -> Self {
        Self {
            brokers: env::var("KAFKA_BROKERS").unwrap_or_else(|_| DEFAULT_BROKERS.to_owned()),
            topic: env::var("KAFKA_TOPIC").unwrap_or_else(|_| DEFAULT_TOPIC.to_owned()),
            sync_topic: env::var("KAFKA_SYNC_TOPIC")
                .unwrap_or_else(|_| DEFAULT_SYNC_TOPIC.to_owned()),
            group_id: env::var("KAFKA_GROUP_ID").unwrap_or_else(|_| DEFAULT_GROUP_ID.to_owned()),
        }
    }
}
