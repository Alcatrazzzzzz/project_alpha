import { describe, expect, it } from 'vitest'
import {
  BOUNDARY_MARGIN,
  BOUNDARY_SAMPLES,
  catmullRomClosed,
  centroidOf,
  CURVE_SEGMENTS,
  smoothGroupBoundary,
  type BoundaryNode,
  type Point,
} from './hull'

function insidePolygon(point: Point, polygon: Point[]): boolean {
  let inside = false
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const current = polygon[index]
    const before = polygon[previous]
    const crosses =
      current.y > point.y !== before.y > point.y &&
      point.x <
        ((before.x - current.x) * (point.y - current.y)) /
          (before.y - current.y) +
          current.x
    if (crosses) {
      inside = !inside
    }
  }

  return inside
}

function node(x: number, y: number, radius: number): BoundaryNode {
  return { x, y, radius }
}

/** Samples the rim of a node disc. */
function rim(point: BoundaryNode, samples = 8): Point[] {
  const result: Point[] = []
  for (let index = 0; index < samples; index += 1) {
    const angle = (index / samples) * Math.PI * 2
    result.push({
      x: point.x + Math.cos(angle) * point.radius,
      y: point.y + Math.sin(angle) * point.radius,
    })
  }

  return result
}

function radialSpread(points: Point[], centroid: Point): number {
  const distances = points.map((point) =>
    Math.hypot(point.x - centroid.x, point.y - centroid.y),
  )
  const minimum = Math.min(...distances)
  const maximum = Math.max(...distances)
  const mean = distances.reduce((sum, value) => sum + value, 0) / distances.length

  return (maximum - minimum) / mean
}

describe('smoothGroupBoundary', () => {
  it('wraps a single node in an irregular, deterministic blob', () => {
    const members = [node(0, 0, 10)]
    const centroid = centroidOf(members)
    const first = smoothGroupBoundary(members, centroid, 'solo')
    const second = smoothGroupBoundary(members, centroid, 'solo')

    expect(first.boundary).toHaveLength(BOUNDARY_SAMPLES)
    expect(first.outline).toHaveLength(BOUNDARY_SAMPLES * CURVE_SEGMENTS)
    expect(first.boundary).toEqual(second.boundary)
    expect(radialSpread(first.boundary, centroid)).toBeGreaterThan(0.35)
    for (const point of first.boundary) {
      const distance = Math.hypot(point.x, point.y)
      expect(distance).toBeGreaterThanOrEqual(10 + BOUNDARY_MARGIN - 1e-6)
      expect(Number.isFinite(distance)).toBe(true)
    }
  })

  it('contains every node disc for a compact cluster', () => {
    const members: BoundaryNode[] = []
    for (let index = 0; index < 45; index += 1) {
      const angle = index * 2.399963
      const radius = Math.sqrt(index) * 18
      members.push(
        node(Math.cos(angle) * radius, Math.sin(angle) * radius, 5 + (index % 4) * 3),
      )
    }
    const centroid = centroidOf(members)
    const { boundary, outline } = smoothGroupBoundary(members, centroid, 'cluster')

    for (const member of members) {
      expect(insidePolygon(member, boundary)).toBe(true)
      for (const edge of rim(member)) {
        expect(insidePolygon(edge, boundary)).toBe(true)
        expect(insidePolygon(edge, outline)).toBe(true)
      }
    }
    expect(radialSpread(boundary, centroid)).toBeGreaterThan(0.3)
  })

  it('keeps two distant nodes inside a non-degenerate outline', () => {
    const members = [node(-100, 0, 10), node(100, 0, 10)]
    const centroid = centroidOf(members)
    const { boundary, outline, radius } = smoothGroupBoundary(members, centroid, 'pair')

    expect(radius).toBeGreaterThan(100)
    for (const member of members) {
      expect(insidePolygon(member, boundary)).toBe(true)
      expect(insidePolygon(member, outline)).toBe(true)
    }
  })

  it('gives different group ids different shapes', () => {
    const members = [node(0, 0, 12), node(30, 10, 8), node(-20, 25, 6)]
    const centroid = centroidOf(members)
    const first = smoothGroupBoundary(members, centroid, 'north')
    const second = smoothGroupBoundary(members, centroid, 'south')

    expect(first.boundary).not.toEqual(second.boundary)
  })

  it('returns empty geometry for an empty group', () => {
    expect(smoothGroupBoundary([], { x: 0, y: 0 }, 'empty')).toEqual({
      boundary: [],
      outline: [],
      radius: 0,
    })
  })
})

describe('centroidOf', () => {
  it('averages the points and handles an empty list', () => {
    expect(centroidOf([])).toEqual({ x: 0, y: 0 })
    expect(
      centroidOf([
        { x: -2, y: 0 },
        { x: 4, y: 3 },
      ]),
    ).toEqual({ x: 1, y: 1.5 })
  })
})

describe('catmullRomClosed', () => {
  it('passes through every control point', () => {
    const controls = [
      { x: -1, y: -1 },
      { x: 1, y: -1 },
      { x: 1, y: 1 },
      { x: -1, y: 1 },
    ]
    const outline = catmullRomClosed(controls)

    controls.forEach((control, index) => {
      expect(outline[index * CURVE_SEGMENTS]).toEqual(control)
    })
  })

  it('returns short inputs unchanged', () => {
    expect(catmullRomClosed([])).toEqual([])
    expect(catmullRomClosed([{ x: 0, y: 0 }])).toHaveLength(1)
  })
})
