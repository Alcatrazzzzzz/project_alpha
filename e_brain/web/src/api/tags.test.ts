import { describe, expect, it } from 'vitest'
import { parseTag, parseTags } from './tags'

const tag = {
  id: 'task',
  name: 'Task',
  color: '#d97757',
  preset: true,
  event_count: 3,
}

describe('parseTags', () => {
  it('maps the array payload with event counts', () => {
    expect(parseTags([tag])).toEqual([tag])
  })

  it('rejects a payload that is not an array', () => {
    expect(() => parseTags({ items: [tag] })).toThrow()
    expect(() => parseTags(null)).toThrow()
  })

  it('rejects malformed tags', () => {
    expect(() => parseTags([{ ...tag, color: 1 }])).toThrow()
    expect(() => parseTags([{ ...tag, event_count: '3' }])).toThrow()
  })
})

describe('parseTag', () => {
  it('maps a single tag', () => {
    expect(parseTag(tag)).toEqual({
      id: 'task',
      name: 'Task',
      color: '#d97757',
      preset: true,
    })
  })
})
