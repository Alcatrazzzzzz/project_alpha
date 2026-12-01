# e_brain

Локальный сервис памяти для LifeScheduler: хранит MemoryEvent, считает embeddings
локально и обеспечивает hybrid-поиск. Отдельный процесс, не часть .NET API.

## Запуск

```powershell
./scripts/dev.ps1
```

Скрипт поднимает сервис на `http://127.0.0.1:8081` и останавливает его по Ctrl+C.
Первый запуск скачивает модель в `.fastembed_cache/` (около 465 МБ). Проверка
конфигурации без запуска: `./scripts/dev.ps1 -CheckOnly`.

Прямой запуск без скрипта: `cargo run` из папки `e_brain/`.
Запустить оба проекта сразу можно корневым `../scripts/dev.ps1`.

## Kafka

e_brain читает изменения Schedule из топика `schedule.events`, а после успешного
сохранения подтверждает его в топике `schedule.sync`. Kafka поднимается
корневым `compose.yaml`, там же создаются оба топика:

```bash
docker compose up -d
```

Переменные окружения consumer'а и producer'а подтверждений (значения по умолчанию):

| Переменная | По умолчанию |
|---|---|
| `KAFKA_BROKERS` | `localhost:9092` |
| `KAFKA_TOPIC` | `schedule.events` |
| `KAFKA_SYNC_TOPIC` | `schedule.sync` |
| `KAFKA_GROUP_ID` | `e_brain` |

Consumer делает upsert по `source + source_ref`, поэтому повторная доставка не
создаёт дубль. Удаление не применяется к историческим записям (`status = Archived`
или заполненный `completedAt`). После сохранения событие подтверждается в
`schedule.sync` (`eventId`, `sourceRef`, `storedAt`), и планировщик помечает запись
синхронизированной. Сбой подтверждения не коммитит offset: событие переигрывается
идемпотентно. При недоступной Kafka consumer ретраит с backoff
1→30 с, `/health` отдаёт `"kafka": "error"`, а HTTP-сервис продолжает работать.
Решение — [ADR 004](docs/decisions/004-kafka-schedule-events.md). Публикация
подтверждений в `schedule.sync` — [ADR 006](docs/decisions/006-schedule-sync-acknowledgements.md).

Сборка `rdkafka` требует CMake (librdkafka собирается локально).

## Поиск

`GET /search?q=<текст>&limit=<n>` — hybrid-поиск: FTS5 с `bm25` и косинус по
эмбеддингам, ранги объединяются reciprocal rank fusion. Если модель недоступна,
запрос деградирует до лексического поиска. Решение —
[ADR 005](docs/decisions/005-hybrid-memory-search.md).

## Граф событий

События связываются отношением child-parent (DAG) в таблице `memory_event_edges`.
Ребро создаётся полем `parentId` в `POST /events` или эндпоинтом
`POST /events/{id}/children` с телом `{ "child_ids": [...] }` (идемпотентно,
all-or-nothing, циклы запрещены). Окружение события отдаёт
`GET /events/{id}/graph?depth=<n>`: узлы и рёбра вверх и вниз до `depth` шагов
(по умолчанию 2, максимум 5). Решение —
[ADR 007](docs/decisions/007-memory-event-graph-links.md).

## Документация

- [ADR 001 — Отдельный Rust-сервис памяти](docs/decisions/001-separate-rust-memory-service.md)
- [ADR 002 — Схема хранения событий и векторов](docs/decisions/002-event-storage-schema.md)
- [ADR 003 — Best-effort эмбеддинги](docs/decisions/003-best-effort-embeddings.md)
- [ADR 004 — Приём событий Schedule из Kafka](docs/decisions/004-kafka-schedule-events.md)
- [ADR 005 — Гибридный поиск по памяти](docs/decisions/005-hybrid-memory-search.md)
- [ADR 006 — Подтверждение сохранения Schedule в Kafka](docs/decisions/006-schedule-sync-acknowledgements.md)
- [ADR 007 — Связи child-parent между событиями памяти](docs/decisions/007-memory-event-graph-links.md)
