import { describe, expect, it } from 'vitest'
import { parseGraph } from './graph'

const payload = {
  nodes: [
    {
      id: 'a',
      occurred_at: '2020-01-01T00:00:00Z',
      occurred_until: null,
      source: 'test',
      title: 'First',
      entity_refs: ['entity:one'],
      tag: { id: 'task', name: 'Task', color: '#d97757', preset: true },
    },
    {
      id: 'b',
      occurred_at: '2021-01-01T00:00:00Z',
      occurred_until: '2021-01-02T00:00:00Z',
      source: 'test',
      title: 'Second',
      entity_refs: [],
      tag: null,
    },
  ],
  edges: [{ parent_id: 'a', child_id: 'b' }],
  range: { min: '2020-01-01T00:00:00Z', max: '2021-01-01T00:00:00Z' },
  truncated: false,
}

describe('parseGraph', () => {
  it('maps the snake_case payload', () => {
    const graph = parseGraph(payload)

    expect(graph.nodes).toHaveLength(2)
    expect(graph.nodes[0]).toMatchObject({
      id: 'a',
      occurred_until: null,
      entity_refs: ['entity:one'],
      tag: { id: 'task', color: '#d97757', preset: true },
    })
    expect(graph.nodes[1]).toMatchObject({
      occurred_until: '2021-01-02T00:00:00Z',
      tag: null,
    })
    expect(graph.edges).toEqual([{ parent_id: 'a', child_id: 'b' }])
    expect(graph.range).toEqual({
      min: '2020-01-01T00:00:00Z',
      max: '2021-01-01T00:00:00Z',
    })
    expect(graph.truncated).toBe(false)
  })

  it('rejects a payload without arrays', () => {
    expect(() => parseGraph({ nodes: [], edges: [] })).toThrow()
    expect(() => parseGraph(null)).toThrow()
  })

  it('rejects malformed nodes and tags', () => {
    expect(() =>
      parseGraph({ ...payload, nodes: [{ ...payload.nodes[0], title: 1 }] }),
    ).toThrow()
    expect(() =>
      parseGraph({ ...payload, nodes: [{ ...payload.nodes[0], tag: { id: 'x' } }] }),
    ).toThrow()
  })
})
