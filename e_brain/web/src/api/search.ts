import {
  readArray,
  readJsonResponse,
  readNullableString,
  readNumber,
  readRecord,
  readString,
} from './parse'

/** Maximum number of hits the search endpoint accepts. */
export const SEARCH_LIMIT = 50

/** One ranked hit returned by `GET /search`. */
export interface SearchHit {
  id: string
  occurred_at: string
  source: string
  source_ref: string | null
  title: string
  snippet: string
  score: number
}

/** Response body of `GET /search`. */
export interface SearchResponse {
  query: string
  items: SearchHit[]
}

/** Searches memory events by meaning and by words. */
export async function fetchSearch(
  query: string,
  limit = SEARCH_LIMIT,
  signal?: AbortSignal,
): Promise<SearchResponse> {
  const params = new URLSearchParams({ q: query, limit: String(limit) })
  const response = await fetch(`/search?${params.toString()}`, { signal })

  return parseSearchResponse(await readJsonResponse(response, 'search request'))
}

/** Validates the `GET /search` payload. */
export function parseSearchResponse(payload: unknown): SearchResponse {
  const record = readRecord(payload, 'search response')

  return {
    query: readString(record, 'query'),
    items: readArray(record, 'items').map(parseSearchHit),
  }
}

function parseSearchHit(value: unknown): SearchHit {
  const record = readRecord(value, 'search hit')

  return {
    id: readString(record, 'id'),
    occurred_at: readString(record, 'occurred_at'),
    source: readString(record, 'source'),
    source_ref: readNullableString(record, 'source_ref'),
    title: readString(record, 'title'),
    snippet: readString(record, 'snippet'),
    score: readNumber(record, 'score'),
  }
}
