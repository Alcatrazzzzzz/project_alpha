import type { GraphNode, GraphResponse } from '../api/graph'
import {
  BOUNDARY_BULGE,
  BOUNDARY_BULGE_MIN_BASE,
  BOUNDARY_MARGIN,
  centroidOf,
  smoothGroupBoundary,
  type BoundaryNode,
  type Point,
} from './hull'
import { ACCENT_COLOR, CORE_COLOR, mixHex, UNTAGGED_COLOR } from './palette'
import { hashString, unit } from './random'

/** Which dimension the flat map groups nodes by. */
export type GroupingMode = 'year' | 'tag'

/** Golden angle; spreads points evenly in a disc without random jitter. */
export const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
/** Smallest and largest world radius of a node disc. */
export const NODE_RADIUS_MIN = 5
export const NODE_RADIUS_MAX = 14
/** Distance between two phyllotaxis steps; keeps node discs from overlapping. */
export const NODE_CELL = 34
/** Blank space kept between two group boundaries. */
export const GROUP_GAP = 56
/** Extra room around the scene for labels and the fit camera. */
export const SCENE_MARGIN = 48
/** How far a group may be stretched along a random axis. */
const STRETCH_SPAN = 0.35
/** Lower and upper extra radius of the organically lobed node cloud. */
const LOBE_AMP_MIN = 0.12
const LOBE_AMP_SPAN = 0.18

export interface FlatNode {
  id: string
  title: string
  occurredAt: string
  color: string
  degree: number
  radius: number
  groupId: string
  x: number
  y: number
}

export interface FlatEdge {
  sourceId: string
  targetId: string
}

export interface FlatGroup {
  id: string
  label: string
  color: string
  orderKey: string
  memberIds: string[]
  centroid: Point
  radius: number
  boundary: Point[]
  outline: Point[]
  labelPos: Point
}

export interface FlatScene {
  nodes: FlatNode[]
  edges: FlatEdge[]
  groups: FlatGroup[]
  bounds: { minX: number; minY: number; maxX: number; maxY: number }
  maxDegree: number
}

interface Bucket {
  id: string
  orderKey: string
  /** 0 sorts before 1; "unknown"/"untagged" groups use 1 to stay last. */
  sortKind: number
  /** Numeric key: the year for chronological order, 0 for named groups. */
  sortNumber: number
  label: string
  color: string
  nodes: GraphNode[]
}

interface PlacedGroup {
  bucket: Bucket
  center: Point
  outerRadius: number
  local: Map<string, Point>
}

/** Stable group key for a node under the chosen grouping mode. */
export function groupKey(node: GraphNode, mode: GroupingMode): string {
  if (mode === 'tag') {
    return node.tag ? `tag:${node.tag.id}` : 'tag:untagged'
  }
  const time = Date.parse(node.occurred_at)
  if (!Number.isFinite(time)) {
    return 'year:unknown'
  }

  return `year:${new Date(time).getUTCFullYear()}`
}

/**
 * Builds the flat grouped scene.
 *
 * Groups are packed as non-overlapping discs with a deterministic golden-angle
 * spiral; nodes sit inside their disc on a phyllotaxis spiral ordered by time.
 * The result depends only on the response contents, not on its node order, so
 * refetches and isolated selections never reshuffle the map unpredictably.
 */
export function buildFlatGraph(response: GraphResponse, mode: GroupingMode): FlatScene {
  const ids = new Set(response.nodes.map((node) => node.id))
  const degree = new Map<string, number>()
  const edges: FlatEdge[] = []
  for (const edge of response.edges) {
    if (!ids.has(edge.parent_id) || !ids.has(edge.child_id)) {
      continue
    }
    degree.set(edge.parent_id, (degree.get(edge.parent_id) ?? 0) + 1)
    degree.set(edge.child_id, (degree.get(edge.child_id) ?? 0) + 1)
    edges.push({ sourceId: edge.parent_id, targetId: edge.child_id })
  }

  let maxDegree = 0
  for (const value of degree.values()) {
    maxDegree = Math.max(maxDegree, value)
  }
  const scaleDegree = Math.max(maxDegree, 1)

  const buckets = bucketNodes(response.nodes, mode)
  const placed = placeGroups(buckets)
  const ordered = orderPlaced(placed)

  const nodes: FlatNode[] = []
  const groups: FlatGroup[] = ordered.map((group, index) => {
    const color = groupColor(group.bucket, index, ordered.length)
    const memberIds: string[] = []
    const memberPoints: BoundaryNode[] = []

    for (const node of group.bucket.nodes) {
      const point = group.local.get(node.id) ?? { x: 0, y: 0 }
      const nodeDegree = degree.get(node.id) ?? 0
      const norm = Math.min(nodeDegree, scaleDegree) / scaleDegree
      const radius =
        NODE_RADIUS_MIN + (NODE_RADIUS_MAX - NODE_RADIUS_MIN) * Math.pow(norm, 1.5)
      const x = group.center.x + point.x
      const y = group.center.y + point.y
      memberIds.push(node.id)
      memberPoints.push({ x, y, radius })
      nodes.push({
        id: node.id,
        title: node.title,
        occurredAt: node.occurred_at,
        color,
        degree: nodeDegree,
        radius,
        groupId: group.bucket.id,
        x,
        y,
      })
    }

    const centroid = centroidOf(memberPoints)
    const { boundary, outline, radius } = smoothGroupBoundary(
      memberPoints,
      centroid,
      group.bucket.id,
    )
    const top = Math.max(...boundary.map((point) => point.y))

    return {
      id: group.bucket.id,
      label: group.bucket.label,
      color,
      orderKey: group.bucket.orderKey,
      memberIds,
      centroid,
      radius,
      boundary,
      outline,
      labelPos: { x: centroid.x, y: top + 26 },
    }
  })

  return {
    nodes,
    edges,
    groups,
    bounds: sceneBounds(groups),
    maxDegree,
  }
}

function bucketNodes(nodes: GraphNode[], mode: GroupingMode): Bucket[] {
  const buckets = new Map<string, Bucket>()
  for (const node of nodes) {
    const key = groupKey(node, mode)
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = describeBucket(key, node, mode)
      buckets.set(key, bucket)
    }
    bucket.nodes.push(node)
  }

  const byTime = (a: GraphNode, b: GraphNode) => {
    const first = Date.parse(a.occurred_at)
    const second = Date.parse(b.occurred_at)
    const left = Number.isFinite(first) ? first : Number.POSITIVE_INFINITY
    const right = Number.isFinite(second) ? second : Number.POSITIVE_INFINITY

    return left - right || a.id.localeCompare(b.id)
  }

  const result = [...buckets.values()]
  for (const bucket of result) {
    bucket.nodes.sort(byTime)
  }

  return result.sort(compareBuckets)
}

function describeBucket(key: string, node: GraphNode, mode: GroupingMode): Bucket {
  if (mode === 'tag') {
    if (!node.tag) {
      return {
        id: key,
        orderKey: 'untagged',
        sortKind: 1,
        sortNumber: 0,
        label: 'Untagged',
        color: UNTAGGED_COLOR,
        nodes: [],
      }
    }

    return {
      id: key,
      orderKey: node.tag.name,
      sortKind: 0,
      sortNumber: 0,
      label: node.tag.name,
      color: node.tag.color,
      nodes: [],
    }
  }

  if (key === 'year:unknown') {
    return {
      id: key,
      orderKey: 'unknown',
      sortKind: 1,
      sortNumber: 0,
      label: 'Unknown year',
      color: mixHex(ACCENT_COLOR, CORE_COLOR, 0.2),
      nodes: [],
    }
  }

  const year = key.slice('year:'.length)

  return {
    id: key,
    orderKey: year,
    sortKind: 0,
    sortNumber: Number(year),
    label: year,
    color: ACCENT_COLOR,
    nodes: [],
  }
}

function compareBuckets(first: Bucket, second: Bucket): number {
  return (
    first.sortKind - second.sortKind ||
    first.sortNumber - second.sortNumber ||
    first.label.localeCompare(second.label) ||
    first.id.localeCompare(second.id)
  )
}

/**
 * Places every group as a non-overlapping disc. The first group sits at the
 * origin; each next one walks a golden-angle spiral until it clears all discs
 * already placed. Deterministic because the order of groups is deterministic.
 */
function placeGroups(buckets: Bucket[]): PlacedGroup[] {
  const placed: PlacedGroup[] = []

  for (const bucket of buckets) {
    const local = new Map<string, Point>()
    const count = bucket.nodes.length
    const rotation = unit(hashString(`rotate|${bucket.id}`)) * Math.PI * 2
    const stretch = 1 + unit(hashString(`stretch|${bucket.id}`)) * STRETCH_SPAN
    const axis = unit(hashString(`axis|${bucket.id}`)) * Math.PI * 2
    const axisX = Math.cos(axis)
    const axisY = Math.sin(axis)
    const lobeFrequency = 2 + Math.floor(unit(hashString(`lobe|${bucket.id}`)) * 2)
    const lobeAmplitude =
      LOBE_AMP_MIN + unit(hashString(`lobeamp|${bucket.id}`)) * LOBE_AMP_SPAN
    const lobePhase = unit(hashString(`lobephase|${bucket.id}`)) * Math.PI * 2
    let maxLocal = 0
    for (let index = 0; index < count; index += 1) {
      const radius = NODE_CELL * Math.sqrt(index)
      const angle = index * GOLDEN_ANGLE + rotation
      // The lobe only ever grows the radius, so node spacing never shrinks.
      const lobe =
        1 + lobeAmplitude * (0.5 + 0.5 * Math.sin(lobeFrequency * angle + lobePhase))
      const baseX = Math.cos(angle) * radius * lobe
      const baseY = Math.sin(angle) * radius * lobe
      // Stretch along a random axis; the other axis stays at scale one.
      const along = baseX * axisX + baseY * axisY
      const across = -baseX * axisY + baseY * axisX
      const stretched = along * stretch
      const x = stretched * axisX - across * axisY
      const y = stretched * axisY + across * axisX
      local.set(bucket.nodes[index].id, { x, y })
      maxLocal = Math.max(maxLocal, Math.hypot(x, y))
    }
    const extent = maxLocal + NODE_RADIUS_MAX
    const bulgeBase = Math.max(extent, BOUNDARY_BULGE_MIN_BASE)
    const outerRadius =
      extent + BOUNDARY_MARGIN + BOUNDARY_BULGE * bulgeBase + 2

    let center: Point = { x: 0, y: 0 }
    if (placed.length > 0) {
      let largest = 0
      for (const group of placed) {
        largest = Math.max(largest, group.outerRadius)
      }
      const step = 0.5 * (outerRadius + largest) + GROUP_GAP / 2
      let attempt = 0
      while (attempt < 100_000) {
        const distance = step * Math.sqrt(attempt)
        const angle = attempt * GOLDEN_ANGLE + placed.length * 0.7
        const candidate = {
          x: Math.cos(angle) * distance,
          y: Math.sin(angle) * distance,
        }
        if (clears(candidate, outerRadius, placed)) {
          center = candidate
          break
        }
        attempt += 1
      }
    }

    placed.push({ bucket, center, outerRadius, local })
  }

  return placed
}

function clears(candidate: Point, radius: number, placed: PlacedGroup[]): boolean {
  for (const group of placed) {
    const distance = Math.hypot(
      candidate.x - group.center.x,
      candidate.y - group.center.y,
    )
    if (distance < radius + group.outerRadius + GROUP_GAP) {
      return false
    }
  }

  return true
}

/** Chronological years first, tags by name, "unknown"/"untagged" last. */
function orderPlaced(placed: PlacedGroup[]): PlacedGroup[] {
  return placed.slice().sort((first, second) => {
    return (
      compareBuckets(first.bucket, second.bucket) ||
      first.center.y - second.center.y ||
      first.center.x - second.center.x
    )
  })
}

/** Tag groups keep their tag color; years fade along a warm accent ramp. */
function groupColor(bucket: Bucket, index: number, total: number): string {
  if (!bucket.id.startsWith('year:')) {
    return bucket.color
  }
  const share = total <= 1 ? 0 : index / (total - 1)

  return mixHex(ACCENT_COLOR, CORE_COLOR, share * 0.35)
}

function sceneBounds(groups: FlatGroup[]): FlatScene['bounds'] {
  if (groups.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  }
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const group of groups) {
    for (const point of group.boundary) {
      minX = Math.min(minX, point.x)
      minY = Math.min(minY, point.y)
      maxX = Math.max(maxX, point.x)
      maxY = Math.max(maxY, point.y)
    }
    minX = Math.min(minX, group.labelPos.x)
    maxX = Math.max(maxX, group.labelPos.x)
    maxY = Math.max(maxY, group.labelPos.y)
  }

  return {
    minX: minX - SCENE_MARGIN,
    minY: minY - SCENE_MARGIN,
    maxX: maxX + SCENE_MARGIN,
    maxY: maxY + SCENE_MARGIN,
  }
}
