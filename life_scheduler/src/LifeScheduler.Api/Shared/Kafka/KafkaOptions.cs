namespace LifeScheduler.Api.Shared.Kafka;

public sealed class KafkaOptions
{
    public const string SectionName = "Kafka";

    public bool Enabled { get; init; } = true;
    public string BootstrapServers { get; init; } = "localhost:9092";
    public string Topic { get; init; } = "schedule.events";
    public string SyncTopic { get; init; } = "schedule.sync";
    public string SyncConsumerGroup { get; init; } = "life_scheduler.schedule-sync";
    public int PublishTimeoutMs { get; init; } = 3000;
}
