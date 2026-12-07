# LifeScheduler

Личный планировщик задач и привычек: .NET 10 Minimal API + React 19. Всё работает
локально, включая голосового помощника: распознавание речи и разбор команд выполняются
в процессе приложения, без облачных API, Ollama и внешних серверов.

- STT: Whisper.net (whisper.cpp), модель `ggml-small-q8_0.bin`.
- NLU: ONNX Runtime GenAI + Phi-4-mini, JSON-schema constrained decoding.
  LLamaSharp/GGUF не используется.

## Требования

- .NET 10 SDK
- Node.js 20+ и npm
- Windows 10/11 x64 (голосовой ввод использует Windows Media Foundation для webm/opus)
- 16 ГБ RAM рекомендуется; 8 ГБ может не хватить для обеих моделей
- ~5.5 ГБ на диске под модели (Whisper ~260 МБ + ONNX ~4.6 ГБ)
- Микрофон и браузер Chromium/Firefox для голосового ввода

## Модели

Модели не хранятся в репозитории. Положите их в `src/LifeScheduler.Api/models/`.

```bash
mkdir -p src/LifeScheduler.Api/models

# Whisper small (int8), ~260 МБ
curl -L -o src/LifeScheduler.Api/models/ggml-small-q8_0.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q8_0.bin

# Phi-4-mini ONNX (CPU int4), ~4.6 ГБ
base=https://huggingface.co/microsoft/Phi-4-mini-instruct-onnx/resolve/main/cpu_and_mobile/cpu-int4-rtn-block-32-acc-level-4
mkdir -p src/LifeScheduler.Api/models/phi-4-mini-onnx-cpu-int4
for f in model.onnx model.onnx.data tokenizer.json tokenizer_config.json \
         vocab.json merges.txt added_tokens.json special_tokens_map.json \
         config.json genai_config.json; do
  curl -L --fail -o "src/LifeScheduler.Api/models/phi-4-mini-onnx-cpu-int4/$f" "$base/$f"
done
```

Важно: **путь к ONNX-модели должен быть ASCII**. Guidance-токенизатор ONNX Runtime GenAI
не открывает пути с кириллицей. Держите репозиторий (и модель) в каталоге, путь к которому
не содержит не-ASCII символов; не переносите модель в папку с русскими буквами.

Если качество распознавания на ваших командах окажется недостаточным, верните более
крупную модель (`ggml-medium.bin` ~1.5 ГБ), поменяв `LocalAi:WhisperModelPath`.

## Запуск

Из папки `life_scheduler/`:

```bash
dotnet ef database update --project src/LifeScheduler.Api
scripts/dev.ps1
```

`scripts/dev.ps1` поднимает API на `http://localhost:5148`, фронтенд на
`http://localhost:5173` и открывает браузер. Вручную:

```bash
dotnet run --project src/LifeScheduler.Api --launch-profile http
cd src/Web && npm install && npm run dev
```

При первом старте API загружает Whisper и ONNX-модель в память (10–30 с). Это ожидаемо:
модели создаются как singleton и больше не перезагружаются. Если моделей нет, приложение
завершится с понятной ошибкой — это сделано специально.

## Kafka

API публикует изменения Schedule в топик `schedule-events` через Confluent.Kafka:
`created`, `updated`, `completed`, `uncompleted`, `deleted`. Фоновый consumer читает
подтверждения e_brain из `schedule-sync` и проставляет записи отметку
`memorySyncedAt`, по которой в календаре и карточках привычек показывается иконка
«Сохранено в памяти». Топики создаются корневым `compose.yaml` (`docker compose up -d`).

Публикация best-effort: если Kafka недоступна, запрос всё равно завершается успешно,
в лог пишется warning, событие теряется. Публикация ограничена
`Kafka:PublishTimeoutMs`. Решение —
[ADR 020](docs/decisions/020-kafka-schedule-publishing.md). Обратный поток ack и
отметка синхронизации записи — [ADR 021](docs/decisions/021-schedule-memory-sync-ack.md).

| Ключ `appsettings.json` | По умолчанию | Назначение |
|---|---|---|
| `Kafka:Enabled` | `true` | `false` — не публиковать и не читать подтверждения (тесты, работа без Kafka) |
| `Kafka:BootstrapServers` | `localhost:9092` | адрес брокера |
| `Kafka:Topic` | `schedule-events` | топик событий |
| `Kafka:SyncTopic` | `schedule-sync` | топик подтверждений e_brain |
| `Kafka:SyncConsumerGroup` | `life_scheduler.schedule-sync` | группа consumer'а подтверждений |

## Вложения

Файлы записей хранятся в S3-совместимом хранилище, метаданные — в SQLite.
В dev `appsettings.Development.json` указывает на RustFS (S3-совместимый сервер)
из корневого `compose.yaml` (бакет `life-data`, endpoint `http://localhost:9000`);
креды читаются из `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`, `scripts/dev.ps1`
подставляет `minioadmin` и сам запускает `docker compose up -d`, если порт `9000`
ещё не слушается. Тесты принудительно используют локальный диск и S3 не требуют.

Готовые вложения попадают в снимок `schedule-events`, и e_brain зеркалит их в своей БД.
Файлы, загруженные в e_brain, лежат в том же бакете с префиксом `memory/...` и
планировщику не видны. Решение — [ADR 022](docs/decisions/022-shared-s3-attachment-snapshots.md).
| `Kafka:PublishTimeoutMs` | `3000` | таймаут одной публикации |

## Календарь

Основной экран — неделя или месяц с записями трёх типов: события, задачи и привычки.
Переключатель видов («Неделя», «Месяц», «История») и кнопка «Новая запись» — в шапке
календаря. Под ней — фильтр по типу: кнопки «События / Задачи / Привычки» можно
включать и выключать по отдельности, чтобы разделить типы на сетке. По умолчанию
показаны все; кнопка «Показать все» возвращает полный набор. Если скрыть все типы,
календарь покажет подсказку вместо пустой сетки. Выбор фильтра действует на текущую
сессию и не сохраняется между перезагрузками. История записей имеет собственные
фильтры (тип, итог, даты, вложения) в отдельной панели.

У каждой записи и привычки может быть иконка. Она выбирается в форме создания или
редактирования из набора lucide; если не выбирать (например, при голосовом вводе),
показывается иконка по типу: у события — календарь, у задачи — галочка, у привычки —
звёздочки. Иконка видна в чипах недели и месяца, в истории, в карточках привычек и в
заголовке диалога записи.

Диалоги записи, привычки и настроек переключаются между тремя ширинами — 480, 720 и
960 px — иконкой в шапке рядом с крестиком. Выбранный размер общий для всех окон и
сохраняется в браузере; на экранах уже 512 px кнопка скрыта, потому что ступени
совпадают. Решение — [ADR 023](docs/decisions/023-three-step-modal-size.md).

## Голосовой помощник

Кнопка микрофона находится в правом нижнем углу на всех страницах. Сценарии:

- «Отметь планёрку» — отметить привычку за сегодня.
- «Я сделал зарядку вчера» — отметить за указанный день.
- «Какие у меня привычки на сегодня» — показать список.
- «Создай привычку читать каждый день» — создать привычку.
- «Встреча с Аней завтра в 15:00» — создать событие в календаре.
- «Позвонить маме через час» — относительное время считается от текущего.
- «Встреча до обеда» — событие 12:00–13:00. Если названа одна граница времени,
  вторая берётся из длительности по умолчанию в 1 час.

Поддерживаются только безопасные действия; удаление и изменение данных голосом
недоступны. Модель получает JSON-схему ответа и не может вернуть невалидный JSON.

### Шорткат с клавиатуры или мыши

Шорткат настраивается в диалоге «Настройки» (иконка шестерёнки рядом с переключателем
темы). По умолчанию — `Ctrl+Shift+Space`. Комбинация клавиш обязана содержать хотя бы
один модификатор (`Ctrl`, `Alt`, `Shift`, `Meta`). Вместо клавиш можно назначить кнопку
мыши — среднюю, правую или боковую (назад/вперёд); для них модификатор не обязателен.
Пока кнопка мыши назначена шорткатом, приложение подавляет её системное действие:
автоскролл, контекстное меню и навигацию браузера назад/вперёд. Режимы:

- **Обычное нажатие** — нажатие начинает запись, повторное нажатие останавливает.
- **Удержание** — запись начинается, только если держать клавишу или кнопку дольше
  задержки (0–2000 мс); отпускание останавливает запись.

Боковые кнопки мыши браузеры отдают странице начиная с Chrome 67 и Firefox 162;
в более старых версиях Firefox они не сработают.

Настройки хранятся в таблице `AppSettings` в SQLite и читаются/пишутся через
`GET`/`PUT /api/settings/voice-shortcut`. Шорткат не срабатывает, когда фокус в поле
ввода или открыт диалог.

Проверка без микрофона:

```bash
curl -s -X POST http://localhost:5148/api/assistant/command \
  -H "Content-Type: application/json" \
  -d '{"text":"отметь планёрку"}'
```

Проверка аудио (webm/opus или wav):

```bash
curl -s -X POST http://localhost:5148/api/assistant/command \
  -F "audio=@sample.webm;type=audio/webm"
```

Ожидаемое время ответа на типичном 8-ядерном CPU: 10–30 с, первый запрос после старта
может быть дольше. В прототипе ONNX-модель с JSON-schema guidance отвечала за ~13 с
вместе с загрузкой.

## Настройки

Секция `LocalAi` в `src/LifeScheduler.Api/appsettings.json`:

| Ключ | По умолчанию | Назначение |
|---|---|---|
| `Enabled` | `true` | `false` — не грузить модели (помощник вернёт 503) |
| `WhisperModelPath` | `models/ggml-small-q8_0.bin` | путь к ggml-модели Whisper |
| `OnnxModelPath` | `models/phi-4-mini-onnx-cpu-int4` | папка ONNX-модели |
| `WhisperLanguage` | `ru` | язык распознавания |
| `WhisperThreads` | `0` | `0` = число логических ядер |
| `OnnxMaxLength` | `4096` | максимальная длина последовательности ONNX |
| `MaxAudioBytes` | `10485760` | лимит загружаемого аудио (10 МБ) |

Пути относительны папки проекта API. Можно указывать абсолютные пути, но они должны
быть ASCII (см. выше).

## Документация

Архитектурные решения и компромиссы — в [`docs/decisions/`](docs/decisions/) (ADR-lite:
контекст, решение, альтернативы, последствия). Например,
[019 — иконки записей](docs/decisions/019-entry-icons.md),
[020 — публикация изменений в Kafka](docs/decisions/020-kafka-schedule-publishing.md),
[021 — отметка синхронизации с памятью](docs/decisions/021-schedule-memory-sync-ack.md),
[022 — общий S3 и вложения в Kafka-снимке](docs/decisions/022-shared-s3-attachment-snapshots.md),
[023 — три режима размера модальных окон](docs/decisions/023-three-step-modal-size.md).
Реестр найденных и исправленных багов — в [`docs/bugs/`](docs/bugs/README.md).

## Тесты

```bash
dotnet build --no-restore
dotnet test --filter "FullyQualifiedName~Features.VoiceAssistant"
dotnet format --verify-no-changes

cd src/Web
npm run typecheck
npm run build
npm run test -- --run
```

Тесты не загружают модели: `LocalAi:Enabled=false` в тестовой фабрике, а голосовые
зависимости подменяются фейками.

Интеграционный тест с живой моделью (медленный, ~5 ГБ RAM):

```bash
RUN_LOCAL_AI_TESTS=1 dotnet test --filter "Category=LocalAi"
```

Другую папку ONNX-модели можно проверить без изменения `appsettings.json`:

```bash
RUN_LOCAL_AI_TESTS=1 LOCALAI_ONNX_PATH="models/phi-4-mini-onnx-cpu-int4" \
  dotnet test --filter "Category=LocalAi"
```

## Troubleshooting

- **«ONNX-модель не найдена»** — проверьте `LocalAi:OnnxModelPath` и наличие
  `genai_config.json`, `model.onnx` и `model.onnx.data` в папке модели.
- **Ошибка guidance-токенизатора / «Unable to open guidance tokenizer data»** — путь к
  ONNX-модели содержит не-ASCII символы (кириллицу). Перенесите модель/repo в ASCII-путь.
- **422 «Не удалось декодировать аудио»** — Windows Media Foundation не смог открыть
  webm/opus. Установите «Web Media Extensions» из Microsoft Store или используйте WAV.
  На Windows N также нужен Media Feature Pack.
- **Мало RAM / всё тормозит** — возьмите ещё меньшую ggml-модель Whisper (например,
  `ggml-base-q8_0.bin`); для NLU используйте более компактную ONNX-модель (если она
  совместима с ONNX Runtime GenAI).
- **`dotnet watch` долго перезапускается** — на каждое изменение C# модели грузятся
  заново. Для работы над не-AI кодом поставьте `"Enabled": false` или запустите
  `scripts/dev.ps1 -NoLocalAi`.
- **E2E без моделей** — `playwright.config.ts` запускает API с
  `LocalAi__Enabled=false`.

## Приватность

Во время работы приложение не обращается к внешним LLM/STT-сервисам. Скачивание моделей
с Hugging Face — разовая настройка, а не рантайм-зависимость. В коде нет обращений к
`api.anthropic.com`, `api.openai.com`, `speech.yandex.net`, Ollama и т.п.
