import type { KeyboardEvent, PointerEvent } from 'react'
import { useRef } from 'react'
import { formatRange, yearTicks } from '../graph/timeline'

interface TimelineScrubberProps {
  min: number
  max: number
  from: number
  to: number
  isolate: boolean
  /** `panel` renders a compact version embedded in the filter sidebar. */
  variant?: 'footer' | 'panel'
  onChange: (from: number, to: number) => void
  onReset: () => void
  onIsolateChange: (isolate: boolean) => void
}

type DragState =
  | { kind: 'from'; pointerId: number }
  | { kind: 'to'; pointerId: number }
  | { kind: 'band'; pointerId: number; startX: number; startFrom: number; startTo: number }

/**
 * Bottom timeline: two handles select the visible time window, the band can be
 * dragged as a whole, and a double-click resets the selection.
 */
export function TimelineScrubber({
  min,
  max,
  from,
  to,
  isolate,
  variant = 'footer',
  onChange,
  onReset,
  onIsolateChange,
}: TimelineScrubberProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragState | null>(null)
  const span = Math.max(max - min, 1)
  const minGap = Math.max(span * 0.01, 1)
  const ticks = yearTicks(min, max, variant === 'panel' ? 6 : 10)

  const ratioOf = (time: number) => Math.min(Math.max((time - min) / span, 0), 1)

  const timeAt = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0) {
      return from
    }
    const ratio = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1)

    return min + ratio * span
  }

  const handleTrackPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    const value = timeAt(event.clientX)
    const distanceToFrom = Math.abs(value - from)
    const distanceToTo = Math.abs(value - to)

    if (distanceToFrom <= distanceToTo) {
      onChange(Math.min(value, to - minGap), to)
      dragRef.current = { kind: 'from', pointerId: event.pointerId }
    } else {
      onChange(from, Math.max(value, from + minGap))
      dragRef.current = { kind: 'to', pointerId: event.pointerId }
    }
    trackRef.current?.setPointerCapture(event.pointerId)
  }

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }

    if (drag.kind === 'from') {
      onChange(Math.min(timeAt(event.clientX), to - minGap), to)
      return
    }
    if (drag.kind === 'to') {
      onChange(from, Math.max(timeAt(event.clientX), from + minGap))
      return
    }

    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0) {
      return
    }
    const delta = ((event.clientX - drag.startX) / rect.width) * span
    const width = drag.startTo - drag.startFrom
    const nextFrom = Math.min(Math.max(drag.startFrom + delta, min), max - width)
    onChange(nextFrom, nextFrom + width)
  }

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) {
      return
    }
    dragRef.current = null
    trackRef.current?.releasePointerCapture(event.pointerId)
  }

  const handleFromPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    dragRef.current = { kind: 'from', pointerId: event.pointerId }
    trackRef.current?.setPointerCapture(event.pointerId)
  }

  const handleToPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    dragRef.current = { kind: 'to', pointerId: event.pointerId }
    trackRef.current?.setPointerCapture(event.pointerId)
  }

  const handleBandPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    dragRef.current = {
      kind: 'band',
      pointerId: event.pointerId,
      startX: event.clientX,
      startFrom: from,
      startTo: to,
    }
    trackRef.current?.setPointerCapture(event.pointerId)
  }

  const handleKeyDown = (kind: 'from' | 'to') => (event: KeyboardEvent<HTMLDivElement>) => {
    const step = Math.max(Math.round(span / 100), 1) * (event.shiftKey ? 10 : 1)
    let value: number | null = null

    if (event.key === 'ArrowLeft') {
      value = (kind === 'from' ? from : to) - step
    } else if (event.key === 'ArrowRight') {
      value = (kind === 'from' ? from : to) + step
    } else if (event.key === 'Home') {
      value = kind === 'from' ? min : from + minGap
    } else if (event.key === 'End') {
      value = kind === 'from' ? to - minGap : max
    }
    if (value === null) {
      return
    }

    event.preventDefault()
    if (kind === 'from') {
      onChange(Math.min(Math.max(value, min), to - minGap), to)
    } else {
      onChange(from, Math.max(Math.min(value, max), from + minGap))
    }
  }

  return (
    <div className={variant === 'panel' ? 'timeline timeline--panel' : 'timeline'}>
      <div className="timeline__header">
        <span className="timeline__range">{formatRange(from, to)}</span>
        <button
          type="button"
          className="timeline__isolate"
          aria-pressed={isolate}
          onClick={() => onIsolateChange(!isolate)}
          title="Fade events outside the range; when on, hide them and relayout the graph"
        >
          Isolate range
        </button>
      </div>
      <div
        ref={trackRef}
        className="timeline__track"
        role="presentation"
        title="Drag the handles to filter by time; double-click to reset"
        onPointerDown={handleTrackPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={onReset}
      >
        <div className="timeline__rail" />
        <div
          className="timeline__band"
          style={{
            left: `${ratioOf(from) * 100}%`,
            width: `${(ratioOf(to) - ratioOf(from)) * 100}%`,
          }}
          onPointerDown={handleBandPointerDown}
          onDoubleClick={(event) => event.stopPropagation()}
        />
        <div
          className="timeline__handle"
          style={{ left: `${ratioOf(from) * 100}%` }}
          role="slider"
          tabIndex={0}
          aria-label="Range start"
          aria-valuemin={min}
          aria-valuemax={to}
          aria-valuenow={from}
          onPointerDown={handleFromPointerDown}
          onKeyDown={handleKeyDown('from')}
          onDoubleClick={(event) => event.stopPropagation()}
        />
        <div
          className="timeline__handle"
          style={{ left: `${ratioOf(to) * 100}%` }}
          role="slider"
          tabIndex={0}
          aria-label="Range end"
          aria-valuemin={from}
          aria-valuemax={max}
          aria-valuenow={to}
          onPointerDown={handleToPointerDown}
          onKeyDown={handleKeyDown('to')}
          onDoubleClick={(event) => event.stopPropagation()}
        />
        {ticks.map((year) => (
          <span
            key={year}
            className="timeline__tick"
            style={{ left: `${ratioOf(Date.UTC(year, 0, 1)) * 100}%` }}
          >
            <span className="timeline__tick-label">{year}</span>
          </span>
        ))}
      </div>
    </div>
  )
}
