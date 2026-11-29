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

## Документация

- [ADR 001 — Отдельный Rust-сервис памяти](docs/decisions/001-separate-rust-memory-service.md)
- [ADR 002 — Схема хранения событий и векторов](docs/decisions/002-event-storage-schema.md)
- [ADR 003 — Best-effort эмбеддинги](docs/decisions/003-best-effort-embeddings.md)
