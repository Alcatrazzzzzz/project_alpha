using System.Collections.Concurrent;
using LifeScheduler.Api.Shared.Kafka;

namespace LifeScheduler.Tests.Support;

public sealed class RecordingScheduleEventPublisher : IScheduleEventPublisher
{
    private readonly ConcurrentQueue<ScheduleEventMessage> _messages = new();

    public IReadOnlyCollection<ScheduleEventMessage> Messages => _messages.ToArray();

    public Task PublishAsync(ScheduleEventMessage message, CancellationToken cancellationToken)
    {
        _messages.Enqueue(message);
        return Task.CompletedTask;
    }
}
