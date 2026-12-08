import { X } from 'lucide-react'
import type { TagSummary } from '../api/tags'
import { useInteractionLock } from '../lib/interactionLock'
import { SearchSection, type SearchControls } from './SearchSection'
import { TimelineScrubber } from './TimelineScrubber'

interface TimelineControls {
  min: number
  max: number
  from: number
  to: number
  isolate: boolean
  onChange: (from: number, to: number) => void
  onReset: () => void
  onIsolateChange: (isolate: boolean) => void
}

interface FilterPanelProps {
  tags: TagSummary[]
  untaggedCount: number
  hidden: ReadonlySet<string>
  onToggle: (key: string) => void
  onShowAll: () => void
  onClose: () => void
  time: TimelineControls | null
  search: SearchControls
}

/**
 * Sidebar with the time range and tag legend. Hidden tags fade out in the
 * graph, so the layout stays stable while categories are compared.
 */
export function FilterPanel({
  tags,
  untaggedCount,
  hidden,
  onToggle,
  onShowAll,
  onClose,
  time,
  search,
}: FilterPanelProps) {
  useInteractionLock()

  return (
    <aside className="panel filter-panel" id="tag-filters" aria-label="Filters">
      <div className="panel__header">
        <h2 className="panel__title">Filters</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close filters">
          <X size={16} />
        </button>
      </div>
      {time && (
        <section className="filter-panel__section">
          <h3 className="filter-panel__section-title">Time range</h3>
          <TimelineScrubber variant="panel" {...time} />
        </section>
      )}
      <section className="filter-panel__section filter-panel__section--search">
        <h3 className="filter-panel__section-title">Search</h3>
        <SearchSection {...search} />
      </section>
      <section className="filter-panel__section filter-panel__section--tags">
        <h3 className="filter-panel__section-title">Tags</h3>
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
      </section>
    </aside>
  )
}
