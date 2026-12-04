import { parseAttachments, type Attachment } from './attachments'
import {
  readJsonResponse,
  readNullableString,
  readRecord,
  readString,
  readStringArray,
} from './parse'
import { parseTag, type Tag } from './tags'

export interface EventDetail {
  id: string
  occurred_at: string
  occurred_until: string | null
  ingested_at: string
  source: string
  source_ref: string | null
  title: string
  raw_content: string
  description: string | null
  payload: unknown
  entity_refs: string[]
  tag: Tag | null
  attachments: Attachment[]
}

export interface CreateEventInput {
  title: string
  occurred_at: string
  occurred_until: string | null
  description: string | null
  tag_id: string | null
  parent_id: string | null
}

/** Loads the full card of a single memory event. */
export async function fetchEventDetail(
  id: string,
  signal?: AbortSignal,
): Promise<EventDetail> {
  const response = await fetch(`/events/${encodeURIComponent(id)}`, { signal })

  return parseEventDetail(await readJsonResponse(response, 'event request'))
}

/** Validates `GET /events/{id}`. */
export function parseEventDetail(payload: unknown): EventDetail {
  const record = readRecord(payload, 'event response')

  return {
    id: readString(record, 'id'),
    occurred_at: readString(record, 'occurred_at'),
    occurred_until: readNullableString(record, 'occurred_until'),
    ingested_at: readString(record, 'ingested_at'),
    source: readString(record, 'source'),
    source_ref: readNullableString(record, 'source_ref'),
    title: readString(record, 'title'),
    raw_content: readString(record, 'raw_content'),
    description: readNullableString(record, 'description'),
    payload: record.payload,
    entity_refs: readStringArray(record, 'entity_refs'),
    tag: parseNullableTag(record.tag),
    attachments: parseAttachments(record.attachments),
  }
}

/** Creates a manual memory event and returns its id. */
export async function createEvent(input: CreateEventInput): Promise<string> {
  const response = await fetch('/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: input.title,
      occurred_at: input.occurred_at,
      occurred_until: input.occurred_until,
      source: 'e_brain.manual',
      source_ref: null,
      raw_content: input.title,
      description: input.description,
      payload: { manual: true },
      entity_refs: [],
      tag_id: input.tag_id,
      parent_id: input.parent_id,
    }),
  })
  const record = readRecord(
    await readJsonResponse(response, 'create event request'),
    'create event response',
  )

  return readString(record, 'id')
}

/** Assigns or clears the tag of an event. */
export async function setEventTag(id: string, tagId: string | null): Promise<void> {
  const response = await fetch(`/events/${encodeURIComponent(id)}/tag`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tag_id: tagId }),
  })
  if (!response.ok) {
    throw new Error(`tag update failed with ${response.status}`)
  }
}

/** Sets or clears the user-authored description of an event. */
export async function setEventDescription(
  id: string,
  description: string | null,
): Promise<void> {
  const response = await fetch(`/events/${encodeURIComponent(id)}/description`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ description }),
  })
  if (!response.ok) {
    throw new Error(`description update failed with ${response.status}`)
  }
}

function parseNullableTag(value: unknown): Tag | null {
  if (value === null || value === undefined) {
    return null
  }

  return parseTag(value)
}
