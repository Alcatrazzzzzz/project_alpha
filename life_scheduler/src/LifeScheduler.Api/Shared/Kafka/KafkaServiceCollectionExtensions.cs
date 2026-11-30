namespace LifeScheduler.Api.Shared.Kafka;

public static class KafkaServiceCollectionExtensions
{
    public static IServiceCollection AddKafkaPublisher(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        services.Configure<KafkaOptions>(configuration.GetSection(KafkaOptions.SectionName));
        services.AddSingleton<IScheduleEventPublisher, KafkaProducer>();
        services.AddScoped<ScheduleSyncAckProcessor>();
        return services;
    }
}
