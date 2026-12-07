import { describe, expect, it } from 'vitest'
import { nextModalSize, parseModalSize } from './modalSize'

describe('nextModalSize', () => {
  it('переключает размер по кругу min → mid → max → min', () => {
    expect(nextModalSize('min')).toBe('mid')
    expect(nextModalSize('mid')).toBe('max')
    expect(nextModalSize('max')).toBe('min')
  })
})

describe('parseModalSize', () => {
  it('принимает все валидные размеры', () => {
    expect(parseModalSize('min')).toBe('min')
    expect(parseModalSize('mid')).toBe('mid')
    expect(parseModalSize('max')).toBe('max')
  })

  it('сводит пустое или неизвестное значение к минимальному размеру', () => {
    expect(parseModalSize(null)).toBe('min')
    expect(parseModalSize('')).toBe('min')
    expect(parseModalSize('huge')).toBe('min')
  })
})
