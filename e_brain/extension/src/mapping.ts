import type {
  ClipFormState,
  ClipRequest,
  ClipView,
  DomPageData,
  PageData,
  PreviewResponse,
  TagSummary,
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

function defaultTagId(tags: TagSummary[]): string | null {
  const byName = tags.find((tag) => tag.name.toLowerCase() === "link");
  if (byName) {
    return byName.id;
  }
  const byId = tags.find((tag) => tag.id === "link");
  return byId ? byId.id : null;
}

export function seedForm(
  clip: ClipView | null,
  page: PageData,
  selection: string,
  tags: TagSummary[],
): ClipFormState {
  if (clip) {
    // An existing clip's empty note or absent tag is intentional; never re-seed it.
    return {
      title: clip.title,
      note: clip.description ?? "",
      tagId: clip.tag_id,
      parentId: clip.parent_id,
    };
  }

  return {
    title: page.title,
    note: prefillNote(page, selection),
    tagId: defaultTagId(tags),
    parentId: null,
  };
}
