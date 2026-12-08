import type {
  ClipRequest,
  ClipView,
  PreviewResponse,
  SimilarHit,
  TagSummary,
} from "./types";

const ALLOWED_BASE_URLS = ["http://127.0.0.1:8081", "http://localhost:8081"];

export function normalizeBaseUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, "");
  return ALLOWED_BASE_URLS.includes(trimmed) ? trimmed : null;
}

interface SimilarResponse {
  items: SimilarHit[];
}

interface SaveClipResponse {
  id: string;
  updated: boolean;
}

interface ImportItemResult {
  url: string;
  status: "imported" | "failed";
  attachment?: unknown;
  error?: string | null;
}

interface ImportResponse {
  results: ImportItemResult[];
}

interface SearchHit {
  id: string;
  occurred_at: string;
  source: string;
  source_ref: string | null;
  title: string;
  snippet: string;
  score: number;
}

interface SearchResponse {
  query: string;
  items: SearchHit[];
}

interface HealthResponse {
  kafka: string;
  storage: string;
}

async function responseError(response: Response): Promise<Error> {
  let message = `request failed: ${response.status}`;
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) {
      message = body.error;
    }
  } catch {
    // Non-JSON error body; keep the status message.
  }
  return new Error(message);
}

async function request<T>(
  baseUrl: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(baseUrl + path, init);
  if (!response.ok) {
    throw await responseError(response);
  }
  return (await response.json()) as T;
}

export function createApi(baseUrl: string) {
  const json = { "content-type": "application/json" };

  return {
    health: () => request<HealthResponse>(baseUrl, "/health"),

    similar: (text: string, excludeId?: string) =>
      request<SimilarResponse>(baseUrl, "/similar", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ text, exclude_id: excludeId }),
      }),

    getClip: async (
      url: string,
      canonicalUrl?: string,
    ): Promise<ClipView | null> => {
      const params = new URLSearchParams({ url });
      if (canonicalUrl) {
        params.set("canonical_url", canonicalUrl);
      }
      const response = await fetch(`${baseUrl}/clips?${params.toString()}`);
      if (response.status === 404) {
        return null;
      }
      if (!response.ok) {
        throw await responseError(response);
      }
      return (await response.json()) as ClipView;
    },

    saveClip: (body: ClipRequest) =>
      request<SaveClipResponse>(baseUrl, "/clips", {
        method: "POST",
        headers: json,
        body: JSON.stringify(body),
      }),

    preview: (url: string) =>
      request<PreviewResponse>(baseUrl, "/links/preview", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ url }),
      }),

    importFiles: (eventId: string, urls: string[]) =>
      request<ImportResponse>(baseUrl, `/events/${eventId}/links/import`, {
        method: "POST",
        headers: json,
        body: JSON.stringify({ urls }),
      }),

    listTags: () => request<TagSummary[]>(baseUrl, "/tags"),

    search: (q: string) => {
      const params = new URLSearchParams({ q, limit: "20" });
      return request<SearchResponse>(
        baseUrl,
        `/search?${params.toString()}`,
      );
    },
  };
}
