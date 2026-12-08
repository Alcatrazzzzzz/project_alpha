# e_brain clip (browser extension)

A Chromium Manifest V3 extension that saves pages to a local
[e_brain](../README.md) memory consciously: open the capture window, edit the
prefilled title and note, pick a parent event (suggested by semantic closeness,
chosen manually, or none), attach files found on the page, and save.

## Prerequisite

e_brain must be running locally at `http://127.0.0.1:8081` (or
`http://localhost:8081`). The extension talks to it directly through
`host_permissions`; the server needs no CORS layer.

## Build

```bash
npm install
npm run build      # tsc --noEmit && vite build -> dist/
```

Checks: `npm run typecheck`, `npm run test` (vitest), `npm run build`.

## Load

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. **Load unpacked** → select the generated `dist/` directory.

## Use

Open the capture window in any of three ways:

- the toolbar button (**Save to e_brain**),
- the right-click context menu → **Save page to e_brain**,
- the keyboard shortcut `Ctrl+Shift+Y`.

The window prefills the title, note, and metadata from the page and from the
e_brain link preview, and shows similar events as parent suggestions. Choose a
parent (or **root**), pick files, then **Save**. Saving the same page again
updates the existing clip instead of creating a duplicate and keeps the
originally captured text.

## Options

The extension's options page selects the server address:
`http://127.0.0.1:8081` or `http://localhost:8081`.

## Notes

- All processing stays local; the extension never calls cloud services.
- Previews and file imports are fetched through e_brain's SSRF-guarded
  endpoints, so the browser does not contact third-party URLs directly.
- Clips inherit e_brain's attachment limits (25 MiB per file, 10 files and
  100 MiB per event).
