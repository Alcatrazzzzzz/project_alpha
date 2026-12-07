/** Finds http(s) links in free-form description text. */

export interface DetectedLink {
  url: string
  /** Index of the first character in the source text. */
  start: number
  /** Exclusive end index in the source text. */
  end: number
}

const URL_PATTERN = /https?:\/\/[^\s<>"'`[\]]+/gi
const TRAILING_PUNCTUATION = '.,;:!?\'"»…'
const INLINE_CODE_PATTERN = /(`+)([^`\n]*?)\1(?!`)/g
const IMAGE_PATTERN = /!\[[^\]]*\]\([^)]*\)/g
const LINK_LABEL_PATTERN = /\[([^\]]*)\](?=\()/g
const FENCE_OPEN_PATTERN = /^ {0,3}(`{3,}|~{3,})[^\n]*$/gm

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

/**
 * Finds links in a Markdown description. Code spans, fenced code blocks and
 * images are masked out so only real link targets produce a prompt.
 */
export function extractLinksFromMarkdown(markdown: string): DetectedLink[] {
  const withoutFences = maskRanges(markdown, findFencedCode(markdown))
  const withoutInlineCode = maskRanges(withoutFences, findMatches(withoutFences, INLINE_CODE_PATTERN))
  const withoutImages = maskRanges(withoutInlineCode, findMatches(withoutInlineCode, IMAGE_PATTERN))
  const withoutLabels = maskRanges(withoutImages, findLinkLabels(withoutImages))

  return extractLinks(withoutLabels)
}

/** Checks that a URL uses the http or https scheme. */
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)

    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

interface Range {
  start: number
  end: number
}

function findMatches(text: string, pattern: RegExp): Range[] {
  const ranges: Range[] = []

  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0
    ranges.push({ start, end: start + match[0].length })
  }

  return ranges
}

/** Masks the visible label of a Markdown link, keeping its target URL intact. */
function findLinkLabels(text: string): Range[] {
  const ranges: Range[] = []

  for (const match of text.matchAll(LINK_LABEL_PATTERN)) {
    const label = match[1]
    if (!label) {
      continue
    }
    const start = (match.index ?? 0) + match[0].indexOf(label)
    ranges.push({ start, end: start + label.length })
  }

  return ranges
}

function findFencedCode(text: string): Range[] {
  const ranges: Range[] = []
  let open: RegExpExecArray | null

  FENCE_OPEN_PATTERN.lastIndex = 0
  while ((open = FENCE_OPEN_PATTERN.exec(text))) {
    const marker = open[1]
    const closing = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}[ \\t]*$`, 'gm')
    closing.lastIndex = FENCE_OPEN_PATTERN.lastIndex
    const close = closing.exec(text)
    const end = close ? close.index + close[0].length : text.length
    ranges.push({ start: open.index, end })
    FENCE_OPEN_PATTERN.lastIndex = end
  }

  return ranges
}

/** Replaces the given ranges with spaces, keeping offsets and line breaks. */
function maskRanges(text: string, ranges: Range[]): string {
  if (ranges.length === 0) {
    return text
  }

  const parts: string[] = []
  let cursor = 0

  for (const range of ranges) {
    parts.push(text.slice(cursor, range.start))
    parts.push(text.slice(range.start, range.end).replace(/[^\n]/g, ' '))
    cursor = range.end
  }
  parts.push(text.slice(cursor))

  return parts.join('')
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
