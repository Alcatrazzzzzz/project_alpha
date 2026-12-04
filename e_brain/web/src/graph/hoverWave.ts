/** Minimal link shape the hover wave needs. */
export interface HoverWaveLink {
  sourceId: string
  targetId: string
}

/** One edge of the wave and the generation it belongs to. */
export interface HoverWaveEntry {
  sourceId: string
  targetId: string
  /** Edges between the hovered node and this edge's parent end. */
  depth: number
}

/**
 * Plans which links light up when a node is hovered.
 *
 * The wave starts on the hovered node and only flows down through its
 * children, then their children, recursively. It never touches the parent
 * edge, so siblings stay dark. Depth counts generations below the hovered
 * node, so the fill cascades downward one generation at a time.
 */
export function planHoverWave(
  hoveredId: string,
  links: readonly HoverWaveLink[],
): HoverWaveEntry[] {
  const childrenOf = new Map<string, string[]>()

  for (const { sourceId, targetId } of links) {
    if (sourceId === targetId) {
      continue
    }
    const existing = childrenOf.get(sourceId)
    if (existing) {
      existing.push(targetId)
    } else {
      childrenOf.set(sourceId, [targetId])
    }
  }

  const entries: HoverWaveEntry[] = []
  const visited = new Set<string>([hoveredId])
  const queue: { id: string; depth: number }[] = [{ id: hoveredId, depth: 0 }]
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index]
    for (const child of childrenOf.get(current.id) ?? []) {
      if (visited.has(child)) {
        continue
      }
      visited.add(child)
      entries.push({
        sourceId: current.id,
        targetId: child,
        depth: current.depth,
      })
      queue.push({ id: child, depth: current.depth + 1 })
    }
  }

  entries.sort(
    (a, b) =>
      a.depth - b.depth ||
      a.sourceId.localeCompare(b.sourceId) ||
      a.targetId.localeCompare(b.targetId),
  )

  return entries
}
