/**
 * Duration of a camera flight back to the timeline axis. Mirrors the label
 * flight tempo used by the event card.
 */
export const FLIGHT_MS = 520

/** The flight to a search result is deliberately slower: it is the main reveal. */
export const FOCUS_FLIGHT_MS = FLIGHT_MS * 4

// Control points of the `--ease-out` token: cubic-bezier(0.16, 1, 0.3, 1).
const EASE_OUT_X1 = 0.16
const EASE_OUT_Y1 = 1
const EASE_OUT_X2 = 0.3
const EASE_OUT_Y2 = 1

function sample(t: number, first: number, second: number): number {
  const inverse = 1 - t

  return 3 * inverse * inverse * t * first + 3 * inverse * t * t * second + t * t * t
}

function sampleDerivative(t: number, first: number, second: number): number {
  const inverse = 1 - t

  return (
    3 * inverse * inverse * first +
    6 * inverse * t * (second - first) +
    3 * t * t * (1 - second)
  )
}

/** Solves the curve parameter for an x (time) value. */
function solveParameter(x: number): number {
  let t = x
  for (let step = 0; step < 8; step += 1) {
    const error = sample(t, EASE_OUT_X1, EASE_OUT_X2) - x
    if (Math.abs(error) < 1e-5) {
      return t
    }
    const derivative = sampleDerivative(t, EASE_OUT_X1, EASE_OUT_X2)
    if (Math.abs(derivative) < 1e-6) {
      break
    }
    t -= error / derivative
  }

  let low = 0
  let high = 1
  t = x
  for (let step = 0; step < 20; step += 1) {
    const value = sample(t, EASE_OUT_X1, EASE_OUT_X2)
    if (Math.abs(value - x) < 1e-5) {
      break
    }
    if (value < x) {
      low = t
    } else {
      high = t
    }
    t = (low + high) / 2
  }

  return t
}

/** Progress of the `--ease-out` curve at `t` in 0..1. */
export function easeOut(t: number): number {
  if (t <= 0) {
    return 0
  }
  if (t >= 1) {
    return 1
  }

  return sample(solveParameter(t), EASE_OUT_Y1, EASE_OUT_Y2)
}

/** Linear interpolation between two values. */
export function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t
}
