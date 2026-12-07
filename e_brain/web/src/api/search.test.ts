import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchSearch, parseSearchResponse } from './search'

const response = {
  query: 'timeline',
  items: [
    {
      id: 'event-1',
      occurred_at: '2026-11-29T10:00:00Z',
      source: 'e_brain.manual',
      source_ref: null,
      title: 'Built the timeline',
      snippet: 'Built the timeline with a camera rig',
      score: 0.032,
    },
  ],
}

describe('parseSearchResponse', () => {
  it('maps the hit list', () => {
    expect(parseSearchResponse(response)).toEqual(response)
  })

  it('rejects malformed fields', () => {
    expect(() => parseSearchResponse({ ...response, items: 'x' })).toThrow()
    expect(() => parseSearchResponse({ ...response, query: 1 })).toThrow()
    expect(() =>
      parseSearchResponse({
        ...response,
        items: [{ ...response.items[0], score: 'high' }],
      }),
    ).toThrow()
    expect(() =>
      parseSearchResponse({
        ...response,
        items: [{ ...response.items[0], title: 1 }],
      }),
    ).toThrow()
  })
})

describe('fetchSearch', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('encodes the query and asks for the maximum limit', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(response), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()

    await fetchSearch('hello world', 50, controller.signal)

    expect(fetchMock).toHaveBeenCalledWith(
      '/search?q=hello+world&limit=50',
      { signal: controller.signal },
    )
  })

  it('reports a failed request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'query is required' }), {
          status: 400,
        }),
      ),
    )

    await expect(fetchSearch('')).rejects.toThrow('query is required')
  })
})
