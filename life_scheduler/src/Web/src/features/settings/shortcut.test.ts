import { describe, expect, it } from 'vitest'
import {
  formatMouseShortcut,
  formatShortcut,
  formatShortcutLabel,
  isEditableTarget,
  isMouseShortcutKey,
  isShortcutKey,
  matchesMouseShortcut,
  matchesShortcut,
  shortcutKey,
  type ShortcutEvent,
  type ShortcutMouseEvent,
} from './shortcut'

function event(partial: Partial<ShortcutEvent> & { key: string }): ShortcutEvent {
  return {
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...partial,
  }
}

function mouseEvent(partial: Partial<ShortcutMouseEvent> & { button: number }): ShortcutMouseEvent {
  return {
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...partial,
  }
}

describe('formatShortcut', () => {
  it('builds a canonical combo in modifier order', () => {
    const combo = event({ key: ' ', ctrlKey: true, shiftKey: true })

    expect(formatShortcut(combo)).toBe('Ctrl+Shift+Space')
  })

  it('keeps Ctrl, Alt, Shift, Meta order regardless of press order', () => {
    const combo = event({ key: 'k', metaKey: true, altKey: true, ctrlKey: true })

    expect(formatShortcut(combo)).toBe('Ctrl+Alt+Meta+K')
  })

  it('uppercases single-character keys', () => {
    expect(formatShortcut(event({ key: 'j', ctrlKey: true }))).toBe('Ctrl+J')
  })

  it('returns null for modifier-only presses', () => {
    expect(formatShortcut(event({ key: 'Control', ctrlKey: true }))).toBeNull()
  })

  it('returns null without a modifier', () => {
    expect(formatShortcut(event({ key: 'Space' }))).toBeNull()
  })
})

describe('matchesShortcut', () => {
  it('matches an equivalent event', () => {
    const combo = 'Ctrl+Shift+Space'

    expect(matchesShortcut(event({ key: ' ', ctrlKey: true, shiftKey: true }), combo)).toBe(true)
  })

  it('rejects a missing modifier', () => {
    expect(matchesShortcut(event({ key: ' ', ctrlKey: true }), 'Ctrl+Shift+Space')).toBe(false)
  })
})

describe('shortcutKey / isShortcutKey', () => {
  it('extracts the main key', () => {
    expect(shortcutKey('Ctrl+Shift+Space')).toBe('Space')
  })

  it('matches the released main key', () => {
    expect(isShortcutKey(event({ key: ' ' }), 'Ctrl+Shift+Space')).toBe(true)
    expect(isShortcutKey(event({ key: 'Control' }), 'Ctrl+Shift+Space')).toBe(false)
  })
})

describe('formatMouseShortcut', () => {
  it('maps mouse buttons to canonical names', () => {
    expect(formatMouseShortcut(mouseEvent({ button: 1 }))).toBe('MouseMiddle')
    expect(formatMouseShortcut(mouseEvent({ button: 2 }))).toBe('MouseRight')
    expect(formatMouseShortcut(mouseEvent({ button: 3 }))).toBe('MouseBack')
    expect(formatMouseShortcut(mouseEvent({ button: 4 }))).toBe('MouseForward')
  })

  it('does not require a modifier for a mouse button', () => {
    expect(formatMouseShortcut(mouseEvent({ button: 3 }))).toBe('MouseBack')
  })

  it('keeps modifiers before the mouse button', () => {
    expect(formatMouseShortcut(mouseEvent({ button: 2, altKey: true }))).toBe('Alt+MouseRight')
  })

  it('ignores the left button and unknown buttons', () => {
    expect(formatMouseShortcut(mouseEvent({ button: 0 }))).toBeNull()
    expect(formatMouseShortcut(mouseEvent({ button: 9 }))).toBeNull()
  })
})

describe('matchesMouseShortcut / isMouseShortcutKey', () => {
  it('matches equivalent mouse presses', () => {
    expect(matchesMouseShortcut(mouseEvent({ button: 4 }), 'MouseForward')).toBe(true)
    expect(matchesMouseShortcut(mouseEvent({ button: 4, ctrlKey: true }), 'MouseForward')).toBe(false)
  })

  it('matches the released configured button', () => {
    expect(isMouseShortcutKey(mouseEvent({ button: 3 }), 'Ctrl+MouseBack')).toBe(true)
    expect(isMouseShortcutKey(mouseEvent({ button: 2 }), 'Ctrl+MouseBack')).toBe(false)
    expect(isMouseShortcutKey(mouseEvent({ button: 0 }), 'MouseBack')).toBe(false)
  })
})

describe('formatShortcutLabel', () => {
  it('replaces mouse buttons with readable labels', () => {
    expect(formatShortcutLabel('Ctrl+MouseBack')).toBe('Ctrl + Боковая «назад»')
    expect(formatShortcutLabel('MouseMiddle')).toBe('Средняя кнопка')
  })

  it('keeps keyboard combos unchanged', () => {
    expect(formatShortcutLabel('Ctrl+Shift+Space')).toBe('Ctrl + Shift + Space')
  })
})

describe('isEditableTarget', () => {
  it('detects form fields and contenteditable', () => {
    expect(isEditableTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true)
    expect(isEditableTarget({ tagName: 'textarea' } as unknown as EventTarget)).toBe(true)
    expect(isEditableTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true)
    expect(isEditableTarget({ isContentEditable: true } as unknown as EventTarget)).toBe(true)
  })

  it('ignores non-editable and empty targets', () => {
    expect(isEditableTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false)
    expect(isEditableTarget(null)).toBe(false)
  })
})
