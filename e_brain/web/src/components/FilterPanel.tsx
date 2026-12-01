import { X } from 'lucide-react'
import type { TagSummary } from '../api/tags'

interface FilterPanelProps {
  tags: TagSummary[]
  untaggedCount: number
  hidden: ReadonlySet<string>
  onToggle: (key: string) => void
  onShowAll: () => void
  onClose: () => void
}

/**
 * Legend and tag filter: unchecked tags fade out in the graph, so the layout
 * stays stable while categories are compared.
 */
export function FilterPanel({
  tags,
  untaggedCount,
  hidden,
  onToggle,
  onShowAll,
  onClose,
}: FilterPanelProps) {
  return (
    <aside className="panel filter-panel" id="tag-filters" aria-label="Filters">
      <div className="panel__header">
        <h2 className="panel__title">Filters</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close filters">
          <X size={14} />
        </button>
      </div>
      <p className="filter-panel__hint">Hidden tags fade out in the graph.</p>
      <ul className="filter-panel__list">
        {tags.map((tag) => (
          <li key={tag.id}>
            <label className="filter-row">
              <input
                type="checkbox"
                checked={!hidden.has(tag.id)}
                onChange={() => onToggle(tag.id)}
              />
              <span className="filter-row__dot" style={{ background: tag.color }} />
              <span className="filter-row__name">{tag.name}</span>
              <span className="filter-row__count">{tag.event_count}</span>
            </label>
          </li>
        ))}
        {untaggedCount > 0 && (
          <li>
            <label className="filter-row">
              <input
                type="checkbox"
                checked={!hidden.has('untagged')}
                onChange={() => onToggle('untagged')}
              />
              <span className="filter-row__dot filter-row__dot--untagged" />
              <span className="filter-row__name">Untagged</span>
              <span className="filter-row__count">{untaggedCount}</span>
            </label>
          </li>
        )}
      </ul>
      <button type="button" className="filter-panel__reset" onClick={onShowAll}>
        Show all
      </button>
    </aside>
  )
}
