# CLAUDE.md

Мультипроектный репозиторий. Здесь — только правила, общие для всех проектов.
Правила конкретного проекта читай в его папке перед работой с ним.

Приоритет читаемости над хитроумностью. Спрашивай перед архитектурными изменениями.

## Проекты

- `life_scheduler/` — трекер задач (.NET API + React). Инструкции: `life_scheduler/CLAUDE.md`.
- `e_brain/` — локальный сервис памяти для LifeScheduler (Rust: Axum + SQLx + SQLite + fastembed).
  Инструкции: `e_brain/CLAUDE.md`.

Каждый проект самодостаточен: свои исходники, тесты, документация и скрипты.
Структура зависит от стека: у `life_scheduler/` — solution и `src/`, у `e_brain/` — Cargo-crate
с `src/` и `migrations/`.
Не клади код одного проекта в папку другого; общий код между проектами не шарим без явной просьбы.

## Память проекта

- `docs/sessions/` — общие для репозитория логи сессий, пишутся автоматически Stop-хуком.
  При старте новой сессии прочитай последний лог, если я попрошу «вспомнить контекст».
- Auto memory (`~/.claude/projects/.../memory/`) — курируется мной через `/memory`;
  не полагайся на неё как на источник архитектурных правил.
- Документация конкретного проекта (ADR, design-refs, заметки по API, реестр багов) живёт в `docs/` его папки.
  Исправленные баги пишутся отдельными файлами в `docs/bugs/` проекта; скилл — `/bug-doc`.

## Хуки

Настройки проектов живут в `.claude/` их папок: `life_scheduler/.claude/settings.json`
после правок собирает бэкенд и проверяет типы фронтенда, `e_brain/.claude/settings.json`
запускает `cargo clippy`. Claude Code **не читает настройки из вложенных `.claude/`**,
поэтому для работы с проектом запускай Claude из его папки (`life_scheduler/` или `e_brain/`).

В корневом `.claude/settings.json` остаются только общие вещи (LSP, плагин, playwright-права)
и Stop-хук логирования сессий, который пишет в общий `docs/sessions/`.

## Браузерная автоматизация

- Используй `playwright-cli` для E2E-проверок, скриншотов и взаимодействия с UI.
- Всегда начинай со `snapshot`, чтобы получить ref'ы элементов. Не угадывай ref'ы.
- Для полей ввода используй `fill`, для кнопок — `click`.
- Сохраняй скриншоты с описательными именами: `screenshot --filename=schedule-created.png`.
- После завершения работы закрывай браузер: `playwright-cli close`.

## Изображения

Чтобы показать мне скриншот или картинку, используй инструмент `mcp__inline-images__show_image`
с относительным путём к файлу. Показывай PNG (другие форматы требуют ImageMagick, которого нет на Windows).
Не предлагай открыть файл вручную — вызывай инструмент.
Если терминал не рисует графику, под вызовом будет кнопка `Open image` для открытия в системном просмотрщике.
Не сохраняй картинки в `docs/sessions/` — эта папка только для текстовых логов; используй временный каталог.

## Code Intelligence

Для навигации по C#-коду предпочитай LSP-инструменты вместо Grep/Glob:
- `goToDefinition` / `findReferences` для поиска использований и определений.
- `workspaceSymbol` для поиска символов по всему проекту.
- `hover` для получения информации о типе без чтения файла.

Используй Grep/Glob только для поиска по тексту (комментарии, строки, конфиги).
После редактирования кода проверяй диагностику LSP, чтобы сразу видеть ошибки типов.

## Bash: запуск .NET-команд

- Для запуска `dotnet` и других CLI-инструментов **всегда используй полный путь** к исполняемому файлу, а не `export PATH=...`.
- **Правильно:** `& "C:\Program Files\dotnet\dotnet.exe" build --no-restore` (PowerShell) или `"/c/Program Files/dotnet/dotnet.exe" build --no-restore` (bash).
- **Неправильно:** `export PATH="$HOME/.dotnet:$PATH"; dotnet build ...`
- **Почему:** команды с `export` и `$()` в путях Claude Code считает «слишком сложными для автоматического анализа» и запрашивает подтверждение. Это ломает автономную работу.

## Соглашения репозитория

- Никакого `any` в TypeScript (во всех проектах). Предпочитай `unknown` + narrowing.
- Валидация — на границе (запросы API, внешние данные); внутренний код и гарантии фреймворка не перепроверяем.
- `dotnet` установлен в `C:\Program Files\dotnet` (SDK 10.0.404) — см. правило выше.
- Roslyn MCP поставляет плагин dotnet-claude-kit; отдельный `.mcp.json` в проекте не нужен.

<!-- claude-reflect: learned rules (saved from the band; edit freely) -->
## Learned rules
- Store session data files only in docs/sessions, never in the web folder or repo root.
- Never save images/screenshots in docs/sessions or other session-documentation folders — keep them text-only.
- Always use relative paths instead of absolute paths in this project.
- Always sanitize session logs in docs/sessions: strip absolute paths, usernames, temp dirs and other private/machine-specific info.
- After completing an ADR, also update the README accordingly.
- Always clean up ports: stop any dev/API/test servers you started (including child processes) and verify with `netstat` that the ports are free before finishing.
- When fixing a bug, record it in the project's `docs/bugs/` (one file per bug; `/bug-doc` does this).
- When the user requests animation changes, follow the /animate skill.
- Confirm the plan with me before making changes when the task's intent is ambiguous or a previous implementation may have been lost.
- Before implementing non-trivial visual changes, discuss the approach with the user and ask clarifying questions first.
<!-- end claude-reflect -->
