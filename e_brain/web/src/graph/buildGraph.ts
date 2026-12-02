import type { LinkObject, NodeObject } from '3d-force-graph'
import type { GraphResponse } from '../api/graph'
import type { TimeDomain } from './timeline'

/** Color for events without a tag; matches `--color-text-muted`. */
export const UNTAGGED_COLOR = '#9c9c99'

/**
 * World units between the oldest and the newest event on the timeline axis.
 * The whole history is laid out along z so scrolling can travel through it.
 * Kept deep enough that crossing one year takes a few wheel scrolls, matching
 * the pace of the reference timeline.
 */
export const TIMELINE_DEPTH = 5400

/**
 * Nodes sit at least `RING_MIN` away from the time axis, so the camera travels
 * down an empty core and never passes through a node.
 */
const RING_MIN = 130
/** Far edge of the random radial band; the spread is what makes links zigzag. */
const RING_MAX = 620

/**
 * Widest angular wedge one connected group may occupy. Straight links inside a
 * group span at most this arc, so their chords stay `RING_MIN * cos(wedge/2)`
 * away from the axis at worst — well outside the camera's tunnel.
 */
export const MAX_GROUP_WEDGE = (135 * Math.PI) / 180
/** Minimum blank arc between two groups, radians. */
const GROUP_GAP_MIN = 0.035
/** Angular jitter inside a wedge, as a share of the wedge width. */
const WEDGE_JITTER = 0.2
/** Extra per-node angular wobble, radians, independent of the wedge width. */
const WEDGE_WOBBLE = 0.12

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
  fx: number
  fy: number
  fz: number
}

/** A child-parent link prepared for the force simulation. */
export interface GraphLinkObject {
  source: string
  target: string
  sourceId: string
  targetId: string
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
  /** Busiest node degree, used to scale node sizes and pick labeled hubs. */
  maxDegree: number
}

interface LayoutEdge {
  parentId: string
  childId: string
}

/**
 * Converts the API response into force-graph data.
 *
 * Nodes are pinned onto a hollow tube around the time axis, like the reference
 * timeline: the depth is the date, the radius depends on the tag, and the angle
 * comes from a group layout. Every connected component gets its own angular
 * wedge and is laid out recursively inside it, so straight parent-child lines
 * stay on the ring and never cut through the empty tunnel the camera flies down.
 *
 * `domain` is the store-wide time range shown by the timeline. Passing it keeps
 * the date-to-z mapping stable when the graph is filtered: nodes outside the
 * domain clamp to the ends instead of rescaling, so a node never jumps in time
 * merely because its neighbours are hidden. Without it the node bounds are used.
 */
export function buildGraph(
  response: GraphResponse,
  domain?: TimeDomain | null,
): BuiltGraph {
  const degree = new Map<string, number>()
  for (const edge of response.edges) {
    degree.set(edge.parent_id, (degree.get(edge.parent_id) ?? 0) + 1)
    degree.set(edge.child_id, (degree.get(edge.child_id) ?? 0) + 1)
  }

  let minTime = Number.POSITIVE_INFINITY
  let maxTime = Number.NEGATIVE_INFINITY
  let hasDomain = false
  if (domain !== null && domain !== undefined) {
    if (
      Number.isFinite(domain.min) &&
      Number.isFinite(domain.max) &&
      domain.max > domain.min
    ) {
      minTime = domain.min
      maxTime = domain.max
      hasDomain = true
    }
  }
  const times = new Map<string, number>()
  for (const node of response.nodes) {
    const time = Date.parse(node.occurred_at)
    if (Number.isFinite(time)) {
      times.set(node.id, time)
      if (!hasDomain) {
        minTime = Math.min(minTime, time)
        maxTime = Math.max(maxTime, time)
      }
    }
  }
  if (!Number.isFinite(minTime) || !Number.isFinite(maxTime)) {
    minTime = 0
    maxTime = 0
  }
  const span = Math.max(maxTime - minTime, 1)

  const ids = new Set(response.nodes.map((node) => node.id))
  const edges: LayoutEdge[] = response.edges
    .filter((edge) => ids.has(edge.parent_id) && ids.has(edge.child_id))
    .map((edge) => ({ parentId: edge.parent_id, childId: edge.child_id }))

  const layout = layoutAngles(response.nodes.map((node) => node.id), edges, times)

  const nodes: SimNode[] = response.nodes.map((node) => {
    const time = times.get(node.id) ?? minTime
    const ratio = Number.isFinite(time)
      ? Math.min(Math.max((time - minTime) / span, 0), 1)
      : 0
    const angle = layout.get(node.id) ?? 0
    // Random radius: neighbours in a chain land in different radial bands, so
    // the edges zigzag across the ring instead of running parallel to time.
    const radius = RING_MIN + unit(hash(`${node.id}|radius`)) * (RING_MAX - RING_MIN)
    const nodeDegree = degree.get(node.id) ?? 0
    const z = ratio <= 0 ? 0 : -ratio * TIMELINE_DEPTH
    const x = Math.cos(angle) * radius
    const y = Math.sin(angle) * radius

    return {
      id: node.id,
      title: node.title,
      occurredAt: node.occurred_at,
      tagName: node.tag?.name ?? null,
      color: node.tag?.color ?? UNTAGGED_COLOR,
      val: 1 + Math.min(nodeDegree, 5) * 0.5,
      degree: nodeDegree,
      x,
      y,
      z,
      // Pin all axes so the node stays on its ring around the time axis.
      fx: x,
      fy: y,
      fz: z,
    }
  })

  const links: SimLink[] = edges.map((edge) => ({
    source: edge.parentId,
    target: edge.childId,
    sourceId: edge.parentId,
    targetId: edge.childId,
  }))

  let maxDegree = 0
  for (const node of nodes) {
    maxDegree = Math.max(maxDegree, node.degree)
  }

  return { nodes, links, timeMin: minTime, timeMax: maxTime, maxDegree }
}

/**
 * Assigns every node an angle on the ring.
 *
 * Connected components are packed around the circle as contiguous wedges, each
 * capped at [`MAX_GROUP_WEDGE`]. Inside a wedge the component is laid out like a
 * sunburst: a node sits at the center of its subtree's wedge and its children
 * partition that wedge, so parent-child angles never drift far apart. A small
 * per-node wobble adds the zigzag that keeps chains from reading as a rail.
 */
function layoutAngles(
  nodeIds: string[],
  edges: LayoutEdge[],
  times: Map<string, number>,
): Map<string, number> {
  const angles = new Map<string, number>()
  if (nodeIds.length === 0) {
    return angles
  }

  const neighbours = new Map<string, string[]>()
  const childrenOf = new Map<string, string[]>()
  const parentOf = new Map<string, string>()
  const addTo = (map: Map<string, string[]>, key: string, value: string) => {
    const list = map.get(key)
    if (list) {
      list.push(value)
    } else {
      map.set(key, [value])
    }
  }

  for (const { parentId, childId } of edges) {
    addTo(neighbours, parentId, childId)
    addTo(neighbours, childId, parentId)
    if (!parentOf.has(childId)) {
      parentOf.set(childId, parentId)
      addTo(childrenOf, parentId, childId)
    }
  }

  const byTime = (a: string, b: string) =>
    (times.get(a) ?? 0) - (times.get(b) ?? 0) || a.localeCompare(b)
  for (const list of childrenOf.values()) {
    list.sort(byTime)
  }

  // Components, in a deterministic order so the same data always looks the same.
  const componentOf = new Map<string, number>()
  const components: string[][] = []
  for (const id of nodeIds) {
    if (componentOf.has(id)) {
      continue
    }
    const members: string[] = []
    const stack = [id]
    componentOf.set(id, components.length)
    while (stack.length > 0) {
      const current = stack.pop() as string
      members.push(current)
      for (const next of neighbours.get(current) ?? []) {
        if (!componentOf.has(next)) {
          componentOf.set(next, components.length)
          stack.push(next)
        }
      }
    }
    components.push(members)
  }

  const earliest = (members: string[]) =>
    Math.min(...members.map((id) => times.get(id) ?? 0))
  components.sort(
    (a, b) =>
      b.length - a.length || earliest(a) - earliest(b) || a[0].localeCompare(b[0]),
  )

  const gapCount = components.length
  const available = Math.PI * 2 - GROUP_GAP_MIN * gapCount
  const weights = components.map((members) => members.length)
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0) || 1
  const wedges = weights.map((weight) =>
    Math.min((available * weight) / totalWeight, MAX_GROUP_WEDGE),
  )
  const remaining = Math.max(Math.PI * 2 - wedges.reduce((sum, w) => sum + w, 0), 0)
  const gap = gapCount > 0 ? remaining / gapCount : 0

  let cursor = 0
  components.forEach((members, index) => {
    cursor += gap / 2
    placeComponent(members, cursor, wedges[index], {
      angles,
      childrenOf,
      parentOf,
      byTime,
    })
    cursor += wedges[index] + gap / 2
  })

  return angles
}

interface PlaceContext {
  angles: Map<string, number>
  childrenOf: Map<string, string[]>
  parentOf: Map<string, string>
  byTime: (a: string, b: string) => number
}

function placeComponent(
  members: string[],
  start: number,
  width: number,
  context: PlaceContext,
): void {
  const inComponent = new Set(members)
  const sizes = new Map<string, number>()
  const placed = new Set<string>()

  const sizeOf = (id: string): number => {
    const cached = sizes.get(id)
    if (cached !== undefined) {
      return cached
    }
    sizes.set(id, 1)
    let size = 1
    for (const child of context.childrenOf.get(id) ?? []) {
      if (inComponent.has(child) && !placed.has(child)) {
        size += sizeOf(child)
      }
    }
    sizes.set(id, size)

    return size
  }

  const roots = members
    .filter((id) => context.parentOf.get(id) === undefined)
    .sort(context.byTime)
  const reached = new Set<string>()

  const place = (id: string, wedgeStart: number, wedgeWidth: number) => {
    if (placed.has(id)) {
      return
    }
    placed.add(id)
    reached.add(id)

    const jitter = ((hash(id) % 1000) / 1000 - 0.5) * wedgeWidth * WEDGE_JITTER
    const wobble = (unit(hash(`${id}|wobble`)) - 0.5) * WEDGE_WOBBLE
    context.angles.set(id, wedgeStart + wedgeWidth / 2 + jitter + wobble)

    const children = (context.childrenOf.get(id) ?? []).filter(
      (child) => inComponent.has(child) && !placed.has(child),
    )
    const total = children.reduce((sum, child) => sum + sizeOf(child), 0)
    let childCursor = wedgeStart
    for (const child of children) {
      if (placed.has(child)) {
        continue
      }
      const childWidth = total > 0 ? (wedgeWidth * sizeOf(child)) / total : 0
      place(child, childCursor, childWidth)
      childCursor += childWidth
    }
  }

  const rootTotal = roots.reduce((sum, id) => sum + sizeOf(id), 0) || 1
  let rootCursor = start
  for (const root of roots) {
    const rootWidth = (width * sizeOf(root)) / rootTotal
    place(root, rootCursor, rootWidth)
    rootCursor += rootWidth
  }

  // Cycles (data is expected to be a forest) still have to end up somewhere.
  const leftovers = members
    .filter((id) => !reached.has(id))
    .sort(context.byTime)
  let leftoverCursor = start
  for (const id of leftovers) {
    const step = width / Math.max(leftovers.length, 1)
    place(id, leftoverCursor, step)
    leftoverCursor += step
  }
}

function hash(value: string): number {
  let result = 0
  for (const character of value) {
    result = (result * 31 + character.charCodeAt(0)) >>> 0
  }

  return result
}

/** Maps a 32-bit hash to `[0, 1)`. */
function unit(value: number): number {
  return value / 4294967296
}
