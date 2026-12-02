import { describe, expect, it } from 'vitest'
import type { GraphResponse } from '../api/graph'
import { buildGraph, TIMELINE_DEPTH, type GraphNodeObject } from './buildGraph'
import { UNTAGGED_COLOR } from './palette'

function response(overrides: Partial<GraphResponse> = {}): GraphResponse {
  return {
    nodes: [
      {
        id: 'a',
        occurred_at: '2020-01-01T00:00:00Z',
        occurred_until: null,
        source: 'test',
        title: 'First',
        entity_refs: [],
        tag: { id: 'task', name: 'Task', color: '#d97757', preset: true },
      },
      {
        id: 'b',
        occurred_at: '2021-01-01T00:00:00Z',
        occurred_until: null,
        source: 'test',
        title: 'Second',
        entity_refs: [],
        tag: { id: 'task', name: 'Task', color: '#d97757', preset: true },
      },
      {
        id: 'c',
        occurred_at: '2022-01-01T00:00:00Z',
        occurred_until: null,
        source: 'test',
        title: 'Third',
        entity_refs: [],
        tag: null,
      },
    ],
    edges: [
      { parent_id: 'a', child_id: 'b' },
      { parent_id: 'b', child_id: 'c' },
    ],
    range: { min: '2020-01-01T00:00:00Z', max: '2022-01-01T00:00:00Z' },
    truncated: false,
    ...overrides,
  }
}

/** Two components: a chain and a small hub with a sub-branch. */
function layoutResponse(): GraphResponse {
  const tags = new Map<string, { id: string; name: string; color: string; preset: boolean }>()
  const node = (id: string, month: number, tagId: string) => {
    if (!tags.has(tagId)) {
      tags.set(tagId, { id: tagId, name: tagId, color: '#d97757', preset: false })
    }

    return {
      id,
      occurred_at: new Date(Date.UTC(2020, month, 1)).toISOString(),
      occurred_until: null,
      source: 'test',
      title: id,
      entity_refs: [],
      tag: tags.get(tagId) ?? null,
    }
  }

  return {
    nodes: [
      node('a', 0, 'task'),
      node('b', 1, 'event'),
      node('c', 2, 'task'),
      node('d', 2, 'event'),
      node('e', 3, 'task'),
      node('f', 4, 'event'),
      node('g', 5, 'task'),
      node('h', 6, 'event'),
    ],
    edges: [
      { parent_id: 'a', child_id: 'b' },
      { parent_id: 'b', child_id: 'c' },
      { parent_id: 'd', child_id: 'e' },
      { parent_id: 'd', child_id: 'f' },
      { parent_id: 'f', child_id: 'g' },
      { parent_id: 'f', child_id: 'h' },
    ],
    range: { min: '2020-01-01T00:00:00Z', max: '2020-07-01T00:00:00Z' },
    truncated: false,
  }
}

/** Shortest distance between the link segment and the z axis, in the xy plane. */
function distanceToAxis(from: GraphNodeObject, to: GraphNodeObject): number {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const lengthSquared = dx * dx + dy * dy
  const t =
    lengthSquared === 0
      ? 0
      : Math.min(
          Math.max(-(from.x * dx + from.y * dy) / lengthSquared, 0),
          1,
        )
  const x = from.x + dx * t
  const y = from.y + dy * t

  return Math.hypot(x, y)
}

describe('buildGraph', () => {
  it('uses tag colors and falls back to the untagged color', () => {
    const graph = buildGraph(response())

    expect(graph.nodes[0].color).toBe('#d97757')
    expect(graph.nodes[0].tagName).toBe('Task')
    expect(graph.nodes[2].color).toBe(UNTAGGED_COLOR)
    expect(graph.nodes[2].tagName).toBeNull()
  })

  it('derives size from the node degree', () => {
    const graph = buildGraph(response())

    expect(graph.nodes[0].degree).toBe(1)
    expect(graph.nodes[1].degree).toBe(2)
    expect(graph.nodes[2].degree).toBe(1)
    expect(graph.nodes[1].val).toBeGreaterThan(graph.nodes[0].val)
  })

  it('keeps only links whose endpoints exist', () => {
    const graph = buildGraph(
      response({ edges: [{ parent_id: 'a', child_id: 'missing' }] }),
    )

    expect(graph.links).toEqual([])
  })

  it('seeds deterministic positions with a wide random radial spread', () => {
    const first = buildGraph(response())
    const second = buildGraph(response())

    expect(first.nodes.map((node) => [node.x, node.y, node.z])).toEqual(
      second.nodes.map((node) => [node.x, node.y, node.z]),
    )

    const radii = first.nodes.map((node) => Math.hypot(node.x, node.y))
    expect(Math.min(...radii)).toBeGreaterThanOrEqual(130)
    expect(Math.max(...radii)).toBeLessThanOrEqual(620)
    expect(new Set(radii.map((radius) => Math.round(radius))).size).toBeGreaterThan(1)
  })

  it('lays events along the timeline axis by occurred_at', () => {
    const graph = buildGraph(response())
    const start = Date.parse('2020-01-01T00:00:00Z')
    const middle = Date.parse('2021-01-01T00:00:00Z')
    const end = Date.parse('2022-01-01T00:00:00Z')
    const middleDepth = ((middle - start) / (end - start)) * TIMELINE_DEPTH

    expect(graph.nodes[0].z).toBe(0)
    expect(graph.nodes[1].z).toBeCloseTo(-middleDepth)
    expect(graph.nodes[2].z).toBeCloseTo(-TIMELINE_DEPTH)
    expect(graph.nodes.every((node) => node.fz === node.z)).toBe(true)
    expect(graph.timeMin).toBe(start)
    expect(graph.timeMax).toBe(end)
  })

  it('maps dates against the provided store-wide domain', () => {
    const min = Date.parse('2019-01-01T00:00:00Z')
    const max = Date.parse('2023-01-01T00:00:00Z')
    const graph = buildGraph(response(), { min, max })
    const start = Date.parse('2020-01-01T00:00:00Z')
    const end = Date.parse('2022-01-01T00:00:00Z')
    const span = max - min

    expect(graph.timeMin).toBe(min)
    expect(graph.timeMax).toBe(max)
    expect(graph.nodes[0].z).toBeCloseTo(-((start - min) / span) * TIMELINE_DEPTH)
    expect(graph.nodes[2].z).toBeCloseTo(-((end - min) / span) * TIMELINE_DEPTH)
  })

  it('keeps a node on the same z when its neighbours are filtered out', () => {
    const domain = {
      min: Date.parse('2019-01-01T00:00:00Z'),
      max: Date.parse('2023-01-01T00:00:00Z'),
    }
    const full = buildGraph(response(), domain)
    const single = buildGraph(
      response({ nodes: [response().nodes[1]], edges: [] }),
      domain,
    )

    expect(single.nodes[0].z).toBeCloseTo(full.nodes[1].z)
  })

  it('clamps nodes that fall outside the domain to its ends', () => {
    const domain = {
      min: Date.parse('2021-01-01T00:00:00Z'),
      max: Date.parse('2021-06-01T00:00:00Z'),
    }
    const graph = buildGraph(response(), domain)
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    expect(byId.get('a')?.z).toBe(0)
    expect(byId.get('c')?.z).toBe(-TIMELINE_DEPTH)
  })

  it('reports the busiest degree so sizes can be normalized', () => {
    const graph = buildGraph(response())

    expect(graph.maxDegree).toBe(2)
    expect(graph.links).toHaveLength(2)
  })

  it('keeps straight links out of the camera tunnel', () => {
    const graph = buildGraph(layoutResponse())
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    for (const link of graph.links) {
      const source = byId.get(link.sourceId)
      const target = byId.get(link.targetId)
      expect(source).toBeDefined()
      expect(target).toBeDefined()

      expect(
        distanceToAxis(source as GraphNodeObject, target as GraphNodeObject),
      ).toBeGreaterThan(100)
    }
  })

  it('handles an empty graph', () => {
    const graph = buildGraph(
      response({ nodes: [], edges: [], range: { min: null, max: null } }),
    )

    expect(graph.nodes).toEqual([])
    expect(graph.links).toEqual([])
  })
})
