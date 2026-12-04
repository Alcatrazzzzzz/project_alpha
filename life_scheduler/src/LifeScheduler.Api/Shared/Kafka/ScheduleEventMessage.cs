using System.Globalization;
using LifeScheduler.Api.Shared.Data;
using Microsoft.EntityFrameworkCore;

namespace LifeScheduler.Api.Shared.Kafka;

public enum ScheduleEventType
{
    Created,
    Updated,
    Completed,
    Uncompleted,
    Deleted,
}

public sealed record ScheduleEventMessage(
    Guid EventId,
    string EventType,
    DateTimeOffset PublishedAt,
    string Source,
    string SourceRef,
    string RawContent,
    ScheduleSnapshot Schedule);

public sealed record ScheduleAttachmentSnapshot(
    Guid Id,
    string FileName,
    string ContentType,
    long SizeBytes,
    DateTimeOffset CreatedAt);

public sealed record ScheduleSnapshot(
    Guid Id,
    string Title,
    string? Icon,
    string Kind,
    string Status,
    string Recurrence,
    DateOnly Date,
    TimeOnly? Start,
    TimeOnly? End,
    string? Notes,
    string? Reward,
    Guid? StackAfterId,
    DateTime OccurredAt,
    DateTime? OccurredUntil,
    DateTimeOffset? CompletedAt,
    DateTimeOffset? ArchivedAt,
    DateTimeOffset CreatedAt,
    IReadOnlyList<ScheduleAttachmentSnapshot> Attachments);

public static class ScheduleEventMessageFactory
{
    public const string Source = "life_scheduler.schedule";

    /// <summary>Готовые вложения записи в порядке добавления — для снимка в Kafka.</summary>
    public static async Task<List<ScheduleAttachmentSnapshot>> LoadAttachmentsAsync(
        LifeSchedulerDbContext db,
        Guid scheduleId,
        CancellationToken ct)
    {
        var rows = await db.Set<ScheduleAttachment>()
            .AsNoTracking()
            .Where(a => a.ScheduleEntryId == scheduleId && a.Status == AttachmentStatus.Ready)
            .ToListAsync(ct);

        // SQLite не сортирует DateTimeOffset в SQL — упорядочиваем в памяти.
        return rows
            .OrderBy(a => a.CreatedAt)
            .Select(a => new ScheduleAttachmentSnapshot(
                a.Id, a.FileName, a.ContentType, a.SizeBytes, a.CreatedAt))
            .ToList();
    }

    public static ScheduleEventMessage Create(
        ScheduleEventType type,
        ScheduleEntry entry,
        IReadOnlyList<ScheduleAttachmentSnapshot> attachments,
        DateTimeOffset publishedAt,
        TimeZoneInfo localTimeZone)
    {
        var occurredAt = ToUtc(entry.Date, entry.Start ?? TimeOnly.MinValue, localTimeZone);
        var occurredUntil = entry.End is { } end
            ? ToUtc(entry.Date, end, localTimeZone)
            : (DateTime?)null;

        var snapshot = new ScheduleSnapshot(
            entry.Id,
            entry.Title,
            entry.Icon,
            entry.Kind.ToString(),
            entry.Status.ToString(),
            entry.Recurrence.ToString(),
            entry.Date,
            entry.Start,
            entry.End,
            entry.Notes,
            entry.Reward,
            entry.StackAfterId,
            occurredAt,
            occurredUntil,
            entry.CompletedAt,
            entry.ArchivedAt,
            entry.CreatedAt,
            attachments);

        return new ScheduleEventMessage(
            Guid.NewGuid(),
            ToEventType(type),
            publishedAt,
            Source,
            entry.Id.ToString("D"),
            BuildRawContent(entry),
            snapshot);
    }

    private static string ToEventType(ScheduleEventType type) => type switch
    {
        ScheduleEventType.Created => "created",
        ScheduleEventType.Updated => "updated",
        ScheduleEventType.Completed => "completed",
        ScheduleEventType.Uncompleted => "uncompleted",
        ScheduleEventType.Deleted => "deleted",
        _ => throw new ArgumentOutOfRangeException(nameof(type), type, null),
    };

    private static DateTime ToUtc(DateOnly date, TimeOnly time, TimeZoneInfo localTimeZone)
    {
        var local = DateTime.SpecifyKind(date.ToDateTime(time), DateTimeKind.Unspecified);
        return TimeZoneInfo.ConvertTimeToUtc(local, localTimeZone);
    }

    private static string BuildRawContent(ScheduleEntry entry)
    {
        var lines = new List<string> { entry.Title };
        var date = entry.Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

        lines.Add(entry.Start is { } start && entry.End is { } end
            ? $"{date} {start:HH\\:mm}-{end:HH\\:mm}"
            : date);

        if (!string.IsNullOrWhiteSpace(entry.Notes))
            lines.Add(entry.Notes);

        return string.Join('\n', lines);
    }
}
