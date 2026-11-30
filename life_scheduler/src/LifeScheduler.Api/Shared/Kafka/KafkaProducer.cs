using System.Text.Json;
using Confluent.Kafka;
using Microsoft.Extensions.Options;

namespace LifeScheduler.Api.Shared.Kafka;

public sealed class KafkaProducer(
    IOptions<KafkaOptions> options,
    ILogger<KafkaProducer> logger) : IScheduleEventPublisher, IDisposable
{
    private static readonly JsonSerializerOptions SerializerOptions = new(JsonSerializerDefaults.Web);

    private readonly KafkaOptions _options = options.Value;
    private readonly IProducer<string, string>? _producer = CreateProducer(options.Value, logger);

    public async Task PublishAsync(ScheduleEventMessage message, CancellationToken cancellationToken)
    {
        if (_producer is null)
            return;

        try
        {
            var payload = JsonSerializer.Serialize(message, SerializerOptions);
            await _producer.ProduceAsync(
                _options.Topic,
                new Message<string, string>
                {
                    Key = message.SourceRef,
                    Value = payload,
                },
                cancellationToken);
        }
        catch (Exception exception)
        {
            // Kafka недоступна — планировщик продолжает работать, событие теряется.
            logger.LogWarning(
                exception,
                "Не удалось опубликовать событие {EventType} для {SourceRef}",
                message.EventType,
                message.SourceRef);
        }
    }

    public void Dispose() => _producer?.Dispose();

    private static IProducer<string, string>? CreateProducer(
        KafkaOptions options,
        ILogger<KafkaProducer> logger)
    {
        if (!options.Enabled)
        {
            logger.LogInformation("Публикация в Kafka отключена настройкой Kafka:Enabled");
            return null;
        }

        try
        {
            return new ProducerBuilder<string, string>(new ProducerConfig
            {
                BootstrapServers = options.BootstrapServers,
                Acks = Acks.All,
                EnableIdempotence = true,
                MessageTimeoutMs = options.PublishTimeoutMs,
                AllowAutoCreateTopics = false,
                LingerMs = 5,
            }).Build();
        }
        catch (Exception exception)
        {
            logger.LogWarning(
                exception,
                "Kafka producer не инициализирован; события будут теряться");
            return null;
        }
    }
}
