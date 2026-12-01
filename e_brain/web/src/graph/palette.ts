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

