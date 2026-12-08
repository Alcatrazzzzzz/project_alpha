import { useEffect, useMemo, useState } from "react";

import { createApi, normalizeBaseUrl } from "../api";
import { buildClipRequest, mergePageMetadata, prefillNote } from "../mapping";
import type {
  PageData,
  PendingCapture,
  PreviewResponse,
  SimilarHit,
  TagSummary,
} from "../types";

const DEFAULT_BASE_URL = "http://127.0.0.1:8081";

interface FormState {
  title: string;
  note: string;
  tagId: string | null;
  parentId: string | null;
  parentLabel: string;
}

interface SearchResult {
  id: string;
  title: string;
  occurred_at: string;
}

type Status = "loading" | "missing" | "offline" | "ready";

function defaultTagId(tags: TagSummary[]): string | null {
  const byName = tags.find((tag) => tag.name.toLowerCase() === "link");
  if (byName) {
    return byName.id;
  }
  const byId = tags.find((tag) => tag.id === "link");
  return byId ? byId.id : null;
}

async function loadPending(): Promise<PendingCapture | null> {
  const stored = await chrome.storage.session.get("pendingCapture");
  const value = stored.pendingCapture as PendingCapture | undefined;
  return value ?? null;
}

async function loadBaseUrl(): Promise<string> {
  const stored = await chrome.storage.local.get("baseUrl");
  const raw =
    typeof stored.baseUrl === "string" ? stored.baseUrl : DEFAULT_BASE_URL;
  return normalizeBaseUrl(raw) ?? DEFAULT_BASE_URL;
}

export function App() {
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [page, setPage] = useState<PageData | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [tags, setTags] = useState<TagSummary[]>([]);
  const [suggestions, setSuggestions] = useState<SimilarHit[]>([]);
  const [baseUrl, setBaseUrl] = useState(DEFAULT_BASE_URL);
  const [form, setForm] = useState<FormState>({
    title: "",
    note: "",
    tagId: null,
    parentId: null,
    parentLabel: "",
  });
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      const pending = await loadPending();
      if (!pending) {
        if (!cancelled) setStatus("missing");
        return;
      }

      const base = await loadBaseUrl();
      if (cancelled) return;
      setBaseUrl(base);
      const api = createApi(base);

      try {
        await api.health();
      } catch {
        if (!cancelled) setStatus("offline");
        return;
      }

      let previewData: PreviewResponse | null = null;
      let merged: PageData;
      try {
        previewData = await api.preview(pending.dom.url);
        merged = mergePageMetadata(pending.dom, previewData);
      } catch {
        merged = mergePageMetadata(pending.dom, {
          url: pending.dom.url,
          metadata: {
            title: null,
            description: null,
            site_name: null,
            image_url: null,
          },
          files: [],
        });
      }
      if (cancelled) return;
      setPreview(previewData);
      setPage(merged);

      const tagList = await api.listTags().catch((): TagSummary[] => []);
      if (cancelled) return;
      setTags(tagList);

      const clip = await api.getClip(merged.url, merged.canonicalUrl).catch(
        () => null,
      );
      if (cancelled) return;

      setForm({
        title: clip?.title ?? merged.title,
        note: clip?.description ?? prefillNote(merged, pending.dom.selection),
        tagId: clip?.tag_id ?? defaultTagId(tagList),
        parentId: clip?.parent_id ?? null,
        parentLabel: "",
      });

      const text = `${merged.title}\n${merged.description ?? ""}`;
      const similar = await api
        .similar(text, clip?.id)
        .catch((): { items: SimilarHit[] } => ({ items: [] }));
      if (cancelled) return;
      setSuggestions(similar.items);
      setStatus("ready");
    }

    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  const api = useMemo(() => createApi(baseUrl), [baseUrl]);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function selectParent(id: string | null, label: string) {
    setForm((current) => ({ ...current, parentId: id, parentLabel: label }));
  }

  function toggleFile(url: string) {
    setSelectedFiles((current) =>
      current.includes(url)
        ? current.filter((item) => item !== url)
        : [...current, url],
    );
  }

  async function runSearch() {
    if (!query.trim()) {
      setSearchResults([]);
      return;
    }
    const response = await api.search(query).catch(() => null);
    setSearchResults(response?.items ?? []);
  }

  async function save() {
    if (!page) {
      return;
    }
    setSaving(true);
    setError(null);
    setResult(null);
    try {
      const response = await api.saveClip(
        buildClipRequest(
          {
            title: form.title,
            note: form.note,
            tagId: form.tagId,
            parentId: form.parentId,
          },
          page,
        ),
      );

      let message = response.updated
        ? "Updated existing clip"
        : "Saved to e_brain";
      if (selectedFiles.length > 0) {
        const imported = await api.importFiles(response.id, selectedFiles);
        const ok = imported.results.filter(
          (item) => item.status === "imported",
        ).length;
        const failed = imported.results.length - ok;
        message += ` — files: ${ok} imported${failed ? `, ${failed} failed` : ""}`;
      }
      setResult(message);
      setSelectedFiles([]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "save failed");
    } finally {
      setSaving(false);
    }
  }

  if (status === "loading") {
    return <p className="message">Loading…</p>;
  }

  if (status === "missing") {
    return (
      <p className="message">
        Open this window from the extension: the toolbar button, the context
        menu, or Ctrl+Shift+Y.
      </p>
    );
  }

  if (status === "offline") {
    return (
      <p className="message offline">
        e_brain is not reachable at {baseUrl}. Start the service and reopen this
        window.
      </p>
    );
  }

  if (!page) {
    return <p className="message">Nothing to capture.</p>;
  }

  return (
    <main className="capture">
      <header>
        <h1>Save to e_brain</h1>
        <span className="site">{page.siteName ?? page.url}</span>
      </header>

      <label className="field">
        <span>Title</span>
        <input
          value={form.title}
          onChange={(event) => update("title", event.target.value)}
        />
      </label>

      <p className="url">{page.url}</p>

      <label className="field">
        <span>Note (Markdown)</span>
        <textarea
          rows={6}
          value={form.note}
          onChange={(event) => update("note", event.target.value)}
        />
      </label>

      <label className="field">
        <span>Tag</span>
        <select
          value={form.tagId ?? ""}
          onChange={(event) => update("tagId", event.target.value || null)}
        >
          <option value="">No tag</option>
          {tags.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name}
            </option>
          ))}
        </select>
      </label>

      <section className="parent">
        <div className="parent-current">
          <span>Parent</span>
          <strong>{form.parentId ? form.parentLabel || "selected" : "root"}</strong>
          {form.parentId ? (
            <button type="button" onClick={() => selectParent(null, "")}>
              Detach
            </button>
          ) : null}
        </div>

        {suggestions.length > 0 ? (
          <ul className="suggestions">
            {suggestions.map((hit) => (
              <li key={hit.id}>
                <button
                  type="button"
                  onClick={() => selectParent(hit.id, hit.title)}
                >
                  {hit.title}
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="search">
          <input
            placeholder="Search an event to link as parent"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                void runSearch();
              }
            }}
          />
          <button type="button" onClick={() => void runSearch()}>
            Search
          </button>
        </div>
        {searchResults.length > 0 ? (
          <ul className="suggestions">
            {searchResults.map((hit) => (
              <li key={hit.id}>
                <button
                  type="button"
                  onClick={() => selectParent(hit.id, hit.title)}
                >
                  {hit.title}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {preview && preview.files.length > 0 ? (
        <section className="files">
          <span>Files found on the page</span>
          {preview.files.map((file) => (
            <label key={file.url} className="file">
              <input
                type="checkbox"
                checked={selectedFiles.includes(file.url)}
                onChange={() => toggleFile(file.url)}
              />
              {file.name ?? file.url}
            </label>
          ))}
        </section>
      ) : null}

      {error ? <p className="error">{error}</p> : null}
      {result ? <p className="result">{result}</p> : null}

      <button
        type="button"
        className="save"
        onClick={() => void save()}
        disabled={saving}
      >
        {saving ? "Saving…" : "Save"}
      </button>
    </main>
  );
}
