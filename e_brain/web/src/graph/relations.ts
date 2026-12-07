import type { GraphEdge, GraphNode } from '../api/graph'

/** Direct neighbours of one event inside the loaded graph. */
export interface RelatedNodes {
  parents: GraphNode[]
  children: GraphNode[]
}

/** Collects the direct parent and child nodes of `nodeId` from graph edges. */
export function buildRelations(
  edges: readonly GraphEdge[],
  nodeById: ReadonlyMap<string, GraphNode>,
  nodeId: string,
): RelatedNodes {
  const parentIds = new Set<string>()
  const childIds = new Set<string>()
  for (const edge of edges) {
    if (edge.parent_id === edge.child_id) {
      continue
    }
    if (edge.parent_id === nodeId) {
      childIds.add(edge.child_id)
    }
    if (edge.child_id === nodeId) {
      parentIds.add(edge.parent_id)
    }
  }

  return {
    parents: collectNodes(parentIds, nodeById),
    children: collectNodes(childIds, nodeById),
  }
}

function collectNodes(
  ids: ReadonlySet<string>,
  nodeById: ReadonlyMap<string, GraphNode>,
): GraphNode[] {
  const nodes: GraphNode[] = []
  for (const id of ids) {
    const node = nodeById.get(id)
    if (node) {
      nodes.push(node)
    }
  }

  return nodes.sort(byTime)
}

function timeOf(node: GraphNode): number {
  const time = Date.parse(node.occurred_at)

  return Number.isFinite(time) ? time : 0
}

function byTime(first: GraphNode, second: GraphNode): number {
  return timeOf(first) - timeOf(second) || first.id.localeCompare(second.id)
}
