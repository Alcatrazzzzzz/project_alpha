import { describe, expect, it } from "vitest";

import { buildClipRequest, mergePageMetadata, prefillNote } from "./mapping";
import type { ClipFormState, DomPageData, PreviewResponse } from "./types";

const dom: DomPageData = {
  url: "https://a.com/page",
  canonicalUrl: "https://a.com/canonical",
  title: "DOM title",
  ogTitle: "OG title",
  ogDescription: "OG desc",
  siteName: "Site",
  ogImage: "https://a.com/img.png",
  selection: "selected text",
};

const preview: PreviewResponse = {
  url: "https://a.com/canonical",
  metadata: {
    title: "OG title",
    description: "OG desc",
    site_name: "Site",
    image_url: "https://a.com/img.png",
  },
  files: [],
};

const emptyPreview: PreviewResponse = {
  url: "https://a.com/page",
  metadata: { title: null, description: null, site_name: null, image_url: null },
  files: [],
};

const domNoOg: DomPageData = { ...dom, ogTitle: null, ogDescription: null };

const page = mergePageMetadata(dom, preview);

describe("mapping", () => {
  it("prefers preview metadata and falls back to the DOM", () => {
    expect(page.title).toBe("OG title");
    expect(page.description).toBe("OG desc");
    expect(page.canonicalUrl).toBe("https://a.com/canonical");
  });

  it("falls back to document.title when og is absent", () => {
    expect(mergePageMetadata(domNoOg, emptyPreview).title).toBe("DOM title");
  });

  it("prefills the note from selection first", () => {
    expect(prefillNote(page, "  picked words  ")).toBe("picked words");
    expect(prefillNote(page, "   ")).toBe(page.description ?? "");
  });

  it("maps the form to a clip request", () => {
    const form: ClipFormState = {
      title: "Page",
      note: "my note",
      tagId: "link",
      parentId: null,
    };

    const req = buildClipRequest(form, page);

    expect(req.url).toBe(page.url);
    expect(req.canonical_url).toBe(page.canonicalUrl);
    expect(req.raw_content).toBe(page.description ?? "");
    expect(req.description).toBe("my note");
    expect(req.payload).toMatchObject({
      url: page.url,
      canonical_url: page.canonicalUrl,
    });
    expect(req.tag_id).toBe("link");
    expect(req.parent_id).toBeUndefined();
  });
});
