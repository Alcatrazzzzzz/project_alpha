export interface ModifierState {
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}

export interface ShortcutEvent extends ModifierState {
  key: string
}

export interface ShortcutMouseEvent extends ModifierState {
  button: number
}

type Modifier = 'Ctrl' | 'Alt' | 'Shift' | 'Meta'

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'OS', 'AltGraph'])

const MOUSE_KEYS = new Set(['MouseMiddle', 'MouseRight', 'MouseBack', 'MouseForward'])

const MOUSE_KEY_LABELS: Record<string, string> = {
  MouseMiddle: 'Средняя кнопка',
  MouseRight: 'Правая кнопка',
  MouseBack: 'Боковая «назад»',
  MouseForward: 'Боковая «вперёд»',
}

function keyFromEvent(event: ShortcutEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null
  if (event.key === ' ' || event.key === 'Spacebar') return 'Space'
  if (event.key.length === 1) return event.key.toUpperCase()

  return event.key
}

/** Каноническое имя кнопки мыши или null для неподдерживаемых кнопок (левая). */
export function mouseKey(button: number): string | null {
  switch (button) {
    case 1:
      return 'MouseMiddle'
    case 2:
      return 'MouseRight'
    case 3:
      return 'MouseBack'
    case 4:
      return 'MouseForward'
    default:
      return null
  }
}

function buildCombo(key: string, event: ModifierState): string | null {
  const pressed = [
    event.ctrlKey ? 'Ctrl' : null,
    event.altKey ? 'Alt' : null,
    event.shiftKey ? 'Shift' : null,
    event.metaKey ? 'Meta' : null,
  ].filter((modifier): modifier is Modifier => modifier !== null)

  // Кнопки мыши не участвуют в наборе текста, поэтому модификатор для них не нужен.
  if (pressed.length === 0 && !MOUSE_KEYS.has(key)) return null

  return [...pressed, key].join('+')
}

/** Возвращает каноническую комбинацию или null, если нажаты только модификаторы. */
export function formatShortcut(event: ShortcutEvent): string | null {
  const key = keyFromEvent(event)
  if (key === null) return null

  return buildCombo(key, event)
}

/** Возвращает каноническую комбинацию для кнопки мыши или null для левой/неизвестной. */
export function formatMouseShortcut(event: ShortcutMouseEvent): string | null {
  const key = mouseKey(event.button)
  if (key === null) return null

  return buildCombo(key, event)
}

export function matchesShortcut(event: ShortcutEvent, combo: string): boolean {
  return formatShortcut(event) === combo
}

export function matchesMouseShortcut(event: ShortcutMouseEvent, combo: string): boolean {
  return formatMouseShortcut(event) === combo
}

/** Клавиша (без модификаторов) из сохранённой комбинации. */
export function shortcutKey(combo: string): string | null {
  const parts = combo.split('+').filter((part) => part.length > 0)
  return parts.length > 0 ? parts[parts.length - 1] : null
}

/** Отпущена ли основная клавиша комбинации (модификаторы не считаются). */
export function isShortcutKey(event: ShortcutEvent, combo: string): boolean {
  const key = keyFromEvent(event)
  return key !== null && key === shortcutKey(combo)
}

/** Отпущена ли кнопка мыши, назначенная в комбинации. */
export function isMouseShortcutKey(event: ShortcutMouseEvent, combo: string): boolean {
  const key = mouseKey(event.button)
  return key !== null && key === shortcutKey(combo)
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false

  const element = target as { tagName?: unknown; isContentEditable?: unknown }

  if (typeof element.tagName === 'string') {
    const tag = element.tagName.toUpperCase()
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  }

  return element.isContentEditable === true
}

/** Человекочитаемое имя комбинации для настроек. */
export function formatShortcutLabel(combo: string): string {
  return combo
    .split('+')
    .map((part) => MOUSE_KEY_LABELS[part] ?? part)
    .join(' + ')
}
