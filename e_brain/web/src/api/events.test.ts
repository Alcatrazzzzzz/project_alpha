import { describe, expect, it } from 'vitest'
import { parseEventDetail } from './events'

const event = {
  id: 'event-1',
  occurred_at: '2026-11-29T10:00:00Z',
  occurred_until: null,
  ingested_at: '2026-11-29T10:01:00Z',
  source: 'e_brain.manual',
  source_ref: null,
  title: 'Started the memory UI',
  raw_content: 'Started the memory UI',
  payload: { manual: true },
  entity_refs: ['project:e_brain'],
  tag: { id: 'task', name: 'Task', color: '#d97757', preset: true },
}

describe('parseEventDetail', () => {
  it('maps the event card', () => {
    const detail = parseEventDetail(event)

    expect(detail).toMatchObject({
      id: 'event-1',
      occurred_until: null,
      source_ref: null,
      entity_refs: ['project:e_brain'],
      tag: { id: 'task', name: 'Task' },
    })
  })

  it('accepts a missing tag', () => {
    expect(parseEventDetail({ ...event, tag: null }).tag).toBeNull()
  })

  it('rejects malformed fields', () => {
    expect(() => parseEventDetail({ ...event, title: 1 })).toThrow()
    expect(() => parseEventDetail({ ...event, entity_refs: 'x' })).toThrow()
    expect(() => parseEventDetail({ ...event, tag: { id: 'task' } })).toThrow()
  })
})
