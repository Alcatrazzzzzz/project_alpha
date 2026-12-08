import { useLayoutEffect, useRef } from 'react'

/** Matches `--duration-base` / `--ease-standard`. */
const FLIP_MS = 180
const FLIP_EASE = 'cubic-bezier(0.2, 0, 0, 1)'

/**
 * Animates a centered window's size change with a transform-only FLIP, so the
 * layout properties (width/height top/left) are never transitioned.
 *
 * Call `capture()` right before the size state changes; the layout effect then
 * measures the settled window and scales it from the previous rect to the new
 * one. Both rects share the window's center, so a center-origin scale matches
 * the target exactly.
 */
export function useWindowFlip<T extends HTMLElement>(sizeKey: string) {
  const ref = useRef<T>(null)
  const from = useRef<DOMRect | null>(null)

  const capture = () => {
    from.current = ref.current?.getBoundingClientRect() ?? null
  }

  useLayoutEffect(() => {
    const el = ref.current
    const start = from.current
    from.current = null
    if (
      !el ||
      !start ||
      !start.width ||
      !start.height ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return
    }
    const end = el.getBoundingClientRect()
    if (!end.width || !end.height) {
      return
    }
    const sx = start.width / end.width
    const sy = start.height / end.height
    if (Math.abs(sx - 1) < 0.001 && Math.abs(sy - 1) < 0.001) {
      return
    }
    const dx = start.left + start.width / 2 - (end.left + end.width / 2)
    const dy = start.top + start.height / 2 - (end.top + end.height / 2)
    el.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
        { transform: 'none' },
      ],
      { duration: FLIP_MS, easing: FLIP_EASE },
    )
  }, [sizeKey])

  return { ref, capture }
}
