import { describe, expect, it } from 'vitest'
import type { GraphEdge, GraphNode } from '../api/graph'
import { buildRelations } from './relations'

function node(id: string, occurred_at: string): GraphNode {
  return {
    id,
    occurred_at,
    occurred_until: null,
    source: 'test',
    title: id,
    entity_refs: [],
    tag: null,
  }
}

function mapOf(...nodes: GraphNode[]): ReadonlyMap<string, GraphNode> {
  return new Map(nodes.map((item) => [item.id, item]))
}

describe('buildRelations', () => {
  it('splits parents and children around the node', () => {
    const nodes = mapOf(
      node('parent', '2026-01-01T00:00:00Z'),
      node('center', '2026-02-01T00:00:00Z'),
      node('child', '2026-03-01T00:00:00Z'),
    )
    const edges: GraphEdge[] = [
      { parent_id: 'parent', child_id: 'center' },
      { parent_id: 'center', child_id: 'child' },
    ]

    const relations = buildRelations(edges, nodes, 'center')

    expect(relations.parents.map((item) => item.id)).toEqual(['parent'])
    expect(relations.children.map((item) => item.id)).toEqual(['child'])
  })

  it('keeps every direct parent and sorts children by date', () => {
    const nodes = mapOf(
      node('first', '2026-01-01T00:00:00Z'),
      node('second', '2026-02-01T00:00:00Z'),
      node('center', '2026-03-01T00:00:00Z'),
      node('later-child', '2026-06-01T00:00:00Z'),
      node('early-child', '2026-04-01T00:00:00Z'),
    )
    const edges: GraphEdge[] = [
      { parent_id: 'second', child_id: 'center' },
      { parent_id: 'first', child_id: 'center' },
      { parent_id: 'center', child_id: 'later-child' },
      { parent_id: 'center', child_id: 'early-child' },
    ]

    const relations = buildRelations(edges, nodes, 'center')

    expect(relations.parents.map((item) => item.id)).toEqual(['first', 'second'])
    expect(relations.children.map((item) => item.id)).toEqual([
      'early-child',
      'later-child',
    ])
  })

  it('ignores edges to nodes missing from the graph', () => {
    const nodes = mapOf(node('center', '2026-02-01T00:00:00Z'))
    const edges: GraphEdge[] = [
      { parent_id: 'unknown', child_id: 'center' },
      { parent_id: 'center', child_id: 'also-unknown' },
    ]

    expect(buildRelations(edges, nodes, 'center')).toEqual({
      parents: [],
      children: [],
    })
  })

  it('returns empty lists for an isolated node', () => {
    const nodes = mapOf(
      node('center', '2026-02-01T00:00:00Z'),
      node('other', '2026-02-01T00:00:00Z'),
    )
    const edges: GraphEdge[] = [{ parent_id: 'other', child_id: 'other' }]

    expect(buildRelations(edges, nodes, 'center')).toEqual({
      parents: [],
      children: [],
    })
  })

  it('drops self-loops and duplicate edges', () => {
    const nodes = mapOf(
      node('center', '2026-02-01T00:00:00Z'),
      node('child', '2026-03-01T00:00:00Z'),
    )
    const edges: GraphEdge[] = [
      { parent_id: 'center', child_id: 'center' },
      { parent_id: 'center', child_id: 'child' },
      { parent_id: 'center', child_id: 'child' },
    ]

    const relations = buildRelations(edges, nodes, 'center')

    expect(relations.parents).toEqual([])
    expect(relations.children.map((item) => item.id)).toEqual(['child'])
  })
})
