# e_brain

Локальный сервис памяти для LifeScheduler: хранит MemoryEvent, считает embeddings
локально и обеспечивает hybrid-поиск. Отдельный процесс, не часть .NET API.

## Запуск

```powershell
./scripts/dev.ps1
```

Скрипт поднимает API на `http://127.0.0.1:8081` и UI на `http://localhost:5174`
(Vite), останавливает оба дерева процессов по Ctrl+C. Если `web/node_modules` нет,
первый запуск выполнит `npm install`. `-NoWeb` запускает только API, `-NoBrowser`
не открывает UI в браузере. Проверка конфигурации без запуска:
`./scripts/dev.ps1 -CheckOnly`.

Прямой запуск без скрипта: `cargo run` из папки `e_brain/`, UI отдельно —
`cd web && npm run dev`. Запустить оба проекта сразу можно корневым `../scripts/dev.ps1`.

Production: соберите UI (`cd web && npm run build`) и запустите `cargo run` из
`e_brain/` — Axum раздаст `web/dist` на `http://127.0.0.1:8081`. API-маршруты имеют
приоритет, остальные пути получают SPA `index.html`. Каталог сборки переопределяется
`WEB_DIST_DIR`; если `index.html` не найден, сервис стартует в API-only режиме.

Для наполнения графа демо-данными при работающем сервисе:

```powershell
./scripts/seed-dev.ps1
```

Скрипт создаёт недостающие теги, около 145 событий за 2019–2026 годы в нескольких
независимых группах (учёба и работа, музыка, фото, кухня, волонтёрство, тексты, спорт,
дом, финансы) и связи parent-child внутри групп. Повторный запуск безопасен: события,
которые уже есть в графе (совпали заголовок и дата), пропускаются, новые добавляются.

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

Весь граф для визуализации отдаёт `GET /graph?from=&to=&limit=`:
узлы с тегами, рёбра только внутри выборки, `range` по всей базе и флаг `truncated`
(лимит по умолчанию 5000, максимум 10000). Полная карточка события с `raw_content`
и `payload` — `GET /events/{id}`. Решение —
[ADR 010](docs/decisions/010-whole-memory-graph-api.md).

## Теги

У каждого события есть не больше одной категории — тега. Пресеты `Task`, `Event` и
`Habit` засеяны миграцией и назначаются событиям из `schedule.events` по
`payload.schedule.kind` только при первой вставке: ручной выбор тега переживает
следующий sync. Кастомные теги создаются через `POST /tags` (имя уникально без учёта
регистра, цвет — `#rrggbb`), список с числом событий отдаёт `GET /tags`, сменить или
снять тег — `PATCH /events/{id}/tag`. Цвет тега используется для узлов графа и
легенды. Решение — [ADR 009](docs/decisions/009-memory-event-tags.md).

## Визуализация

Каркас UI живёт в `web/`: Vite + React 19 + TypeScript + TanStack Query. Дизайн-токены
скопированы в `web/src/styles/tokens.css` из палитры life_scheduler. Реализованы шапка
с индикатором `/health`, переключатель светлой и тёмной темы (с сохранением в
`localStorage`) и интерактивный граф на `3d-force-graph`. Сцена графа всегда тёмная
(«космос») и собрана из палитры проекта, независимо от темы панелей.

События разложены по оси Z по дате в «полый тоннель»: узлы стоят не ближе `RING_MIN`
от оси, а камера идёт по пустому ядру. Угол задаёт групповая раскладка по связям:
каждая компонента связности занимает свой сектор и разложена внутри sunburst'ом,
поэтому прямые связи остаются на кольце и не пересекают тоннель. Радиус случайный
(130–620), из-за чего цепочки событий зигзагуют, а не тянутся линиями вдоль
таймлайна. Колесо едет по времени и оставляет затухающий импульс: после последнего
события камера пролетает ещё часть пути, как нативный скролл. Движение мыши слегка
наклоняет камеру для 3D-параллакса; драг, орбита и панорама отключены — взгляд
всегда вдоль хронологии.
`Alt` ставит полёт и наклон на паузу. Клик по узлу замораживает камеру и открывает
центральное окно события: подпись узла сначала перелетает в его заголовок, затем окно
проявляется с `opacity` и `scale`; Esc, клик вне окна или X проигрывают анимацию назад.
На ширине ≤720px вместо центрального окна открывается прежняя боковая панель.
Узлы — белые solid-диски с ореолом по тегу; связи прямые, с градиентом от родителя
к ребёнку. У четырёх событий, ближайших к текущей плоскости времени, — парящие
подписи с заголовком и датой; при наведении узел увеличивается, подпись
подсвечивается, отдельных hover-тултипов нет. На фоне туман, звёздная пыль и
виньетка; по центру вдоль оси времени расставлены крупные полупрозрачные марки
годов — они всплывают впереди, растут при приближении и остаются едва заметными,
пока камера пролетает сквозь них; один год занимает около пяти оборотов колеса;
снизу — подсказка «Scroll to travel / Hold Alt to pause».

Панели дашборда: фильтры с диапазоном времени (две ручки, тики годов и Isolate:
узлы вне диапазона гаснут, Isolate прячет их и пересобирает раскладку) и легенда
по тегам (скрытые категории гаснут на графе), карточка события с полным содержимым
и сменой тега, модальное окно создания события с выбором тега или нового кастомного
тега с цветом, а также создание дочернего события из карточки выбранного узла.
Центральное окно события и боковая панель используют общее тело `EventDetailsContent`;
у окна скрыт скроллбар, поэтому полоса не появляется и во время масштабирования.
Панели и модальные окна работают в обеих темах, появляются с короткой анимацией и
отключают её при `prefers-reduced-motion`.

На сцене есть кнопки приближения и вписывания графа в экран. 3D-граф грузится ленивым
чанком: стартовый JS — около 285 КБ, библиотека графа с three.js — отдельный чанк,
который подтягивается после загрузки данных.

Dev-запуск (API слушает 8081, Vite проксирует `/health`, `/graph`, `/tags`, `/events`,
`/search`):

```bash
cd web
npm install
npm run dev   # http://localhost:5174
```

Проверки: `npm run typecheck`, `npm run lint`, `npm run test -- --run`, `npm run build`.
В production Axum раздаёт `web/dist` на 8081; каталог переопределяется `WEB_DIST_DIR`.
См. [ADR 008](docs/decisions/008-web-ui-graph-timeline.md),
[ADR 011](docs/decisions/011-timeline-depth-navigation.md),
[ADR 012](docs/decisions/012-graph-glow-disks-project-palette.md),
[ADR 013](docs/decisions/013-camera-rig-hollow-tube-layout.md),
[ADR 014](docs/decisions/014-connectivity-group-layout.md) и
[ADR 015](docs/decisions/015-event-focus-window.md).


## Документация

- [ADR 001 — Отдельный Rust-сервис памяти](docs/decisions/001-separate-rust-memory-service.md)
- [ADR 002 — Схема хранения событий и векторов](docs/decisions/002-event-storage-schema.md)
- [ADR 003 — Best-effort эмбеддинги](docs/decisions/003-best-effort-embeddings.md)
- [ADR 004 — Приём событий Schedule из Kafka](docs/decisions/004-kafka-schedule-events.md)
- [ADR 005 — Гибридный поиск по памяти](docs/decisions/005-hybrid-memory-search.md)
- [ADR 006 — Подтверждение сохранения Schedule в Kafka](docs/decisions/006-schedule-sync-acknowledgements.md)
- [ADR 007 — Связи child-parent между событиями памяти](docs/decisions/007-memory-event-graph-links.md)
- [ADR 008 — Web-UI e_brain: граф-таймлайн](docs/decisions/008-web-ui-graph-timeline.md)
- [ADR 009 — Теги событий как категории памяти](docs/decisions/009-memory-event-tags.md)
- [ADR 010 — Чтение всего графа памяти](docs/decisions/010-whole-memory-graph-api.md)
- [ADR 011 — Навигация по графу вдоль оси времени](docs/decisions/011-timeline-depth-navigation.md)
- [ADR 012 — Граф как космос: glow-диски и палитра проекта](docs/decisions/012-graph-glow-disks-project-palette.md)
- [ADR 013 — Камера-риг и полый тоннель раскладки](docs/decisions/013-camera-rig-hollow-tube-layout.md)
- [ADR 014 — Групповая раскладка графа по компонентам связности](docs/decisions/014-connectivity-group-layout.md)
- [ADR 015 — Фокус события: подпись-заголовок и двухфазное окно](docs/decisions/015-event-focus-window.md)
- [ADR 016 — Инерционный скролл и темп таймлайна](docs/decisions/016-inertial-timeline-scroll.md)
