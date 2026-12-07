import type { GraphNode, GraphRange, GraphResponse } from '../api/graph'

/** Time span of the whole store, in milliseconds. */
export interface TimeDomain {
  min: number
  max: number
}

/** Parses an ISO timestamp into milliseconds, or `null` when it is invalid. */
export function parseTime(value: string | null): number | null {
  if (!value) {
    return null
  }
  const time = Date.parse(value)

  return Number.isFinite(time) ? time : null
}

/** Builds the timeline domain from the API range, falling back to node times. */
export function timeDomain(range: GraphRange, nodes: GraphNode[]): TimeDomain | null {
  const times: number[] = []
  for (const node of nodes) {
    const time = parseTime(node.occurred_at)
    if (time !== null) {
      times.push(time)
    }
  }

  let min = parseTime(range.min)
  let max = parseTime(range.max)
  if (min === null && times.length > 0) {
    min = Math.min(...times)
  }
  if (max === null && times.length > 0) {
    max = Math.max(...times)
  }
  if (min === null || max === null) {
    return null
  }
  if (min > max) {
    return { min: max, max: min }
  }

  return { min, max }
}

/** Whether the event's `occurred_at` falls inside the inclusive range. */
export function isInRange(
  node: Pick<GraphNode, 'occurred_at'>,
  from: number,
  to: number,
): boolean {
  const time = parseTime(node.occurred_at)

  return time !== null && time >= from && time <= to
}

/** Ids of nodes that fall outside the inclusive range. */
export function dimmedIds(nodes: GraphNode[], from: number, to: number): Set<string> {
  const ids = new Set<string>()
  for (const node of nodes) {
    if (!isInRange(node, from, to)) {
      ids.add(node.id)
    }
  }

  return ids
}

/** Narrows the graph to nodes inside the range and the edges between them. */
export function filterGraph(response: GraphResponse, from: number, to: number): GraphResponse {
  const nodes = response.nodes.filter((node) => isInRange(node, from, to))
  const ids = new Set(nodes.map((node) => node.id))

  return {
    ...response,
    nodes,
    edges: response.edges.filter(
      (edge) => ids.has(edge.parent_id) && ids.has(edge.child_id),
    ),
  }
}

/** Years that get a tick, thinned out so labels do not overlap. */
export function yearTicks(min: number, max: number, maxTicks = 10): number[] {
  const startYear = new Date(min).getUTCFullYear()
  const endYear = new Date(max).getUTCFullYear()
  if (endYear < startYear) {
    return []
  }

  const total = endYear - startYear + 1
  const step = Math.max(1, Math.ceil(total / maxTicks))
  const ticks: number[] = []
  for (let year = startYear; year <= endYear; year += step) {
    ticks.push(year)
  }

  return ticks
}

/**
 * Maps a moment to its coordinate on the timeline depth axis.
 *
 * The axis is linear in days: `min` sits at `z = 0` and `max` at `z = -depth`.
 * Graph nodes and the year label both use this single mapping, so events, year
 * boundaries and the label can never drift apart.
 */
export function timeToZ(
  time: number,
  min: number,
  max: number,
  depth: number,
): number {
  const span = Math.max(max - min, 1)
  const ratio = Math.min(Math.max((time - min) / span, 0), 1)

  return ratio <= 0 ? 0 : -ratio * depth
}

/** Reads the moment at a depth-axis coordinate; inverse of [`timeToZ`]. */
export function zToTime(
  z: number,
  min: number,
  max: number,
  depth: number,
): number {
  const span = Math.max(max - min, 1)
  const ratio = Math.min(Math.max(-z / Math.max(depth, 1), 0), 1)

  return min + ratio * span
}

/** Human-readable range label such as `Jan 2019 — Sep 2026`. */
export function formatRange(from: number, to: number): string {
  return `${formatMonth(from)} — ${formatMonth(to)}`
}

function formatMonth(time: number): string {
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(time))
}
