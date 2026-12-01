import ForceGraph3D, {
  type ForceGraph3DInstance,
} from '3d-force-graph'
import { useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import {
  BufferGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Mesh,
  MeshLambertMaterial,
  MOUSE,
  OctahedronGeometry,
  Points,
  PointsMaterial,
  TOUCH,
} from 'three'
import type { GraphResponse } from '../api/graph'
import {
  buildGraph,
  TIMELINE_DEPTH,
  type SimLink,
  type SimNode,
} from './buildGraph'
import { cssColor, withAlpha } from './palette'

type SimEngine = ForceGraph3DInstance<SimNode, SimLink>

/** Camera distance from the current timeline plane at rest. */
const START_OFFSET = 1000
/** Distance kept after clicking a node, so the node fills the view. */
const FOCUS_OFFSET = 260
const MIN_TARGET_Z = -TIMELINE_DEPTH - 50
const MAX_TARGET_Z = 300

/** Imperative actions the stage's dashboard buttons can trigger. */
export interface GraphControls {
  fit: () => void
  zoom: (factor: number) => void
}

/** Subset of the OrbitControls API that the depth camera relies on. */
interface OrbitLike {
  target: { x: number; y: number; z: number }
  enableRotate: boolean
  enableZoom: boolean
  enablePan: boolean
  screenSpacePanning: boolean
  mouseButtons: Record<string, number>
  touches: Record<string, number>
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
  /** Fires with the timestamp at the camera's current depth. */
  onTimelinePosition?: (time: number) => void
  /** Fires once when the user first scrolls through the timeline. */
  onTraveled?: () => void
}

/**
 * Renders the memory graph with `3d-force-graph`.
 *
 * Events are laid out along the z axis by date. The camera stays on that axis:
 * dragging pans in the screen plane, the wheel travels through time, and
 * clicking a node dives straight toward it. Orbiting is disabled on purpose.
 */
export function GraphCanvas({
  data,
  dimmedIds,
  controlsRef,
  onSelect,
  onTimelinePosition,
  onTraveled,
}: GraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<SimEngine | null>(null)
  const dimmedRef = useRef<ReadonlySet<string>>(new Set())
  const paletteRef = useRef({ background: '', link: '' })
  const timeRangeRef = useRef<{ min: number; max: number } | null>(null)
  const travelRef = useRef({ current: 0, target: 0, raf: 0 })
  const offsetRef = useRef(START_OFFSET)
  const nodeMeshesRef = useRef(new Map<string, Mesh>())
  const materialsRef = useRef(new Map<string, MeshLambertMaterial>())
  const syncStylesRef = useRef<(() => void) | null>(null)
  const handlersRef = useRef({ onSelect, onTimelinePosition, onTraveled })
  const graph = useMemo(() => buildGraph(data), [data])

  useEffect(() => {
    handlersRef.current = { onSelect, onTimelinePosition, onTraveled }
  })

  useEffect(() => {
    const element = containerRef.current
    if (!element) {
      return
    }

    const engine = new ForceGraph3D(element, {
      controlType: 'orbit',
      rendererConfig: { alpha: true, antialias: true },
    }) as unknown as SimEngine

    const octa = new OctahedronGeometry(1, 0)
    const ico = new IcosahedronGeometry(1, 0)
    const materials = materialsRef.current
    const meshes = nodeMeshesRef.current

    const materialFor = (color: string, dimmed: boolean) => {
      const key = `${color}|${dimmed ? 'dim' : 'full'}`
      let material = materials.get(key)
      if (!material) {
        material = new MeshLambertMaterial({
          color,
          flatShading: true,
          transparent: dimmed,
          opacity: dimmed ? 0.16 : 1,
        })
        materials.set(key, material)
      }

      return material
    }

    const createNodeObject = (node: SimNode) => {
      const mesh = new Mesh(
        node.degree >= 4 ? ico : octa,
        materialFor(node.color, dimmedRef.current.has(node.id)),
      )
      const size = 3.6 * Math.cbrt(node.val)
      mesh.scale.setScalar(size)
      const seed = hashId(node.id)
      mesh.rotation.set(
        ((seed % 628) / 100) % (Math.PI * 2),
        (((seed >> 5) % 628) / 100) % (Math.PI * 2),
        (((seed >> 9) % 628) / 100) % (Math.PI * 2),
      )
      mesh.userData.color = node.color
      meshes.set(node.id, mesh)

      return mesh
    }

    paletteRef.current = {
      background: 'rgba(0, 0, 0, 0)',
      link: cssColor('--color-text-muted', '#9c9c99'),
    }

    const linkColor = (link: SimLink) =>
      dimmedRef.current.has(link.sourceId) || dimmedRef.current.has(link.targetId)
        ? withAlpha(paletteRef.current.link, 0.2)
        : paletteRef.current.link

    const syncStyles = () => {
      for (const [id, mesh] of meshes) {
        mesh.material = materialFor(
          mesh.userData.color as string,
          dimmedRef.current.has(id),
        )
      }
      engine.linkColor(linkColor)
    }
    syncStylesRef.current = syncStyles

    const emitTime = () => {
      const range = timeRangeRef.current
      if (!range) {
        return
      }
      const depth = Math.min(
        Math.max(-travelRef.current.current / TIMELINE_DEPTH, 0),
        1,
      )
      const span = range.max - range.min
      const time = span > 0 ? range.min + depth * span : range.min
      handlersRef.current.onTimelinePosition?.(time)
    }

    const controls = engine.controls() as unknown as OrbitLike
    // Two-dimensional pan only: orbiting would break the timeline axis.
    controls.enableRotate = false
    controls.enableZoom = false
    controls.enablePan = true
    controls.screenSpacePanning = true
    controls.mouseButtons = {
      LEFT: MOUSE.PAN,
      MIDDLE: MOUSE.PAN,
      RIGHT: MOUSE.PAN,
    }
    controls.touches = {
      ONE: TOUCH.PAN,
      TWO: TOUCH.DOLLY_PAN,
    }

    const applyDepth = (z: number) => {
      const target = controls.target
      engine.cameraPosition(
        { x: target.x, y: target.y, z: z + offsetRef.current },
        { x: target.x, y: target.y, z },
        0,
      )
    }

    const runTravel = () => {
      const state = travelRef.current
      if (state.raf) {
        return
      }
      const step = () => {
        const diff = state.target - state.current
        if (Math.abs(diff) < 0.5) {
          state.current = state.target
          applyDepth(state.current)
          emitTime()
          state.raf = 0

          return
        }
        state.current += diff * 0.18
        applyDepth(state.current)
        emitTime()
        state.raf = requestAnimationFrame(step)
      }
      state.raf = requestAnimationFrame(step)
    }

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const scale =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1
      const delta = event.deltaY * scale
      const state = travelRef.current
      const next = Math.min(
        Math.max(state.target - delta * 0.8, MIN_TARGET_Z),
        MAX_TARGET_Z,
      )
      if (next === state.target) {
        return
      }
      state.target = next
      runTravel()
      handlersRef.current.onTraveled?.()
    }

    element.addEventListener('wheel', handleWheel, { passive: false })

    const stopTravel = () => {
      const state = travelRef.current
      if (state.raf) {
        cancelAnimationFrame(state.raf)
        state.raf = 0
      }
    }

    if (controlsRef) {
      controlsRef.current = {
        fit: () => {
          stopTravel()
          const state = travelRef.current
          state.current = -TIMELINE_DEPTH / 2
          state.target = state.current
          offsetRef.current = TIMELINE_DEPTH * 0.55 + 500
          engine.cameraPosition(
            { x: 0, y: 0, z: state.current + offsetRef.current },
            { x: 0, y: 0, z: state.current },
            700,
          )
          emitTime()
        },
        zoom: (factor) => {
          stopTravel()
          const state = travelRef.current
          const target = controls.target
          offsetRef.current = Math.min(
            Math.max(offsetRef.current * factor, 160),
            6000,
          )
          engine.cameraPosition(
            {
              x: target.x,
              y: target.y,
              z: state.current + offsetRef.current,
            },
            { x: target.x, y: target.y, z: state.current },
            250,
          )
        },
      }
    }

    engine
      .backgroundColor(paletteRef.current.background)
      .showNavInfo(false)
      .nodeThreeObject((node) => createNodeObject(node))
      .nodeLabel((node) => nodeLabel(node))
      .linkCurvature((link) => link.curvature)
      .linkOpacity(0.32)
      .linkWidth(0.6)
      .linkColor(linkColor)
      .warmupTicks(30)
      .cooldownTicks(180)
      .onNodeClick((node) => {
        const x = node.x ?? 0
        const y = node.y ?? 0
        const z = node.z ?? 0
        stopTravel()
        const state = travelRef.current
        state.current = z
        state.target = z
        offsetRef.current = FOCUS_OFFSET
        engine.cameraPosition({ x, y, z: z + FOCUS_OFFSET }, { x, y, z }, 800)
        emitTime()
        handlersRef.current.onSelect?.(node.id)
      })
      .onBackgroundClick(() => {
        handlersRef.current.onSelect?.(null)
      })

    engineRef.current = engine

    // Sparse star dust gives the depth axis a sense of space.
    const starGeometry = new BufferGeometry()
    const starPositions = new Float32Array(1600 * 3)
    let seed = 20261201
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0

      return seed / 4294967296
    }
    for (let index = 0; index < 1600; index += 1) {
      starPositions[index * 3] = (random() - 0.5) * 3000
      starPositions[index * 3 + 1] = (random() - 0.5) * 2000
      starPositions[index * 3 + 2] =
        700 - random() * (TIMELINE_DEPTH + 1400)
    }
    starGeometry.setAttribute(
      'position',
      new Float32BufferAttribute(starPositions, 3),
    )
    const starMaterial = new PointsMaterial({
      color: paletteRef.current.link,
      size: 2.2,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    })
    const stars = new Points(starGeometry, starMaterial)
    engine.scene().add(stars)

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
        background: 'rgba(0, 0, 0, 0)',
        link: cssColor('--color-text-muted', '#9c9c99'),
      }
      starMaterial.color.set(paletteRef.current.link)
      engine.linkColor(linkColor)
    }
    const themeObserver = new MutationObserver(applyTheme)
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })

    return () => {
      element.removeEventListener('wheel', handleWheel)
      stopTravel()
      resizeObserver.disconnect()
      themeObserver.disconnect()
      engine.scene().remove(stars)
      starGeometry.dispose()
      starMaterial.dispose()
      for (const material of materials.values()) {
        material.dispose()
      }
      materials.clear()
      meshes.clear()
      octa.dispose()
      ico.dispose()
      engine._destructor()
      engineRef.current = null
      syncStylesRef.current = null
      if (controlsRef) {
        controlsRef.current = null
      }
    }
  }, [controlsRef])

  useEffect(() => {
    dimmedRef.current = dimmedIds
    syncStylesRef.current?.()
  }, [dimmedIds])

  useEffect(() => {
    const engine = engineRef.current
    if (!engine) {
      return
    }

    const state = travelRef.current
    if (state.raf) {
      cancelAnimationFrame(state.raf)
      state.raf = 0
    }
    state.current = 0
    state.target = 0
    offsetRef.current = START_OFFSET
    nodeMeshesRef.current.clear()
    timeRangeRef.current =
      graph.nodes.length > 0
        ? { min: graph.timeMin, max: graph.timeMax }
        : null

    engine.graphData(graph)
    engine.cameraPosition(
      { x: 0, y: 0, z: START_OFFSET },
      { x: 0, y: 0, z: 0 },
      0,
    )
    const range = timeRangeRef.current
    if (range) {
      handlersRef.current.onTimelinePosition?.(range.min)
    }
  }, [graph])

  return <div ref={containerRef} className="graph-stage__canvas" />
}

function hashId(value: string): number {
  let result = 0
  for (const character of value) {
    result = (result * 31 + character.charCodeAt(0)) >>> 0
  }

  return result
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
