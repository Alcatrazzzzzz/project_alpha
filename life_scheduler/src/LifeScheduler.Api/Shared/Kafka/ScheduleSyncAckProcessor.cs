using LifeScheduler.Api.Shared.Data;
using Microsoft.EntityFrameworkCore;

namespace LifeScheduler.Api.Shared.Kafka;

/// <summary>
/// Применяет подтверждение синхронизации к записи планировщика.
/// </summary>
public sealed class ScheduleSyncAckProcessor(LifeSchedulerDbContext db)
{
    /// <summary>
    /// Помечает запись сохранённой, если подтверждение относится к последней
    /// опубликованной версии. Устаревшие подтверждения и записи, удалённые
    /// после публикации, игнорируются.
    /// </summary>
    public async Task<bool> ApplyAsync(ScheduleSyncAck ack, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(ack.SourceRef, out var entryId))
            return false;

        var entry = await db.Schedules.FirstOrDefaultAsync(e => e.Id == entryId, cancellationToken);

        if (entry is null || entry.LastPublishedEventId != ack.EventId)
            return false;

        entry.MemorySyncedAt = ack.StoredAt;
        await db.SaveChangesAsync(cancellationToken);
        return true;
    }
}
