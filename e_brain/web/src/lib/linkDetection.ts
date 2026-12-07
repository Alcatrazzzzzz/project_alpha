/** Finds http(s) links in free-form description text. */

export interface DetectedLink {
  url: string
  /** Index of the first character in the source text. */
  start: number
  /** Exclusive end index in the source text. */
  end: number
}

export type DescriptionSegment =
  | { type: 'text'; value: string }
  | { type: 'link'; value: string; url: string }

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi
const TRAILING_PUNCTUATION = '.,;:!?\'"»…'

/** Returns unique http(s) links in the order they appear. */
export function extractLinks(text: string): DetectedLink[] {
  const links: DetectedLink[] = []
  const seen = new Set<string>()

  for (const match of text.matchAll(URL_PATTERN)) {
    const url = trimTrailingPunctuation(match[0])
    if (!url || !isHttpUrl(url) || seen.has(url)) {
      continue
    }

    seen.add(url)
    const start = match.index ?? 0
    links.push({ url, start, end: start + url.length })
  }

  return links
}

/** Splits text into plain and link segments for rendering. */
export function splitTextByLinks(text: string): DescriptionSegment[] {
  const segments: DescriptionSegment[] = []
  let cursor = 0

  for (const link of extractLinks(text)) {
    if (link.start > cursor) {
      segments.push({ type: 'text', value: text.slice(cursor, link.start) })
    }
    segments.push({
      type: 'link',
      value: text.slice(link.start, link.end),
      url: link.url,
    })
    cursor = link.end
  }

  if (cursor < text.length) {
    segments.push({ type: 'text', value: text.slice(cursor) })
  }

  return segments
}

function trimTrailingPunctuation(raw: string): string {
  let value = raw

  while (value.length > 0) {
    const last = value[value.length - 1]

    if (TRAILING_PUNCTUATION.includes(last)) {
      value = value.slice(0, -1)
      continue
    }
    // Keep balanced closing brackets; they are common in wiki URLs.
    if (last === ')' && !value.includes('(')) {
      value = value.slice(0, -1)
      continue
    }
    if (last === ']' && !value.includes('[')) {
      value = value.slice(0, -1)
      continue
    }
    if (last === '}' && !value.includes('{')) {
      value = value.slice(0, -1)
      continue
    }
    break
  }

  return value
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)

    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}
