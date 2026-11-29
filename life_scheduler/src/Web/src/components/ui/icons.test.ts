import { describe, expect, it } from 'vitest'
import { ICON_OPTIONS, resolveIcon } from './icons'

describe('resolveIcon', () => {
  it('возвращает выбранную иконку', () => {
    expect(resolveIcon('dumbbell', 'event').value).toBe('dumbbell')
  })

  it('подставляет дефолт по типу, если иконка не выбрана', () => {
    expect(resolveIcon(null, 'event').value).toBe('calendar')
    expect(resolveIcon(null, 'task').value).toBe('check')
    expect(resolveIcon(null, 'habit').value).toBe('sparkles')
  })

  it('неизвестное имя заменяет дефолтом типа', () => {
    expect(resolveIcon('no-such-icon', 'habit').value).toBe('sparkles')
  })

  it('значения не повторяются', () => {
    const values = ICON_OPTIONS.map((option) => option.value)
    expect(new Set(values).size).toBe(values.length)
  })
})
