import type {
  ClipFormState,
  ClipRequest,
  DomPageData,
  PageData,
  PreviewResponse,
} from "./types";

export function mergePageMetadata(
  dom: DomPageData,
  preview: PreviewResponse,
): PageData {
  return {
    url: dom.url,
    canonicalUrl: dom.canonicalUrl ?? dom.url,
    title: preview.metadata.title ?? dom.ogTitle ?? dom.title,
    description: preview.metadata.description ?? dom.ogDescription ?? null,
    siteName: preview.metadata.site_name ?? dom.siteName ?? null,
    imageUrl: preview.metadata.image_url ?? dom.ogImage ?? null,
    selection: dom.selection,
  };
}

export function prefillNote(page: PageData, selection: string): string {
  const picked = selection.trim();
  return picked.length > 0 ? picked : (page.description ?? "");
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

export function buildClipRequest(
  form: ClipFormState,
  page: PageData,
): ClipRequest {
  const note = form.note.trim();

  return {
    url: page.url,
    canonical_url: page.canonicalUrl,
    title: form.title,
    raw_content: page.description ?? "",
    description: note.length > 0 ? note : undefined,
    payload: {
      url: page.url,
      canonical_url: page.canonicalUrl,
      domain: domainOf(page.url),
      site_name: page.siteName,
      image_url: page.imageUrl,
      selection: page.selection,
      captured_at: new Date().toISOString(),
    },
    tag_id: form.tagId ?? undefined,
    parent_id: form.parentId ?? undefined,
  };
}
