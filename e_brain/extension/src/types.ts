export interface DomPageData {
  url: string;
  canonicalUrl: string | null;
  title: string;
  ogTitle: string | null;
  ogDescription: string | null;
  siteName: string | null;
  ogImage: string | null;
  selection: string;
}

export interface PageData {
  url: string;
  canonicalUrl: string;
  title: string;
  description: string | null;
  siteName: string | null;
  imageUrl: string | null;
  selection: string;
}

export interface PageMetadata {
  title: string | null;
  description: string | null;
  site_name: string | null;
  image_url: string | null;
}

export interface LinkCandidate {
  url: string;
  kind: "image" | "audio" | "document";
  content_type_guess: string;
  name: string | null;
  width: number | null;
  height: number | null;
}

export interface PreviewResponse {
  url: string;
  metadata: PageMetadata;
  files: LinkCandidate[];
}

export interface ClipFormState {
  title: string;
  note: string;
  tagId: string | null;
  parentId: string | null;
}

export interface ClipRequest {
  url: string;
  canonical_url?: string;
  title: string;
  raw_content: string;
  description?: string;
  payload?: Record<string, unknown>;
  tag_id?: string;
  parent_id?: string;
}

export interface ClipView {
  id: string;
  title: string;
  raw_content: string;
  description: string | null;
  payload: unknown;
  tag_id: string | null;
  parent_id: string | null;
}

export interface SimilarHit {
  id: string;
  title: string;
  occurred_at: string;
  source: string;
  snippet: string;
  score: number;
}

export interface TagSummary {
  id: string;
  name: string;
  color: string;
  preset: boolean;
  event_count: number;
}

export interface ImportItemResult {
  url: string;
  status: "imported" | "failed";
  attachment?: unknown;
  error?: string | null;
}

export interface PendingCapture {
  tabId: number;
  dom: DomPageData;
}
