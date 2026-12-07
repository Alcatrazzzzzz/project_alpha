# 002 — API падал после добавления иконок: в базе не было колонки Icon

**Дата:** 2026-11-29
**Статус:** исправлен

## Симптом

После фичи иконок сервер падал, `GET /api/schedules` возвращал ошибку.

## Причина

Была добавлена миграция `AddScheduleIcon`, но рабочая dev-база
(`src/LifeScheduler.Api/App_Data/life-scheduler.dev.db`) не обновлена: EF Core
не применяет миграции автоматически, а `scripts/dev.ps1` их тоже не запускает.
Запрос с `Icon` падал на SQLite с «no such column: Icon».

## Исправление

- Применена миграция: `dotnet ef database update --project src/LifeScheduler.Api`.
- Проверено: сервер стартует, `GET /api/schedules` → 200, в ответе есть `icon`.

## Затронутые файлы

- Изменений кода нет; применена миграция `20261129154926_AddScheduleIcon`.

## Проверка

- Ручной smoke-тест `GET /api/schedules` на dev-базе.

## Заметки

При получении новых миграций dev-базу нужно обновлять вручную. Если это повторяется,
стоит добавить `dotnet ef database update` в `scripts/dev.ps1`.
