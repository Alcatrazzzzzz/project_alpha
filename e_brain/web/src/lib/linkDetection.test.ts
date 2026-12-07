import { describe, expect, it } from 'vitest'
import { extractLinks, splitTextByLinks } from './linkDetection'

describe('extractLinks', () => {
  it('finds links and trims trailing punctuation', () => {
    const links = extractLinks(
      'Read https://example.com/article, then https://example.com/other.',
    )

    expect(links.map((link) => link.url)).toEqual([
      'https://example.com/article',
      'https://example.com/other',
    ])
  })

  it('keeps balanced parentheses in wiki links', () => {
    expect(
      extractLinks('See https://en.wikipedia.org/wiki/Foo_(bar) for details').map(
        (link) => link.url,
      ),
    ).toEqual(['https://en.wikipedia.org/wiki/Foo_(bar)'])
  })

  it('ignores non-http schemes and deduplicates', () => {
    const links = extractLinks(
      'ftp://example.com/x https://example.com/a https://example.com/a',
    )

    expect(links.map((link) => link.url)).toEqual(['https://example.com/a'])
  })

  it('reports source offsets of the trimmed URL', () => {
    const text = 'see (https://example.com/a).'
    const [link] = extractLinks(text)

    expect(text.slice(link.start, link.end)).toBe('https://example.com/a')
  })
})

describe('splitTextByLinks', () => {
  it('keeps text around links', () => {
    expect(splitTextByLinks('before https://example.com/a after')).toEqual([
      { type: 'text', value: 'before ' },
      { type: 'link', value: 'https://example.com/a', url: 'https://example.com/a' },
      { type: 'text', value: ' after' },
    ])
  })

  it('returns one text segment when there are no links', () => {
    expect(splitTextByLinks('plain text')).toEqual([
      { type: 'text', value: 'plain text' },
    ])
  })
})
