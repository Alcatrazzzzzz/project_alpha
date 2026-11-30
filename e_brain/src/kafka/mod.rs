//! Kafka integration: schedule events published by the .NET scheduler.

pub(crate) mod config;
pub(crate) mod consumer;
pub(crate) mod producer;
mod schedule_event;
mod store;
