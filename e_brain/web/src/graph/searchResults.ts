import type { GraphNode } from '../api/graph'
import type { SearchHit } from '../api/search'
import type { Tag } from '../api/tags'
import { isInRange } from './timeline'

/** Why a search hit is faded out by the panel's active filters. */
export type SearchHiddenReason = 'tag' | 'range'

/** A search hit enriched with the graph's tag and filter state. */
export interface SearchResultView {
  hit: SearchHit
  tag: Tag | null
  hidden: boolean
  reason: SearchHiddenReason | null
}

interface SearchResultContext {
  nodeById: ReadonlyMap<string, GraphNode>
  from: number
  to: number
  hiddenTags: ReadonlySet<string>
}

/**
 * Classifies hits with the same predicates the graph uses. Hidden results stay
 * in the list so the user can jump to them and clear the filters on the way.
 */
export function classifySearchResults(
  items: SearchHit[],
  context: SearchResultContext,
): SearchResultView[] {
  return items.map((hit) => {
    const node = context.nodeById.get(hit.id)
    const tag = node?.tag ?? null

    if (node && context.hiddenTags.has(node.tag?.id ?? 'untagged')) {
      return { hit, tag, hidden: true, reason: 'tag' }
    }
    if (!isInRange(hit, context.from, context.to)) {
      return { hit, tag, hidden: true, reason: 'range' }
    }

    return { hit, tag, hidden: false, reason: null }
  })
}
