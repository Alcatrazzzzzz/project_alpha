/** Reads a CSS custom property from the document root. */
export function cssColor(variable: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(variable).trim()

  return value || fallback
}

/**
 * Converts a `#rrggbb` color to `rgba()` with the given alpha.
 *
 * `3d-force-graph` multiplies its opacity by the color alpha, so this is how
 * individual nodes and links fade out.
 */
export function withAlpha(color: string, alpha: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(color.trim())
  if (!match) {
    return color
  }

  const value = Number.parseInt(match[1], 16)
  const red = (value >> 16) & 0xff
  const green = (value >> 8) & 0xff
  const blue = value & 0xff

  return `rgba(${red}, ${green}, ${blue}, ${alpha})`
}

