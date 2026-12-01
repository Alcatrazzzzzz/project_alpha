import ForceGraph3D, {
  type ForceGraph3DInstance,
} from '3d-force-graph'
import { useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import type { GraphResponse } from '../api/graph'
import {
  buildGraph,
  type SimLink,
  type SimNode,
} from './buildGraph'
import { cssColor, withAlpha } from './palette'

type SimEngine = ForceGraph3DInstance<SimNode, SimLink>

/** Imperative actions the stage's dashboard buttons can trigger. */
export interface GraphControls {
  fit: () => void
  zoom: (factor: number) => void
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

interface GraphCanvasProps {
  data: GraphResponse
  dimmedIds: ReadonlySet<string>
  controlsRef?: RefObject<GraphControls | null>
  onSelect?: (id: string | null) => void
}

/**
 * Renders the memory graph with `3d-force-graph`.
 *
 * The simulation stays close to a plane (a flatten force damps the z axis),
 * so the default view matches the 2D references while orbit remains available.
 */
export function GraphCanvas({ data, dimmedIds, controlsRef, onSelect }: GraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<SimEngine | null>(null)
  const fitPendingRef = useRef(false)
  const dimmedRef = useRef<ReadonlySet<string>>(new Set())
  const paletteRef = useRef({ background: '', link: '' })
  const applyColorsRef = useRef<(() => void) | null>(null)
  const graph = useMemo(() => buildGraph(data), [data])

  useEffect(() => {
    const element = containerRef.current
    if (!element) {
      return
    }

    const engine = new ForceGraph3D(element, {
      controlType: 'orbit',
    }) as unknown as SimEngine

    // Keep the camera on the z axis: zoomToFit picks an oblique angle, which
    // turns the flat timeline plane into a thin line.
    const fitFlat = (durationMs: number) => {
      const nodes = engine.graphData().nodes
      const aspect = element.clientWidth / Math.max(element.clientHeight, 1)
      const fov = (engine.camera() as { fov?: number }).fov ?? 75
      const halfVertical = Math.tan((fov * Math.PI) / 360)
      const halfHorizontal = halfVertical * aspect
      let radius = 0
      for (const node of nodes) {
        radius = Math.max(radius, Math.hypot(node.x ?? 0, node.y ?? 0))
      }
      const distance = (Math.max(radius, 120) * 1.3) / Math.min(halfVertical, halfHorizontal)
      engine.cameraPosition({ x: 0, y: 0, z: distance }, { x: 0, y: 0, z: 0 }, durationMs)
    }

    if (controlsRef) {
      controlsRef.current = {
        fit: () => fitFlat(600),
        zoom: (factor) => {
          const position = engine.cameraPosition()
          const target = (
            engine.controls() as unknown as {
              target?: { x: number; y: number; z: number }
            }
          ).target ?? { x: 0, y: 0, z: 0 }
          engine.cameraPosition(
            {
              x: target.x + (position.x - target.x) * factor,
              y: target.y + (position.y - target.y) * factor,
              z: target.z + (position.z - target.z) * factor,
            },
            target,
            250,
          )
        },
      }
    }

    paletteRef.current = {
      background: cssColor('--color-bg', '#faf9f5'),
      link: cssColor('--color-border', '#e8e6dc'),
    }

    const nodeColor = (node: SimNode) =>
      dimmedRef.current.has(node.id) ? withAlpha(node.color, 0.15) : node.color
    const linkColor = (link: SimLink) =>
      dimmedRef.current.has(link.sourceId) || dimmedRef.current.has(link.targetId)
        ? withAlpha(paletteRef.current.link, 0.3)
        : paletteRef.current.link
    const applyColors = () => {
      engine.nodeColor(nodeColor).linkColor(linkColor)
    }
    applyColorsRef.current = applyColors

    engine
      .backgroundColor(paletteRef.current.background)
      .showNavInfo(false)
      .nodeRelSize(3.5)
      .nodeVal((node) => node.val)
      .nodeLabel((node) => nodeLabel(node))
      .linkOpacity(0.35)
      .linkWidth(0)
      .warmupTicks(30)
      .cooldownTicks(180)
      .onNodeClick((node) => {
        const x = node.x ?? 0
        const y = node.y ?? 0
        const z = node.z ?? 0
        engine.cameraPosition({ x, y, z: z + 220 }, { x, y, z }, 800)
        onSelect?.(node.id)
      })
      .onBackgroundClick(() => {
        onSelect?.(null)
      })
      .onEngineStop(() => {
        if (fitPendingRef.current) {
          fitPendingRef.current = false
          fitFlat(800)
        }
      })

    applyColors()
    engineRef.current = engine

    engine.d3Force('flatten', () => {
      for (const node of engine.graphData().nodes) {
        node.vz = (node.vz ?? 0) - (node.z ?? 0) * 0.1
      }
    })

    const resize = () => {
      const width = element.clientWidth
      const height = element.clientHeight
      if (width > 0 && height > 0) {
        engine.width(width).height(height)
      }
    }
    resize()
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(element)

    const applyTheme = () => {
      paletteRef.current = {
        background: cssColor('--color-bg', '#faf9f5'),
        link: cssColor('--color-border', '#e8e6dc'),
      }
      engine.backgroundColor(paletteRef.current.background)
      applyColors()
    }
    const themeObserver = new MutationObserver(applyTheme)
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })

    return () => {
      resizeObserver.disconnect()
      themeObserver.disconnect()
      engine._destructor()
      engineRef.current = null
      applyColorsRef.current = null
      if (controlsRef) {
        controlsRef.current = null
      }
    }
  }, [controlsRef, onSelect])

  useEffect(() => {
    dimmedRef.current = dimmedIds
    applyColorsRef.current?.()
  }, [dimmedIds])

  useEffect(() => {
    const engine = engineRef.current
    if (!engine) {
      return
    }

    fitPendingRef.current = true
    engine.graphData(graph)

    const distance = Math.max(700, Math.sqrt(graph.nodes.length) * 120)
    engine.cameraPosition({ x: 0, y: 0, z: distance }, { x: 0, y: 0, z: 0 }, 0)
  }, [graph])

  return <div ref={containerRef} className="graph-stage__canvas" />
}

function nodeLabel(node: SimNode): string {
  const date = new Date(node.occurredAt)
  const meta = Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString('en', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
  const tag = node.tagName ? ` · ${node.tagName}` : ''

  return `<strong>${escapeHtml(node.title)}</strong><br><span>${escapeHtml(meta + tag)}</span>`
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character)
}
