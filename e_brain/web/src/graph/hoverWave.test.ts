import { describe, expect, it } from 'vitest'
import { planHoverWave, type HoverWaveLink } from './hoverWave'

function link(sourceId: string, targetId: string): HoverWaveLink {
  return { sourceId, targetId }
}

describe('planHoverWave', () => {
  it('never includes the parent edge', () => {
    const links = [link('a', 'b'), link('b', 'c'), link('c', 'd')]

    const wave = planHoverWave('c', links)

    expect(wave).toEqual([{ sourceId: 'c', targetId: 'd', depth: 0 }])
  })

  it('fills descendants one generation at a time', () => {
    const links = [link('r', 'a'), link('r', 'b'), link('b', 'b1')]

    const wave = planHoverWave('r', links)

    expect(wave).toEqual([
      { sourceId: 'r', targetId: 'a', depth: 0 },
      { sourceId: 'r', targetId: 'b', depth: 0 },
      { sourceId: 'b', targetId: 'b1', depth: 1 },
    ])
  })

  it('stops at a leaf', () => {
    const links = [link('r', 'a'), link('r', 'b')]

    expect(planHoverWave('a', links)).toEqual([])
  })

  it('returns nothing for a node without links', () => {
    expect(planHoverWave('lonely', [link('r', 'a')])).toEqual([])
    expect(planHoverWave('lonely', [])).toEqual([])
  })

  it('terminates on cycles and keeps each edge once', () => {
    const links = [link('a', 'b'), link('b', 'c'), link('c', 'a')]

    const wave = planHoverWave('a', links)

    expect(wave).toEqual([
      { sourceId: 'a', targetId: 'b', depth: 0 },
      { sourceId: 'b', targetId: 'c', depth: 1 },
    ])
  })

  it('follows every outgoing link of the hovered node', () => {
    const links = [link('r', 'a'), link('r', 'b'), link('a', 'b')]

    const wave = planHoverWave('a', links)

    expect(wave).toEqual([{ sourceId: 'a', targetId: 'b', depth: 0 }])
  })
})
