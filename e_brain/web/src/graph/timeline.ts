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
export function isInRange(node: GraphNode, from: number, to: number): boolean {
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

/** A year label placed on the timeline depth axis. */
export interface YearMark {
  year: number
  /** World z of the mark, using the same mapping as the graph nodes. */
  z: number
}

/**
 * Places one mark per labeled year on the depth axis.
 *
 * Every mark is anchored at the *start* of its year (January 1, clamped to the
 * range), so the plane between two marks is exactly one calendar year of
 * events. This keeps the marks aligned with the graph nodes' z coordinate and
 * with the year ticks of [`TimelineScrubber`]. Long histories are thinned with
 * [`yearTicks`].
 */
export function yearMarks(
  min: number,
  max: number,
  depth: number,
  maxMarks = 12,
): YearMark[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min || depth <= 0) {
    return []
  }
  const span = max - min
  const marks: YearMark[] = []
  for (const year of yearTicks(min, max, maxMarks)) {
    const boundary = Date.UTC(year, 0, 1)
    if (boundary >= max) {
      continue
    }
    const anchor = Math.max(boundary, min)
    marks.push({ year, z: anchor <= min ? 0 : -((anchor - min) / span) * depth })
  }

  return marks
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
