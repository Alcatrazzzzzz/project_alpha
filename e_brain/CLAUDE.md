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
- Errors: thiserror (домен), anyhow (граница)
- tracing для логов

## Структура

- Вертикальные срезы в src/features/{feature}.rs (capture_event, search_memory, ...)
- Каждая фича — один файл: handler + типы запроса/ответа + валидация
- Cross-cutting код — в src/shared/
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

- .NET API вызывает POST /events после создания Schedule/Habit (best-effort)
- .NET не имеет прямого доступа к memory.db
- Никакой зависимости от порядка запуска: если Rust недоступен, .NET работает,
  события не попадают в память (логируется)

## Definition of Done

Перед «готово»:

1. cargo build
2. cargo test
3. cargo clippy --all-targets -- -D warnings
4. cargo fmt --check
5. Сводка изменений и запущенных команд
