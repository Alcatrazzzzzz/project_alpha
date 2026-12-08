# Napkin Runbook

## Curation Rules
- Re-prioritize on every read.
- Keep recurring, high-value notes only.
- Max 10 items per category.
- Each item includes date + "Do instead".

## Execution & Validation (Highest Priority)
1. **[2026-12-08] Nested `.claude/` settings are not read by Claude Code**
   Do instead: launch Claude from the project folder (`life_scheduler/` or `e_brain/`) when its hooks matter; root settings only hold shared stuff.
2. **[2026-12-08] Tests/docs must match the project owning the code**
   Do instead: read the project's own `CLAUDE.md` (`life_scheduler/`, `e_brain/`) before touching its sources; never mix code between project folders.
3. **[2026-12-08] Non-trivial visual/feature work needs a plan first**
   Do instead: enter plan mode, ask clarifying questions, get approval before writing code; discuss visual changes before implementing.
4. **[2026-12-08] Clean up servers you start**
   Do instead: stop dev/API/test servers (and child processes) and verify ports are free with `netstat` before finishing.

## Shell & Command Reliability
1. **[2026-12-08] `dotnet` must be called by full path in bash**
   Do instead: use `"/c/Program Files/dotnet/dotnet.exe" build --no-restore`; avoid `export PATH=...` which triggers permission prompts.
2. **[2026-12-08] Windows lacks ImageMagick; only PNG images display inline**
   Do instead: show screenshots via `mcp__inline-images__show_image` with a relative PNG path; store temp images outside `docs/sessions/`.

## Domain Behavior Guardrails
1. **[2026-12-08] Session logs stay sanitized and text-only**
   Do instead: write logs only to `docs/sessions/`; strip absolute paths, usernames, temp dirs; never place images there.
2. **[2026-12-08] No `any` in TypeScript**
   Do instead: use `unknown` + narrowing; validate only at boundaries (API requests, external data).
3. **[2026-12-08] Bugs get their own doc**
   Do instead: when fixing a bug, record it in the project's `docs/bugs/` (one file per bug, `/bug-doc`).
4. **[2026-12-08] ADR and README must move together**
   Do instead: after completing an ADR, update the project README to match; write ADRs only for architecture/product decisions.

## User Directives
1. **[2026-12-08] Relative paths only in project files**
   Do instead: write paths relative to the project root; never machine-specific absolute paths.
2. **[2026-12-08] Animation requests go through `/animate`**
   Do instead: invoke the `animate` skill for any motion/animation change before editing.
3. **[2026-12-08] Use LSP tools for C# navigation**
   Do instead: prefer `goToDefinition` / `findReferences` / `workspaceSymbol` over Grep/Glob; reserve text search for comments/configs.
4. **[2026-12-08] Browser automation via `playwright-cli`**
   Do instead: start with `snapshot` to get refs, use `fill`/`click`, name screenshots descriptively, and `close` the browser when done.
