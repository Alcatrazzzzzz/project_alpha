# project_alpha

**English** | [Русский](README.ru.md)

A personal, local-first system built from two independent services. The core is
[`e_brain/`](e_brain/) — a local memory service that stores life events, computes
embeddings, and serves hybrid search and graph visualization; over time it becomes the
primary long-term store of information. [`life_scheduler/`](life_scheduler/) is a task,
habit, and calendar planner that runs on its own and only synchronizes schedule changes
into e_brain over Kafka.

Everything runs locally — no cloud APIs, Ollama, or external servers. The planner's
voice assistant performs speech recognition and command parsing inside the application.

Each service is self-contained — its own sources, tests, documentation, and scripts:

- [`e_brain/`](e_brain/) — the core memory service. Purpose and ADRs — in
  [`e_brain/README.md`](e_brain/README.md).
- [`life_scheduler/`](life_scheduler/) — the planner. Running and configuration — in
  [`life_scheduler/README.md`](life_scheduler/README.md).

## Services

| Service | Role | Stack |
|---|---|---|
| [`e_brain/`](e_brain/) | Core memory service: events, embeddings, hybrid search, graph UI | Rust, Axum 0.8, SQLx + SQLite, fastembed, Kafka |
| [`life_scheduler/`](life_scheduler/) | Task, habit, and calendar planner with a local voice assistant | .NET 10 Minimal APIs, EF Core + SQLite, React 19, Whisper.net + ONNX |

## How the services connect

- **e_brain is the system of record.** `MemoryEvent` — a raw event of life — is the
  single source of truth; embeddings and the FTS index are derived data. e_brain stores,
  searches, and visualizes memory.
- **life_scheduler is a producer.** It keeps schedules in its own SQLite database and
  is decoupled from memory through Kafka: every change to a schedule is published to
  `schedule-events`, and e_brain upserts it by `source + source_ref`.
- **No shared database.** life_scheduler never opens `memory.db`, and deleting a
  schedule is not applied to historical memory events.
- **Acknowledgement.** After persisting an event, e_brain confirms it in
  `schedule-sync`, and the planner entry receives a synchronization mark.
- **Shared attachment storage.** Files of both services live in one S3-compatible
  bucket. The planner publishes ready attachment metadata in the same schedule
  snapshot, and e_brain mirrors it read-only.
- **Independent runtimes.** Each service starts and is tested on its own; the root
  `scripts/dev.ps1` orchestrates both for convenience.

Adding another client service later does not require touching e_brain's storage schema:
it only needs to publish events to Kafka.

## Repository structure

```text
project_alpha/
├── e_brain/                     # core memory service
│   ├── src/                     # Rust: features/, shared/, kafka/
│   ├── migrations/              # SQLx migrations
│   ├── web/                     # React frontend: graph, timeline, panels
│   └── docs/                    # ADRs, bug registry
├── life_scheduler/              # planner service
│   ├── src/LifeScheduler.Api/   # .NET API: Features/, Shared/
│   ├── src/Web/                 # React frontend
│   ├── tests/                   # xUnit tests
│   ├── scripts/                 # dev.ps1 / dev.sh
│   └── docs/                    # ADRs, bug registry, architecture, design references
├── compose.yaml                 # Kafka (KRaft) + creation of the schedule-events and schedule-sync topics
├── scripts/                     # dev.ps1: starts both projects
└── docs/sessions/               # development session logs
```

## Running all services

Docker Desktop is required: the script starts Kafka and creates the topics itself.
If Docker is unavailable, it warns and continues without the broker.

```powershell
./scripts/dev.ps1

# if PowerShell blocks scripts:
powershell -ExecutionPolicy Bypass -File .\scripts\dev.ps1
```

The script updates Kafka (`docker compose up`) and runs `kafka-init`, then starts
`life_scheduler/scripts/dev.ps1` and `e_brain/scripts/dev.ps1` at the same time;
Ctrl+C stops both process trees and frees the ports. `-SkipBroker` skips the Kafka
update, `-NoBrowser` and `-NoLocalAi` are passed to life_scheduler, `-NoWeb`
disables the e_brain UI (API only), `-CheckOnly` goes to both scripts, and the
e_brain address is changed via `-EBrainBindAddr`. The e_brain UI runs at
`http://localhost:5174`.

## e_brain — core memory service

The central service of the repository: memory lives here, other services feed it, and
the UI reads it. It is a separate process, not part of the .NET API: .NET publishes
changes to Kafka, and there is no direct access to `memory.db`.

_Proof of concept: timeline graph, hybrid search, and tag clusters._

![e_brain demo](docs/media/e-brain-demo.gif)

### Features

- **Memory events.** `MemoryEvent` — raw life events — is the single source of truth;
  embeddings and FTS are derived data.
- **Local AI.** Embeddings via fastembed-rs with the `multilingual-e5-small` model
  (384 `f32`), computed locally without cloud APIs.
- **Hybrid search.** FTS5 plus cosine over embeddings for `/search`.
- **User-authored description.** Each event may carry an optional Markdown
  `description` owned by e_brain; it is edited in a visual (WYSIWYG) editor with a
  Markdown source toggle, schedule sync never overwrites it, and hybrid search
  indexes it.
- **Link parsing.** Bare `http(s)` URLs and Markdown links in the description are
  detected and clickable; a preview endpoint statically parses page metadata and
  candidate files, and selected files are imported into S3 as regular attachments.
- **Browser clips.** A Chromium extension saves pages consciously: `/clips` upserts by
  the normalized canonical URL without duplicating an event, keeps the originally
  captured text verbatim, and `/similar` suggests a parent event by semantic closeness.
- **Schedule sync.** Consumes schedule changes from Kafka, upserts by
  `source + source_ref`, and acknowledges them in `schedule-sync`.
- **Attachments.** Images, PDF, DOCX, and audio attached to events; schedule
  attachments are mirrored read-only from Kafka, e_brain files stay local. The
  event card has a thumbnail grid, a preview dialog, and an audio player.
- **Tags.** At most one tag per event — a category with a color for the graph and the
  legend; presets `Task`, `Event`, `Habit`, and `Link` plus custom tags.
- **Graph.** child-parent links (a DAG without cycles), a whole-graph endpoint, and a
  per-event surroundings endpoint.
- **Web UI.** A dark cosmic graph tunnel along the time axis with connectivity-based
  node grouping, a year label read directly from the axis, range and tag filters, a
  two-phase event window, and event creation. Hovering a node runs a white progress
  fill down its descendant links, generation by generation, with a soft glow at the
  front. The second mode is a flat map grouped by year or tag: organic regions with
  large curves, pan and zoom, shared filters, and an event card. The event card and
  dialogs share a three-step window size, persisted in the browser. The event card
  also lists the event's parent and direct children: picking one lights the target
  node, closes the current card, flies there, and opens its card.

### Key decisions (ADR)

| # | Decision |
|---|---|
| [001](e_brain/docs/decisions/001-separate-rust-memory-service.md) | Separate Rust memory service |
| [002](e_brain/docs/decisions/002-event-storage-schema.md) | Event and vector storage schema |
| [003](e_brain/docs/decisions/003-best-effort-embeddings.md) | Best-effort embeddings |
| [004](e_brain/docs/decisions/004-kafka-schedule-events.md) | Receiving Schedule events from Kafka |
| [005](e_brain/docs/decisions/005-hybrid-memory-search.md) | Hybrid memory search |
| [006](e_brain/docs/decisions/006-schedule-sync-acknowledgements.md) | Acknowledging Schedule persistence in Kafka |
| [007](e_brain/docs/decisions/007-memory-event-graph-links.md) | Child-parent links between memory events |
| [008](e_brain/docs/decisions/008-web-ui-graph-timeline.md) | e_brain web UI: graph timeline |
| [009](e_brain/docs/decisions/009-memory-event-tags.md) | Event tags as memory categories |
| [010](e_brain/docs/decisions/010-whole-memory-graph-api.md) | Reading the whole memory graph |
| [011](e_brain/docs/decisions/011-timeline-depth-navigation.md) | Graph navigation along the time axis |
| [012](e_brain/docs/decisions/012-graph-glow-disks-project-palette.md) | Graph as space: glow disks and the project palette |
| [013](e_brain/docs/decisions/013-camera-rig-hollow-tube-layout.md) | Camera rig and hollow tube layout |
| [014](e_brain/docs/decisions/014-connectivity-group-layout.md) | Graph grouping by connectivity components |
| [015](e_brain/docs/decisions/015-event-focus-window.md) | Event focus: title label and two-phase window |
| [016](e_brain/docs/decisions/016-inertial-timeline-scroll.md) | Inertial scrolling and timeline pacing |
| [017](e_brain/docs/decisions/017-axis-derived-year-label.md) | Year label derived from the day-linear time axis |
| [018](e_brain/docs/decisions/018-flat-grouped-graph-mode.md) | Flat memory map with grouped regions |
| [019](e_brain/docs/decisions/019-attachments-shared-s3.md) | Event attachments in shared S3 |
| [020](e_brain/docs/decisions/020-overlay-camera-lock.md) | Overlays lock the 3D camera |
| [021](e_brain/docs/decisions/021-event-description-field.md) | User-authored event description |
| [022](e_brain/docs/decisions/022-hover-cascade-fill.md) | Hover cascade fill down descendant links |
| [023](e_brain/docs/decisions/023-window-size-modes.md) | Three window size modes for the event card and dialogs |
| [024](e_brain/docs/decisions/024-description-link-parser.md) | Link parser in the event description |
| [025](e_brain/docs/decisions/025-markdown-description-editor.md) | Markdown description editor with a visual mode |
| [026](e_brain/docs/decisions/026-search-ui-focus-flight.md) | Event search in the filter panel and camera flight |
| [027](e_brain/docs/decisions/027-search-prefix-lexical-first.md) | Prefix FTS and lexical-first ranking |
| [028](e_brain/docs/decisions/028-related-event-navigation.md) | Related event navigation from the event card |
| [029](e_brain/docs/decisions/029-browser-clip-extension-source.md) | Browser extension as a conscious capture source |
| [030](e_brain/docs/decisions/030-browser-clip-storage-contract.md) | Browser clip storage contract |

### Stack

| Layer | Technologies |
|---|---|
| HTTP | Rust 1.88+, Axum 0.8, Tokio |
| Data | SQLite + SQLx 0.9: runtime queries, embedded migrations |
| Local AI | fastembed-rs, `multilingual-e5-small` (384 `f32`) |
| Kafka | rdkafka, topics `schedule-events` and `schedule-sync` |
| Object storage | S3-compatible bucket shared with the planner |
| Errors and logs | thiserror, tracing |
| Frontend | React 19, TypeScript, Vite, TanStack Query (`web/`) |

### Structure

- Vertical slices in `src/features/{feature}.rs`: the handler, request/response types,
  and validation live in a single file.
- Shared code lives in `src/shared/`; no `handlers/`, `services/`, `repositories/`.
- `MemoryEvent` is the single source of truth; embeddings and FTS are derived data.
- The browser clip extension lives in `e_brain/extension/`; see
  [its README](e_brain/extension/README.md) and the
  [design](e_brain/docs/superpowers/specs/2026-12-08-browser-clip-extension-design.md).

### API

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/health` | service and DB status, storage, `kafka: connected \| error` |
| `GET` | `/search?q&limit` | hybrid search: FTS5 + cosine over embeddings |
| `POST` | `/similar` | semantic parent suggestions for a piece of text |
| `POST` | `/clips` | upsert a consciously clipped page, dedup by normalized URL |
| `GET` | `/clips?url&canonical_url` | stored clip for form prefill (404 if none) |
| `GET` | `/tags` | tags with event counts |
| `POST` | `/tags` | create a custom tag with a color |
| `POST` | `/events` | save an event manually and compute its embedding |
| `GET` | `/events/{id}` | full event card for the details panel |
| `PATCH` | `/events/{id}/tag` | change or clear an event's tag |
| `POST` | `/links/preview` | statically parse a page: metadata and file candidates |
| `GET` | `/links/file?url` | proxy a previewable candidate file through e_brain |
| `POST` | `/events/{id}/links/import` | import selected link files as attachments |
| `POST` | `/events/{id}/attachments` | create an attachment upload ticket |
| `POST` | `/events/{id}/attachments/{attachmentId}/confirm` | confirm the uploaded object |
| `GET` | `/events/{id}/attachments/{attachmentId}/url?disposition=inline\|attachment` | presigned URL |
| `DELETE` | `/events/{id}/attachments/{attachmentId}` | delete an e_brain-owned file |
| `POST` | `/events/{id}/children` | link existing events as children |
| `GET` | `/events/{id}/graph?depth` | nodes and edges around an event for the graph |
| `GET` | `/graph?from&to&limit` | the whole memory graph: nodes, edges, time range |

Schedule changes arrive through the `schedule-events` consumer: upsert by
`source + source_ref`, and deletions are not applied to historical entries. After
saving, the event is acknowledged in `schedule-sync`, and the planner entry receives
a synchronization mark. Events are linked with a child-parent relationship (a DAG,
no cycles): an edge is set by the `parentId` field on creation or by the
`/events/{id}/children` endpoint, and `GET /events/{id}/graph` returns a node's
surroundings for visualization.

Each event has at most one tag — a category with a color for the graph and the
legend. The `Task`, `Event`, and `Habit` presets are assigned to events coming from
Kafka based on `payload.schedule.kind` on first insert and are not overwritten on
updates; the user can pick a tag manually, create a custom one (`POST /tags`), and
change it on an existing event. `GET /graph` returns the whole graph with a `range`
from the database for the timeline, while the full event card is loaded on demand.

### Running

The first run downloads the model (about 465 MB) into `.fastembed_cache/` and creates
`memory.db`. Both paths are in `.gitignore`.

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

The service comes up at `http://127.0.0.1:8081`. If you run `cd web && npm run build`
first, Axum serves the built UI on the same address (the directory is overridden by
`WEB_DIST_DIR`); without a build the service runs in API-only mode.

### Tests and checks

```bash
cd e_brain
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

## life_scheduler — planner service

A task, habit, and calendar planner (.NET 10 Minimal API + React 19) with a local voice
assistant. It runs independently of e_brain; synchronization with memory goes over Kafka
and is described in [How the services connect](#how-the-services-connect). Running and
configuration — in [`life_scheduler/README.md`](life_scheduler/README.md).

_Proof of concept: weekly calendar, quick entry, habit streaks and heatmap._

![life_scheduler demo](docs/media/life-scheduler-demo.gif)

### Features

- **Calendar.** Week grid by hours and month grid. Clicking a slot creates an entry
  with the time already filled in; clicking a day creates an entry without time.
- **Three entry types.** Event (not checked off), task (a single completion mark),
  and habit (day-by-day marks, streaks, and misses).
- **Recurrences.** Daily and weekly entries; `Date` is the first occurrence, the rest
  are computed from it.
- **Habits.** Streaks, habit stacking, heat map, sparklines, and weekly charts;
  a dedicated progress page.
- **History.** A background service moves past entries to the archive; they remain
  in the calendar and are available in the history section with server-side filters.
- **Attachments.** Files attached to an entry: presigned upload directly to the
  shared S3 bucket (local disk in tests), preview for images, PDF, and DOCX; ready
  attachments are published in the Kafka snapshot for e_brain to mirror.
- **Voice assistant.** Local Whisper.net (STT) and Phi-4-mini ONNX (NLU):
  "mark the standup", "meeting with Anna tomorrow at 15:00", "call mom in an hour".
  Only safe actions are supported — deleting and modifying data by voice is
  not available.
- **Window sizes.** Entry details, create/edit, habit, and settings dialogs switch
  between three widths (480, 720, and 960 px) from a header button; the chosen step
  is shared and persisted.

### Stack

| Layer | Technologies |
|---|---|
| Backend | .NET 10, ASP.NET Core Minimal APIs, OpenAPI, ProblemDetails |
| Data | SQLite + EF Core 10, migrations |
| Frontend | React 19, TypeScript (strict, no `any`), Vite, TanStack Query |
| Local AI | Whisper.net (whisper.cpp) for STT; ONNX Runtime GenAI + Phi-4-mini for NLU |
| File storage | `IFileStorage`: shared S3 bucket (RustFS in dev) or local disk in tests |
| Tests | xUnit, Vitest, Playwright |

### Architecture

The backend is built on **Vertical Slice Architecture**: the unit of structure is
not a technical layer but a user scenario. Every feature lives in
`src/LifeScheduler.Api/Features/{Feature}/` and owns its endpoints, request/response
contracts, validation, and handler. Slices do not call each other; shared code goes
to `Shared/` only when it truly does not belong to a single feature.
See [`docs/architecture/vsa.md`](life_scheduler/docs/architecture/vsa.md) for details.

The frontend mirrors this structure: `src/Web/src/features/{feature}/` with `api.ts`,
`queries.ts`, and components; all server state flows through TanStack Query.

### Key decisions (ADR)

| # | Decision |
|---|---|
| [001](life_scheduler/docs/decisions/001-vertical-slices.md) | Vertical slices instead of Clean Architecture |
| [002](life_scheduler/docs/decisions/002-design-system-claude.md) | Design system based on claude.com references |
| [003](life_scheduler/docs/decisions/003-records-without-time.md) | Records without time |
| [004](life_scheduler/docs/decisions/004-calendar-component.md) | Custom calendar instead of a library |
| [005](life_scheduler/docs/decisions/005-theme-switching.md) | Theme switcher and smooth color transitions |
| [006](life_scheduler/docs/decisions/006-recurring-events.md) | Recurring entries |
| [007](life_scheduler/docs/decisions/007-attachments.md) | Attachments: SQLite + S3-compatible storage |
| [008](life_scheduler/docs/decisions/008-entry-history.md) | History of past entries |
| [009](life_scheduler/docs/decisions/009-attachment-preview.md) | Attachment preview on the frontend |
| [010](life_scheduler/docs/decisions/010-schedule-prefetch-batching.md) | Monthly batches and background calendar prefetch |
| [011](life_scheduler/docs/decisions/011-completion-tracking.md) | Entry types and completion marks |
| [012](life_scheduler/docs/decisions/012-history-in-calendar-and-search.md) | History in the calendar and history filters |
| [013](life_scheduler/docs/decisions/013-custom-date-time-select-fields.md) | Custom date, time, and select fields |
| [014](life_scheduler/docs/decisions/014-atomic-habits.md) | Atomic Habits: streaks, stacking, and progress |
| [015](life_scheduler/docs/decisions/015-voice-assistant-onnx.md) | Voice assistant NLU on ONNX Runtime GenAI |
| [016](life_scheduler/docs/decisions/016-voice-assistant-latency.md) | Prefix cache and prompt diet |
| [017](life_scheduler/docs/decisions/017-keyboard-shortcuts.md) | Keyboard shortcuts in the database |
| [018](life_scheduler/docs/decisions/018-calendar-kind-filter.md) | Calendar filter by entry type |
| [019](life_scheduler/docs/decisions/019-entry-icons.md) | Icons for events, tasks, and habits |
| [020](life_scheduler/docs/decisions/020-kafka-schedule-publishing.md) | Publishing Schedule changes to Kafka |
| [021](life_scheduler/docs/decisions/021-schedule-memory-sync-ack.md) | Marking an entry as synchronized with memory |
| [022](life_scheduler/docs/decisions/022-shared-s3-attachment-snapshots.md) | Shared S3 and attachment snapshots in Kafka |
| [023](life_scheduler/docs/decisions/023-three-step-modal-size.md) | Three-step modal window size |

### API

Main routes:

| Method | Route | Purpose |
|---|---|---|
| `POST` | `/api/schedules` | create an entry |
| `GET` | `/api/schedules?from&to` | entries in a range: active, archived, and habit marks |
| `GET` | `/api/schedules/{id}` | a single entry |
| `PUT` | `/api/schedules/{id}` | update an entry |
| `DELETE` | `/api/schedules/{id}` | delete an entry |
| `POST`/`DELETE` | `/api/schedules/{id}/completion` | mark / unmark completion |
| `GET` | `/api/schedules/history` | history with filters |
| `GET` | `/api/habits` | habits with statistics |
| `POST` | `/api/schedules/{id}/attachments` | request an attachment upload |
| `POST` | `/api/schedules/{id}/attachments/{attachmentId}/confirm` | confirm the upload |
| `GET` | `/api/schedules/{id}/attachments/{attachmentId}/download` | download an attachment |
| `DELETE` | `/api/schedules/{id}/attachments/{attachmentId}` | delete an attachment |
| `PUT`/`GET` | `/api/storage/uploads/{attachmentId}`, `/api/storage/download/{attachmentId}` | local storage in dev |
| `POST` | `/api/assistant/command` | voice command: JSON text or audio |

OpenAPI is available in development mode.

### Quick start

You need the .NET 10 SDK, Node.js 20+, and Windows 10/11 x64. The local AI models
(about 5.5 GB) are not included in the repository — download them following the
instructions in [`life_scheduler/README.md`](life_scheduler/README.md).

```bash
cd life_scheduler

dotnet tool restore
dotnet ef database update --project src/LifeScheduler.Api
scripts/dev.ps1
```

The API comes up at `http://localhost:5148`, the frontend at `http://localhost:5173`.
To work on the UI without the models: `scripts/dev.ps1 -NoLocalAi`.

### Tests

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

Tests do not load AI models: the test factory sets `LocalAi:Enabled=false`
and voice dependencies are replaced with fakes.

## Documentation

- [`e_brain/README.md`](e_brain/README.md) — purpose of the core service and ADR links.
- [`e_brain/CLAUDE.md`](e_brain/CLAUDE.md) — project conventions.
- [`e_brain/docs/decisions/`](e_brain/docs/decisions/) — e_brain ADRs.
- [`e_brain/docs/bugs/`](e_brain/docs/bugs/) — fixed-bug registry.
- [`life_scheduler/README.md`](life_scheduler/README.md) — running, models, settings,
  voice commands, troubleshooting.
- [`life_scheduler/CLAUDE.md`](life_scheduler/CLAUDE.md) — project conventions and
  definition of done.
- [`life_scheduler/docs/decisions/`](life_scheduler/docs/decisions/) — ADRs.
- [`life_scheduler/docs/bugs/`](life_scheduler/docs/bugs/) — fixed-bug registry.
- [`life_scheduler/docs/architecture/`](life_scheduler/docs/architecture/) — vertical slices,
  Atomic Habits concepts.
- [`life_scheduler/docs/design-refs/DESIGN.md`](life_scheduler/docs/design-refs/DESIGN.md) —
  design system: palette, typography, spacing.

## Privacy

Both services run locally. e_brain computes embeddings with fastembed and does not use
cloud APIs; life_scheduler does not call external LLM/STT services. Downloading models
from Hugging Face is a one-time setup step, not a runtime dependency.
