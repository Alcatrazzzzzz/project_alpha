# Баги

Реестр найденных и исправленных багов. Новые записи — сверху, с уникальным номером.

**Статусы:** `открыт`, `исправлен`.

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
