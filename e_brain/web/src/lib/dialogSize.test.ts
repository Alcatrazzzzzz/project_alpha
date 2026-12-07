import { describe, expect, it } from 'vitest'
import { nextDialogSize, parseDialogSize } from './dialogSize'

describe('nextDialogSize', () => {
  it('cycles min → mid → max → min', () => {
    expect(nextDialogSize('min')).toBe('mid')
    expect(nextDialogSize('mid')).toBe('max')
    expect(nextDialogSize('max')).toBe('min')
  })
})

describe('parseDialogSize', () => {
  it('accepts every valid size', () => {
    expect(parseDialogSize('min')).toBe('min')
    expect(parseDialogSize('mid')).toBe('mid')
    expect(parseDialogSize('max')).toBe('max')
  })

  it('falls back to the minimum for empty or unknown values', () => {
    expect(parseDialogSize(null)).toBe('min')
    expect(parseDialogSize('')).toBe('min')
    expect(parseDialogSize('huge')).toBe('min')
  })
})
