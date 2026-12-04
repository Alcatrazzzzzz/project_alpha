import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseEventDetail, setEventDescription } from './events'

const event = {
  id: 'event-1',
  occurred_at: '2026-11-29T10:00:00Z',
  occurred_until: null,
  ingested_at: '2026-11-29T10:01:00Z',
  source: 'e_brain.manual',
  source_ref: null,
  title: 'Started the memory UI',
  raw_content: 'Started the memory UI',
  description: 'Remembered detail',
  payload: { manual: true },
  entity_refs: ['project:e_brain'],
  tag: { id: 'task', name: 'Task', color: '#d97757', preset: true },
  attachments: [
    {
      id: 'attachment-1',
      file_name: 'photo.png',
      content_type: 'image/png',
      size_bytes: 1234,
      owner: 'e_brain',
      created_at: '2026-11-29T10:02:00Z',
    },
  ],
}

describe('parseEventDetail', () => {
  it('maps the event card', () => {
    const detail = parseEventDetail(event)

    expect(detail).toMatchObject({
      id: 'event-1',
      occurred_until: null,
      source_ref: null,
      description: 'Remembered detail',
      entity_refs: ['project:e_brain'],
      tag: { id: 'task', name: 'Task' },
      attachments: [{ id: 'attachment-1', owner: 'e_brain' }],
    })
  })

  it('accepts a missing tag', () => {
    expect(parseEventDetail({ ...event, tag: null }).tag).toBeNull()
  })

  it('accepts a null or missing description', () => {
    expect(parseEventDetail({ ...event, description: null }).description).toBeNull()

    const withoutDescription: Record<string, unknown> = { ...event }
    delete withoutDescription.description
    expect(parseEventDetail(withoutDescription).description).toBeNull()
  })

  it('rejects malformed fields', () => {
    expect(() => parseEventDetail({ ...event, title: 1 })).toThrow()
    expect(() => parseEventDetail({ ...event, description: 1 })).toThrow()
    expect(() => parseEventDetail({ ...event, entity_refs: 'x' })).toThrow()
    expect(() => parseEventDetail({ ...event, tag: { id: 'task' } })).toThrow()
    expect(() => parseEventDetail({ ...event, attachments: 'x' })).toThrow()
    expect(() =>
      parseEventDetail({
        ...event,
        attachments: [{ ...event.attachments[0], owner: 'other' }],
      }),
    ).toThrow()
  })
})

describe('setEventDescription', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('patches the description of the event', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)

    await setEventDescription('event 1', 'hello')

    expect(fetchMock).toHaveBeenCalledWith('/events/event%201/description', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ description: 'hello' }),
    })
  })

  it('reports a failed update', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 500 })))

    await expect(setEventDescription('event-1', null)).rejects.toThrow(
      'description update failed with 500',
    )
  })
})
