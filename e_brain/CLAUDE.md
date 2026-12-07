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
- S3-совместимое хранилище для вложений (RustFS в dev из корневого compose.yaml)
- rdkafka для чтения `schedule-events`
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
- Никаких облачных API. Допускается локальное S3-совместимое хранилище (RustFS/MinIO)
  для вложений; метаданные файлов — в SQLite, сами файлы — в бакете.

## Интеграция с .NET

- .NET публикует изменения Schedule в Kafka-топик `schedule-events`, e_brain читает их
  consumer'ом из `src/kafka/`. Прямого HTTP-вызова .NET → e_brain нет.
- После успешного сохранения e_brain подтверждает событие в `schedule-sync`
  (`eventId`, `sourceRef`, `storedAt`); .NET помечает запись синхронизированной.
- Upsert идёт по `source + source_ref`; повторная доставка не создаёт дубль.
- Удаление применяется только к неисторическим записям: `status = Archived` или
  заполненный `completedAt` сохраняются в памяти как факт.
- `POST /events` остаётся для ручной отладки. .NET не имеет прямого доступа к memory.db.
- Готовые вложения schedule публикуются .NET в Kafka-снимке (`schedule.attachments`).
  e_brain зеркалит их в `memory_attachments` как `owner = 'scheduler'`; файлы, загруженные
  в e_brain, имеют `owner = 'e_brain'` и в .NET не уходят. Ключи: `schedules/...`
  у scheduler, `memory/...` у e_brain, бакет общий.
- Kafka может быть недоступна: consumer ретраит с exponential backoff (1s → 30s),
  `/health` отдаёт `kafka: "error"`, остальной сервис продолжает работать.

## Документация

- `docs/decisions/` — ADR-lite, один файл на решение, шаблон в `_template.md`.
- `docs/bugs/` — реестр исправленных багов: один баг — один файл `NNN-<slug>.md`,
  шаблон в `_template.md`, индекс в `README.md`. Новые записи — сверху; пиши через
  `/bug-doc` или вручную.

## Definition of Done

Перед «готово»:

1. cargo build
2. cargo test
3. cargo clippy --all-targets -- -D warnings
4. cargo fmt --check
5. Сводка изменений и запущенных команд
