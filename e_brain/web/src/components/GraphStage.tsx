import { Clock, Focus, Map as MapIcon, Minus, Plus, SlidersHorizontal } from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useGraph, useSearch, useTags } from '../api/queries'
import type { GroupingMode } from '../graph/flatLayout'
import { buildRelations, type RelatedNodes } from '../graph/relations'
import { classifySearchResults } from '../graph/searchResults'
import { dimmedIds, filterGraph, isInRange, timeDomain } from '../graph/timeline'
import type { FocusAnchor, GraphControls } from '../graph/types'
import { CreateEventDialog } from './CreateEventDialog'
import { DetailsPanel } from './DetailsPanel'
import { EventFocusCard } from './EventFocusCard'
import { FilterPanel } from './FilterPanel'

const GraphCanvas = lazy(async () => {
  const module = await import('../graph/GraphCanvas')

  return { default: module.GraphCanvas }
})

const FlatGraphCanvas = lazy(async () => {
  const module = await import('../graph/FlatGraphCanvas')

  return { default: module.FlatGraphCanvas }
})

type DisplayMode = 'timeline' | 'flat'

interface Selection {
  domainKey: string
  from: number
  to: number
}

interface FocusSelection {
  id: string
  /** Screen box of the label that should fly into the window header. */
  anchor: FocusAnchor | null
}

interface PendingFlight {
  id: string
  token: number
}

export function GraphStage() {
  const { data, isError, isPending, refetch } = useGraph()
  const tags = useTags()
  const [searchQuery, setSearchQuery] = useState('')
  const search = useSearch(searchQuery)
  const domain = useMemo(() => (data ? timeDomain(data.range, data.nodes) : null), [data])
  const [selection, setSelection] = useState<Selection | null>(null)
  const [isolate, setIsolate] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [hiddenTags, setHiddenTags] = useState<ReadonlySet<string>>(() => new Set())
  const [focus, setFocus] = useState<FocusSelection | null>(null)
  const [closing, setClosing] = useState(false)
  const [pendingFlight, setPendingFlight] = useState<PendingFlight | null>(null)
  const [traveled, setTraveled] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [createParent, setCreateParent] = useState<string | null>(null)
  const [displayMode, setDisplayMode] = useState<DisplayMode>('timeline')
  const [grouping, setGrouping] = useState<GroupingMode>('year')
  const graphControls = useRef<GraphControls | null>(null)
  const flightToken = useRef(0)
  const pendingFlightRef = useRef<PendingFlight | null>(null)
  /** Related event queued behind the current card's closing animation. */
  const navigateTargetRef = useRef<string | null>(null)
  const narrow = useNarrowViewport()
  const selectedId = focus?.id ?? null
  const nodeById = useMemo(
    () => new Map((data?.nodes ?? []).map((node) => [node.id, node])),
    [data],
  )

  const closeSelection = () => {
    if (!focus) {
      return
    }
    if (narrow) {
      navigateTargetRef.current = null
      setFocus(null)
      setClosing(false)
      returnToAxis()

      return
    }
    // A normal close (scrim, X, Escape) cancels a queued related flight.
    navigateTargetRef.current = null
    setClosing(true)
  }

  const handleSelect = (id: string | null, anchor: FocusAnchor | null) => {
    navigateTargetRef.current = null
    if (id === null) {
      closeSelection()

      return
    }
    if (pendingFlight) {
      flightToken.current += 1
      setPendingFlight(null)
    }
    setClosing(false)
    setFocus((previous) => (previous?.id === id ? previous : { id, anchor }))
  }

  const openFocus = (id: string) => {
    navigateTargetRef.current = null
    setClosing(false)
    setFocus({ id, anchor: null })
  }

  const handleSearchPick = (id: string) => {
    revealNode(id)
    setClosing(false)
    setFocus(null)
    setFiltersOpen(false)
    if (!nodeById.has(id) || narrow || displayMode === 'flat') {
      setPendingFlight(null)
      openFocus(id)

      return
    }
    const token = flightToken.current + 1
    flightToken.current = token
    setPendingFlight({ id, token })
  }

  /**
   * Related-event navigation: the current card closes first, and only when its
   * exit animation reports back does the camera fly to the target.
   */
  const handleRelatedPick = (id: string) => {
    revealNode(id)
    // Move the hover light onto the clicked node right away: the camera stays
    // put until the card closes, but the graph should not keep the old node lit.
    graphControls.current?.highlightNode?.(id)
    if (narrow || displayMode === 'flat') {
      navigateTargetRef.current = null
      setClosing(false)
      setFocus({ id, anchor: null })

      return
    }
    navigateTargetRef.current = id
    setClosing(true)
  }

  /** Card exit finished: either fly to the queued node or return to the axis. */
  const handleCardClosed = () => {
    const target = navigateTargetRef.current
    navigateTargetRef.current = null
    setFocus(null)
    setClosing(false)
    if (!target) {
      returnToAxis()

      return
    }
    const token = flightToken.current + 1
    flightToken.current = token
    setPendingFlight({ id: target, token })
  }

  useEffect(() => {
    if (!focus) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return
      }
      // Escape during the exit animation cancels the queued related flight.
      navigateTargetRef.current = null
      if (narrow) {
        setFocus(null)
        setClosing(false)
        if (displayMode === 'timeline') {
          graphControls.current?.focusAxis?.()
        }
      } else {
        setClosing(true)
      }
    }
    window.addEventListener('keydown', handleKeyDown)

    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [focus, narrow, displayMode])

  // The selection is tied to the current domain, so a refetched range resets it
  // without a state-syncing effect.
  const domainKey = domain ? `${domain.min}:${domain.max}` : ''
  const activeSelection = selection?.domainKey === domainKey ? selection : null
  const from = activeSelection?.from ?? domain?.min ?? 0
  const to = activeSelection?.to ?? domain?.max ?? 0
  const dimmed = useMemo(() => {
    if (!data) {
      return new Set<string>()
    }
    const ids = dimmedIds(data.nodes, from, to)
    for (const node of data.nodes) {
      if (hiddenTags.has(node.tag?.id ?? 'untagged')) {
        ids.add(node.id)
      }
    }

    return ids
  }, [data, from, to, hiddenTags])
  const visible = useMemo(
    () => (data ? (isolate ? filterGraph(data, from, to) : data) : null),
    [data, isolate, from, to],
  )
  const searchResults = useMemo(
    () =>
      classifySearchResults(search.data?.items ?? [], {
        nodeById,
        from,
        to,
        hiddenTags,
      }),
    [search.data, nodeById, from, to, hiddenTags],
  )
  const related = useMemo<RelatedNodes>(
    () =>
      data && focus
        ? buildRelations(data.edges, nodeById, focus.id)
        : { parents: [], children: [] },
    [data, nodeById, focus],
  )
  const hiddenCount = searchResults.filter((result) => result.hidden).length

  /** Makes a node visible before flying to it, like a search result pick. */
  const revealNode = (id: string) => {
    const node = nodeById.get(id)
    if (!node) {
      return
    }
    const tagKey = node.tag?.id ?? 'untagged'
    if (hiddenTags.has(tagKey)) {
      setHiddenTags((previous) => {
        const next = new Set(previous)
        next.delete(tagKey)

        return next
      })
    }
    if (!isInRange(node, from, to)) {
      setSelection(null)
    }
  }

  const returnToAxis = () => {
    if (displayMode === 'timeline') {
      graphControls.current?.focusAxis?.()
    }
  }

  useEffect(() => {
    pendingFlightRef.current = pendingFlight
  }, [pendingFlight])

  useEffect(() => {
    if (!pendingFlight || displayMode !== 'timeline') {
      return
    }
    let cancelled = false
    let frame = 0
    let attempts = 0
    const token = pendingFlight.token
    const id = pendingFlight.id
    const finish = () => {
      setPendingFlight(null)
      setClosing(false)
      setFocus({ id, anchor: null })
    }
    const attempt = () => {
      if (cancelled || pendingFlightRef.current?.token !== token) {
        return
      }
      const started = graphControls.current?.focusNode?.(id, {
        onArrive: () => {
          if (cancelled || pendingFlightRef.current?.token !== token) {
            return
          }
          finish()
        },
      })
      if (started) {
        return
      }
      attempts += 1
      if (attempts > 60) {
        finish()

        return
      }
      frame = requestAnimationFrame(attempt)
    }
    frame = requestAnimationFrame(attempt)

    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
    }
  }, [pendingFlight, displayMode, visible])

  const selectDisplayMode = (mode: DisplayMode) => {
    if (mode !== 'timeline' && pendingFlight) {
      setPendingFlight(null)
      setClosing(false)
      setFocus({ id: pendingFlight.id, anchor: null })
    }
    setDisplayMode(mode)
  }

  const toggleTag = (key: string) => {
    setHiddenTags((previous) => {
      const next = new Set(previous)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }

      return next
    })
  }

  if (isPending) {
    return <StageMessage title="Loading memories…" />
  }

  if (isError || !data) {
    return (
      <StageMessage
        title="Memory is unavailable"
        hint="Make sure e_brain is running on 127.0.0.1:8081."
        action={
          <button
            type="button"
            className="graph-stage__retry"
            onClick={() => {
              void refetch()
            }}
          >
            Retry
          </button>
        }
      />
    )
  }

  if (data.nodes.length === 0) {
    return (
      <div className="memory-view">
        <StageMessage
          title="No memories to show yet"
          hint="Events appear here once life_scheduler syncs them or you add one manually."
          action={
            <button
              type="button"
              className="stage-button stage-button--primary graph-stage__empty-action"
              onClick={() => setCreateOpen(true)}
            >
              <Plus size={16} />
              New event
            </button>
          }
        />
        {createOpen && (
          <CreateEventDialog
            parentId={null}
            tags={tags.data ?? []}
            onClose={() => setCreateOpen(false)}
            onCreated={(id) => {
              setCreateOpen(false)
              openFocus(id)
            }}
          />
        )}
      </div>
    )
  }

  const untaggedCount = data.nodes.filter((node) => node.tag === null).length

  return (
    <div className="memory-view">
      <main
        className={`graph-stage${displayMode === 'flat' ? ' graph-stage--grouped' : ''}`}
      >
        {visible && visible.nodes.length > 0 ? (
          <Suspense
            fallback={
              <div className="graph-stage__state">
                <p className="graph-stage__hint">Preparing graph…</p>
              </div>
            }
          >
            {displayMode === 'timeline' ? (
              <GraphCanvas
                data={visible}
                domain={domain}
                dimmedIds={dimmed}
                selectedId={selectedId}
                controlsRef={graphControls}
                onSelect={handleSelect}
                onTraveled={() => setTraveled(true)}
              />
            ) : (
              <FlatGraphCanvas
                data={visible}
                grouping={grouping}
                dimmedIds={dimmed}
                selectedId={selectedId}
                controlsRef={graphControls}
                onSelect={handleSelect}
              />
            )}
          </Suspense>
        ) : (
          <div className="graph-stage__state">
            <div>
              <h1 className="graph-stage__title">No events in this range</h1>
              <p className="graph-stage__hint">
                Widen the timeline selection or turn off Isolate.
              </p>
            </div>
          </div>
        )}

        {displayMode === 'timeline' &&
          !traveled &&
          visible &&
          visible.nodes.length > 0 && (
            <div className="graph-stage__scroll-hint" aria-hidden="true">
              <span>Scroll to travel</span>
              <span className="graph-stage__scroll-hint-sub">
                Hold Alt to pause
              </span>
            </div>
          )}
        {displayMode === 'flat' && visible && visible.nodes.length > 0 && (
          <div className="graph-stage__scroll-hint" aria-hidden="true">
            <span>Drag to pan</span>
            <span className="graph-stage__scroll-hint-sub">Scroll to zoom</span>
          </div>
        )}

        <div className="stage-controls stage-controls--left">
          <div className="stage-segmented" role="group" aria-label="Display mode">
            <button
              type="button"
              className="stage-segmented__option"
              aria-pressed={displayMode === 'timeline'}
              title="Timeline view"
              onClick={() => selectDisplayMode('timeline')}
            >
              <Clock size={16} />
              <span className="stage-segmented__label">Timeline</span>
            </button>
            <button
              type="button"
              className="stage-segmented__option"
              aria-pressed={displayMode === 'flat'}
              title="Grouped map view"
              onClick={() => selectDisplayMode('flat')}
            >
              <MapIcon size={16} />
              <span className="stage-segmented__label">Groups</span>
            </button>
          </div>
          {displayMode === 'flat' && (
            <div className="stage-segmented" role="group" aria-label="Group by">
              <button
                type="button"
                className="stage-segmented__option"
                aria-pressed={grouping === 'year'}
                onClick={() => setGrouping('year')}
              >
                By year
              </button>
              <button
                type="button"
                className="stage-segmented__option"
                aria-pressed={grouping === 'tag'}
                onClick={() => setGrouping('tag')}
              >
                By tag
              </button>
            </div>
          )}
          <button
            type="button"
            className="stage-button"
            aria-expanded={filtersOpen}
            aria-controls="tag-filters"
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal size={16} />
            Filters
          </button>
        </div>
        <div className="stage-controls stage-controls--graph">
          <button
            type="button"
            className="stage-button stage-button--icon"
            aria-label="Zoom out"
            title="Zoom out"
            onClick={() => graphControls.current?.zoom(1.25)}
          >
            <Minus size={16} />
          </button>
          <button
            type="button"
            className="stage-button stage-button--icon"
            aria-label="Zoom in"
            title="Zoom in"
            onClick={() => graphControls.current?.zoom(0.8)}
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            className="stage-button stage-button--icon"
            aria-label="Fit graph"
            title="Fit graph"
            onClick={() => graphControls.current?.fit()}
          >
            <Focus size={16} />
          </button>
        </div>
        <div className="stage-controls stage-controls--right">
          <button
            type="button"
            className="stage-button stage-button--primary"
            onClick={() => {
              setCreateParent(null)
              setCreateOpen(true)
            }}
          >
            <Plus size={16} />
            New event
          </button>
        </div>

        {filtersOpen && (
          <FilterPanel
            tags={tags.data ?? []}
            untaggedCount={untaggedCount}
            hidden={hiddenTags}
            onToggle={toggleTag}
            onShowAll={() => setHiddenTags(new Set())}
            onClose={() => setFiltersOpen(false)}
            time={
              domain
                ? {
                    min: domain.min,
                    max: domain.max,
                    from,
                    to,
                    isolate,
                    onChange: (nextFrom, nextTo) =>
                      setSelection({ domainKey, from: nextFrom, to: nextTo }),
                    onReset: () => setSelection(null),
                    onIsolateChange: setIsolate,
                  }
                : null
            }
            search={{
              query: searchQuery,
              onQueryChange: setSearchQuery,
              onClear: () => setSearchQuery(''),
              isPending: search.isFetching,
              isError: search.isError,
              errorMessage:
                search.error instanceof Error ? search.error.message : null,
              results: searchResults,
              hiddenCount,
              onPick: handleSearchPick,
            }}
          />
        )}

        {focus && narrow && (
          <DetailsPanel
            eventId={focus.id}
            related={related}
            onClose={() => {
              navigateTargetRef.current = null
              setFocus(null)
              setClosing(false)
              returnToAxis()
            }}
            onNewChild={(id) => {
              setCreateParent(id)
              setCreateOpen(true)
            }}
            onNavigate={handleRelatedPick}
          />
        )}

        {focus && !narrow && (
          <EventFocusCard
            key={focus.id}
            eventId={focus.id}
            node={nodeById.get(focus.id)}
            related={related}
            anchor={focus.anchor}
            closing={closing}
            onClose={closeSelection}
            onClosed={handleCardClosed}
            onNewChild={(id) => {
              setCreateParent(id)
              setCreateOpen(true)
            }}
            onNavigate={handleRelatedPick}
          />
        )}

        {data.truncated && (
          <p className="graph-stage__notice">Showing the first {data.nodes.length} events.</p>
        )}
      </main>

      {createOpen && (
        <CreateEventDialog
          parentId={createParent}
          tags={tags.data ?? []}
          onClose={() => {
            setCreateOpen(false)
            setCreateParent(null)
          }}
          onCreated={(id) => {
            setCreateOpen(false)
            setCreateParent(null)
            openFocus(id)
          }}
        />
      )}
    </div>
  )
}

interface StageMessageProps {
  title: string
  hint?: string
  action?: ReactNode
}

function StageMessage({ title, hint, action }: StageMessageProps) {
  return (
    <main className="graph-stage">
      <div className="graph-stage__state">
        <h1 className="graph-stage__title">{title}</h1>
        {hint && <p className="graph-stage__hint">{hint}</p>}
        {action}
      </div>
    </main>
  )
}

const NARROW_QUERY = '(max-width: 720px)'

/** Narrow screens keep the slide-over panel; it has no room for the flight. */
function useNarrowViewport(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW_QUERY).matches)

  useEffect(() => {
    const query = window.matchMedia(NARROW_QUERY)
    const update = (event: MediaQueryListEvent) => setNarrow(event.matches)
    query.addEventListener('change', update)

    return () => query.removeEventListener('change', update)
  }, [])

  return narrow
}
