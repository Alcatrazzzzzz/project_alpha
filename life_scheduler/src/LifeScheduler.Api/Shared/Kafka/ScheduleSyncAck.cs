namespace LifeScheduler.Api.Shared.Kafka;

/// <summary>
/// Подтверждение от e_brain, что опубликованное событие сохранено в памяти.
/// </summary>
public sealed record ScheduleSyncAck(
    Guid EventId,
    string EventType,
    string Source,
    string SourceRef,
    DateTimeOffset StoredAt,
    string Outcome);
