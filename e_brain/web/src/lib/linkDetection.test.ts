import { describe, expect, it } from 'vitest'
import { extractLinks, extractLinksFromMarkdown, isHttpUrl } from './linkDetection'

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

describe('extractLinksFromMarkdown', () => {
  it('finds bare URLs and trims trailing punctuation', () => {
    const links = extractLinksFromMarkdown(
      'Read https://example.com/article, then https://example.com/other.',
    )

    expect(links.map((link) => link.url)).toEqual([
      'https://example.com/article',
      'https://example.com/other',
    ])
  })

  it('finds the target of a Markdown link', () => {
    const text = 'See [docs](https://example.com/a) for details.'
    const links = extractLinksFromMarkdown(text)

    expect(links.map((link) => link.url)).toEqual(['https://example.com/a'])
    expect(text.slice(links[0].start, links[0].end)).toBe('https://example.com/a')
  })

  it('handles a Markdown link title and angle-bracket targets', () => {
    expect(
      extractLinksFromMarkdown(
        '[a](https://example.com/a "title") and <https://example.com/b>',
      ).map((link) => link.url),
    ).toEqual(['https://example.com/a', 'https://example.com/b'])
  })

  it('ignores links inside inline code and fenced blocks', () => {
    const text = [
      'Use `https://example.com/inline` carefully.',
      '```md',
      '[docs](https://example.com/fenced)',
      '```',
      'Real: https://example.com/real',
    ].join('\n')

    expect(extractLinksFromMarkdown(text).map((link) => link.url)).toEqual([
      'https://example.com/real',
    ])
  })

  it('ignores Markdown images', () => {
    expect(
      extractLinksFromMarkdown('![shot](https://example.com/image.png)').map(
        (link) => link.url,
      ),
    ).toEqual([])
  })

  it('deduplicates a Markdown link and the same bare URL', () => {
    expect(
      extractLinksFromMarkdown(
        '[https://example.com/a](https://example.com/a) https://example.com/a',
      ).map((link) => link.url),
    ).toEqual(['https://example.com/a'])
  })

  it('ignores non-http Markdown links', () => {
    expect(
      extractLinksFromMarkdown('[mail](mailto:user@example.com) [rel](./notes.md)').map(
        (link) => link.url,
      ),
    ).toEqual([])
  })

  it('handles long inputs without scanning code as prose', () => {
    const text = `\`\`\`\n${'`'.repeat(0)}${'x'.repeat(20000)}\n\`\`\`\nhttps://example.com/ok`

    expect(extractLinksFromMarkdown(text).map((link) => link.url)).toEqual([
      'https://example.com/ok',
    ])
  })
})

describe('isHttpUrl', () => {
  it('accepts only http and https', () => {
    expect(isHttpUrl('https://example.com')).toBe(true)
    expect(isHttpUrl('http://example.com')).toBe(true)
    expect(isHttpUrl('mailto:user@example.com')).toBe(false)
    expect(isHttpUrl('javascript:alert(1)')).toBe(false)
    expect(isHttpUrl('not a url')).toBe(false)
  })
})
