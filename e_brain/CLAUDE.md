# CLAUDE.md — memory-brain (Rust)

## Назначение

Сервис памяти для LifeScheduler. Хранит MemoryEvent (сырые события жизни),
семантический индекс (embeddings), обеспечивает hybrid-поиск. Отдельный процесс,
не часть .NET API.

## Stack

- Rust 1.83+, edition 2024
- Tokio + Axum 0.8
- SQLx + SQLite (memory.db, отдельная от .NET)
- fastembed-rs для embeddings (multilingual-e5-small, локально, без облака)
- rdkafka для чтения `schedule.events`
- Errors: thiserror (домен), anyhow (граница)
- tracing для логов

## Структура

- Вертикальные срезы в src/features/{feature}.rs (capture_event, search_memory, health, ...)
- Каждая фича — один файл: handler + типы запроса/ответа + валидация
- Cross-cutting код — в src/shared/
- Kafka consumer — в src/kafka/ (clients/config/consumer/store), не в features/
- Никаких handlers/, services/, repositories/

## Команды

- cargo build
- cargo test
- cargo clippy --all-targets -- -D warnings
- cargo fmt --check
- sqlx migrate add <name>
- sqlx migrate run

## Соглашения

- Никакого unwrap() в production. expect() только с инвариантным сообщением.
- Каждый публичный item — doc comment. Для fallible — секция # Errors.
- Заимствование (&T, &str) вместо clone везде, где возможно.
- MemoryEvent — единственный источник правды. AI-обогащение (embeddings) — производные.
- RawContent хранится вербатим, никогда не переписывается.
- Никаких обращений к облачным API. Всё локально.

## Интеграция с .NET

- .NET публикует изменения Schedule в Kafka-топик `schedule.events`, e_brain читает их
  consumer'ом из `src/kafka/`. Прямого HTTP-вызова .NET → e_brain нет.
- После успешного сохранения e_brain подтверждает событие в `schedule.sync`
  (`eventId`, `sourceRef`, `storedAt`); .NET помечает запись синхронизированной.
- Upsert идёт по `source + source_ref`; повторная доставка не создаёт дубль.
- Удаление применяется только к неисторическим записям: `status = Archived` или
  заполненный `completedAt` сохраняются в памяти как факт.
- `POST /events` остаётся для ручной отладки. .NET не имеет прямого доступа к memory.db.
- Kafka может быть недоступна: consumer ретраит с exponential backoff (1s → 30s),
  `/health` отдаёт `kafka: "error"`, остальной сервис продолжает работать.

## Definition of Done

Перед «готово»:

1. cargo build
2. cargo test
3. cargo clippy --all-targets -- -D warnings
4. cargo fmt --check
5. Сводка изменений и запущенных команд
