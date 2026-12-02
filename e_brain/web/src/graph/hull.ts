import { hashString, unit } from './random'

export interface Point {
  x: number
  y: number
}

/** A group member disc: its center and the radius of its node sprite. */
export interface BoundaryNode extends Point {
  radius: number
}

/** Rays sampled around a group when building its boundary. */
export const BOUNDARY_SAMPLES = 160
/** Minimum gap between a node edge and the group boundary. */
export const BOUNDARY_MARGIN = 18
/**
 * Extra radius, as a share of the mean envelope, that the noise may add.
 * Large values make big capes; the envelope still hugs the nodes in valleys.
 */
export const BOUNDARY_BULGE = 0.75
/**
 * Small groups have a tiny envelope, so the fixed margin would make them look
 * round. The bulge is measured against at least this much radius, which gives
 * even a single-node group a pronounced organic outline.
 */
export const BOUNDARY_BULGE_MIN_BASE = 40
/** Catmull-Rom samples between two boundary points. */
export const CURVE_SEGMENTS = 6

/**
 * Angular noise octaves. Low frequencies make large bends, high ones the small
 * coastline ripple; weights sum to one so the noise stays in [-1, 1].
 */
const NOISE_OCTAVES = [
  { frequency: 2, weight: 0.45 },
  { frequency: 3, weight: 0.3 },
  { frequency: 7, weight: 0.16 },
  { frequency: 13, weight: 0.09 },
] as const

/**
 * Builds an organic closed boundary around group member discs.
 *
 * The base is the radial envelope of the union of member discs: for every
 * sampled angle the farthest disc intersection from the centroid. It follows
 * dense parts of the cloud and dips between them. A seeded multi-octave noise
 * then adds large bends and small ripple, but only as an outward bulge on top
 * of the envelope plus a fixed margin, so every node disc stays inside. The
 * curve is rounded with Catmull-Rom, so the outline has no sharp corners.
 */
export function smoothGroupBoundary(
  members: BoundaryNode[],
  centroid: Point,
  groupId: string,
): { boundary: Point[]; outline: Point[]; radius: number } {
  if (members.length === 0) {
    return { boundary: [], outline: [], radius: 0 }
  }

  const envelope = new Float64Array(BOUNDARY_SAMPLES)
  let total = 0
  for (let index = 0; index < BOUNDARY_SAMPLES; index += 1) {
    const angle = (index / BOUNDARY_SAMPLES) * Math.PI * 2
    const distance = envelopeAt(members, centroid, Math.cos(angle), Math.sin(angle))
    envelope[index] = distance
    total += distance
  }
  const meanEnvelope = total / BOUNDARY_SAMPLES || 1
  const bulgeBase = Math.max(meanEnvelope, BOUNDARY_BULGE_MIN_BASE)

  const phases = NOISE_OCTAVES.map(
    (octave) => unit(hashString(`${groupId}|noise|${octave.frequency}`)) * Math.PI * 2,
  )

  // Normalize the sampled wave to [-1, 1] per group, so every group actually
  // reaches its deepest valley and highest cape instead of drifting in a
  // narrow slice of the sine sum.
  const waves = new Float64Array(BOUNDARY_SAMPLES)
  let waveMin = Number.POSITIVE_INFINITY
  let waveMax = Number.NEGATIVE_INFINITY
  for (let index = 0; index < BOUNDARY_SAMPLES; index += 1) {
    const angle = (index / BOUNDARY_SAMPLES) * Math.PI * 2
    let wave = 0
    NOISE_OCTAVES.forEach((octave, octaveIndex) => {
      wave +=
        octave.weight *
        Math.sin(octave.frequency * angle + phases[octaveIndex])
    })
    waves[index] = wave
    waveMin = Math.min(waveMin, wave)
    waveMax = Math.max(waveMax, wave)
  }
  const waveSpan = Math.max(waveMax - waveMin, 1e-6)

  const boundary: Point[] = []
  let radius = 0
  for (let index = 0; index < BOUNDARY_SAMPLES; index += 1) {
    const angle = (index / BOUNDARY_SAMPLES) * Math.PI * 2
    const normalized = ((waves[index] - waveMin) / waveSpan) * 2 - 1
    const bulge = BOUNDARY_BULGE * bulgeBase * (0.5 + 0.5 * normalized)
    const distance = envelope[index] + BOUNDARY_MARGIN + bulge
    radius = Math.max(radius, distance)
    boundary.push({
      x: centroid.x + Math.cos(angle) * distance,
      y: centroid.y + Math.sin(angle) * distance,
    })
  }

  return { boundary, outline: catmullRomClosed(boundary), radius }
}

/** Mean of the points; `{ x: 0, y: 0 }` for an empty list. */
export function centroidOf(points: Point[]): Point {
  if (points.length === 0) {
    return { x: 0, y: 0 }
  }
  let x = 0
  let y = 0
  for (const point of points) {
    x += point.x
    y += point.y
  }

  return { x: x / points.length, y: y / points.length }
}

/** Samples a closed Catmull-Rom curve through every point. */
export function catmullRomClosed(points: Point[]): Point[] {
  const count = points.length
  if (count < 3) {
    return points.slice()
  }

  const result: Point[] = []
  for (let index = 0; index < count; index += 1) {
    const before = points[(index - 1 + count) % count]
    const start = points[index]
    const end = points[(index + 1) % count]
    const after = points[(index + 2) % count]
    for (let step = 0; step < CURVE_SEGMENTS; step += 1) {
      result.push(catmullRom(before, start, end, after, step / CURVE_SEGMENTS))
    }
  }

  return result
}

/**
 * Farthest distance along a ray from `centroid` to the union of member discs.
 *
 * Rays that miss every disc fall back to the support distance `proj + radius`,
 * so a gap between distant nodes does not collapse the boundary to zero.
 */
function envelopeAt(
  members: BoundaryNode[],
  centroid: Point,
  directionX: number,
  directionY: number,
): number {
  let best = 0
  for (const node of members) {
    const offsetX = node.x - centroid.x
    const offsetY = node.y - centroid.y
    const projection = offsetX * directionX + offsetY * directionY
    const perpendicularSquared =
      offsetX * offsetX + offsetY * offsetY - projection * projection
    const radiusSquared = node.radius * node.radius
    const reach =
      perpendicularSquared <= radiusSquared
        ? projection + Math.sqrt(radiusSquared - perpendicularSquared)
        : projection + node.radius
    best = Math.max(best, reach)
  }

  return Math.max(best, 0)
}

function catmullRom(
  before: Point,
  start: Point,
  end: Point,
  after: Point,
  t: number,
): Point {
  const t2 = t * t
  const t3 = t2 * t

  return {
    x:
      0.5 *
      (2 * start.x +
        (-before.x + end.x) * t +
        (2 * before.x - 5 * start.x + 4 * end.x - after.x) * t2 +
        (-before.x + 3 * start.x - 3 * end.x + after.x) * t3),
    y:
      0.5 *
      (2 * start.y +
        (-before.y + end.y) * t +
        (2 * before.y - 5 * start.y + 4 * end.y - after.y) * t2 +
        (-before.y + 3 * start.y - 3 * end.y + after.y) * t3),
  }
}
