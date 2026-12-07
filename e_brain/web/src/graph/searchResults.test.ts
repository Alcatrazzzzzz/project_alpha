import { describe, expect, it } from 'vitest'
import type { GraphNode } from '../api/graph'
import type { SearchHit } from '../api/search'
import { classifySearchResults } from './searchResults'

const taskTag = { id: 'task', name: 'Task', color: '#d97757', preset: true }

function hit(overrides: Partial<SearchHit> = {}): SearchHit {
  return {
    id: 'event-1',
    occurred_at: '2026-06-01T10:00:00Z',
    source: 'e_brain.manual',
    source_ref: null,
    title: 'Event',
    snippet: 'Snippet',
    score: 0.01,
    ...overrides,
  }
}

function node(overrides: Partial<GraphNode> = {}): GraphNode {
  return {
    id: 'event-1',
    occurred_at: '2026-06-01T10:00:00Z',
    occurred_until: null,
    source: 'e_brain.manual',
    title: 'Event',
    entity_refs: [],
    tag: taskTag,
    ...overrides,
  }
}

const from = Date.UTC(2026, 0, 1)
const to = Date.UTC(2026, 11, 31)

function context(
  nodes: GraphNode[],
  hiddenTags: ReadonlySet<string> = new Set(),
) {
  return {
    nodeById: new Map(nodes.map((item) => [item.id, item])),
    from,
    to,
    hiddenTags,
  }
}

describe('classifySearchResults', () => {
  it('enriches a visible hit with its tag', () => {
    const [result] = classifySearchResults([hit()], context([node()]))

    expect(result).toMatchObject({
      hidden: false,
      reason: null,
      tag: { id: 'task' },
    })
  })

  it('marks hits from hidden tags', () => {
    const [result] = classifySearchResults(
      [hit()],
      context([node()], new Set(['task'])),
    )

    expect(result).toMatchObject({ hidden: true, reason: 'tag' })
  })

  it('uses the untagged key for events without a tag', () => {
    const [result] = classifySearchResults(
      [hit()],
      context([node({ tag: null })], new Set(['untagged'])),
    )

    expect(result).toMatchObject({ hidden: true, reason: 'tag', tag: null })
  })

  it('marks hits outside the time range', () => {
    const [result] = classifySearchResults(
      [hit({ occurred_at: '2025-06-01T10:00:00Z' })],
      context([node()]),
    )

    expect(result).toMatchObject({ hidden: true, reason: 'range' })
  })

  it('prefers the tag reason over the range reason', () => {
    const [result] = classifySearchResults(
      [hit({ occurred_at: '2025-06-01T10:00:00Z' })],
      context([node()], new Set(['task'])),
    )

    expect(result).toMatchObject({ hidden: true, reason: 'tag' })
  })

  it('keeps hits missing from the graph and still checks the range', () => {
    const [visible] = classifySearchResults([hit()], context([]))
    const [hidden] = classifySearchResults(
      [hit({ occurred_at: '2025-06-01T10:00:00Z' })],
      context([]),
    )

    expect(visible).toMatchObject({ hidden: false, tag: null })
    expect(hidden).toMatchObject({ hidden: true, reason: 'range', tag: null })
  })
})
