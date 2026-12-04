using System.Net;
using System.Net.Http.Json;
using LifeScheduler.Api.Features.Completion;
using LifeScheduler.Api.Features.Schedule;
using LifeScheduler.Api.Shared.Data;
using LifeScheduler.Api.Shared.Kafka;
using LifeScheduler.Tests.Support;

namespace LifeScheduler.Tests.Features.Schedule;

public sealed class ScheduleEventPublishingTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 20, 12, 0, 0, TimeSpan.Zero);
    private static readonly DateOnly Today = new(2026, 11, 20);

    [Fact]
    public async Task CreateSchedule_PublishesCreatedEvent()
    {
        using var factory = new ScheduleApiFactory(Now);
        factory.InitializeDatabase();
        var client = factory.CreateClient();

        var id = await ScheduleTestHelpers.CreateEntryAsync(
            client,
            "Kafka E2E",
            new DateOnly(2026, 12, 1),
            new TimeOnly(10, 0),
            new TimeOnly(11, 0),
            notes: "smoke");

        var message = Assert.Single(factory.EventPublisher.Messages);
        Assert.NotEqual(Guid.Empty, message.EventId);
        Assert.Equal("created", message.EventType);
        Assert.Equal(Now, message.PublishedAt);
        Assert.Equal(ScheduleEventMessageFactory.Source, message.Source);
        Assert.Equal(id.ToString("D"), message.SourceRef);
        Assert.Equal(id, message.Schedule.Id);
        Assert.Equal(new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc), message.Schedule.OccurredAt);
        Assert.Equal(new DateTime(2026, 12, 1, 11, 0, 0, DateTimeKind.Utc), message.Schedule.OccurredUntil);
        Assert.Contains("Kafka E2E", message.RawContent);
        Assert.Contains("2026-12-01 10:00-11:00", message.RawContent);
        Assert.Contains("smoke", message.RawContent);
        Assert.Empty(message.Schedule.Attachments);
    }

    [Fact]
    public async Task ConfirmAttachment_PublishesUpdatedEventWithReadyAttachments()
    {
        using var factory = new ScheduleApiFactory(Now);
        factory.InitializeDatabase();
        var client = factory.CreateClient();

        var id = await ScheduleTestHelpers.CreateEntryAsync(client, "С вложением", Today);
        var attachmentId = await ScheduleTestHelpers.UploadAndConfirmAsync(
            client, id, "photo.png", "image/png", [1, 2, 3]);

        var updated = factory.EventPublisher.Messages.Last();
        Assert.Equal("updated", updated.EventType);
        var attachment = Assert.Single(updated.Schedule.Attachments);
        Assert.Equal(attachmentId, attachment.Id);
        Assert.Equal("photo.png", attachment.FileName);
        Assert.Equal("image/png", attachment.ContentType);
        Assert.Equal(3, attachment.SizeBytes);
    }

    [Fact]
    public async Task DeleteAttachment_PublishesUpdatedEventWithoutIt()
    {
        using var factory = new ScheduleApiFactory(Now);
        factory.InitializeDatabase();
        var client = factory.CreateClient();

        var id = await ScheduleTestHelpers.CreateEntryAsync(client, "С вложением", Today);
        var attachmentId = await ScheduleTestHelpers.UploadAndConfirmAsync(
            client, id, "photo.png", "image/png", [1, 2, 3]);

        var response = await client.DeleteAsync($"/api/schedules/{id}/attachments/{attachmentId}");

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        var updated = factory.EventPublisher.Messages.Last();
        Assert.Equal("updated", updated.EventType);
        Assert.Empty(updated.Schedule.Attachments);
    }

    [Fact]
    public async Task DeleteSchedule_PublishesDeletedEvent()
    {
        using var factory = new ScheduleApiFactory(Now);
        factory.InitializeDatabase();
        var client = factory.CreateClient();

        var id = await ScheduleTestHelpers.CreateEntryAsync(client, "Удаляемая", Today);

        var response = await client.DeleteAsync($"/api/schedules/{id}");

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Assert.Equal(2, factory.EventPublisher.Messages.Count);
        var deleted = factory.EventPublisher.Messages.Last();
        Assert.Equal("deleted", deleted.EventType);
        Assert.Equal(id, deleted.Schedule.Id);
        Assert.Equal("Active", deleted.Schedule.Status);
        Assert.Null(deleted.Schedule.CompletedAt);
    }

    [Fact]
    public async Task CompleteTask_PublishesCompletedEventWithArchivedSnapshot()
    {
        using var factory = new ScheduleApiFactory(Now);
        factory.InitializeDatabase();
        var client = factory.CreateClient();

        var id = await ScheduleTestHelpers.CreateEntryAsync(
            client, "Сдать отчёт", Today, kind: ScheduleKind.Task);

        var response = await client.PostAsJsonAsync(
            $"/api/schedules/{id}/completion",
            new CompleteScheduleRequest(Today));

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        var completed = factory.EventPublisher.Messages.Last();
        Assert.Equal("completed", completed.EventType);
        Assert.Equal("Archived", completed.Schedule.Status);
        Assert.Equal(Now, completed.Schedule.CompletedAt);
    }

    [Fact]
    public async Task UpdateSchedule_PublishesUpdatedEvent()
    {
        using var factory = new ScheduleApiFactory(Now);
        factory.InitializeDatabase();
        var client = factory.CreateClient();

        var id = await ScheduleTestHelpers.CreateEntryAsync(client, "Старое имя", Today);

        var response = await client.PutAsJsonAsync(
            $"/api/schedules/{id}",
            new UpdateScheduleRequest("Новое имя", Today, null, null, null));

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Assert.Equal(2, factory.EventPublisher.Messages.Count);
        var updated = factory.EventPublisher.Messages.Last();
        Assert.Equal("updated", updated.EventType);
        Assert.Equal("Новое имя", updated.Schedule.Title);
    }
}
