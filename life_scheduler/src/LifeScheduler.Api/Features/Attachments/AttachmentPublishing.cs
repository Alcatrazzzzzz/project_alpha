using LifeScheduler.Api.Shared.Data;
using LifeScheduler.Api.Shared.Kafka;
using Microsoft.EntityFrameworkCore;

namespace LifeScheduler.Api.Features.Attachments;

/// <summary>
/// Перепубликует снимок записи после изменения набора готовых вложений.
/// Best-effort: сбой публикации не отменяет подтверждённую загрузку или удаление.
/// </summary>
internal static class AttachmentPublishing
{
    public static async Task PublishUpdatedAsync(
        Guid scheduleId,
        LifeSchedulerDbContext db,
        IScheduleEventPublisher publisher,
        TimeProvider time,
        ILogger logger,
        CancellationToken ct)
    {
        try
        {
            var entry = await db.Schedules.FirstOrDefaultAsync(e => e.Id == scheduleId, ct);
            if (entry is null)
                return;

            var attachments =
                await ScheduleEventMessageFactory.LoadAttachmentsAsync(db, scheduleId, ct);
            var message = ScheduleEventMessageFactory.Create(
                ScheduleEventType.Updated, entry, attachments, time.GetUtcNow(), time.LocalTimeZone);

            entry.LastPublishedEventId = message.EventId;
            entry.MemorySyncedAt = null;
            await db.SaveChangesAsync(ct);

            await publisher.PublishAsync(message, ct);
        }
        catch (Exception exception)
        {
            logger.LogWarning(
                exception,
                "Не удалось опубликовать обновление вложений для записи {ScheduleId}",
                scheduleId);
        }
    }
}
