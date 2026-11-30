using System.Net.Http.Json;
using LifeScheduler.Api.Features.Schedule;
using LifeScheduler.Api.Shared.Data;
using LifeScheduler.Api.Shared.Kafka;
using LifeScheduler.Tests.Support;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace LifeScheduler.Tests.Features.Schedule;

public sealed class ScheduleSyncAckTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 20, 12, 0, 0, TimeSpan.Zero);
    private static readonly DateOnly Today = new(2026, 11, 20);

    [Fact]
    public async Task Ack_marks_entry_synced()
    {
        using var factory = new ScheduleApiFactory(Now);
        factory.InitializeDatabase();
        var client = factory.CreateClient();

        var id = await ScheduleTestHelpers.CreateEntryAsync(client, "Синхронизация", Today);
        var published = Assert.Single(factory.EventPublisher.Messages);
        var storedAt = Now.AddMinutes(1);

        var applied = await ApplyAsync(
            factory,
            new ScheduleSyncAck(
                published.EventId,
                published.EventType,
                "e_brain.schedule",
                id.ToString("D"),
                storedAt,
                "inserted"));

        Assert.True(applied);
        var entry = await LoadEntryAsync(factory, id);
        Assert.Equal(storedAt, entry.MemorySyncedAt);
    }

    [Fact]
    public async Task Stale_ack_is_ignored()
    {
        using var factory = new ScheduleApiFactory(Now);
        factory.InitializeDatabase();
        var client = factory.CreateClient();

        var id = await ScheduleTestHelpers.CreateEntryAsync(client, "Синхронизация", Today);

        var applied = await ApplyAsync(
            factory,
            new ScheduleSyncAck(
                Guid.NewGuid(),
                "created",
                "e_brain.schedule",
                id.ToString("D"),
                Now.AddMinutes(1),
                "inserted"));

        Assert.False(applied);
        var entry = await LoadEntryAsync(factory, id);
        Assert.Null(entry.MemorySyncedAt);
    }

    [Fact]
    public async Task Update_clears_marker_until_new_ack()
    {
        using var factory = new ScheduleApiFactory(Now);
        factory.InitializeDatabase();
        var client = factory.CreateClient();

        var id = await ScheduleTestHelpers.CreateEntryAsync(client, "Старое имя", Today);
        var created = Assert.Single(factory.EventPublisher.Messages);
        await ApplyAsync(
            factory,
            new ScheduleSyncAck(
                created.EventId,
                created.EventType,
                "e_brain.schedule",
                id.ToString("D"),
                Now.AddMinutes(1),
                "inserted"));

        var response = await client.PutAsJsonAsync(
            $"/api/schedules/{id}",
            new UpdateScheduleRequest("Новое имя", Today, null, null, null));

        Assert.Equal(System.Net.HttpStatusCode.NoContent, response.StatusCode);
        var entry = await LoadEntryAsync(factory, id);
        var updated = factory.EventPublisher.Messages.Last();
        Assert.Null(entry.MemorySyncedAt);
        Assert.Equal(updated.EventId, entry.LastPublishedEventId);
    }

    private static async Task<bool> ApplyAsync(ScheduleApiFactory factory, ScheduleSyncAck ack)
    {
        using var scope = factory.Services.CreateScope();
        var processor = scope.ServiceProvider.GetRequiredService<ScheduleSyncAckProcessor>();
        return await processor.ApplyAsync(ack, CancellationToken.None);
    }

    private static async Task<ScheduleEntry> LoadEntryAsync(ScheduleApiFactory factory, Guid id)
    {
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<LifeSchedulerDbContext>();
        return await db.Schedules.SingleAsync(e => e.Id == id);
    }
}
