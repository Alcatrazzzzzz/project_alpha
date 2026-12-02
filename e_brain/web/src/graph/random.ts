/** 32-bit string hash used to derive stable pseudo-random values. */
export function hashString(value: string): number {
  let result = 0
  for (const character of value) {
    result = (result * 31 + character.charCodeAt(0)) >>> 0
  }

  return result
}

/** Maps a 32-bit hash to `[0, 1)`. */
export function unit(value: number): number {
  return value / 4294967296
}

/** Small seeded PRNG for repeatable scene decoration (star dust etc.). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0

  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)

    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}
