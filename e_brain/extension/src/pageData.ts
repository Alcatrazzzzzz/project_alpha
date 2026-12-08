import type { DomPageData } from "./types";

interface RawPage {
  url: string;
  canonicalUrl: string | null;
  title: string;
  ogTitle: string | null;
  ogDescription: string | null;
  siteName: string | null;
  ogImage: string | null;
  selection: string;
}

// Injected into the page by chrome.scripting; must stay self-contained.
function readPage(): RawPage {
  const meta = (key: string): string | null => {
    const element =
      document.querySelector<HTMLMetaElement>(`meta[property="${key}"]`) ??
      document.querySelector<HTMLMetaElement>(`meta[name="${key}"]`);
    const content = element?.content?.trim();
    return content ? content : null;
  };
  const canonical = document.querySelector<HTMLLinkElement>(
    'link[rel="canonical"]',
  );

  return {
    url: location.href,
    canonicalUrl: canonical?.href ?? null,
    title: document.title,
    ogTitle: meta("og:title"),
    ogDescription: meta("og:description"),
    siteName: meta("og:site_name"),
    ogImage: meta("og:image"),
    selection: window.getSelection()?.toString() ?? "",
  };
}

export async function collectDom(tabId: number): Promise<DomPageData> {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    func: readPage,
  });
  const result = injection?.result;
  if (!result) {
    throw new Error("could not read the page");
  }
  return result;
}
