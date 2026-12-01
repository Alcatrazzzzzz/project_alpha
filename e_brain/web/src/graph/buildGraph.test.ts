import { describe, expect, it } from 'vitest'
import type { GraphResponse } from '../api/graph'
import { buildGraph, TIMELINE_DEPTH, UNTAGGED_COLOR } from './buildGraph'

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

  it('seeds deterministic positions and keeps one radius per tag', () => {
    const first = buildGraph(response())
    const second = buildGraph(response())

    expect(first.nodes.map((node) => [node.x, node.y, node.z])).toEqual(
      second.nodes.map((node) => [node.x, node.y, node.z]),
    )

    const firstRadius = Math.hypot(first.nodes[0].x, first.nodes[0].y)
    const secondRadius = Math.hypot(first.nodes[1].x, first.nodes[1].y)
    expect(Math.abs(firstRadius - secondRadius)).toBeLessThan(1e-9)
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

  it('gives every link a gentle random curvature', () => {
    const graph = buildGraph(response())

    expect(graph.links).toHaveLength(2)
    for (const link of graph.links) {
      expect(Math.abs(link.curvature)).toBeLessThanOrEqual(0.35)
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
