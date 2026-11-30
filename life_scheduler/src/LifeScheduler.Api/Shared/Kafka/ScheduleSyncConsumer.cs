using System.Text.Json;
using Confluent.Kafka;
using Microsoft.Extensions.Options;

namespace LifeScheduler.Api.Shared.Kafka;

/// <summary>
/// Читает подтверждения e_brain из топика <c>schedule.sync</c> и переносит
/// отметку синхронизации в записи планировщика.
/// </summary>
public sealed class ScheduleSyncConsumer(
    IOptions<KafkaOptions> options,
    IServiceScopeFactory scopeFactory,
    ILogger<ScheduleSyncConsumer> logger) : BackgroundService
{
    private static readonly JsonSerializerOptions SerializerOptions = new(JsonSerializerDefaults.Web);
    private static readonly TimeSpan RetryDelay = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan DatabaseRetryDelay = TimeSpan.FromSeconds(1);

    private readonly KafkaOptions _options = options.Value;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!_options.Enabled)
        {
            logger.LogInformation(
                "Чтение подтверждений синхронизации отключено настройкой Kafka:Enabled");
            return;
        }

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                using var consumer = BuildConsumer();
                consumer.Subscribe(_options.SyncTopic);
                logger.LogInformation(
                    "Ожидание подтверждений синхронизации в {Topic}",
                    _options.SyncTopic);

                await ConsumeAsync(consumer, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                logger.LogWarning(
                    exception,
                    "Consumer подтверждений остановлен; перезапуск через {Delay}",
                    RetryDelay);

                try
                {
                    await Task.Delay(RetryDelay, stoppingToken);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }
    }

    private async Task ConsumeAsync(IConsumer<string, string> consumer, CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            ConsumeResult<string, string>? result;

            try
            {
                result = consumer.Consume(TimeSpan.FromMilliseconds(500));
            }
            catch (ConsumeException exception)
            {
                // Брокер недоступен: выходим, чтобы пересоздать consumer с backoff.
                logger.LogWarning(exception, "Ошибка чтения подтверждений синхронизации");
                return;
            }

            // Consume возвращает null по таймауту, хотя тип помечен non-nullable.
            if (result?.Message?.Value is null)
                continue;

            if (await HandleAsync(consumer, result, stoppingToken))
                consumer.Commit(result);
        }
    }

    /// <summary>
    /// Возвращает <c>true</c>, когда offset можно закоммитить: сообщение
    /// обработано или намеренно пропущено как некорректное.
    /// </summary>
    private async Task<bool> HandleAsync(
        IConsumer<string, string> consumer,
        ConsumeResult<string, string> result,
        CancellationToken stoppingToken)
    {
        ScheduleSyncAck? ack;

        try
        {
            ack = JsonSerializer.Deserialize<ScheduleSyncAck>(result.Message.Value, SerializerOptions);
        }
        catch (JsonException exception)
        {
            logger.LogWarning(
                exception,
                "Пропущено некорректное подтверждение синхронизации offset={Offset}",
                result.Offset);
            return true;
        }

        if (ack is null)
            return true;

        using var scope = scopeFactory.CreateScope();
        var processor = scope.ServiceProvider.GetRequiredService<ScheduleSyncAckProcessor>();

        try
        {
            var applied = await processor.ApplyAsync(ack, stoppingToken);

            if (!applied)
            {
                logger.LogDebug(
                    "Подтверждение для {SourceRef} устарело или запись удалена",
                    ack.SourceRef);
            }

            return true;
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            // Offset не коммитим: после паузы вернёмся к тому же сообщению.
            logger.LogWarning(
                exception,
                "Не удалось применить подтверждение для {SourceRef}; повтор",
                ack.SourceRef);
            await Task.Delay(DatabaseRetryDelay, stoppingToken);
            consumer.Seek(result.TopicPartitionOffset);
            return false;
        }
    }

    private IConsumer<string, string> BuildConsumer() =>
        new ConsumerBuilder<string, string>(new ConsumerConfig
        {
            BootstrapServers = _options.BootstrapServers,
            GroupId = _options.SyncConsumerGroup,
            EnableAutoCommit = false,
            AutoOffsetReset = AutoOffsetReset.Earliest,
            AllowAutoCreateTopics = false,
        }).Build();
}
