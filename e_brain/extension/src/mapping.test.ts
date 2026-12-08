import { describe, expect, it } from "vitest";

import { buildClipRequest, mergePageMetadata, prefillNote, seedForm } from "./mapping";
import type {
  ClipFormState,
  ClipView,
  DomPageData,
  PreviewResponse,
  TagSummary,
} from "./types";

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

describe("seedForm", () => {
  const tags: TagSummary[] = [
    { id: "link", name: "Link", color: "#8a8f98", preset: true, event_count: 0 },
    { id: "event", name: "Event", color: "#5b8cc7", preset: true, event_count: 0 },
  ];

  const clipWithNulls: ClipView = {
    id: "c1",
    title: "Stored title",
    raw_content: "r",
    description: null,
    payload: {},
    tag_id: null,
    parent_id: null,
  };

  const clipWithValues: ClipView = {
    ...clipWithNulls,
    description: "stored note",
    tag_id: "event",
    parent_id: "p1",
  };

  it("seeds a new clip from the page and defaults", () => {
    const seeded = seedForm(null, page, "  selected  ", tags);

    expect(seeded.title).toBe(page.title);
    expect(seeded.note).toBe("selected");
    expect(seeded.tagId).toBe("link");
    expect(seeded.parentId).toBeNull();
  });

  it("keeps an existing clip's empty note and untagged state", () => {
    const seeded = seedForm(clipWithNulls, page, "selected", tags);

    expect(seeded.title).toBe("Stored title");
    expect(seeded.note).toBe("");
    expect(seeded.tagId).toBeNull();
    expect(seeded.parentId).toBeNull();
  });

  it("keeps an existing clip's stored values", () => {
    const seeded = seedForm(clipWithValues, page, "selected", tags);

    expect(seeded.note).toBe("stored note");
    expect(seeded.tagId).toBe("event");
    expect(seeded.parentId).toBe("p1");
  });
});
