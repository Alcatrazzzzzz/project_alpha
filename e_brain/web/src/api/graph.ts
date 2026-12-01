import {
  readArray,
  readBoolean,
  readJsonResponse,
  readNullableString,
  readRecord,
  readString,
  readStringArray,
} from './parse'
import { parseTag, type Tag } from './tags'

export type { Tag }

export interface GraphNode {
  id: string
  occurred_at: string
  occurred_until: string | null
  source: string
  title: string
  entity_refs: string[]
  tag: Tag | null
}

export interface GraphEdge {
  parent_id: string
  child_id: string
}

export interface GraphRange {
  min: string | null
  max: string | null
}

export interface GraphResponse {
  nodes: GraphNode[]
  edges: GraphEdge[]
  range: GraphRange
  truncated: boolean
}

/** Fetches the whole memory graph and validates the fields the UI reads. */
export async function fetchGraph(signal?: AbortSignal): Promise<GraphResponse> {
  const response = await fetch('/graph', { signal })

  return parseGraph(await readJsonResponse(response, 'graph request'))
}

/** Narrows the raw `/graph` payload to a `GraphResponse`. */
export function parseGraph(payload: unknown): GraphResponse {
  const record = readRecord(payload, 'graph response')

  return {
    nodes: readArray(record, 'nodes').map(parseNode),
    edges: readArray(record, 'edges').map(parseEdge),
    range: parseRange(record.range),
    truncated: readBoolean(record, 'truncated'),
  }
}

function parseNode(value: unknown): GraphNode {
  const record = readRecord(value, 'graph node')

  return {
    id: readString(record, 'id'),
    occurred_at: readString(record, 'occurred_at'),
    occurred_until: readNullableString(record, 'occurred_until'),
    source: readString(record, 'source'),
    title: readString(record, 'title'),
    entity_refs: readStringArray(record, 'entity_refs'),
    tag: parseNullableTag(record.tag),
  }
}

function parseNullableTag(value: unknown): Tag | null {
  if (value === null || value === undefined) {
    return null
  }

  return parseTag(value)
}

function parseEdge(value: unknown): GraphEdge {
  const record = readRecord(value, 'graph edge')

  return {
    parent_id: readString(record, 'parent_id'),
    child_id: readString(record, 'child_id'),
  }
}

function parseRange(value: unknown): GraphRange {
  const record = readRecord(value, 'graph range')

  return {
    min: readNullableString(record, 'min'),
    max: readNullableString(record, 'max'),
  }
}
