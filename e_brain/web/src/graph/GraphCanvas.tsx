import ForceGraph3D, {
  type ForceGraph3DInstance,
} from '3d-force-graph'
import { useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import {
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  Euler,
  Float32BufferAttribute,
  Fog,
  Group,
  Points,
  PointsMaterial,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
} from 'three'
import type { GraphResponse } from '../api/graph'
import {
  buildGraph,
  TIMELINE_DEPTH,
  type SimLink,
  type SimNode,
} from './buildGraph'
import { withAlpha } from './palette'

type SimEngine = ForceGraph3DInstance<SimNode, SimLink>

/** Camera distance from the current timeline plane at rest. */
const START_OFFSET = 1000
/** Distance kept after clicking a node, so the node fills the view. */
const FOCUS_OFFSET = 260
const MIN_OFFSET = 160
const MAX_OFFSET = 6000
const MIN_TARGET_Z = -TIMELINE_DEPTH - 50
const MAX_TARGET_Z = 300

/** World size of a base node disc; larger nodes scale this up. */
const NODE_SIZE = 20
/** How much larger the colored glow is than the white core. */
const HALO_SCALE = 1.45

/** How far the camera tilts toward the pointer, in radians. */
const MAX_YAW = 0.6
const MAX_PITCH = 0.4

/** Project palette (dark theme tokens) recolored for the always-dark stage. */
const LINK_COLOR = '#d97757'
const STAR_COLOR = '#b6a89e'
/** Dark warm tone distant nodes dissolve into. */
const FOG_COLOR = 0x2a1d18

/** Imperative actions the stage's dashboard buttons can trigger. */
export interface GraphControls {
  fit: () => void
  zoom: (factor: number) => void
}

/** Camera state driven by wheel travel, node focus and pointer look. */
interface CameraRig {
  depth: number
  depthTarget: number
  offset: number
  offsetTarget: number
  x: number
  xTarget: number
  y: number
  yTarget: number
  lookX: number
  lookY: number
  lookXTarget: number
  lookYTarget: number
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
  /** Currently selected event; clearing it returns the camera to the axis. */
  selectedId?: string | null
  controlsRef?: RefObject<GraphControls | null>
  onSelect?: (id: string | null) => void
  /** Fires with the timestamp at the camera's current depth. */
  onTimelinePosition?: (time: number) => void
  /** Fires once when the user first scrolls through the timeline. */
  onTraveled?: () => void
}

function initialRig(): CameraRig {
  return {
    depth: 0,
    depthTarget: 0,
    offset: START_OFFSET,
    offsetTarget: START_OFFSET,
    x: 0,
    xTarget: 0,
    y: 0,
    yTarget: 0,
    lookX: 0,
    lookY: 0,
    lookXTarget: 0,
    lookYTarget: 0,
  }
}

/**
 * Renders the memory graph with `3d-force-graph`.
 *
 * The camera is a manual rig, like the reference timeline: it stays on the z
 * axis, the wheel travels through time, and the pointer only tilts the view a
 * few degrees for a 3D parallax. Dragging never moves the camera. Holding Alt
 * pauses both travel and the pointer tilt.
 *
 * Nodes are billboarded discs with a solid, opaque core and a small alpha
 * gradient at the rim, so they read as solid stars rather than haze.
 */
export function GraphCanvas({
  data,
  dimmedIds,
  selectedId,
  controlsRef,
  onSelect,
  onTimelinePosition,
  onTraveled,
}: GraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<SimEngine | null>(null)
  const dimmedRef = useRef<ReadonlySet<string>>(new Set())
  const timeRangeRef = useRef<{ min: number; max: number } | null>(null)
  const rigRef = useRef<CameraRig>(initialRig())
  const focusReturnRef = useRef<{ depth: number; offset: number } | null>(null)
  const focusedRef = useRef(false)
  const nodeSpritesRef = useRef(new Map<string, Group>())
  const materialsRef = useRef(new Map<string, SpriteMaterial>())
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

    const discTexture = createDiscTexture()
    const haloTexture = createHaloTexture()
    const materials = materialsRef.current
    const sprites = nodeSpritesRef.current
    const rig = rigRef.current

    const coreMaterialFor = (dimmed: boolean) => {
      const key = `core|${dimmed ? 'dim' : 'full'}`
      let material = materials.get(key)
      if (!material) {
        material = new SpriteMaterial({
          map: discTexture,
          color: '#ffffff',
          transparent: true,
          opacity: dimmed ? 0.15 : 1,
          depthWrite: false,
        })
        materials.set(key, material)
      }

      return material
    }

    const haloMaterialFor = (color: string, dimmed: boolean) => {
      const key = `halo|${color}|${dimmed ? 'dim' : 'full'}`
      let material = materials.get(key)
      if (!material) {
        material = new SpriteMaterial({
          map: haloTexture,
          color,
          transparent: true,
          opacity: dimmed ? 0.12 : 1,
          blending: AdditiveBlending,
          depthWrite: false,
        })
        materials.set(key, material)
      }

      return material
    }

    const createNodeObject = (node: SimNode) => {
      const color = node.color
      const size = NODE_SIZE * Math.cbrt(node.val)
      const dimmed = dimmedRef.current.has(node.id)
      const group = new Group()

      const halo = new Sprite(haloMaterialFor(color, dimmed))
      halo.scale.setScalar(size * HALO_SCALE)
      halo.renderOrder = 0

      const core = new Sprite(coreMaterialFor(dimmed))
      core.scale.setScalar(size)
      core.renderOrder = 1

      group.add(halo, core)
      group.userData = { color, halo, core }
      sprites.set(node.id, group)

      return group
    }

    const linkColor = (link: SimLink) =>
      dimmedRef.current.has(link.sourceId) || dimmedRef.current.has(link.targetId)
        ? withAlpha(LINK_COLOR, 0.16)
        : withAlpha(LINK_COLOR, 0.85)

    const syncStyles = () => {
      for (const [id, group] of sprites) {
        const dimmed = dimmedRef.current.has(id)
        const { color, halo, core } = group.userData as {
          color: string
          halo: Sprite
          core: Sprite
        }
        halo.material = haloMaterialFor(color, dimmed)
        core.material = coreMaterialFor(dimmed)
      }
      engine.linkColor(linkColor)
    }
    syncStylesRef.current = syncStyles

    const camera = engine.camera()
    // OrbitControls is bypassed: the render loop must not overwrite our rig.
    const orbit = engine.controls() as unknown as { enabled: boolean }
    orbit.enabled = false

    const emitTime = () => {
      const range = timeRangeRef.current
      if (!range) {
        return
      }
      const depth = Math.min(Math.max(-rig.depth / TIMELINE_DEPTH, 0), 1)
      const span = range.max - range.min
      const time = span > 0 ? range.min + depth * span : range.min
      handlersRef.current.onTimelinePosition?.(time)
    }

    const euler = new Euler()
    const DEPTH_EASE = 0.16
    const LOOK_EASE = 0.08
    let frozen = false
    let lastEmit = Number.NaN
    let frame = 0

    const step = () => {
      rig.depth += (rig.depthTarget - rig.depth) * DEPTH_EASE
      rig.offset += (rig.offsetTarget - rig.offset) * DEPTH_EASE
      rig.x += (rig.xTarget - rig.x) * DEPTH_EASE
      rig.y += (rig.yTarget - rig.y) * DEPTH_EASE
      rig.lookX += (rig.lookXTarget - rig.lookX) * LOOK_EASE
      rig.lookY += (rig.lookYTarget - rig.lookY) * LOOK_EASE

      camera.position.set(rig.x, rig.y, rig.depth + rig.offset)
      camera.quaternion.setFromEuler(
        euler.set(-rig.lookY * MAX_PITCH, -rig.lookX * MAX_YAW, 0),
      )

      const rounded = Math.round(rig.depth * 2) / 2
      if (rounded !== lastEmit) {
        lastEmit = rounded
        emitTime()
      }
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)

    const setFrozen = (value: boolean) => {
      if (frozen === value) {
        return
      }
      frozen = value
      if (value) {
        rig.depthTarget = rig.depth
      }
      element.classList.toggle('is-frozen', value)
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Alt') {
        return
      }
      event.preventDefault()
      setFrozen(true)
    }
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Alt') {
        setFrozen(false)
      }
    }
    const handleBlur = () => setFrozen(false)
    const handleMouseMove = (event: MouseEvent) => {
      if (frozen) {
        return
      }
      const rect = element.getBoundingClientRect()
      rig.lookXTarget = ((event.clientX - rect.left) / rect.width - 0.5) * 2
      rig.lookYTarget = ((event.clientY - rect.top) / rect.height - 0.5) * 2
    }
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      if (frozen) {
        return
      }
      const scale =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1
      const delta = event.deltaY * scale
      const next = Math.min(
        Math.max(rig.depthTarget - delta * 1.5, MIN_TARGET_Z),
        MAX_TARGET_Z,
      )
      if (next === rig.depthTarget) {
        return
      }
      rig.depthTarget = next
      if (focusedRef.current && focusReturnRef.current) {
        focusReturnRef.current.depth = next
      }
      handlersRef.current.onTraveled?.()
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', handleBlur)
    window.addEventListener('mousemove', handleMouseMove)
    element.addEventListener('wheel', handleWheel, { passive: false })

    if (controlsRef) {
      controlsRef.current = {
        fit: () => {
          rig.depthTarget = -TIMELINE_DEPTH / 2
          rig.offsetTarget = TIMELINE_DEPTH * 0.55 + 500
          rig.xTarget = 0
          rig.yTarget = 0
        },
        zoom: (factor) => {
          rig.offsetTarget = Math.min(
            Math.max(rig.offsetTarget * factor, MIN_OFFSET),
            MAX_OFFSET,
          )
        },
      }
    }

    const scene = engine.scene()
    scene.fog = new Fog(FOG_COLOR, 900, 3000)

    engine
      .backgroundColor('rgba(0, 0, 0, 0)')
      .showNavInfo(false)
      .enableNodeDrag(false)
      .nodeThreeObject((node) => createNodeObject(node))
      .nodeLabel((node) => nodeLabel(node))
      .linkCurvature((link) => link.curvature)
      .linkOpacity(0.4)
      .linkWidth(0.6)
      .linkColor(linkColor)
      .warmupTicks(30)
      .cooldownTicks(180)
      .onNodeClick((node) => {
        if (!focusedRef.current) {
          focusedRef.current = true
          focusReturnRef.current = {
            depth: rig.depthTarget,
            offset: rig.offsetTarget,
          }
        }
        rig.depthTarget = node.z ?? 0
        rig.xTarget = node.x ?? 0
        rig.yTarget = node.y ?? 0
        rig.offsetTarget = FOCUS_OFFSET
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
      color: STAR_COLOR,
      size: 1.8,
      transparent: true,
      opacity: 0.55,
      blending: AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
    const stars = new Points(starGeometry, starMaterial)
    scene.add(stars)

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

    return () => {
      cancelAnimationFrame(frame)
      element.removeEventListener('wheel', handleWheel)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', handleBlur)
      window.removeEventListener('mousemove', handleMouseMove)
      element.classList.remove('is-frozen')
      resizeObserver.disconnect()
      scene.fog = null
      scene.remove(stars)
      starGeometry.dispose()
      starMaterial.dispose()
      for (const material of materials.values()) {
        material.dispose()
      }
      materials.clear()
      discTexture.dispose()
      haloTexture.dispose()
      sprites.clear()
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

  // Closing the details panel (selection cleared) returns the camera from the
  // focused node back onto the timeline axis at the same year.
  useEffect(() => {
    if (selectedId || !focusedRef.current) {
      return
    }
    focusedRef.current = false
    const rig = rigRef.current
    const snapshot = focusReturnRef.current
    rig.depthTarget = snapshot?.depth ?? rig.depthTarget
    rig.offsetTarget = snapshot?.offset ?? START_OFFSET
    rig.xTarget = 0
    rig.yTarget = 0
  }, [selectedId])

  useEffect(() => {
    const engine = engineRef.current
    if (!engine) {
      return
    }

    Object.assign(rigRef.current, initialRig())
    focusedRef.current = false
    focusReturnRef.current = null
    engine.camera().position.set(0, 0, START_OFFSET)
    engine.camera().quaternion.identity()
    nodeSpritesRef.current.clear()
    timeRangeRef.current =
      graph.nodes.length > 0
        ? { min: graph.timeMin, max: graph.timeMax }
        : null

    engine.graphData(graph)
    const range = timeRangeRef.current
    if (range) {
      handlersRef.current.onTimelinePosition?.(range.min)
    }
  }, [graph])

  return <div ref={containerRef} className="graph-stage__canvas" />
}

/**
 * Core texture: an opaque white disc that fades through a thin alpha gradient
 * at the rim, so the circle reads solid with a soft edge.
 */
function createDiscTexture(): CanvasTexture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (context) {
    const center = size / 2
    const gradient = context.createRadialGradient(
      center,
      center,
      0,
      center,
      center,
      center,
    )
    gradient.addColorStop(0, 'rgba(255, 255, 255, 1)')
    gradient.addColorStop(0.82, 'rgba(255, 255, 255, 1)')
    gradient.addColorStop(0.9, 'rgba(255, 255, 255, 0.82)')
    gradient.addColorStop(0.95, 'rgba(255, 255, 255, 0.42)')
    gradient.addColorStop(0.99, 'rgba(255, 255, 255, 0.1)')
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, size, size)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.needsUpdate = true

  return texture
}

/** Halo texture: a soft radial glow, tinted per node by its tag color. */
function createHaloTexture(): CanvasTexture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (context) {
    const center = size / 2
    const gradient = context.createRadialGradient(
      center,
      center,
      0,
      center,
      center,
      center,
    )
    gradient.addColorStop(0, 'rgba(255, 255, 255, 1)')
    gradient.addColorStop(0.55, 'rgba(255, 255, 255, 0.95)')
    gradient.addColorStop(0.7, 'rgba(255, 255, 255, 0.8)')
    gradient.addColorStop(0.82, 'rgba(255, 255, 255, 0.5)')
    gradient.addColorStop(0.92, 'rgba(255, 255, 255, 0.2)')
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, size, size)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.needsUpdate = true

  return texture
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
