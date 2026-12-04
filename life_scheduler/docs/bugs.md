# Баги

Реестр найденных и исправленных багов. Новые записи — сверху, с уникальным номером.

**Статусы:** `открыт`, `исправлен`.

---

## 003 — Presigned URL вёл на https при HTTP-endpoint S3

**Дата:** 2026-12-04
**Статус:** исправлен

### Симптом

В dev с S3-совместимым хранилищем на `http://localhost:9000` браузер не мог загрузить
и скачать вложение: presigned URL начинался с `https://`, клиент падал на TLS
(`wrong version number`).

### Причина

AWSSDK.S3 v4 при заданном `ServiceURL` с `http://` всё равно подписывает presigned URL
как `https`; настройки `AmazonS3Config.UseHttp` для этого недостаточно. Схему задаёт
поле `GetPreSignedUrlRequest.Protocol`.

### Исправление

- В `S3FileStorage` для upload- и download-тикетов выставлен
  `Protocol = HTTP`, если `Storage:S3:ServiceUrl` начинается с `http://`.
- В `StorageServiceCollectionExtensions` дополнительно включён `UseHttp`.
- Проверено E2E: presigned PUT и GET идут на HTTP-endpoint, файл загружается
  и открывается в предпросмотре.

### Затронутые файлы

- `src/LifeScheduler.Api/Shared/Storage/S3FileStorage.cs`
- `src/LifeScheduler.Api/Shared/Storage/StorageServiceCollectionExtensions.cs`

### Тесты

- `AttachmentEndpointsTests` (локальный драйвер) — без изменений.
- Ручной E2E против S3-совместимого хранилища: upload → confirm → download.

---

## 002 — API падал после добавления иконок: в базе не было колонки Icon

**Дата:** 2026-11-29
**Статус:** исправлен

### Симптом

После фичи иконок сервер падал, `GET /api/schedules` возвращал ошибку.

### Причина

Была добавлена миграция `AddScheduleIcon`, но рабочая dev-база
(`src/LifeScheduler.Api/App_Data/life-scheduler.dev.db`) не обновлена: EF Core
не применяет миграции автоматически, а `scripts/dev.ps1` их тоже не запускает.
Запрос с `Icon` падал на SQLite с «no such column: Icon».

### Исправление

- Применена миграция: `dotnet ef database update --project src/LifeScheduler.Api`.
- Проверено: сервер стартует, `GET /api/schedules` → 200, в ответе есть `icon`.

### Затронутые файлы

- Изменений кода нет; применена миграция `20261129154926_AddScheduleIcon`.

### Тесты

- Ручной smoke-тест `GET /api/schedules` на dev-базе.

### Заметка

При получении новых миграций dev-базу нужно обновлять вручную. Если это повторяется,
стоит добавить `dotnet ef database update` в `scripts/dev.ps1`.

---

## 001 — Явный диапазон «с 10 до 12» подменялся на 09:00–10:00

**Дата:** 2026-11-29
**Статус:** исправлен

### Симптом

Команда «Создай привычку ходить утром в спортзал с 10 до 12» создавала привычку
на 09:00–10:00 вместо 10:00–12:00.

### Причина

Бэкенд не разбирал явный диапазон времени сам и полагался на локальную модель.
Далее `ApplyTimeOfDay` безусловно перезаписывал время грубой фразой времени суток
(«утром» → 09:00), после чего `TryCompleteTimeRange` добавлял к началу +1 час —
отсюда 09:00–10:00. Дополнительно локальная модель могла сама ошибиться и вернуть
09:00, зацепившись за «утром».

### Исправление

- Добавлен детерминированный разбор явного диапазона в `RelativeTime.TryResolveRange`
  («с 10 до 12», «с 10:00 до 12:30», «с 9 до 18 часов», «10:00-12:00»).
- В `ProcessCommand` явный диапазон стал приоритетнее и модели, и фразы времени суток;
  при его наличии «утром»/«вечером» игнорируются.
- В `ApplyTimeOfDay` добавлена защита: явная пара начало+конец не перетирается
  грубой фразой.
- Логика применена и к `create_habit`, и к `create_schedule`.

### Затронутые файлы

- `src/LifeScheduler.Api/Features/VoiceAssistant/RelativeTime.cs`
- `src/LifeScheduler.Api/Features/VoiceAssistant/ProcessCommand.cs`
- `tests/LifeScheduler.Tests/Features/VoiceAssistant/RelativeTimeTests.cs`
- `tests/LifeScheduler.Tests/Features/VoiceAssistant/VoiceAssistantEndpointsTests.cs`

### Тесты

- `TryResolveRange_ExplicitRanges`, `TryResolveRange_WithoutRange_ReturnsFalse`
- `Command_ExplicitRange_OverridesModelAndTimeOfDayPhrase`

### Ограничение

Словесные числа в диапазоне («с десяти до двенадцати») пока не разбираются — только
цифры. При необходимости добавить разбор числительных.
