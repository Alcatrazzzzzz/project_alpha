# LifeScheduler

**English** | [Русский](README.ru.md)

Personal planner for tasks, habits, and the calendar. Everything runs locally,
including the voice assistant: speech recognition and command parsing happen
inside the application — no cloud APIs, Ollama, or external servers.

The `project_alpha` repository is multi-project. The sections below cover
[`life_scheduler/`](life_scheduler/) first, then [`e_brain/`](e_brain/).

- [`life_scheduler/`](life_scheduler/) — task tracker: .NET API + React, local
  voice assistant. Running and configuration — in [`life_scheduler/README.md`](life_scheduler/README.md).
- [`e_brain/`](e_brain/) — local memory service for LifeScheduler: Rust,
  Axum + SQLx + SQLite + fastembed. Purpose and ADRs — in [`e_brain/README.md`](e_brain/README.md).

## Features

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
- **Attachments.** Files attached to an entry: presigned upload directly to storage
  (S3 or local disk in dev), preview for images, PDF, and DOCX.
- **Voice assistant.** Local Whisper.net (STT) and Phi-4-mini ONNX (NLU):
  "mark the standup", "meeting with Anna tomorrow at 15:00", "call mom in an hour".
  Only safe actions are supported — deleting and modifying data by voice is
  not available.

## Stack

| Layer | Technologies |
|---|---|
| Backend | .NET 10, ASP.NET Core Minimal APIs, OpenAPI, ProblemDetails |
| Data | SQLite + EF Core 10, migrations |
| Frontend | React 19, TypeScript (strict, no `any`), Vite, TanStack Query |
| Local AI | Whisper.net (whisper.cpp) for STT; ONNX Runtime GenAI + Phi-4-mini for NLU |
| File storage | `IFileStorage`: local disk (`App_Data/attachments`) or S3 |
| Tests | xUnit, Vitest, Playwright |

## Architecture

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

## Repository structure

```text
project_alpha/
├── life_scheduler/
│   ├── src/LifeScheduler.Api/   # .NET API: Features/, Shared/
│   ├── src/Web/                 # React frontend
│   ├── tests/                   # xUnit tests
│   ├── scripts/                 # dev.ps1 / dev.sh
│   └── docs/                    # ADRs, architecture, design references
├── e_brain/
│   ├── src/                     # Rust: features/, shared/, kafka/
│   ├── migrations/              # SQLx migrations
│   ├── web/                     # React frontend: graph, timeline, panels
│   └── docs/                    # ADRs
├── compose.yaml                 # Kafka (KRaft) + creation of the schedule.events and schedule.sync topics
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

## life_scheduler API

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

## life_scheduler quick start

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

## life_scheduler tests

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

## e_brain

A local memory service for LifeScheduler: it stores `MemoryEvent` (raw life events),
computes embeddings locally, and serves hybrid search. It is a separate process,
not part of the .NET API: .NET publishes changes to Kafka and there is no direct
access to `memory.db`. Memory visualization is a separate `web/` frontend (React 19
+ TypeScript; a dark cosmic graph tunnel along the time axis with connectivity-based
node grouping, a year label read directly from the axis, range and tag filters,
a two-phase event window, and event creation). The second mode is a flat map grouped
by year or tag: organic regions with large curves, pan and zoom, shared filters, and
an event card.

### Key decisions (ADR)

| # | Decision |
|---|---|
| [008](e_brain/docs/decisions/008-web-ui-graph-timeline.md) | Web UI: graph timeline |
| [011](e_brain/docs/decisions/011-timeline-depth-navigation.md) | Graph navigation along the time axis |
| [012](e_brain/docs/decisions/012-graph-glow-disks-project-palette.md) | Graph as space: glow disks and the project palette |
| [013](e_brain/docs/decisions/013-camera-rig-hollow-tube-layout.md) | Camera rig and hollow tube layout |
| [014](e_brain/docs/decisions/014-connectivity-group-layout.md) | Graph grouping by connectivity components |
| [015](e_brain/docs/decisions/015-event-focus-window.md) | Event focus: title label and two-phase window |
| [016](e_brain/docs/decisions/016-inertial-timeline-scroll.md) | Inertial scrolling and timeline pacing |
| [017](e_brain/docs/decisions/017-axis-derived-year-label.md) | Year label derived from the day-linear time axis |
| [018](e_brain/docs/decisions/018-flat-grouped-graph-mode.md) | Flat memory map with grouped regions |

### Stack

| Layer | Technologies |
|---|---|
| HTTP | Rust 1.88+, Axum 0.8, Tokio |
| Data | SQLite + SQLx 0.9: runtime queries, embedded migrations |
| Local AI | fastembed-rs, `multilingual-e5-small` (384 `f32`) |
| Kafka | rdkafka, topics `schedule.events` and `schedule.sync` |
| Errors and logs | thiserror, tracing |
| Frontend | React 19, TypeScript, Vite, TanStack Query (`web/`) |

### Structure

- Vertical slices in `src/features/{feature}.rs`: the handler, request/response types,
  and validation live in a single file.
- Shared code lives in `src/shared/`; no `handlers/`, `services/`, `repositories/`.
- `MemoryEvent` is the single source of truth; embeddings and FTS are derived data.

### API

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/health` | service and DB status, `kafka: connected \| error` |
| `GET` | `/search?q&limit` | hybrid search: FTS5 + cosine over embeddings |
| `GET` | `/tags` | tags with event counts |
| `POST` | `/tags` | create a custom tag with a color |
| `POST` | `/events` | save an event manually and compute its embedding |
| `GET` | `/events/{id}` | full event card for the details panel |
| `PATCH` | `/events/{id}/tag` | change or clear an event's tag |
| `POST` | `/events/{id}/children` | link existing events as children |
| `GET` | `/events/{id}/graph?depth` | nodes and edges around an event for the graph |
| `GET` | `/graph?from&to&limit` | the whole memory graph: nodes, edges, time range |

Schedule changes arrive through the `schedule.events` consumer: upsert by
`source + source_ref`, and deletions are not applied to historical entries. After
saving, the event is acknowledged in `schedule.sync`, and the planner entry receives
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
KAFKA_TOPIC=schedule.events \
KAFKA_SYNC_TOPIC=schedule.sync \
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

## Documentation

- [`life_scheduler/README.md`](life_scheduler/README.md) — running, models, settings,
  voice commands, troubleshooting.
- [`life_scheduler/CLAUDE.md`](life_scheduler/CLAUDE.md) — project conventions and
  definition of done.
- [`life_scheduler/docs/decisions/`](life_scheduler/docs/decisions/) — ADRs.
- [`life_scheduler/docs/architecture/`](life_scheduler/docs/architecture/) — vertical slices,
  Atomic Habits concepts.
- [`life_scheduler/docs/design-refs/DESIGN.md`](life_scheduler/docs/design-refs/DESIGN.md) —
  design system: palette, typography, spacing.
- [`e_brain/README.md`](e_brain/README.md) — service purpose and ADR links.
- [`e_brain/CLAUDE.md`](e_brain/CLAUDE.md) — project conventions.
- [`e_brain/docs/decisions/`](e_brain/docs/decisions/) — e_brain ADRs.

## Privacy

Both projects run locally. life_scheduler does not call external LLM/STT services,
and e_brain computes embeddings with fastembed without using cloud APIs. Downloading
models from Hugging Face is a one-time setup step, not a runtime dependency.
