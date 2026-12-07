import { describe, expect, it } from 'vitest'
import { linkFileUrl, parseLinkImportResult, parseLinkPreview } from './links'

const preview = {
  url: 'https://example.com/article',
  metadata: {
    title: 'Example article',
    description: 'A page about things',
    site_name: 'Example',
    image_url: 'https://example.com/cover.png',
  },
  files: [
    {
      url: 'https://example.com/photo.jpg',
      kind: 'image',
      content_type_guess: 'image/jpeg',
      name: 'photo.jpg',
      width: 800,
      height: 600,
    },
  ],
}

describe('parseLinkPreview', () => {
  it('maps metadata and candidates', () => {
    expect(parseLinkPreview(preview)).toMatchObject({
      url: 'https://example.com/article',
      metadata: { title: 'Example article', site_name: 'Example' },
      files: [{ kind: 'image', name: 'photo.jpg', width: 800 }],
    })
  })

  it('accepts missing optional metadata', () => {
    const parsed = parseLinkPreview({
      ...preview,
      metadata: {
        title: null,
        description: null,
        site_name: null,
        image_url: null,
      },
      files: [],
    })

    expect(parsed.metadata.title).toBeNull()
    expect(parsed.files).toEqual([])
  })

  it('rejects unknown kinds and malformed fields', () => {
    expect(() =>
      parseLinkPreview({
        ...preview,
        files: [{ ...preview.files[0], kind: 'video' }],
      }),
    ).toThrow()
    expect(() => parseLinkPreview({ ...preview, files: 'x' })).toThrow()
    expect(() =>
      parseLinkPreview({ ...preview, metadata: { title: 1 } }),
    ).toThrow()
  })
})

describe('linkFileUrl', () => {
  it('encodes the candidate URL', () => {
    expect(linkFileUrl('https://example.com/a b.png?x=1&y=2')).toBe(
      '/links/file?url=https%3A%2F%2Fexample.com%2Fa%20b.png%3Fx%3D1%26y%3D2',
    )
  })
})

describe('parseLinkImportResult', () => {
  it('keeps partial successes and failures apart', () => {
    const result = parseLinkImportResult({
      results: [
        {
          url: 'https://example.com/a.pdf',
          status: 'imported',
          attachment: {
            id: 'a1',
            file_name: 'a.pdf',
            content_type: 'application/pdf',
            size_bytes: 10,
            owner: 'e_brain',
            created_at: '2026-12-07T10:00:00Z',
          },
          error: null,
        },
        {
          url: 'https://example.com/b.png',
          status: 'failed',
          attachment: null,
          error: 'the file type is not supported',
        },
      ],
    })

    expect(result.results).toHaveLength(2)
    expect(result.results[0].attachment?.file_name).toBe('a.pdf')
    expect(result.results[1].error).toContain('not supported')
  })

  it('rejects unknown statuses', () => {
    expect(() =>
      parseLinkImportResult({
        results: [
          {
            url: 'https://example.com/a',
            status: 'pending',
            attachment: null,
            error: null,
          },
        ],
      }),
    ).toThrow()
  })
})
