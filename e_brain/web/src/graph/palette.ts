/** Project accent, mirrored from `--color-accent` for scene colors. */
export const ACCENT_COLOR = '#d97757'

/** Color for events without a tag; matches `--color-text-muted`. */
export const UNTAGGED_COLOR = '#9c9c99'

/** Project palette (dark theme tokens) recolored for the always-dark stage. */
export const LINK_COLOR = '#d97757'
export const STAR_COLOR = '#b6a89e'
/** Warm off-white core, so nodes read as bright pinpricks, not neon. */
export const CORE_COLOR = '#fbf7f0'
/** Warm copper the tag colors are pulled toward, so the aura stays noble. */
export const GLOW_COLOR = '#e08a5f'
/** Dark warm tone distant nodes dissolve into. */
export const FOG_HEX = '#0a0807'
export const FOG_COLOR = 0x0a0807

/** Reads a CSS custom property from the document root. */
export function cssColor(variable: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(variable).trim()

  return value || fallback
}

/**
 * Mixes two `#rrggbb` colors; `weight` is how much of `to` ends up in the mix.
 * Non-hex inputs fall back to `from`.
 */
export function mixHex(from: string, to: string, weight: number): string {
  const start = parseHex(from)
  const end = parseHex(to)
  if (!start || !end) {
    return from
  }

  const amount = Math.min(Math.max(weight, 0), 1)
  const channels = start.map((value, index) =>
    Math.round(value + (end[index] - value) * amount),
  )

  return `#${channels
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`
}

function parseHex(color: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(color.trim())
  if (!match) {
    return null
  }

  const value = Number.parseInt(match[1], 16)

  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]
}

