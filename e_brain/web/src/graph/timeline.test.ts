import { describe, expect, it } from 'vitest'
import type { GraphNode, GraphResponse } from '../api/graph'
import {
  dimmedIds,
  filterGraph,
  formatRange,
  isInRange,
  timeDomain,
  yearMarks,
  yearTicks,
} from './timeline'

function node(id: string, occurredAt: string): GraphNode {
  return {
    id,
    occurred_at: occurredAt,
    occurred_until: null,
    source: 'test',
    title: id,
    entity_refs: [],
    tag: null,
  }
}

describe('timeDomain', () => {
  it('uses the store range when present', () => {
    const domain = timeDomain(
      { min: '2020-01-01T00:00:00Z', max: '2022-01-01T00:00:00Z' },
      [node('a', '2021-01-01T00:00:00Z')],
    )

    expect(domain).toEqual({
      min: Date.parse('2020-01-01T00:00:00Z'),
      max: Date.parse('2022-01-01T00:00:00Z'),
    })
  })

  it('falls back to node times', () => {
    const domain = timeDomain({ min: null, max: null }, [
      node('a', '2021-06-01T00:00:00Z'),
      node('b', '2019-06-01T00:00:00Z'),
    ])

    expect(domain?.min).toBe(Date.parse('2019-06-01T00:00:00Z'))
    expect(domain?.max).toBe(Date.parse('2021-06-01T00:00:00Z'))
  })

  it('returns null without valid times', () => {
    expect(timeDomain({ min: null, max: null }, [])).toBeNull()
    expect(timeDomain({ min: 'nope', max: 'nope' }, [])).toBeNull()
  })
})

describe('range helpers', () => {
  const from = Date.parse('2021-01-01T00:00:00Z')
  const to = Date.parse('2021-12-31T23:59:59Z')

  it('treats the range bounds as inclusive', () => {
    expect(isInRange(node('a', '2021-01-01T00:00:00Z'), from, to)).toBe(true)
    expect(isInRange(node('b', '2021-12-31T23:59:59Z'), from, to)).toBe(true)
    expect(isInRange(node('c', '2020-12-31T23:59:59Z'), from, to)).toBe(false)
  })

  it('collects ids outside the range', () => {
    const ids = dimmedIds(
      [
        node('in', '2021-05-01T00:00:00Z'),
        node('out', '2020-05-01T00:00:00Z'),
      ],
      from,
      to,
    )

    expect([...ids]).toEqual(['out'])
  })

  it('filters nodes and drops edges leaving the range', () => {
    const response: GraphResponse = {
      nodes: [
        node('a', '2021-05-01T00:00:00Z'),
        node('b', '2020-05-01T00:00:00Z'),
        node('c', '2021-06-01T00:00:00Z'),
      ],
      edges: [
        { parent_id: 'a', child_id: 'b' },
        { parent_id: 'a', child_id: 'c' },
      ],
      range: { min: '2020-05-01T00:00:00Z', max: '2021-06-01T00:00:00Z' },
      truncated: false,
    }

    const filtered = filterGraph(response, from, to)

    expect(filtered.nodes.map((item) => item.id)).toEqual(['a', 'c'])
    expect(filtered.edges).toEqual([{ parent_id: 'a', child_id: 'c' }])
  })
})

describe('year ticks', () => {
  it('thins years down to the tick budget', () => {
    const ticks = yearTicks(
      Date.parse('2000-01-01T00:00:00Z'),
      Date.parse('2026-01-01T00:00:00Z'),
      10,
    )

    expect(ticks[0]).toBe(2000)
    expect(ticks.length).toBeLessThanOrEqual(10)
    expect(ticks[1] - ticks[0]).toBe(3)
  })

  it('keeps every year for short spans', () => {
    expect(
      yearTicks(Date.parse('2020-01-01T00:00:00Z'), Date.parse('2022-01-01T00:00:00Z')),
    ).toEqual([2020, 2021, 2022])
  })
})

describe('labels', () => {
  it('formats the range in English months', () => {
    const label = formatRange(
      Date.parse('2019-06-01T00:00:00Z'),
      Date.parse('2026-09-01T00:00:00Z'),
    )

    expect(label).toContain('2019')
    expect(label).toContain('2026')
    expect(label).toContain('—')
  })
})

describe('year marks', () => {
  it('places a mark in the middle of every full year', () => {
    const marks = yearMarks(
      Date.parse('2019-01-01T00:00:00Z'),
      Date.parse('2021-01-01T00:00:00Z'),
      1800,
    )

    expect(marks.map((mark) => mark.year)).toEqual([2019, 2020])
    expect(marks[0].z).toBeLessThan(0)
    expect(marks[1].z).toBeLessThan(marks[0].z)
  })

  it('keeps marks inside the depth axis', () => {
    const marks = yearMarks(
      Date.parse('2019-06-01T00:00:00Z'),
      Date.parse('2026-09-01T00:00:00Z'),
      1800,
    )

    expect(marks.length).toBeGreaterThan(1)
    expect(marks.every((mark) => mark.z <= 0 && mark.z >= -1800)).toBe(true)
  })

  it('uses the visible slice of a partial year', () => {
    const marks = yearMarks(
      Date.parse('2021-02-01T00:00:00Z'),
      Date.parse('2021-03-01T00:00:00Z'),
      1800,
    )

    expect(marks.map((mark) => mark.year)).toEqual([2021])
    expect(marks[0].z).toBe(-900)
  })

  it('returns nothing without a positive range', () => {
    expect(yearMarks(0, 0, 1800)).toEqual([])
    expect(yearMarks(10, 5, 1800)).toEqual([])
  })
})
