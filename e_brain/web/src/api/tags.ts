import {
  readBoolean,
  readJsonResponse,
  readRecord,
  readString,
} from './parse'

export interface Tag {
  id: string
  name: string
  color: string
  preset: boolean
}

export interface TagSummary extends Tag {
  event_count: number
}

export interface CreateTagInput {
  name: string
  color: string
}

/** Loads the tag vocabulary with event counts. */
export async function fetchTags(signal?: AbortSignal): Promise<TagSummary[]> {
  const response = await fetch('/tags', { signal })

  return parseTags(await readJsonResponse(response, 'tags request'))
}

/** Validates `GET /tags`. */
export function parseTags(payload: unknown): TagSummary[] {
  if (!Array.isArray(payload)) {
    throw new Error('tags response is not an array')
  }

  return payload.map(parseTagSummary)
}

/** Creates a custom tag and returns it. */
export async function createTag(input: CreateTagInput): Promise<Tag> {
  const response = await fetch('/tags', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })

  return parseTag(await readJsonResponse(response, 'tag request'))
}

/** Validates a single tag object. */
export function parseTag(payload: unknown): Tag {
  const record = readRecord(payload, 'tag')

  return {
    id: readString(record, 'id'),
    name: readString(record, 'name'),
    color: readString(record, 'color'),
    preset: readBoolean(record, 'preset'),
  }
}

function parseTagSummary(payload: unknown): TagSummary {
  const record = readRecord(payload, 'tag')
  const eventCount = record.event_count
  if (typeof eventCount !== 'number') {
    throw new Error('field event_count is missing')
  }

  return {
    ...parseTag(payload),
    event_count: eventCount,
  }
}
