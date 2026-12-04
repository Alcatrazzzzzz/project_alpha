import { describe, expect, it } from 'vitest'
import { formatDuration, formatEventTime, formatFileSize, toDateTimeLocal } from './format'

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

describe('formatFileSize', () => {
  it('formats bytes and megabytes', () => {
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(1.5 * 1024 * 1024)).toBe('1.5 MB')
    expect(formatFileSize(0)).toBe('0 B')
  })
})

describe('formatDuration', () => {
  it('formats playback time', () => {
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDuration(84)).toBe('1:24')
    expect(formatDuration(3671)).toBe('1:01:11')
  })
})
