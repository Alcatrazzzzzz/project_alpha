import { describe, expect, it } from 'vitest'
import type { GraphEdge, GraphNode, GraphResponse } from '../api/graph'
import {
  buildFlatGraph,
  groupKey,
  NODE_CELL,
  NODE_RADIUS_MAX,
  type FlatScene,
} from './flatLayout'
import type { Point } from './hull'

function tag(id: string, name = id, color = '#d97757') {
  return { id, name, color, preset: false }
}

function node(
  id: string,
  occurredAt: string,
  tagId: string | null = null,
  title = id,
): GraphNode {
  return {
    id,
    occurred_at: occurredAt,
    occurred_until: null,
    source: 'test',
    title,
    entity_refs: [],
    tag: tagId ? tag(tagId) : null,
  }
}

function response(nodes: GraphNode[], edges: GraphEdge[] = []): GraphResponse {
  return { nodes, edges, range: { min: null, max: null }, truncated: false }
}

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

function nodeById(scene: FlatScene, id: string) {
  const found = scene.nodes.find((entry) => entry.id === id)
  if (!found) {
    throw new Error(`missing node ${id}`)
  }

  return found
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

describe('groupKey', () => {
  it('uses UTC years', () => {
    expect(groupKey(node('a', '2019-12-31T23:30:00Z'), 'year')).toBe('year:2019')
    expect(groupKey(node('b', '2020-01-01T00:30:00Z'), 'year')).toBe('year:2020')
  })

  it('falls back to an unknown year for invalid dates', () => {
    expect(groupKey(node('a', 'not-a-date'), 'year')).toBe('year:unknown')
  })

  it('keys tags by id and keeps untagged apart', () => {
    expect(groupKey(node('a', '2020-01-01T00:00:00Z', 'task'), 'tag')).toBe('tag:task')
    expect(groupKey(node('b', '2020-01-01T00:00:00Z', null), 'tag')).toBe('tag:untagged')
  })
})

describe('buildFlatGraph — year grouping', () => {
  const data = response([
    node('a', '2021-06-01T00:00:00Z'),
    node('b', '2019-02-01T00:00:00Z'),
    node('c', '2020-04-01T00:00:00Z'),
    node('d', '2021-08-01T00:00:00Z'),
  ])

  it('orders groups chronologically and labels them by year', () => {
    const scene = buildFlatGraph(data, 'year')

    expect(scene.groups.map((group) => group.label)).toEqual(['2019', '2020', '2021'])
    expect(scene.groups.map((group) => group.memberIds)).toEqual([
      ['b'],
      ['c'],
      ['a', 'd'],
    ])
  })

  it('puts unknown years in a final group', () => {
    const scene = buildFlatGraph(
      response([node('a', '2020-01-01T00:00:00Z'), node('b', 'bad-date')]),
      'year',
    )

    expect(scene.groups[scene.groups.length - 1].label).toBe('Unknown year')
  })
})

describe('buildFlatGraph — tag grouping', () => {
  it('merges by tag id and keeps duplicate names as separate groups', () => {
    const data = response([
      node('a', '2020-01-01T00:00:00Z', 'task'),
      node('b', '2020-02-01T00:00:00Z', 'task'),
      node('c', '2020-03-01T00:00:00Z', 'habit'),
    ])
    data.nodes[0].tag = tag('task', 'Task')
    data.nodes[1].tag = tag('task', 'Task')
    data.nodes[2].tag = tag('habit', 'Task', '#6f9e6b')

    const scene = buildFlatGraph(data, 'tag')

    expect(scene.groups).toHaveLength(2)
    const task = scene.groups.find((group) => group.id === 'tag:task')
    expect(task?.memberIds).toEqual(['a', 'b'])
    expect(scene.groups.map((group) => group.label).sort()).toEqual(['Task', 'Task'])
  })

  it('puts untagged events last', () => {
    const scene = buildFlatGraph(
      response([
        node('a', '2020-01-01T00:00:00Z', null),
        node('b', '2020-01-01T00:00:00Z', 'task'),
      ]),
      'tag',
    )

    expect(scene.groups[scene.groups.length - 1].id).toBe('tag:untagged')
    expect(scene.groups[scene.groups.length - 1].label).toBe('Untagged')
  })
})

describe('buildFlatGraph — determinism and placement', () => {
  const nodes = [
    node('a', '2020-01-01T00:00:00Z', 'task'),
    node('b', '2020-02-01T00:00:00Z', 'task'),
    node('c', '2020-03-01T00:00:00Z', 'habit'),
    node('d', '2021-03-01T00:00:00Z', 'habit'),
    node('e', '2021-04-01T00:00:00Z', null),
  ]
  const edges: GraphEdge[] = [
    { parent_id: 'a', child_id: 'b' },
    { parent_id: 'c', child_id: 'd' },
    { parent_id: 'b', child_id: 'missing' },
  ]

  it('returns the same scene twice and ignores input order', () => {
    const first = buildFlatGraph(response(nodes, edges), 'tag')
    const second = buildFlatGraph(response(nodes, edges), 'tag')
    expect(second).toEqual(first)

    const shuffled = buildFlatGraph(
      response([...nodes].reverse(), [...edges].reverse()),
      'tag',
    )
    expect(shuffled.groups).toEqual(first.groups)
    expect(
      shuffled.nodes.map((entry) => entry.id).sort(),
    ).toEqual(first.nodes.map((entry) => entry.id).sort())
    expect(shuffled.nodes.map((entry) => `${entry.id}:${entry.x}:${entry.y}`).sort()).toEqual(
      first.nodes.map((entry) => `${entry.id}:${entry.x}:${entry.y}`).sort(),
    )
  })

  it('drops edges with a missing endpoint and derives degree', () => {
    const scene = buildFlatGraph(response(nodes, edges), 'tag')

    expect(scene.edges).toHaveLength(2)
    expect(nodeById(scene, 'a').degree).toBe(1)
    expect(nodeById(scene, 'b').degree).toBe(1)
    expect(nodeById(scene, 'e').degree).toBe(0)
    expect(scene.maxDegree).toBe(1)
  })

  it('keeps every node inside its group boundary and outline', () => {
    const scene = buildFlatGraph(response(nodes, edges), 'tag')

    for (const group of scene.groups) {
      for (const id of group.memberIds) {
        const entry = nodeById(scene, id)
        const rims = Array.from({ length: 4 }, (_, index) => {
          const angle = (index / 4) * Math.PI * 2

          return {
            x: entry.x + Math.cos(angle) * entry.radius,
            y: entry.y + Math.sin(angle) * entry.radius,
          }
        })
        expect(insidePolygon({ x: entry.x, y: entry.y }, group.boundary)).toBe(true)
        for (const point of rims) {
          expect(insidePolygon(point, group.boundary)).toBe(true)
          expect(insidePolygon(point, group.outline)).toBe(true)
        }
      }
    }
  })

  it('draws irregular, non-circular boundaries for every group', () => {
    const many = Array.from({ length: 70 }, (_, index) =>
      node(
        `s${index}`,
        `2020-${String((index % 12) + 1).padStart(2, '0')}-10T00:00:00Z`,
        index % 3 === 0 ? 'task' : index % 3 === 1 ? 'habit' : null,
      ),
    )
    const scene = buildFlatGraph(response(many), 'tag')

    for (const group of scene.groups) {
      expect(radialSpread(group.boundary, group.centroid)).toBeGreaterThan(0.3)
      expect(radialSpread(group.outline, group.centroid)).toBeGreaterThan(0.2)
    }
    expect(scene.groups[0].boundary).not.toEqual(scene.groups[1].boundary)
  })

  it('places nodes without overlapping and keeps groups apart', () => {
    const many = Array.from({ length: 60 }, (_, index) =>
      node(`n${index}`, `2020-${String((index % 12) + 1).padStart(2, '0')}-10T00:00:00Z`, 'task'),
    )
    many.push(node('other', '2020-05-10T00:00:00Z', 'habit'))
    const scene = buildFlatGraph(response(many), 'tag')

    const group = scene.groups.find((entry) => entry.memberIds.length > 1)
    if (!group) {
      throw new Error('expected a multi-node group')
    }
    const members = group.memberIds.map((id) => nodeById(scene, id))
    for (let first = 0; first < members.length; first += 1) {
      for (let second = first + 1; second < members.length; second += 1) {
        const distance = Math.hypot(
          members[first].x - members[second].x,
          members[first].y - members[second].y,
        )
        expect(distance).toBeGreaterThanOrEqual(2 * NODE_RADIUS_MAX - 1)
      }
    }

    const [left, right] = scene.groups
    for (const point of left.boundary) {
      expect(insidePolygon(point, right.boundary)).toBe(false)
    }
    for (const point of right.boundary) {
      expect(insidePolygon(point, left.boundary)).toBe(false)
    }
  })

  it('produces finite bounds that cover every node', () => {
    const scene = buildFlatGraph(response(nodes, edges), 'tag')
    const { minX, minY, maxX, maxY } = scene.bounds

    expect(Number.isFinite(minX)).toBe(true)
    expect(Number.isFinite(minY)).toBe(true)
    expect(Number.isFinite(maxX)).toBe(true)
    expect(Number.isFinite(maxY)).toBe(true)
    for (const entry of scene.nodes) {
      expect(entry.x).toBeGreaterThanOrEqual(minX)
      expect(entry.x).toBeLessThanOrEqual(maxX)
      expect(entry.y).toBeGreaterThanOrEqual(minY)
      expect(entry.y).toBeLessThanOrEqual(maxY)
    }
  })

  it('handles an empty response', () => {
    const scene = buildFlatGraph(response([]), 'year')

    expect(scene.nodes).toEqual([])
    expect(scene.groups).toEqual([])
    expect(scene.edges).toEqual([])
    expect(scene.bounds).toEqual({ minX: 0, minY: 0, maxX: 0, maxY: 0 })
    expect(scene.maxDegree).toBe(0)
  })

  it('gives a single-node group a closed boundary', () => {
    const scene = buildFlatGraph(response([node('solo', '2020-01-01T00:00:00Z')]), 'year')
    const [group] = scene.groups

    expect(group.boundary.length).toBeGreaterThanOrEqual(3)
    expect(group.outline.length).toBeGreaterThanOrEqual(3)
    expect(Number.isFinite(group.radius)).toBe(true)
    expect(group.radius).toBeGreaterThan(0)
    expect(radialSpread(group.boundary, group.centroid)).toBeGreaterThan(0.35)
  })

  it('keeps spacing constants above the widest node pair', () => {
    expect(NODE_CELL).toBeGreaterThan(2 * NODE_RADIUS_MAX)
  })
})
