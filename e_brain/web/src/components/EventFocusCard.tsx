import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { GraphNode } from '../api/graph'
import { useEventDetail } from '../api/queries'
import { useDialogSize, type DialogSize } from '../lib/dialogSize'
import type { RelatedNodes } from '../graph/relations'
import type { FocusAnchor } from '../graph/types'
import { formatEventDay } from '../lib/format'
import { useInteractionLock } from '../lib/interactionLock'
import { EventDetailsContent } from './DetailsPanel'
import { RelatedNodesMenu } from './RelatedNodesMenu'
import { SizeToggleButton } from './SizeToggleButton'

/** Mirrors the reference timeline: a long, decelerating slide. */
const EASE_MOVE = 'cubic-bezier(0.86, 0, 0.07, 1)'
/** The window fades in quickly, then settles with an in-out scale. */
const EASE_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)'
const EASE_IN_OUT = 'cubic-bezier(0.65, 0, 0.35, 1)'
const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)'
const FLY_MS = 520
const ENTER_MS = 260
const EXIT_MS = 200
const RETRACT_MS = 420
/** Matches `--radius-panel`; the header inset is the CSS scale origin. */
const PANEL_RADIUS = 10
/** Gap between title and date at label scale; it grows with the flight. */
const LABEL_GAP = 1.4
/** Fixed width of the relation list; it does not change with the dialog size. */
const MENU_WIDTH = 240
/** Gap between the relation list and the card's left edge. */
const MENU_GAP = 12
/** Viewport margin the list must keep when it floats beside the card. */
const MENU_MARGIN = 16

interface EventFocusCardProps {
  eventId: string
  node?: GraphNode
  /** Screen box of the clicked node label; `null` when the card opens without one. */
  anchor: FocusAnchor | null
  related: RelatedNodes
  closing: boolean
  onClose: () => void
  onClosed: () => void
  onNewChild: (id: string) => void
  /** Closes this card and navigates to a related event. */
  onNavigate: (id: string) => void
}

interface CardRect {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Centered event window. The label first travels to the header slot on its own;
 * only then the window fades and scales in around it, so the tooltip and the
 * dialog never morph into each other mid-flight.
 */
export function EventFocusCard({
  eventId,
  node,
  anchor,
  related,
  closing,
  onClose,
  onClosed,
  onNewChild,
  onNavigate,
}: EventFocusCardProps) {
  useInteractionLock()
  const { size, cycle } = useDialogSize()
  const detail = useEventDetail(eventId)
  const event = detail.data
  const title = event?.title ?? node?.title ?? ''
  const occurredAt = event?.occurred_at ?? node?.occurred_at ?? null
  const occurredUntil = event?.occurred_until ?? node?.occurred_until ?? null
  const tag = event?.tag ?? node?.tag ?? null
  const day = occurredAt ? formatEventDay(occurredAt) : ''
  const untilDay = occurredUntil ? formatEventDay(occurredUntil) : ''
  const dateLine = untilDay && untilDay !== day ? `${day} — ${untilDay}` : day

  // The relation list floats beside the card while the viewport has room left;
  // otherwise it becomes a drawer inside the card so the size cycle never
  // squeezes it. Its own width never follows the dialog size.
  const cardRect = finalCardRect(size)
  const sideFits = cardRect.left >= MENU_WIDTH + MENU_GAP + MENU_MARGIN
  const hasRelations = related.parents.length + related.children.length > 0

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const [entered, setEntered] = useState(false)
  const [shown, setShown] = useState(reduced)
  const [revealed, setRevealed] = useState(reduced)
  const [startAnchor] = useState(anchor)
  const cardRef = useRef<HTMLElement>(null)
  const initialSizeRef = useRef(size)
  const appliedSizeRef = useRef<DialogSize | null>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLDivElement>(null)
  const animationsRef = useRef<Animation[]>([])
  const tooltipScaleRef = useRef({ x: 1, y: 1 })
  const headerRectRef = useRef<CardRect | null>(null)
  const onClosedRef = useRef(onClosed)

  useEffect(() => {
    onClosedRef.current = onClosed
  })

  // Opening: phase one is the label alone travelling to the header slot; phase
  // two is the window fading and scaling in around the landed label.
  useLayoutEffect(() => {
    const card = cardRef.current
    const heading = headingRef.current
    if (!card || !heading) {
      return
    }
    const frame = requestAnimationFrame(() => setEntered(true))
    const final = finalCardRect(initialSizeRef.current)
    const start = startAnchor
    const animations: Animation[] = []
    animationsRef.current = []

    const play = (
      element: Element,
      keyframes: Keyframe[],
      options: KeyframeAnimationOptions,
    ) => {
      const animation = element.animate(keyframes, options)
      animations.push(animation)
      animationsRef.current.push(animation)

      return animation
    }

    const enterWindow = () => {
      const fade = play(card, [{ opacity: 0 }, { opacity: 1 }], {
        duration: ENTER_MS,
        easing: EASE_OUT,
        fill: 'both',
      })
      const grow = play(
        card,
        [{ transform: 'scale(0.5)' }, { transform: 'scale(1)' }],
        { duration: ENTER_MS, easing: EASE_IN_OUT, fill: 'both' },
      )

      return Promise.all([fade.finished, grow.finished]).then(() => {
        card.style.opacity = '1'
        card.style.transform = 'none'
        fade.cancel()
        grow.cancel()
        setShown(true)
        setRevealed(true)
        animationsRef.current = []
      })
    }

    applyRect(card, final)
    card.style.opacity = '0'
    card.style.transform = 'scale(0.5)'

    if (reduced) {
      card.style.opacity = '1'
      card.style.transform = 'none'
      if (tooltipRef.current) {
        tooltipRef.current.style.visibility = 'hidden'
      }

      return () => {
        cancelAnimationFrame(frame)
        animations.forEach((animation) => animation.cancel())
        animationsRef.current = []
      }
    }

    if (!start) {
      let cancelled = false
      enterWindow()
        .then(() => {
          if (!cancelled) {
            animations.forEach((animation) => animation.cancel())
          }
        })
        .catch(() => {})

      return () => {
        cancelled = true
        cancelAnimationFrame(frame)
        animations.forEach((animation) => animation.cancel())
        animationsRef.current = []
      }
    }

    // Measure the header at its final scale, before the window is scaled down.
    card.style.transform = 'none'
    const headerRect = heading.getBoundingClientRect()
    headerRectRef.current = {
      left: headerRect.left,
      top: headerRect.top,
      width: headerRect.width,
      height: headerRect.height,
    }
    card.style.transform = 'scale(0.5)'

    const tooltip = tooltipRef.current
    if (tooltip) {
      tooltip.style.left = `${start.left}px`
      tooltip.style.top = `${start.top}px`
      tooltip.style.visibility = 'visible'
      tooltip.style.gap = `${LABEL_GAP}px`
      const natural = tooltip.getBoundingClientRect()
      tooltip.style.gap = ''
      const scale = {
        x: clamp(start.width / natural.width, 0.3, 1),
        y: clamp(start.height / natural.height, 0.3, 1),
      }
      tooltipScaleRef.current = scale
      play(
        tooltip,
        [
          { transform: `scale(${scale.x}, ${scale.y})`, gap: `${LABEL_GAP}px` },
          {
            transform: `translate(${headerRect.left - start.left}px, ${
              headerRect.top - start.top
            }px) scale(1, 1)`,
            gap: '4px',
          },
        ],
        { duration: FLY_MS, easing: EASE_MOVE, fill: 'both' },
      )
    }

    let cancelled = false
    Promise.all(animations.map((animation) => animation.finished))
      .then(() => {
        if (cancelled) {
          return
        }
        if (tooltip) {
          tooltip.style.visibility = 'hidden'
        }

        return enterWindow()
      })
      .then(() => {
        if (!cancelled) {
          animations.forEach((animation) => animation.cancel())
          animationsRef.current = []
        }
      })
      .catch(() => {})

    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      animations.forEach((animation) => animation.cancel())
      animationsRef.current = []
    }
  }, [startAnchor, reduced])

  // Re-frame the card after a size switch once the entrance has settled. The
  // size change is a transform-FLIP around the card's center, so left/top and
  // width/height are set instantly and never transitioned. Laid out before
  // paint so the side relation list moves in the same frame.
  useLayoutEffect(() => {
    const card = cardRef.current
    if (!card || !revealed) {
      return
    }
    const from = card.getBoundingClientRect()
    const changed = appliedSizeRef.current !== null && appliedSizeRef.current !== size
    appliedSizeRef.current = size
    applyRect(card, finalCardRect(size))
    if (
      !changed ||
      !from.width ||
      !from.height ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return
    }
    const to = card.getBoundingClientRect()
    if (!to.width || !to.height) {
      return
    }
    const sx = from.width / to.width
    const sy = from.height / to.height
    if (Math.abs(sx - 1) < 0.001 && Math.abs(sy - 1) < 0.001) {
      return
    }
    // The entrance scales from the header slot (16px origin); a size change
    // scales from the center so the centered rect maps exactly.
    card.style.transformOrigin = 'center'
    const animation = card.animate(
      [{ transform: `scale(${sx}, ${sy})` }, { transform: 'scale(1, 1)' }],
      { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
    )
    animation.onfinish = () => {
      card.style.transformOrigin = ''
    }
  }, [size, revealed])

  // Closing: the window fades back out, then the label retracts to its node.
  useEffect(() => {
    if (!closing) {
      return
    }
    const card = cardRef.current
    if (!card) {
      onClosedRef.current()

      return
    }
    const start = startAnchor
    const animations: Animation[] = []
    animationsRef.current.forEach((animation) => animation.cancel())
    animationsRef.current = []
    let cancelled = false

    const play = (
      element: Element,
      keyframes: Keyframe[],
      options: KeyframeAnimationOptions,
    ) => {
      const animation = element.animate(keyframes, options)
      animations.push(animation)
      animationsRef.current.push(animation)

      return animation
    }

    const retractLabel = (target: FocusAnchor) => {
      const tooltip = tooltipRef.current
      const headerRect = headerRectRef.current
      if (!tooltip || !headerRect) {
        onClosedRef.current()

        return
      }
      tooltip.style.left = `${headerRect.left}px`
      tooltip.style.top = `${headerRect.top}px`
      tooltip.style.visibility = 'visible'
      const scale = tooltipScaleRef.current
      play(
        tooltip,
        [
          { transform: 'translate(0px, 0px) scale(1, 1)', gap: '4px' },
          {
            transform: `translate(${target.left - headerRect.left}px, ${
              target.top - headerRect.top
            }px) scale(${scale.x}, ${scale.y})`,
            gap: `${LABEL_GAP}px`,
          },
        ],
        { duration: RETRACT_MS, easing: EASE_MOVE, fill: 'both' },
      ).finished
        .then(() => {
          if (!cancelled) {
            onClosedRef.current()
          }
        })
        .catch(() => {})
    }

    if (!start || reduced) {
      play(card, [{ opacity: 1 }, { opacity: 0 }], {
        duration: 180,
        easing: 'linear',
        fill: 'both',
      }).finished
        .then(() => {
          if (!cancelled) {
            onClosedRef.current()
          }
        })
        .catch(() => {})
    } else {
      const target = start
      const fade = play(card, [{ opacity: 1 }, { opacity: 0 }], {
        duration: EXIT_MS,
        easing: EASE_IN,
        fill: 'both',
      })
      const shrink = play(
        card,
        [{ transform: 'scale(1)' }, { transform: 'scale(0.5)' }],
        { duration: EXIT_MS, easing: EASE_IN_OUT, fill: 'both' },
      )
      Promise.all([fade.finished, shrink.finished])
        .then(() => {
          if (!cancelled) {
            retractLabel(target)
          }
        })
        .catch(() => {})
    }

    return () => {
      cancelled = true
      animations.forEach((animation) => animation.cancel())
      animationsRef.current = []
    }
  }, [closing, startAnchor, reduced])

  return (
    <div
      className={`event-focus${entered ? ' is-entered' : ''}${closing ? ' is-closing' : ''}`}
    >
      <button
        type="button"
        className="event-focus__scrim"
        aria-label="Close event details"
        tabIndex={-1}
        onClick={onClose}
      />

      {startAnchor && (
        <div
          ref={tooltipRef}
          className="event-focus__tooltip"
          style={{ left: startAnchor.left, top: startAnchor.top }}
          aria-hidden="true"
        >
          <span className="event-focus__tooltip-title">{title || ' '}</span>
          <span className="event-focus__tooltip-date">{dateLine}</span>
        </div>
      )}

      {sideFits && hasRelations && (
        <RelatedNodesMenu
          variant="side"
          related={related}
          onPick={onNavigate}
          left={cardRect.left - MENU_WIDTH - MENU_GAP}
          top={cardRect.top}
          visible={revealed}
          closing={closing}
        />
      )}

      <section
        ref={cardRef}
        className={`event-focus__card${shown ? ' is-shown' : ''}${
          revealed ? ' is-revealed' : ''
        }`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-focus-title"
      >
        <div className="event-focus__surface" aria-hidden="true" />

        <div className="event-focus__header">
          <div ref={headingRef} className="event-focus__heading">
            <h2 id="event-focus-title" className="event-focus__title">
              {title || 'Event'}
            </h2>
            <p className="event-focus__date">{dateLine}</p>
          </div>
        </div>

        {!sideFits && hasRelations && (
          <RelatedNodesMenu
            variant="inline"
            related={related}
            onPick={onNavigate}
            closing={closing}
          />
        )}

        <button
          type="button"
          className="icon-button event-focus__close"
          onClick={onClose}
          aria-label="Close details"
        >
          <X size={16} />
        </button>

        <SizeToggleButton
          size={size}
          onCycle={cycle}
          className="event-focus__size"
        />

        <div className="event-focus__body">
          <div className="event-focus__reveal">
            {tag && (
              <span className="tag-chip event-focus__tag">
                <span className="tag-chip__dot" style={{ background: tag.color }} />
                {tag.name}
              </span>
            )}
            <EventDetailsContent key={eventId} eventId={eventId} onNewChild={onNewChild} />
          </div>
        </div>
      </section>
    </div>
  )
}

const CARD_SIZES: Record<DialogSize, { width: number; height: number }> = {
  min: { width: 520, height: 540 },
  mid: { width: 720, height: 640 },
  max: { width: 960, height: 780 },
}

const CARD_HEIGHT_RATIOS: Record<DialogSize, number> = {
  min: 0.64,
  mid: 0.76,
  max: 0.88,
}

function finalCardRect(size: DialogSize): CardRect {
  const config = CARD_SIZES[size]
  const width = Math.min(config.width, window.innerWidth - 32)
  const height = Math.min(
    window.innerHeight * CARD_HEIGHT_RATIOS[size],
    config.height,
    window.innerHeight - 32,
  )

  return {
    left: (window.innerWidth - width) / 2,
    top: (window.innerHeight - height) / 2,
    width,
    height,
  }
}

function applyRect(element: HTMLElement, rect: CardRect): void {
  element.style.left = `${rect.left}px`
  element.style.top = `${rect.top}px`
  element.style.width = `${rect.width}px`
  element.style.height = `${rect.height}px`
  element.style.borderRadius = `${PANEL_RADIUS}px`
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}
