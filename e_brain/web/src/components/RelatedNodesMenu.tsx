import { ChevronDown } from 'lucide-react'
import { useId, useState } from 'react'
import type { CSSProperties } from 'react'
import type { GraphNode } from '../api/graph'
import type { RelatedNodes } from '../graph/relations'
import { formatEventDay } from '../lib/format'

interface RelatedNodesMenuProps {
  related: RelatedNodes
  onPick: (id: string) => void
  /**
   * `side` floats next to the card, `inline` is the collapsible drawer used
   * when the card leaves no room on the left or the viewport is narrow.
   */
  variant: 'side' | 'inline'
  /** Screen position of the side variant; ignored by `inline`. */
  left?: number
  top?: number
  /** Side variant only: fades in once the card has finished its entrance. */
  visible?: boolean
  /** Both variants: content fades and stops accepting clicks while closing. */
  closing?: boolean
}

/** Parent and direct children of the open event, styled like search results. */
export function RelatedNodesMenu({
  related,
  onPick,
  variant,
  left,
  top,
  visible = false,
  closing = false,
}: RelatedNodesMenuProps) {
  const [open, setOpen] = useState(false)
  const contentId = useId()
  const total = related.parents.length + related.children.length

  if (total === 0) {
    return null
  }

  if (variant === 'side') {
    return (
      <aside
        className={`relations relations--side${visible ? ' is-shown' : ''}${
          closing ? ' is-closing' : ''
        }`}
        style={
          {
            '--relations-x': `${left ?? 0}px`,
            '--relations-y': `${top ?? 0}px`,
          } as CSSProperties
        }
        aria-label="Related events"
      >
        <RelatedList related={related} onPick={onPick} disabled={closing} />
      </aside>
    )
  }

  return (
    <section className={`relations relations--inline${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="relations__toggle"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="relations__toggle-label">Related events</span>
        <span className="relations__count">{total}</span>
        <ChevronDown size={16} className="relations__chevron" aria-hidden="true" />
      </button>
      <div id={contentId} className="relations__drawer">
        <div className="relations__drawer-inner">
          <RelatedList related={related} onPick={onPick} disabled={closing} />
        </div>
      </div>
    </section>
  )
}

interface RelatedListProps {
  related: RelatedNodes
  onPick: (id: string) => void
  disabled: boolean
}

function RelatedList({ related, onPick, disabled }: RelatedListProps) {
  return (
    <>
      {related.parents.length > 0 && (
        <section className="relations__section" aria-label="Parent events">
          <h3 className="relations__heading">
            {related.parents.length === 1 ? 'Parent' : 'Parents'}
          </h3>
          <ul className="relations__items">
            {related.parents.map((node) => (
              <RelatedItem key={node.id} node={node} onPick={onPick} disabled={disabled} />
            ))}
          </ul>
        </section>
      )}
      {related.children.length > 0 && (
        <section className="relations__section" aria-label="Child events">
          <h3 className="relations__heading">
            Children <span className="relations__count">{related.children.length}</span>
          </h3>
          <ul className="relations__items">
            {related.children.map((node) => (
              <RelatedItem key={node.id} node={node} onPick={onPick} disabled={disabled} />
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

interface RelatedItemProps {
  node: GraphNode
  onPick: (id: string) => void
  disabled: boolean
}

function RelatedItem({ node, onPick, disabled }: RelatedItemProps) {
  return (
    <li>
      <button
        type="button"
        className="search-result relations__item"
        title={node.title}
        disabled={disabled}
        onClick={() => onPick(node.id)}
      >
        <span className="search-result__head">
          <span
            className="search-result__dot"
            style={{ background: node.tag?.color ?? 'var(--color-text-muted)' }}
            aria-hidden="true"
          />
          <span className="search-result__title">{node.title}</span>
        </span>
        <span className="search-result__meta">{formatEventDay(node.occurred_at)}</span>
      </button>
    </li>
  )
}
