import { describe, expect, it } from 'vitest'
import { formatEventTime, toDateTimeLocal } from './format'

describe('toDateTimeLocal', () => {
  it('formats a local date for a datetime-local input', () => {
    expect(toDateTimeLocal(new Date(2026, 11, 1, 9, 5))).toBe('2026-12-01T09:05')
  })
})

describe('formatEventTime', () => {
  it('returns the original value when the date is invalid', () => {
    expect(formatEventTime('not-a-date')).toBe('not-a-date')
  })

  it('formats a valid timestamp with the year', () => {
    expect(formatEventTime('2026-11-29T10:00:00Z')).toContain('2026')
  })
})
