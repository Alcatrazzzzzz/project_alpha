# 003 — Presigned URL вёл на https при HTTP-endpoint S3

**Дата:** 2026-12-04
**Статус:** исправлен

## Симптом

В dev с S3-совместимым хранилищем на `http://localhost:9000` браузер не мог загрузить
и скачать вложение: presigned URL начинался с `https://`, клиент падал на TLS
(`wrong version number`).

## Причина

AWSSDK.S3 v4 при заданном `ServiceURL` с `http://` всё равно подписывает presigned URL
как `https`; настройки `AmazonS3Config.UseHttp` для этого недостаточно. Схему задаёт
поле `GetPreSignedUrlRequest.Protocol`.

## Исправление

- В `S3FileStorage` для upload- и download-тикетов выставлен
  `Protocol = HTTP`, если `Storage:S3:ServiceUrl` начинается с `http://`.
- В `StorageServiceCollectionExtensions` дополнительно включён `UseHttp`.
- Проверено E2E: presigned PUT и GET идут на HTTP-endpoint, файл загружается
  и открывается в предпросмотре.

## Затронутые файлы

- `src/LifeScheduler.Api/Shared/Storage/S3FileStorage.cs`
- `src/LifeScheduler.Api/Shared/Storage/StorageServiceCollectionExtensions.cs`

## Проверка

- `AttachmentEndpointsTests` (локальный драйвер) — без изменений.
- Ручной E2E против S3-совместимого хранилища: upload → confirm → download.

## Заметки

Нет.
