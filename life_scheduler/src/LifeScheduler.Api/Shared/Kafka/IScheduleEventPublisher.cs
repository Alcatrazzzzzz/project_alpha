namespace LifeScheduler.Api.Shared.Kafka;

public interface IScheduleEventPublisher
{
    Task PublishAsync(ScheduleEventMessage message, CancellationToken cancellationToken);
}
