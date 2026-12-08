import { Search, X } from 'lucide-react'
import type { SearchResultView } from '../graph/searchResults'
import { formatEventDay } from '../lib/format'

/** Search state and actions owned by `GraphStage`, rendered inside the filter panel. */
export interface SearchControls {
  query: string
  onQueryChange: (value: string) => void
  onClear: () => void
  isPending: boolean
  isError: boolean
  errorMessage: string | null
  results: SearchResultView[]
  hiddenCount: number
  onPick: (id: string) => void
}

/** Debounced live search field with a ranked, filter-aware result list. */
export function SearchSection({
  query,
  onQueryChange,
  onClear,
  isPending,
  isError,
  errorMessage,
  results,
  hiddenCount,
  onPick,
}: SearchControls) {
  const trimmed = query.trim()

  return (
    <>
      <div className="search-field">
        <Search size={16} className="search-field__icon" aria-hidden="true" />
        <input
          type="search"
          value={query}
          placeholder="Search memories"
          aria-label="Search memories"
          autoComplete="off"
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              onClear()
            }
          }}
        />
        {query.length > 0 && (
          <button
            type="button"
            className="search-field__clear"
            onClick={onClear}
            aria-label="Clear search"
          >
            <X size={16} />
          </button>
        )}
      </div>
      {trimmed.length === 0 && (
        <p className="filter-panel__hint">
          Search titles, descriptions and content.
        </p>
      )}
      {trimmed.length > 0 && (
        <p className="search-summary" aria-live="polite">
          {isPending
            ? 'Searching…'
            : `${results.length} ${results.length === 1 ? 'result' : 'results'}`}
          {hiddenCount > 0 && ` · ${hiddenCount} outside filters`}
        </p>
      )}
      {isError && (
        <p className="search-error" role="alert">
          {errorMessage ?? 'Search failed.'}
        </p>
      )}
      {trimmed.length > 0 && !isPending && !isError && results.length === 0 && (
        <p className="filter-panel__hint">No matches.</p>
      )}
      {trimmed.length > 0 && results.length > 0 && (
        <ul className="search-results" aria-busy={isPending}>
          {results.map(({ hit, tag, hidden, reason }) => {
            const reasonLabel =
              reason === 'tag'
                ? 'Hidden tag'
                : reason === 'range'
                  ? 'Outside range'
                  : null

            return (
              <li key={hit.id}>
                <button
                  type="button"
                  className={`search-result${hidden ? ' is-filtered' : ''}`}
                  onClick={() => onPick(hit.id)}
                  title={reasonLabel ?? undefined}
                >
                  <span className="search-result__head">
                    <span
                      className="search-result__dot"
                      style={{ background: tag?.color ?? 'var(--color-text-muted)' }}
                      aria-hidden="true"
                    />
                    <span className="search-result__title">{hit.title}</span>
                  </span>
                  <span className="search-result__meta">
                    {formatEventDay(hit.occurred_at)}
                    {reasonLabel && (
                      <span className="search-result__reason">
                        {' · '}
                        {reasonLabel}
                      </span>
                    )}
                  </span>
                  <span className="search-result__snippet">{hit.snippet}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
