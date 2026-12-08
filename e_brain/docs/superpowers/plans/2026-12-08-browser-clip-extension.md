# Browser Clip Extension Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Chromium Manifest V3 extension in `e_brain/extension/` that opens a capture window, prefills an event from the page, suggests parents by semantic similarity, and saves the clip through the new e_brain endpoints.

**Architecture:** A small background service worker holds the listeners and collects page data; the capture form is a full React page opened as a popup window so file imports survive. Pure mapping logic is unit-tested; wiring is verified by typecheck, build, and a manual checklist against the running backend.

**Tech Stack:** Manifest V3, TypeScript (strict, no `any`), React 19, Vite, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-browser-clip-extension-design.md`

## Global Constraints

- Manifest V3; TypeScript strict, no `any` (use `unknown` + narrowing).
- React 19 + Vite; plain `fetch` wrappers, no TanStack Query.
- No `default_popup`; the capture form opens as a popup window via `chrome.windows.create`.
- `host_permissions` only `http://127.0.0.1:8081/*` and `http://localhost:8081/*`; do not add a CORS layer to the server.
- Node 20+; `npm run typecheck` and `npm run build` must pass before "done".
- Use relative paths in docs.

## Review Focus

- A page without `og:title` falls back to `document.title`.
- A page with selected text prefills the note with the selection; without it, with `og:description`.
- Re-opening an existing clip shows its stored title/note/tag/parent, not defaults.
- With the server offline the window shows an offline state and disables Save.
- A partial file-import failure still saves the event and shows a per-file error.

---

### Task 1: Scaffold the MV3 project and a working build

**Files:**
- Create: `extension/package.json`
- Create: `extension/tsconfig.json`
- Create: `extension/vite.config.ts`
- Create: `extension/public/manifest.json`
- Create: `extension/capture.html`
- Create: `extension/options.html`
- Create: `extension/src/background.ts`
- Create: `extension/src/capture/main.tsx`
- Create: `extension/src/options/main.tsx`
- Create: `extension/src/env.d.ts`
- Create: `extension/.gitignore`

**Interfaces:**
- Build output (stable names, no hashes on entries): `dist/background.js`, `dist/capture.html`, `dist/options.html`, `dist/manifest.json`, assets under `dist/assets/`.

- [ ] **Step 1: Create `package.json`**

Scripts: `dev` (`vite`), `build` (`tsc -b && vite build`), `typecheck` (`tsc -b --noEmit`), `test` (`vitest run`). Dependencies: `react`, `react-dom`. Dev dependencies: `vite`, `@vitejs/plugin-react`, `typescript`, `@types/react`, `@types/react-dom`, `@types/chrome`, `vitest`.

- [ ] **Step 2: Create `tsconfig.json` and `vite.config.ts`**

`tsconfig`: strict, `jsx: "react-jsx"`, `types: ["chrome"]`, `noEmit`. `vite.config.ts` uses the React plugin and:

```ts
build: {
  rollupOptions: {
    input: { background: "src/background.ts", capture: "capture.html", options: "options.html" },
    output: {
      entryFileNames: "[name].js",
      chunkFileNames: "assets/[name]-[hash].js",
      assetFileNames: "assets/[name]-[hash][extname]",
    },
  },
}
```

- [ ] **Step 3: Create `public/manifest.json`**

```json
{
  "manifest_version": 3,
  "name": "e_brain clip",
  "version": "0.1.0",
  "description": "Save pages to the local e_brain memory",
  "permissions": ["activeTab", "scripting", "storage", "contextMenus"],
  "host_permissions": ["http://127.0.0.1:8081/*", "http://localhost:8081/*"],
  "background": { "service_worker": "background.js", "type": "module" },
  "action": { "default_title": "Save to e_brain" },
  "commands": {
    "open-capture": {
      "suggested_key": { "default": "Ctrl+Shift+Y" },
      "description": "Open the e_brain capture window"
    }
  },
  "options_page": "options.html"
}
```

- [ ] **Step 4: Create the HTML entries and placeholder scripts**

`capture.html` and `options.html` each mount a `#root` and load `src/capture/main.tsx` / `src/options/main.tsx`. `main.tsx` renders a placeholder heading for now. `src/background.ts` is an empty listener stub. `src/env.d.ts` references `vite/client`.

- [ ] **Step 5: Install and build**

Run: `npm install && npm run typecheck && npm run build`
Expected: no type errors; `dist/background.js`, `dist/capture.html`, `dist/options.html`, `dist/manifest.json` exist.

- [ ] **Step 6: Manual load**

Load `dist/` via `chrome://extensions` → "Load unpacked". Expected: the extension appears with the tooltip "Save to e_brain" and no manifest errors.

- [ ] **Step 7: Commit**

```bash
git add extension/package.json extension/tsconfig.json extension/vite.config.ts extension/public extension/capture.html extension/options.html extension/src extension/.gitignore
git commit -m "chore: scaffold e_brain browser extension"
```

---

### Task 2: Types and pure mapping functions

**Files:**
- Create: `extension/src/types.ts`
- Create: `extension/src/mapping.ts`
- Create: `extension/src/mapping.test.ts`

**Interfaces:**
- Produces `mergePageMetadata(dom: DomPageData, preview: PreviewResponse): PageData`
- Produces `prefillNote(page: PageData, selection: string): string`
- Produces `buildClipRequest(form: ClipFormState, page: PageData): ClipRequest`

- [ ] **Step 1: Write failing tests**

```ts
it("prefers preview metadata and falls back to the DOM", () => {
  const page = mergePageMetadata(dom, preview);
  expect(page.title).toBe("OG title");        // preview title wins
  expect(page.description).toBe("OG desc");   // preview description
  expect(page.canonicalUrl).toBe("https://a.com/canonical"); // dom canonical
});

it("falls back to document.title when og is absent", () => {
  expect(mergePageMetadata(dom, emptyPreview).title).toBe(dom.title);
});

it("prefills the note from selection first", () => {
  expect(prefillNote(page, "  picked words  ")).toBe("picked words");
  expect(prefillNote(page, "   ")).toBe(page.description ?? "");
});

it("maps the form to a clip request", () => {
  const req = buildClipRequest(form, page);
  expect(req.url).toBe(page.url);
  expect(req.canonical_url).toBe(page.canonicalUrl);
  expect(req.raw_content).toBe(page.description ?? "");
  expect(req.description).toBe("my note");
  expect(req.payload).toMatchObject({ url: page.url, canonical_url: page.canonicalUrl });
  expect(req.tag_id).toBe("link");
  expect(req.parent_id).toBeUndefined();
});
```

- [ ] **Step 2: Run and confirm failure**

Run: `npm run test`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement types and mapping**

`PageData { url, canonicalUrl, title, description?, siteName?, imageUrl?, selection? }`. `mergePageMetadata` resolves title as `preview.metadata.title ?? dom.ogTitle ?? dom.title`, description as `preview.metadata.description ?? dom.ogDescription ?? null`, `canonicalUrl = dom.canonicalUrl ?? dom.url`, carries `siteName`, `imageUrl`. `prefillNote` returns the trimmed selection when non-empty, else `page.description ?? ""`. `buildClipRequest` maps fields; blank note → `description: undefined`; `parent_id: form.parentId ?? undefined`; payload contains `url`, `canonical_url`, `domain`, `site_name`, `image_url`, `selection`, `captured_at` (ISO string).

- [ ] **Step 4: Run and confirm pass**

Run: `npm run test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/src/types.ts extension/src/mapping.ts extension/src/mapping.test.ts
git commit -m "feat: add clip types and mapping helpers"
```

---

### Task 3: API client and base URL validation

**Files:**
- Create: `extension/src/api.ts`
- Create: `extension/src/api.test.ts`

**Interfaces:**
- Produces `normalizeBaseUrl(raw: string): string | null`
- Produces `createApi(baseUrl: string)` with `health()`, `similar(text: string, excludeId?: string)`, `getClip(url: string, canonicalUrl?: string)`, `saveClip(body: ClipRequest)`, `preview(url: string)`, `importFiles(eventId: string, urls: string[])`, `listTags()`, `search(q: string)`.

- [ ] **Step 1: Write failing `normalizeBaseUrl` tests**

```ts
it("accepts only the two supported origins", () => {
  expect(normalizeBaseUrl("http://127.0.0.1:8081/")).toBe("http://127.0.0.1:8081");
  expect(normalizeBaseUrl("http://localhost:8081")).toBe("http://localhost:8081");
  expect(normalizeBaseUrl("http://localhost:9000")).toBeNull();
  expect(normalizeBaseUrl("https://example.com")).toBeNull();
  expect(normalizeBaseUrl("")).toBeNull();
});
```

- [ ] **Step 2: Run and confirm failure**

Run: `npm run test`
Expected: FAIL — `normalizeBaseUrl` not found.

- [ ] **Step 3: Implement the client**

`normalizeBaseUrl` trims, strips a trailing slash, and returns the value only when it equals `http://127.0.0.1:8081` or `http://localhost:8081`. `createApi` returns typed `fetch` wrappers: `getClip` returns `ClipView | null` on 404; `saveClip` returns `{ id, updated }`; `importFiles` returns the per-file results; `similar`/`search`/`listTags`/`preview` return the backend shapes. Build query strings with `URLSearchParams` so `url` and `canonical_url` are encoded. On non-2xx, throw an `Error` carrying the server `{ error }` message.

- [ ] **Step 4: Run and confirm pass**

Run: `npm run test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/src/api.ts extension/src/api.test.ts
git commit -m "feat: add typed e_brain API client"
```

---

### Task 4: Background listeners and page-data collection

**Files:**
- Modify: `extension/src/background.ts`
- Create: `extension/src/pageData.ts`

**Interfaces:**
- Produces `collectDom(tabId: number): Promise<DomPageData>`
- Produces `openCaptureWindow(): Promise<void>`
- Side effects: registers context menu, action click, context-menu click, and the `open-capture` command.

- [ ] **Step 1: Implement `collectDom`**

`chrome.scripting.executeScript({ target: { tabId }, func: readPage })`, where `readPage` returns `{ url, canonicalUrl, title, ogTitle, ogDescription, siteName, ogImage, selection }` read from `location.href`, `link[rel="canonical"]`, `document.title`, `meta[property^="og:"]`, and `window.getSelection()?.toString()`.

- [ ] **Step 2: Implement `openCaptureWindow`**

Read the active tab, `collectDom(tab.id)`, store `{ tabId, dom }` in `chrome.storage.session` under `pendingCapture`, then `chrome.windows.create({ url: chrome.runtime.getURL("capture.html"), type: "popup", width: 480, height: 680 })`.

- [ ] **Step 3: Register listeners**

`runtime.onInstalled` creates context menu `save-to-ebrain` (contexts `page`, `selection`). `action.onClicked`, `contextMenus.onClicked`, and `commands.onCommand` ("open-capture") all call `openCaptureWindow`. Keep handlers defined in the service worker only.

- [ ] **Step 4: Build and manually verify**

Run: `npm run typecheck && npm run build`. Load unpacked. Expected: toolbar click, context menu, and `Ctrl+Shift+Y` each open the capture window; the window can read `pendingCapture` (log it in the placeholder page).

- [ ] **Step 5: Commit**

```bash
git add extension/src/background.ts extension/src/pageData.ts
git commit -m "feat: collect page data and open capture window"
```

---

### Task 5: Capture form UI

**Files:**
- Create: `extension/src/capture/App.tsx`
- Modify: `extension/src/capture/main.tsx`
- Create: `extension/src/capture/styles.css`

**Interfaces:**
- Consumes: `createApi`, `normalizeBaseUrl`, `mergePageMetadata`, `prefillNote`, `buildClipRequest`, and the types from Task 2/3.

- [ ] **Step 1: Load context on mount**

Read `pendingCapture` from `chrome.storage.session`; read `baseUrl` from `chrome.storage.local` (default `http://127.0.0.1:8081`, validated with `normalizeBaseUrl`). Call `api.health()`; on failure show an offline banner and disable Save.

- [ ] **Step 2: Build the page model**

Call `api.preview(dom.url)` and `mergePageMetadata(dom, preview)`. Call `api.getClip(page.url, page.canonicalUrl)`; when found, seed title/note/tag/parent from the stored clip and set `excludeId = clip.id`. Call `api.similar(page.title + "\n" + (page.description ?? ""), excludeId)` for suggestions and `api.listTags()` for the tag select (default `link`).

- [ ] **Step 3: Render the form**

Fields: editable Title; read-only URL; Note as a Markdown `<textarea>` prefilled with `prefillNote(page, dom.selection)`; Tag `<select>`; Parent section listing suggestions (click to select), a manual search box backed by `api.search`, and a "No parent" option; Files as checkboxes from `preview.files`. Save is disabled offline or while saving.

- [ ] **Step 4: Save**

On Save: `const res = await api.saveClip(buildClipRequest(form, page))`; when files are checked, `await api.importFiles(res.id, selectedUrls)` and show per-file success/error. On `res.updated` show "Updated existing clip"; otherwise "Saved". Keep the window open so imports finish.

- [ ] **Step 5: Style with project tokens**

Copy the needed CSS variables from `../web/src/styles/tokens.css` (relative path inside the repo) so the window matches e_brain. Do not hardcode colors.

- [ ] **Step 6: Verify manually**

Run `npm run typecheck && npm run build`, reload the extension, then check: new clip with note+tag+parent; re-clip of the same URL shows stored values and reports "Updated"; "No parent" creates a root; selected files import; offline shows the banner; a page without `og:title` uses `document.title`; a selection prefills the note.

- [ ] **Step 7: Commit**

```bash
git add extension/src/capture
git commit -m "feat: add capture form with parent suggestions and file import"
```

---

### Task 6: Options page

**Files:**
- Create: `extension/src/options/App.tsx`
- Modify: `extension/src/options/main.tsx`

**Interfaces:**
- Reads/writes `chrome.storage.local` key `baseUrl` using `normalizeBaseUrl`.

- [ ] **Step 1: Implement the options form**

Two radio options: `http://127.0.0.1:8081` and `http://localhost:8081`. Load the current value (default 127.0.0.1), save on change, validate with `normalizeBaseUrl`.

- [ ] **Step 2: Verify manually**

Open the options page, switch the address, reopen the capture window, and confirm requests go to the chosen origin.

- [ ] **Step 3: Commit**

```bash
git add extension/src/options
git commit -m "feat: add extension options page"
```

---

### Task 7: Documentation

**Files:**
- Create: `extension/README.md`
- Modify: `README.md` (e_brain)
- Modify: `../README.md` (repository root)

- [ ] **Step 1: Write `extension/README.md`**

Cover: purpose, `npm install`, `npm run build`, "Load unpacked" from `dist/`, the three ways to open the capture window, the options page, and the prerequisite that e_brain runs on `127.0.0.1:8081`.

- [ ] **Step 2: Update the e_brain README**

Add a "Browser extension" section pointing to `extension/README.md`, and link the spec.

- [ ] **Step 3: Update the root README**

Add one line under e_brain features/structure that the browser clip extension lives in `e_brain/extension/` and links the spec.

- [ ] **Step 4: Commit**

```bash
git add extension/README.md README.md ../README.md
git commit -m "docs: document the browser clip extension"
```
