# 002 — Поиск по префиксу не находил слово целиком

**Дата:** 2026-12-07
**Статус:** исправлен

## Симптом

В поиске e_brain запрос `univers` показывал десятки посторонних событий
(`Wrote for a magazine`, `Signed with a publisher`, `TEST`), но не показывал
`Started university` и `Finished university`. Ожидалось, что начало слова найдёт
событие с полным словом.

## Причина

`fts_query` оборачивал каждый токен в кавычки как точный термин: `"univers"`.
FTS5-токенизатор `unicode61` не делает стемминг и не считает `univers` префиксом
`university`, поэтому лексический этап возвращал пустой список. Тогда всю выдачу
заполняли 50 семантических кандидатов без порога косинуса — слабо связанные
события оказывались в списке, а точное событие могло не попасть даже в топ-50.

## Исправление

- Токены превращаются в FTS5-префиксы: `"univers"*`, `"started"*`.
  Краевая пунктуация отбрасывается, кавычки экранируются.
- Добавлен `fuse_hybrid`: если лексические совпадения есть, в финальный список
  попадают только они, а семантика лишь переранжирует. Если лексика пуста,
  семантическая выдача остаётся фолбэком.

## Затронутые файлы

- `src/features/search_memory.rs` — `fts_query`, `fuse_hybrid`, вызов в handler.
- `e_brain/README.md`, `docs/decisions/027-search-prefix-lexical-first.md` — контракт и решение.

## Проверка

- `fts_query_quotes_prefixes_and_strips_operators`.
- `lexical_candidates_match_word_prefixes` — `univers` находит `Started university`.
- `lexical_matches_suppress_semantic_only_hits` и
  `semantic_hits_are_used_when_nothing_matches_by_words`.
- `cargo test`, `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check`.
- Ручная проверка: `GET /search?q=univers&limit=50` возвращает только события
  со словом `university`.

## Заметки

Семантический поиск для запросов без точных слов сохранён. Порог косинуса и
морфология остаются возможным развитием — см.
[ADR 027](../decisions/027-search-prefix-lexical-first.md).
