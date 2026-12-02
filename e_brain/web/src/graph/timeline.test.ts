import { describe, expect, it } from 'vitest'
import type { GraphNode, GraphResponse } from '../api/graph'
import {
  dimmedIds,
  filterGraph,
  formatRange,
  isInRange,
  timeDomain,
  timeToZ,
  zToTime,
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

describe('axis mapping', () => {
  const min = Date.parse('2020-01-01T00:00:00Z')
  const max = Date.parse('2022-01-01T00:00:00Z')
  const depth = 2000

  it('places the range ends at the ends of the axis', () => {
    expect(timeToZ(min, min, max, depth)).toBe(0)
    expect(timeToZ(max, min, max, depth)).toBe(-depth)
  })

  it('is linear in days', () => {
    const year2021 = Date.parse('2021-01-01T00:00:00Z')

    expect(timeToZ(year2021, min, max, depth)).toBeCloseTo(
      -((year2021 - min) / (max - min)) * depth,
    )
  })

  it('reads the same moment back from a z coordinate', () => {
    const moment = Date.parse('2021-06-15T12:00:00Z')
    const z = timeToZ(moment, min, max, depth)

    expect(zToTime(z, min, max, depth)).toBeCloseTo(moment)
  })

  it('clamps outside the range', () => {
    expect(timeToZ(min - 1000, min, max, depth)).toBe(0)
    expect(timeToZ(max + 1000, min, max, depth)).toBe(-depth)
    expect(zToTime(100, min, max, depth)).toBe(min)
    expect(zToTime(-depth - 100, min, max, depth)).toBe(max)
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
