import type { LinkObject, NodeObject } from '3d-force-graph'
import type { GraphResponse } from '../api/graph'

/** Color for events without a tag; matches `--color-text-muted`. */
export const UNTAGGED_COLOR = '#9c9c99'

/**
 * World units between the oldest and the newest event on the timeline axis.
 * The whole history is laid out along z so scrolling can travel through it.
 */
export const TIMELINE_DEPTH = 1800

/** A memory event prepared for the force simulation. */
export interface GraphNodeObject {
  id: string
  title: string
  occurredAt: string
  tagName: string | null
  color: string
  val: number
  degree: number
  x: number
  y: number
  z: number
  fz: number
}

/** A child-parent link prepared for the force simulation. */
export interface GraphLinkObject {
  source: string
  target: string
  sourceId: string
  targetId: string
  /** Random arc per edge, so the network reads like scattered constellations. */
  curvature: number
}

/** Node type accepted by `3d-force-graph`. */
export type SimNode = GraphNodeObject & NodeObject

/** Link type accepted by `3d-force-graph`. */
export type SimLink = GraphLinkObject & LinkObject<SimNode>

/** Data ready to be passed to `3d-force-graph`. */
export interface BuiltGraph {
  nodes: SimNode[]
  links: SimLink[]
  timeMin: number
  timeMax: number
}

/**
 * Converts the API response into force-graph data.
 *
 * Positions are seeded deterministically: the angle follows `occurred_at` and
 * the radius is derived from the tag, so clusters stay stable between reloads.
 */
export function buildGraph(response: GraphResponse): BuiltGraph {
  const degree = new Map<string, number>()
  for (const edge of response.edges) {
    degree.set(edge.parent_id, (degree.get(edge.parent_id) ?? 0) + 1)
    degree.set(edge.child_id, (degree.get(edge.child_id) ?? 0) + 1)
  }

  let minTime = Number.POSITIVE_INFINITY
  let maxTime = Number.NEGATIVE_INFINITY
  for (const node of response.nodes) {
    const time = Date.parse(node.occurred_at)
    if (Number.isFinite(time)) {
      minTime = Math.min(minTime, time)
      maxTime = Math.max(maxTime, time)
    }
  }
  if (!Number.isFinite(minTime) || !Number.isFinite(maxTime)) {
    minTime = 0
    maxTime = 0
  }
  const span = Math.max(maxTime - minTime, 1)

  const nodes: SimNode[] = response.nodes.map((node, index) => {
    const time = Date.parse(node.occurred_at)
    const ratio = Number.isFinite(time) ? (time - minTime) / span : 0
    const angle = ((hash(node.id) % 3600) / 3600) * Math.PI * 2 + index * 0.02
    const radius = 90 + (hash(node.tag?.id ?? 'untagged') % 7) * 18
    const nodeDegree = degree.get(node.id) ?? 0
    const z = ratio === 0 ? 0 : -ratio * TIMELINE_DEPTH

    return {
      id: node.id,
      title: node.title,
      occurredAt: node.occurred_at,
      tagName: node.tag?.name ?? null,
      color: node.tag?.color ?? UNTAGGED_COLOR,
      val: 1 + Math.min(nodeDegree, 5) * 0.5,
      degree: nodeDegree,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      z,
      // Pin time to the depth axis so the force layout only arranges x/y.
      fz: z,
    }
  })

  const ids = new Set(response.nodes.map((node) => node.id))
  const links: SimLink[] = response.edges
    .filter((edge) => ids.has(edge.parent_id) && ids.has(edge.child_id))
    .map((edge) => ({
      source: edge.parent_id,
      target: edge.child_id,
      sourceId: edge.parent_id,
      targetId: edge.child_id,
      curvature: curvatureOf(edge.parent_id, edge.child_id),
    }))

  return { nodes, links, timeMin: minTime, timeMax: maxTime }
}

function curvatureOf(parentId: string, childId: string): number {
  const value = hash(`${parentId}->${childId}`) % 1001

  return (value / 1000 - 0.5) * 0.7
}

function hash(value: string): number {
  let result = 0
  for (const character of value) {
    result = (result * 31 + character.charCodeAt(0)) >>> 0
  }

  return result
}
