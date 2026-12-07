import { describe, expect, it } from 'vitest'
import { easeOut, FLIGHT_MS, FOCUS_FLIGHT_MS, lerp } from './motion'

describe('easeOut', () => {
  it('pins the endpoints', () => {
    expect(easeOut(0)).toBe(0)
    expect(easeOut(1)).toBe(1)
    expect(easeOut(-1)).toBe(0)
    expect(easeOut(2)).toBe(1)
  })

  it('accelerates early and settles late', () => {
    const quarter = easeOut(0.25)
    const half = easeOut(0.5)
    const threeQuarters = easeOut(0.75)

    expect(quarter).toBeGreaterThan(0.25)
    expect(half).toBeGreaterThan(quarter)
    expect(threeQuarters).toBeGreaterThan(half)
    expect(threeQuarters).toBeLessThan(1)
  })

  it('is monotonic across the curve', () => {
    let previous = 0
    for (let step = 1; step <= 100; step += 1) {
      const value = easeOut(step / 100)
      expect(value).toBeGreaterThanOrEqual(previous)
      previous = value
    }
  })
})

describe('lerp', () => {
  it('interpolates between values', () => {
    expect(lerp(10, 30, 0)).toBe(10)
    expect(lerp(10, 30, 1)).toBe(30)
    expect(lerp(10, 30, 0.5)).toBe(20)
  })
})

describe('flight durations', () => {
  it('makes the focus flight four times slower than the return', () => {
    expect(FOCUS_FLIGHT_MS).toBe(FLIGHT_MS * 4)
  })
})
