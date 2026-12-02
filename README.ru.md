# LifeScheduler

[English](README.md) | **Русский**

Личный планировщик задач, привычек и календаря. Всё работает локально, включая
голосового помощника: распознавание речи и разбор команд выполняются внутри
приложения — без облачных API, Ollama и внешних серверов.

Репозиторий `project_alpha` мультипроектный. Разделы ниже: сначала
[`life_scheduler/`](life_scheduler/), затем [`e_brain/`](e_brain/).

- [`life_scheduler/`](life_scheduler/) — трекер задач: .NET API + React, локальный
  голосовой помощник. Запуск и настройки — в [`life_scheduler/README.md`](life_scheduler/README.md).
- [`e_brain/`](e_brain/) — локальный сервис памяти для LifeScheduler: Rust,
  Axum + SQLx + SQLite + fastembed. Назначение и ADR — в [`e_brain/README.md`](e_brain/README.md).

## Возможности

- **Календарь.** Сетка недели по часам и сетка месяца. Клик по слоту создаёт запись
  с уже заполненным временем, клик по дню — дело без времени.
- **Три типа записей.** Событие (не отмечается), задача (одна отметка выполнения)
  и привычка (отметки по дням, серии и пропуски).
- **Повторения.** Ежедневные и еженедельные записи; `Date` — первое вхождение,
  остальные вычисляются от него.
- **Привычки.** Стрики, habit stacking, тепловая карта, спарклайны и недельные
  графики; отдельная страница прогресса.
- **История.** Прошедшие записи переводит в архив фоновый сервис; они остаются
  в календаре и доступны в разделе истории с серверными фильтрами.
- **Вложения.** Файлы к записи: presigned-загрузка напрямую в хранилище (S3 или
  локальный диск в dev), предпросмотр изображений, PDF и DOCX.
- **Голосовой помощник.** Локальные Whisper.net (STT) и Phi-4-mini ONNX (NLU):
  «отметь планёрку», «встреча с Аней завтра в 15:00», «позвонить маме через час».
  Поддерживаются только безопасные действия — удаление и изменение данных голосом
  недоступны.

## Стек

| Слой | Технологии |
|---|---|
| Бэкенд | .NET 10, ASP.NET Core Minimal APIs, OpenAPI, ProblemDetails |
| Данные | SQLite + EF Core 10, миграции |
| Фронтенд | React 19, TypeScript (strict, без `any`), Vite, TanStack Query |
| Локальный AI | Whisper.net (whisper.cpp) для STT; ONNX Runtime GenAI + Phi-4-mini для NLU |
| Хранилище файлов | `IFileStorage`: локальный диск (`App_Data/attachments`) или S3 |
| Тесты | xUnit, Vitest, Playwright |

## Архитектура

Бэкенд построен по **Vertical Slice Architecture**: единица структуры — не технический
слой, а пользовательский сценарий. Каждая фича живёт в
`src/LifeScheduler.Api/Features/{Feature}/` и владеет своими эндпоинтами, контрактами
запроса/ответа, валидацией и handler'ом. Срезы не вызывают друг друга, а общий код
попадает в `Shared/` только тогда, когда действительно не принадлежит одной фиче.
Подробнее — в [`docs/architecture/vsa.md`](life_scheduler/docs/architecture/vsa.md).

Фронтенд зеркалит структуру: `src/Web/src/features/{feature}/` с `api.ts`,
`queries.ts` и компонентами; всё серверное состояние проходит через TanStack Query.

### Ключевые решения (ADR)

| № | Решение |
|---|---|
| [001](life_scheduler/docs/decisions/001-vertical-slices.md) | Vertical slices вместо Clean Architecture |
| [002](life_scheduler/docs/decisions/002-design-system-claude.md) | Дизайн-система по референсам claude.com |
| [003](life_scheduler/docs/decisions/003-records-without-time.md) | Записи без времени |
| [004](life_scheduler/docs/decisions/004-calendar-component.md) | Собственный календарь вместо библиотеки |
| [005](life_scheduler/docs/decisions/005-theme-switching.md) | Переключатель темы и плавная смена цветов |
| [006](life_scheduler/docs/decisions/006-recurring-events.md) | Повторяющиеся записи |
| [007](life_scheduler/docs/decisions/007-attachments.md) | Вложения: SQLite + S3-совместимое хранилище |
| [008](life_scheduler/docs/decisions/008-entry-history.md) | История прошедших записей |
| [009](life_scheduler/docs/decisions/009-attachment-preview.md) | Предпросмотр вложений на фронтенде |
| [010](life_scheduler/docs/decisions/010-schedule-prefetch-batching.md) | Месячные батчи и фоновая предзагрузка календаря |
| [011](life_scheduler/docs/decisions/011-completion-tracking.md) | Типы записей и отметки выполнения |
| [012](life_scheduler/docs/decisions/012-history-in-calendar-and-search.md) | История в календаре и фильтры истории |
| [013](life_scheduler/docs/decisions/013-custom-date-time-select-fields.md) | Кастомные поля даты, времени и выбора |
| [014](life_scheduler/docs/decisions/014-atomic-habits.md) | Atomic Habits: стрики, stacking и прогресс |
| [015](life_scheduler/docs/decisions/015-voice-assistant-onnx.md) | NLU голосового помощника на ONNX Runtime GenAI |
| [016](life_scheduler/docs/decisions/016-voice-assistant-latency.md) | Кеш префикса и диета промпта |
| [017](life_scheduler/docs/decisions/017-keyboard-shortcuts.md) | Клавиатурные шорткаты в БД |
| [018](life_scheduler/docs/decisions/018-calendar-kind-filter.md) | Фильтр календаря по типу записи |
| [019](life_scheduler/docs/decisions/019-entry-icons.md) | Иконки для событий, задач и привычек |
| [020](life_scheduler/docs/decisions/020-kafka-schedule-publishing.md) | Публикация изменений Schedule в Kafka |
| [021](life_scheduler/docs/decisions/021-schedule-memory-sync-ack.md) | Отметка синхронизации записи с памятью |

## Структура репозитория

```text
project_alpha/
├── life_scheduler/
│   ├── src/LifeScheduler.Api/   # .NET API: Features/, Shared/
│   ├── src/Web/                 # React-фронтенд
│   ├── tests/                   # xUnit-тесты
│   ├── scripts/                 # dev.ps1 / dev.sh
│   └── docs/                    # ADR, архитектура, дизайн-референсы
├── e_brain/
│   ├── src/                     # Rust: features/, shared/, kafka/
│   ├── migrations/              # SQLx-миграции
│   ├── web/                     # React-фронтенд: граф, таймлайн, панели
│   └── docs/                    # ADR
├── compose.yaml                 # Kafka (KRaft) + создание топиков schedule.events и schedule.sync
├── scripts/                     # dev.ps1: запуск обоих проектов
└── docs/sessions/               # логи сессий разработки
```

## Запуск всех сервисов

Нужен Docker Desktop: скрипт сам поднимает Kafka и создаёт топики. Если Docker
недоступен, он предупредит и продолжит запуск без брокера.

```powershell
./scripts/dev.ps1

# если PowerShell блокирует скрипты:
powershell -ExecutionPolicy Bypass -File .\scripts\dev.ps1
```

Скрипт обновляет Kafka (`docker compose up`) и прогоняет `kafka-init`, затем запускает
`life_scheduler/scripts/dev.ps1` и `e_brain/scripts/dev.ps1` одновременно; Ctrl+C
останавливает оба дерева процессов и освобождает порты. `-SkipBroker` пропускает
обновление Kafka, `-NoBrowser` и `-NoLocalAi` уходят в life_scheduler, `-NoWeb`
отключает UI e_brain (остаётся только API), `-CheckOnly` — в оба скрипта, адрес
e_brain меняется через `-EBrainBindAddr`. UI e_brain поднимается на
`http://localhost:5174`.

## API life_scheduler

Основные маршруты:

| Метод | Маршрут | Назначение |
|---|---|---|
| `POST` | `/api/schedules` | создать запись |
| `GET` | `/api/schedules?from&to` | записи диапазона: активные, архивные и отметки привычек |
| `GET` | `/api/schedules/{id}` | одна запись |
| `PUT` | `/api/schedules/{id}` | изменить запись |
| `DELETE` | `/api/schedules/{id}` | удалить запись |
| `POST`/`DELETE` | `/api/schedules/{id}/completion` | отметить / снять отметку выполнения |
| `GET` | `/api/schedules/history` | история с фильтрами |
| `GET` | `/api/habits` | привычки со статистикой |
| `POST` | `/api/schedules/{id}/attachments` | запросить загрузку вложения |
| `POST` | `/api/schedules/{id}/attachments/{attachmentId}/confirm` | подтвердить загрузку |
| `GET` | `/api/schedules/{id}/attachments/{attachmentId}/download` | скачать вложение |
| `DELETE` | `/api/schedules/{id}/attachments/{attachmentId}` | удалить вложение |
| `PUT`/`GET` | `/api/storage/uploads/{attachmentId}`, `/api/storage/download/{attachmentId}` | локальное хранилище в dev |
| `POST` | `/api/assistant/command` | голосовая команда: JSON-текст или аудио |

OpenAPI доступен в режиме разработки.

## Быстрый старт life_scheduler

Нужны .NET 10 SDK, Node.js 20+ и Windows 10/11 x64. Модели локального AI (около
5.5 ГБ) в репозиторий не входят — скачайте их по инструкции из
[`life_scheduler/README.md`](life_scheduler/README.md#модели).

```bash
cd life_scheduler

dotnet tool restore
dotnet ef database update --project src/LifeScheduler.Api
scripts/dev.ps1
```

API поднимется на `http://localhost:5148`, фронтенд — на `http://localhost:5173`.
Для работы над UI без моделей: `scripts/dev.ps1 -NoLocalAi`.

## Тесты life_scheduler

```bash
cd life_scheduler
dotnet build --no-restore
dotnet test
dotnet format --verify-no-changes

cd src/Web
npm install
npm run typecheck
npm run test -- --run
npm run e2e
```

Тесты не загружают AI-модели: в тестовой фабрике `LocalAi:Enabled=false`,
а голосовые зависимости подменяются фейками.

## e_brain

Локальный сервис памяти для LifeScheduler: хранит `MemoryEvent` (сырые события жизни),
считает embeddings локально и отдаёт hybrid-поиск. Отдельный процесс, не часть
.NET API: .NET публикует изменения в Kafka, прямого доступа к `memory.db` нет.
Визуализация памяти — отдельный фронтенд `web/` (React 19 + TypeScript; тёмный
космический граф-тоннель по оси времени с групповой раскладкой узлов по связям,
меткой года, читаемой прямо с оси, фильтрами по диапазону и тегам, двухфазным окном
события и созданием событий). Второй режим — плоская карта с группировкой по году
или тегу: органичные области с крупными изгибами, панорама и зум, общие фильтры и
карточка события.

### Ключевые решения (ADR)

| # | Решение |
|---|---|
| [008](e_brain/docs/decisions/008-web-ui-graph-timeline.md) | Web-UI: граф-таймлайн |
| [011](e_brain/docs/decisions/011-timeline-depth-navigation.md) | Навигация по графу вдоль оси времени |
| [012](e_brain/docs/decisions/012-graph-glow-disks-project-palette.md) | Граф как космос: glow-диски и палитра проекта |
| [013](e_brain/docs/decisions/013-camera-rig-hollow-tube-layout.md) | Камера-риг и полый тоннель раскладки |
| [014](e_brain/docs/decisions/014-connectivity-group-layout.md) | Групповая раскладка графа по компонентам связности |
| [015](e_brain/docs/decisions/015-event-focus-window.md) | Фокус события: подпись-заголовок и двухфазное окно |
| [016](e_brain/docs/decisions/016-inertial-timeline-scroll.md) | Инерционный скролл и темп таймлайна |
| [017](e_brain/docs/decisions/017-axis-derived-year-label.md) | Метка года от день-линейной оси времени |
| [018](e_brain/docs/decisions/018-flat-grouped-graph-mode.md) | Плоская карта памяти со сгруппированными областями |

### Стек

| Слой | Технологии |
|---|---|
| HTTP | Rust 1.88+, Axum 0.8, Tokio |
| Данные | SQLite + SQLx 0.9: runtime-запросы, встроенные миграции |
| Локальный AI | fastembed-rs, `multilingual-e5-small` (384 `f32`) |
| Kafka | rdkafka, топики `schedule.events` и `schedule.sync` |
| Ошибки и логи | thiserror, tracing |
| Фронтенд | React 19, TypeScript, Vite, TanStack Query (`web/`) |

### Структура

- Вертикальные срезы в `src/features/{feature}.rs`: handler, типы запроса/ответа и
  валидация живут в одном файле.
- Общий код — в `src/shared/`; никаких `handlers/`, `services/`, `repositories/`.
- `MemoryEvent` — единственный источник правды, embeddings и FTS — производные данные.

### API

| Метод | Маршрут | Назначение |
|---|---|---|
| `GET` | `/health` | статус сервиса, БД и `kafka: connected \| error` |
| `GET` | `/search?q&limit` | hybrid-поиск: FTS5 + cosine по embeddings |
| `GET` | `/tags` | теги с числом событий |
| `POST` | `/tags` | создать кастомный тег с цветом |
| `POST` | `/events` | сохранить событие вручную и посчитать embedding |
| `GET` | `/events/{id}` | полная карточка события для панели деталей |
| `PATCH` | `/events/{id}/tag` | сменить или снять тег события |
| `POST` | `/events/{id}/children` | связать существующие события как дочерние |
| `GET` | `/events/{id}/graph?depth` | узлы и рёбра вокруг события для графа |
| `GET` | `/graph?from&to&limit` | весь граф памяти: узлы, рёбра, диапазон времени |

Изменения Schedule приходят consumer'ом из `schedule.events`: upsert по
`source + source_ref`, удаление не применяется к историческим записям. После
сохранения событие подтверждается в `schedule.sync`, и запись в планировщике
получает отметку синхронизации. События связываются отношением child-parent (DAG,
без циклов): ребро задаётся полем `parentId` при создании или эндпоинтом
`/events/{id}/children`, а `GET /events/{id}/graph` отдаёт окружение узла для
визуализации.

У каждого события есть не больше одного тега — категории с цветом для графа и
легенды. Пресеты `Task`, `Event` и `Habit` назначаются событиям из Kafka по
`payload.schedule.kind` при первой вставке и не перезаписываются при обновлениях;
пользователь может выбрать тег вручную, создать кастомный (`POST /tags`) и сменить
его у существующего события. `GET /graph` отдаёт весь граф с `range` по базе для
таймлайна, а полная карточка события грузится по требованию.

### Запуск

Первый запуск скачивает модель (около 465 МБ) в `.fastembed_cache/` и создаёт
`memory.db`. Оба пути в `.gitignore`.

```bash
cd e_brain

DATABASE_URL=sqlite:memory.db \
EMBEDDING_MODEL=multilingual-e5-small \
BIND_ADDR=127.0.0.1:8081 \
KAFKA_BROKERS=localhost:9092 \
KAFKA_TOPIC=schedule.events \
KAFKA_SYNC_TOPIC=schedule.sync \
KAFKA_GROUP_ID=e_brain \
cargo run
```

Сервис поднимется на `http://127.0.0.1:8081`. Если предварительно выполнить
`cd web && npm run build`, Axum раздаёт собранный UI на том же адресе (каталог
переопределяется `WEB_DIST_DIR`); без сборки сервис работает в API-only режиме.

### Тесты и проверки

```bash
cd e_brain
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

### Ключевые решения (ADR)

| № | Решение |
|---|---|
| [001](e_brain/docs/decisions/001-separate-rust-memory-service.md) | Отдельный Rust-сервис памяти |
| [002](e_brain/docs/decisions/002-event-storage-schema.md) | Схема хранения событий и векторов |
| [003](e_brain/docs/decisions/003-best-effort-embeddings.md) | Best-effort эмбеддинги |
| [004](e_brain/docs/decisions/004-kafka-schedule-events.md) | Приём событий Schedule из Kafka |
| [005](e_brain/docs/decisions/005-hybrid-memory-search.md) | Гибридный поиск по памяти |
| [006](e_brain/docs/decisions/006-schedule-sync-acknowledgements.md) | Подтверждение сохранения Schedule в Kafka |
| [007](e_brain/docs/decisions/007-memory-event-graph-links.md) | Связи child-parent между событиями памяти |
| [008](e_brain/docs/decisions/008-web-ui-graph-timeline.md) | Web-UI e_brain: граф-таймлайн |
| [009](e_brain/docs/decisions/009-memory-event-tags.md) | Теги событий как категории памяти |
| [010](e_brain/docs/decisions/010-whole-memory-graph-api.md) | Чтение всего графа памяти |
| [011](e_brain/docs/decisions/011-timeline-depth-navigation.md) | Навигация по графу вдоль оси времени |
| [012](e_brain/docs/decisions/012-graph-glow-disks-project-palette.md) | Граф как космос: glow-диски и палитра проекта |
| [013](e_brain/docs/decisions/013-camera-rig-hollow-tube-layout.md) | Камера-риг и полый тоннель раскладки |
| [014](e_brain/docs/decisions/014-connectivity-group-layout.md) | Групповая раскладка графа по компонентам связности |
| [015](e_brain/docs/decisions/015-event-focus-window.md) | Фокус события: подпись-заголовок и двухфазное окно |
| [016](e_brain/docs/decisions/016-inertial-timeline-scroll.md) | Инерционный скролл и темп таймлайна |
| [017](e_brain/docs/decisions/017-axis-derived-year-label.md) | Метка года от день-линейной оси времени |
| [018](e_brain/docs/decisions/018-flat-grouped-graph-mode.md) | Плоская карта памяти со сгруппированными областями |

## Документация

- [`life_scheduler/README.md`](life_scheduler/README.md) — запуск, модели, настройки,
  голосовые команды, troubleshooting.
- [`life_scheduler/CLAUDE.md`](life_scheduler/CLAUDE.md) — соглашения проекта и
  критерии готовности.
- [`life_scheduler/docs/decisions/`](life_scheduler/docs/decisions/) — ADR.
- [`life_scheduler/docs/architecture/`](life_scheduler/docs/architecture/) — вертикальные срезы,
  концепты Atomic Habits.
- [`life_scheduler/docs/design-refs/DESIGN.md`](life_scheduler/docs/design-refs/DESIGN.md) —
  дизайн-система: палитра, типографика, отступы.
- [`e_brain/README.md`](e_brain/README.md) — назначение сервиса и ссылки на ADR.
- [`e_brain/CLAUDE.md`](e_brain/CLAUDE.md) — соглашения проекта.
- [`e_brain/docs/decisions/`](e_brain/docs/decisions/) — ADR e_brain.

## Приватность

Оба проекта работают локально. life_scheduler не обращается к внешним LLM/STT-сервисам,
e_brain считает embeddings через fastembed и не использует облачные API. Скачивание
моделей с Hugging Face — разовая настройка, а не рантайм-зависимость.
