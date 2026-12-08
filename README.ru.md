# project_alpha

[English](README.md) | **Русский**

Персональная local-first система из двух независимых сервисов. Главный —
[`e_brain/`](e_brain/): локальный сервис памяти, который хранит события жизни, считает
embeddings и отдаёт hybrid-поиск с визуализацией графа; со временем он становится
основным долговременным хранилищем информации. [`life_scheduler/`](life_scheduler/) —
планировщик задач, привычек и календаря: работает самостоятельно и лишь синхронизирует
изменения расписания в e_brain через Kafka.

Всё работает локально — без облачных API, Ollama и внешних серверов. Голосовой
помощник планировщика распознаёт речь и разбирает команды внутри приложения.

Каждый сервис самодостаточен: свои исходники, тесты, документация и скрипты.

- [`e_brain/`](e_brain/) — основной сервис памяти. Назначение и ADR — в
  [`e_brain/README.md`](e_brain/README.md).
- [`life_scheduler/`](life_scheduler/) — планировщик. Запуск и настройки — в
  [`life_scheduler/README.md`](life_scheduler/README.md).

## Сервисы

| Сервис | Роль | Стек |
|---|---|---|
| [`e_brain/`](e_brain/) | Основной сервис памяти: события, embeddings, hybrid-поиск, граф-UI | Rust, Axum 0.8, SQLx + SQLite, fastembed, Kafka |
| [`life_scheduler/`](life_scheduler/) | Планировщик задач, привычек и календаря с локальным голосовым помощником | .NET 10 Minimal APIs, EF Core + SQLite, React 19, Whisper.net + ONNX |

## Как связаны сервисы

- **e_brain — система записи.** `MemoryEvent` — сырое событие жизни — единственный
  источник правды; embeddings и индекс FTS — производные данные. e_brain хранит
  память, ищет по ней и визуализирует её.
- **life_scheduler — продюсер.** Он держит расписание в собственной базе SQLite и
  развязан с памятью через Kafka: каждое изменение записи публикуется в
  `schedule-events`, а e_brain делает upsert по `source + source_ref`.
- **Общей базы нет.** life_scheduler никогда не открывает `memory.db`, а удаление
  записи не применяется к историческим событиям памяти.
- **Подтверждение.** После сохранения события e_brain подтверждает его в
  `schedule-sync`, и запись в планировщике получает отметку синхронизации.
- **Общее хранилище вложений.** Файлы обоих сервисов живут в одном
  S3-совместимом бакете. Планировщик публикует метаданные готовых вложений в том же
  снимке расписания, а e_brain зеркалит их только для чтения.
- **Независимые процессы.** Каждый сервис запускается и тестируется сам по себе;
  корневой `scripts/dev.ps1` поднимает оба для удобства.

Добавление ещё одного клиентского сервиса не потребует менять схему хранения
e_brain: ему достаточно публиковать события в Kafka.

## Структура репозитория

```text
project_alpha/
├── e_brain/                     # основной сервис памяти
│   ├── src/                     # Rust: features/, shared/, kafka/
│   ├── migrations/              # SQLx-миграции
│   ├── web/                     # React-фронтенд: граф, таймлайн, панели
│   └── docs/                    # ADR, реестр багов
├── life_scheduler/              # сервис-планировщик
│   ├── src/LifeScheduler.Api/   # .NET API: Features/, Shared/
│   ├── src/Web/                 # React-фронтенд
│   ├── tests/                   # xUnit-тесты
│   ├── scripts/                 # dev.ps1 / dev.sh
│   └── docs/                    # ADR, реестр багов, архитектура, дизайн-референсы
├── compose.yaml                 # Kafka (KRaft) + создание топиков schedule-events и schedule-sync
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

## e_brain — основной сервис памяти

Центральный сервис репозитория: память живёт здесь, остальные сервисы её питают, а UI
её читает. Это отдельный процесс, не часть .NET API: .NET публикует изменения в Kafka,
прямого доступа к `memory.db` нет.

_Демонстрация: граф памяти, гибридный поиск и группировка по тегам._

![Демонстрация e_brain](docs/media/e-brain-demo.gif)

### Возможности

- **События памяти.** `MemoryEvent` — сырые события жизни — единственный источник
  правды; embeddings и FTS — производные данные.
- **Локальный AI.** Embeddings через fastembed-rs с моделью `multilingual-e5-small`
  (384 `f32`), считаются локально, без облачных API.
- **Hybrid-поиск.** FTS5 плюс cosine по embeddings для `/search`.
- **Авторское описание.** У каждого события может быть необязательное поле
  `description` в Markdown, которым владеет e_brain; оно редактируется визуально
  (WYSIWYG) с переключателем на исходный Markdown, синхронизация расписания его
  не перезаписывает, а hybrid-поиск его учитывает.
- **Разбор ссылок.** Голые `http(s)`-URL и Markdown-ссылки в описании распознаются
  и кликабельны; эндпоинт предпросмотра статически разбирает метаданные страницы
  и файлы-кандидаты, а выбранные файлы импортируются в S3 как обычные вложения.
- **Браузерные клипы.** Осознанное сохранение страниц из браузера: `/clips` делает
  upsert по нормализованному canonical URL, не создавая дубль события, хранит
  исходный текст вербатим, а `/similar` подсказывает родителя по смысловой близости.
  Расширение лежит в [`e_brain/extension/`](e_brain/extension/README.md).
- **Синхронизация расписания.** Принимает изменения Schedule из Kafka, делает upsert
  по `source + source_ref` и подтверждает их в `schedule-sync`.
- **Вложения.** Изображения, PDF, DOCX и аудио, приложенные к событиям; вложения
  расписания зеркалятся из Kafka только для чтения, файлы e_brain остаются локальными.
  В карточке события — сетка миниатюр, предпросмотр и аудиоплеер.
- **Теги.** У события не больше одного тега — категории с цветом для графа и легенды;
  пресеты `Task`, `Event`, `Habit`, `Link` и кастомные теги.
- **Граф.** Связи child-parent (DAG без циклов), эндпоинт всего графа и эндпоинт
  окружения события.
- **Web-UI.** Тёмный космический граф-тоннель по оси времени с групповой раскладкой
  узлов по связям, меткой года, читаемой прямо с оси, фильтрами по диапазону и тегам,
  двухфазным окном события и созданием событий. При наведении на узел по его потомкам
  сверху вниз идёт белая полоса-прогресс — поколение за поколением, с мягким огоньком
  на фронте. Второй режим — плоская карта с группировкой по году или тегу: органичные
  области с крупными изгибами, панорама и зум, общие фильтры и карточка события.
  Карточка и диалоги используют общий трёхступенчатый размер окна, сохраняемый
  в браузере. В карточке также показаны родитель и прямые дочерние события: выбор
  записи подсвечивает целевой узел, закрывает текущую карточку, выполняет полёт
  и открывает его карточку.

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
| [019](e_brain/docs/decisions/019-attachments-shared-s3.md) | Вложения событий в общем S3 |
| [020](e_brain/docs/decisions/020-overlay-camera-lock.md) | Оверлеи блокируют камеру 3D-графа |
| [021](e_brain/docs/decisions/021-event-description-field.md) | Авторское описание события |
| [022](e_brain/docs/decisions/022-hover-cascade-fill.md) | Каскадная заливка связей при наведении |
| [023](e_brain/docs/decisions/023-window-size-modes.md) | Три режима размера окон события и диалогов |
| [024](e_brain/docs/decisions/024-description-link-parser.md) | Парсер ссылок в описании события |
| [025](e_brain/docs/decisions/025-markdown-description-editor.md) | Markdown-редактор описания с визуальным режимом |
| [026](e_brain/docs/decisions/026-search-ui-focus-flight.md) | Поиск событий в панели фильтров и полёт камеры |
| [027](e_brain/docs/decisions/027-search-prefix-lexical-first.md) | Префиксный FTS и приоритет лексических совпадений |
| [028](e_brain/docs/decisions/028-related-event-navigation.md) | Навигация по связанным событиям из карточки |
| [029](e_brain/docs/decisions/029-browser-clip-extension-source.md) | Браузерное расширение как осознанный источник памяти |
| [030](e_brain/docs/decisions/030-browser-clip-storage-contract.md) | Контракт сохранения браузерных клипов |

### Стек

| Слой | Технологии |
|---|---|
| HTTP | Rust 1.88+, Axum 0.8, Tokio |
| Данные | SQLite + SQLx 0.9: runtime-запросы, встроенные миграции |
| Локальный AI | fastembed-rs, `multilingual-e5-small` (384 `f32`) |
| Kafka | rdkafka, топики `schedule-events` и `schedule-sync` |
| Объектное хранилище | S3-совместимый бакет, общий с планировщиком |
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
| `GET` | `/health` | статус сервиса, БД, хранилища и `kafka: connected \| error` |
| `GET` | `/search?q&limit` | hybrid-поиск: FTS5 + cosine по embeddings |
| `POST` | `/similar` | смысловые подсказки родителей для текста |
| `POST` | `/clips` | upsert осознанно сохранённой страницы, дедуп по нормализованному URL |
| `GET` | `/clips?url&canonical_url` | сохранённый клип для предзаполнения формы (404, если нет) |
| `GET` | `/tags` | теги с числом событий |
| `POST` | `/tags` | создать кастомный тег с цветом |
| `POST` | `/events` | сохранить событие вручную и посчитать embedding |
| `GET` | `/events/{id}` | полная карточка события для панели деталей |
| `PATCH` | `/events/{id}/tag` | сменить или снять тег события |
| `POST` | `/links/preview` | статически разобрать страницу: метаданные и файлы-кандидаты |
| `GET` | `/links/file?url` | отдать предпросматриваемый файл через e_brain |
| `POST` | `/events/{id}/links/import` | импортировать выбранные файлы как вложения |
| `POST` | `/events/{id}/attachments` | создать тикет на загрузку вложения |
| `POST` | `/events/{id}/attachments/{attachmentId}/confirm` | подтвердить загруженный объект |
| `GET` | `/events/{id}/attachments/{attachmentId}/url?disposition=inline\|attachment` | presigned URL |
| `DELETE` | `/events/{id}/attachments/{attachmentId}` | удалить файл e_brain |
| `POST` | `/events/{id}/children` | связать существующие события как дочерние |
| `GET` | `/events/{id}/graph?depth` | узлы и рёбра вокруг события для графа |
| `GET` | `/graph?from&to&limit` | весь граф памяти: узлы, рёбра, диапазон времени |

Изменения Schedule приходят consumer'ом из `schedule-events`: upsert по
`source + source_ref`, удаление не применяется к историческим записям. После
сохранения событие подтверждается в `schedule-sync`, и запись в планировщике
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
KAFKA_TOPIC=schedule-events \
KAFKA_SYNC_TOPIC=schedule-sync \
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

## life_scheduler — сервис-планировщик

Планировщик задач, привычек и календаря (.NET 10 Minimal API + React 19) с локальным
голосовым помощником. Работает независимо от e_brain; синхронизация с памятью идёт
через Kafka и описана в разделе [Как связаны сервисы](#как-связаны-сервисы). Запуск
и настройки — в [`life_scheduler/README.md`](life_scheduler/README.md).

_Демонстрация: недельный календарь, быстрое добавление, серии привычек и тепловая карта._

![Демонстрация life_scheduler](docs/media/life-scheduler-demo.gif)

### Возможности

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
- **Вложения.** Файлы к записи: presigned-загрузка напрямую в общий S3-бакет
  (локальный диск в тестах), предпросмотр изображений, PDF и DOCX; метаданные готовых
  вложений публикуются в Kafka-снимке, чтобы e_brain мог их зеркалить.
- **Голосовой помощник.** Локальные Whisper.net (STT) и Phi-4-mini ONNX (NLU):
  «отметь планёрку», «встреча с Аней завтра в 15:00», «позвонить маме через час».
  Поддерживаются только безопасные действия — удаление и изменение данных голосом
  недоступны.
- **Размеры окон.** Диалоги деталей, создания и редактирования, привычки и настроек
  переключаются между тремя ширинами (480, 720 и 960 px) кнопкой в шапке; выбранная
  ступень общая и сохраняется.

### Стек

| Слой | Технологии |
|---|---|
| Бэкенд | .NET 10, ASP.NET Core Minimal APIs, OpenAPI, ProblemDetails |
| Данные | SQLite + EF Core 10, миграции |
| Фронтенд | React 19, TypeScript (strict, без `any`), Vite, TanStack Query |
| Локальный AI | Whisper.net (whisper.cpp) для STT; ONNX Runtime GenAI + Phi-4-mini для NLU |
| Хранилище файлов | `IFileStorage`: общий S3-бакет (RustFS в dev) или локальный диск в тестах |
| Тесты | xUnit, Vitest, Playwright |

### Архитектура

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
| [022](life_scheduler/docs/decisions/022-shared-s3-attachment-snapshots.md) | Общий S3 и вложения в Kafka-снимке |
| [023](life_scheduler/docs/decisions/023-three-step-modal-size.md) | Три режима размера модальных окон |

### API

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

### Быстрый старт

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

### Тесты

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

## Документация

- [`e_brain/README.md`](e_brain/README.md) — назначение основного сервиса и ссылки на ADR.
- [`e_brain/CLAUDE.md`](e_brain/CLAUDE.md) — соглашения проекта.
- [`e_brain/docs/decisions/`](e_brain/docs/decisions/) — ADR e_brain.
- [`e_brain/docs/bugs/`](e_brain/docs/bugs/) — реестр исправленных багов.
- [`life_scheduler/README.md`](life_scheduler/README.md) — запуск, модели, настройки,
  голосовые команды, troubleshooting.
- [`life_scheduler/CLAUDE.md`](life_scheduler/CLAUDE.md) — соглашения проекта и
  критерии готовности.
- [`life_scheduler/docs/decisions/`](life_scheduler/docs/decisions/) — ADR.
- [`life_scheduler/docs/bugs/`](life_scheduler/docs/bugs/) — реестр исправленных багов.
- [`life_scheduler/docs/architecture/`](life_scheduler/docs/architecture/) — вертикальные срезы,
  концепты Atomic Habits.
- [`life_scheduler/docs/design-refs/DESIGN.md`](life_scheduler/docs/design-refs/DESIGN.md) —
  дизайн-система: палитра, типографика, отступы.

## Приватность

Оба сервиса работают локально. e_brain считает embeddings через fastembed и не
использует облачные API; life_scheduler не обращается к внешним LLM/STT-сервисам.
Скачивание моделей с Hugging Face — разовая настройка, а не рантайм-зависимость.
