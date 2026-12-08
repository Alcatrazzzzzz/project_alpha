import ForceGraph3D, {
  type ForceGraph3DInstance,
} from '3d-force-graph'
import { useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  Euler,
  Float32BufferAttribute,
  Fog,
  Group,
  Line,
  Object3D,
  Points,
  PointsMaterial,
  Raycaster,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
} from 'three'
import type { GraphResponse } from '../api/graph'
import { useInteractionLocked } from '../lib/interactionLock'
import { formatEventDay } from '../lib/format'
import {
  buildGraph,
  TIMELINE_DEPTH,
  type SimLink,
  type SimNode,
} from './buildGraph'
import { planHoverWave } from './hoverWave'
import { easeOut, FLIGHT_MS, FOCUS_FLIGHT_MS, lerp } from './motion'
import {
  CORE_COLOR,
  FOG_COLOR,
  GLOW_COLOR,
  LINK_COLOR,
  mixHex,
  STAR_COLOR,
} from './palette'
import { createDiscTexture, createHaloTexture } from './textures'
import { timeToZ, zToTime } from './timeline'
import type { TimeDomain } from './timeline'
import type { FocusAnchor, GraphControls } from './types'

type SimEngine = ForceGraph3DInstance<SimNode, SimLink>

/** Camera distance from the current timeline plane at rest. */
const START_OFFSET = 1000
const MIN_OFFSET = 160
const MAX_OFFSET = 6000
/** Closest the camera settles when it focuses a search result. */
const FOCUS_MAX_OFFSET = 900
const MIN_TARGET_Z = -TIMELINE_DEPTH - 50
const MAX_TARGET_Z = 300

/** Base wheel travel, world units per wheel pixel. */
const WHEEL_SPEED = 0.6
/** Share of each wheel step that keeps coasting after the input stops. */
const WHEEL_MOMENTUM = 0.055
/** Per-frame decay of that coasting momentum. */
const WHEEL_FRICTION = 0.9

/** Year marks sit slightly below the axis, like the reference timeline. */
const YEAR_OFFSET_Y = -10
/** World height of the year billboard, before perspective. */
const YEAR_LABEL_HEIGHT = 220
/** Width-to-height ratio shared by every year texture. */
const YEAR_ASPECT = 4
/** Opacity of the year billboard. */
const YEAR_OPACITY = 0.42
/** Share of a year over which the year label crossfades at a boundary. */
const YEAR_CROSSFADE = 0.1
/**
 * The label dissolves as it gets closer to the camera: full opacity while it is
 * at or beyond this share of the focus distance, gone below the near share.
 */
const YEAR_FADE_FAR = 0.95
const YEAR_FADE_NEAR = 0.4

/** World size of a hub node; leaf nodes scale down from here. */
const NODE_SIZE = 18
const NODE_SCALE_MIN = 0.24
const NODE_SCALE_SPAN = 2
/** Above 1, most nodes cluster near the small end and only hubs jump in size. */
const NODE_SCALE_CURVE = 1.5
const HALO_SCALE_MIN = 1.6
const HALO_SCALE_SPAN = 1
const HALO_ALPHA_MIN = 0.05
const HALO_ALPHA_SPAN = 0.55
const HOVER_SCALE = 1.3

/** Time one link needs to turn fully white, ms. */
const FILL_MS = 1400
/** World size and opacity of the soft head that leads the white fill. */
const FILL_GLOW_SIZE = 16
const FILL_GLOW_OPACITY = 1
/** Additive brightness of the glow head. */
const FILL_GLOW_STRENGTH = 2
/** Time the white drains away when the pointer leaves, ms. */
const FILL_FADE_MS = 180

/** Floating labels follow the current timeline position, like the reference. */
const LABEL_LIMIT = 4

/** Distance band where nodes are sharp; beyond it they fade and soften. */
const DEPTH_NEAR = 550
const DEPTH_FAR = 2700
const DEPTH_MIN_FADE = 0.3

/** How far the camera tilts toward the pointer, in radians. */
const MAX_YAW = 0.6
const MAX_PITCH = 0.4

/** Gradient + depth fade for links: bright at the parent, thin at the child. */
const LINK_VERTEX_SHADER = `
  attribute float aFade;
  attribute float aDim;
  attribute float aSide;
  attribute float aFill;
  varying float vFade;
  varying float vDim;
  varying float vDepth;
  varying float vSide;
  varying float vFill;

  void main() {
    vFade = aFade;
    vDim = aDim;
    vSide = aSide;
    vFill = aFill;
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    vDepth = -viewPosition.z;
    gl_Position = projectionMatrix * viewPosition;
  }
`

const LINK_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform vec3 uFillColor;
  uniform float uOpacity;
  uniform float uFillStrength;
  uniform float uNear;
  uniform float uFar;
  uniform float uMinAlpha;
  varying float vFade;
  varying float vDim;
  varying float vDepth;
  varying float vSide;
  varying float vFill;

  void main() {
    float along = mix(1.0, 0.12, vFade);
    float depth = clamp(1.0 - (vDepth - uNear) / (uFar - uNear), uMinAlpha, 1.0);
    // Hover fill reads as a white progress bar growing from the parent end.
    float lit = vFill <= 0.0
      ? 0.0
      : (vFill >= 1.0
        ? 1.0
        : 1.0 - smoothstep(vFill - 0.02, vFill + 0.02, vSide));
    lit *= uFillStrength;
    vec3 color = mix(uColor, uFillColor, lit);
    float alpha = uOpacity * along * vDim * depth;
    alpha *= 1.0 + lit * 1.6;
    gl_FragColor = vec4(color, alpha);
  }
`

/** Camera state driven by wheel travel, node focus and pointer look. */
interface CameraRig {
  depth: number
  depthTarget: number
  momentum: number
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

/** The six values a programmatic camera flight interpolates. */
interface CameraTarget {
  depth: number
  offset: number
  x: number
  y: number
  lookX: number
  lookY: number
}

interface CameraFlight {
  start: number
  duration: number
  from: CameraTarget
  to: CameraTarget
  onArrive?: () => void
}

/** Everything the render loop needs to fade one node and place its label. */
interface NodeVisual {
  node: SimNode
  group: Group
  core: Sprite
  halo: Sprite
  coreMaterial: SpriteMaterial
  haloMaterial: SpriteMaterial
  /** Degree normalized to the busiest hub, 0..1. */
  norm: number
  size: number
  haloSize: number
  coreAlpha: number
  haloAlpha: number
  hoverScale: number
  label: HTMLDivElement
  /** Cached label box, measured once; text never changes. */
  labelWidth: number
  labelHeight: number
}

/** One link enrolled in the hover wave. */
interface WaveEntry {
  line: Line
  depth: number
}

interface GraphCanvasProps {
  data: GraphResponse
  /**
   * Store-wide time range. Keeps the date-to-z mapping identical to the
   * timeline scrubber and stable when the graph is filtered.
   */
  domain: TimeDomain | null
  dimmedIds: ReadonlySet<string>
  /** Currently selected event; drives highlight and label hiding. */
  selectedId?: string | null
  controlsRef?: RefObject<GraphControls | null>
  onSelect?: (id: string | null, anchor: FocusAnchor | null) => void
  /** Fires once when the user first scrolls through the timeline. */
  onTraveled?: () => void
}

function initialRig(): CameraRig {
  return {
    depth: 0,
    depthTarget: 0,
    momentum: 0,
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
 * few degrees for a 3D parallax. Dragging never moves the camera. Holding Alt,
 * or opening any overlay, pauses both travel and the pointer tilt.
 *
 * Depth is sold with light: near nodes are small and sharp, far ones fade,
 * soften their halo and lose their links' brightness. Floating labels track the
 * events closest to the current time plane, while leaf nodes stay as bright dust.
 */
export function GraphCanvas({
  data,
  domain,
  dimmedIds,
  selectedId,
  controlsRef,
  onSelect,
  onTraveled,
}: GraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<SimEngine | null>(null)
  const locked = useInteractionLocked()
  const lockedRef = useRef(locked)
  const dimmedRef = useRef<ReadonlySet<string>>(new Set())
  const selectedRef = useRef<string | null>(null)
  const syncFreezeRef = useRef<(() => void) | null>(null)
  const rigRef = useRef<CameraRig>(initialRig())
  const visualsRef = useRef(new Map<string, NodeVisual>())
  const linkObjectsRef = useRef(new Map<string, Line>())
  const linksRef = useRef<readonly SimLink[]>([])
  const yearSpriteRef = useRef<Sprite | null>(null)
  const yearIncomingSpriteRef = useRef<Sprite | null>(null)
  const yearTexturesRef = useRef(new Map<number, CanvasTexture>())
  const timeDomainRef = useRef<TimeDomain | null>(null)
  const labelLayerRef = useRef<HTMLDivElement | null>(null)
  const maxDegreeRef = useRef(1)
  const resetObjectsRef = useRef<(() => void) | null>(null)
  const setupGlowRef = useRef<((capacity: number) => void) | null>(null)
  const syncStylesRef = useRef<(() => void) | null>(null)
  const updateVisualsRef = useRef<(() => void) | null>(null)
  const handlersRef = useRef({ onSelect, onTraveled })
  const graph = useMemo(() => buildGraph(data, domain), [data, domain])

  useEffect(() => {
    handlersRef.current = { onSelect, onTraveled }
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
    const visuals = visualsRef.current
    const linkObjects = linkObjectsRef.current
    const yearTextures = yearTexturesRef.current
    const rig = rigRef.current

    const prefersReducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches
    // Sign of the latest depth travel: negative is forward in time. Kept while
    // the camera is idle so a crossfade begun mid-window does not snap back.
    let lastDepth = rig.depth
    let lastDirection = 0

    let flight: CameraFlight | null = null

    const snapshotRig = (): CameraTarget => ({
      depth: rig.depth,
      offset: rig.offset,
      x: rig.x,
      y: rig.y,
      lookX: rig.lookX,
      lookY: rig.lookY,
    })

    const sameTarget = (first: CameraTarget, second: CameraTarget): boolean =>
      Math.abs(first.depth - second.depth) < 0.5 &&
      Math.abs(first.offset - second.offset) < 0.5 &&
      Math.abs(first.x - second.x) < 0.5 &&
      Math.abs(first.y - second.y) < 0.5 &&
      Math.abs(first.lookX - second.lookX) < 1e-4 &&
      Math.abs(first.lookY - second.lookY) < 1e-4

    const applyTarget = (target: CameraTarget) => {
      rig.depth = rig.depthTarget = target.depth
      rig.offset = rig.offsetTarget = target.offset
      rig.x = rig.xTarget = target.x
      rig.y = rig.yTarget = target.y
      rig.lookX = rig.lookXTarget = target.lookX
      rig.lookY = rig.lookYTarget = target.lookY
    }

    const flyTo = (
      target: CameraTarget,
      onArrive?: () => void,
      duration = FLIGHT_MS,
    ) => {
      rig.momentum = 0
      flight = null
      if (prefersReducedMotion || sameTarget(snapshotRig(), target)) {
        applyTarget(target)
        onArrive?.()
        return
      }
      flight = {
        start: performance.now(),
        duration,
        from: snapshotRig(),
        to: target,
        onArrive,
      }
      handlersRef.current.onTraveled?.()
    }

    const placeYearLabel = (
      sprite: Sprite,
      year: number,
      domain: TimeDomain,
      factor: number,
    ) => {
      const labelZ = timeToZ(
        Date.UTC(year, 0, 1),
        domain.min,
        domain.max,
        TIMELINE_DEPTH,
      )
      const distance = rig.depth + rig.offset - labelZ
      const relative = distance / Math.max(rig.offset, 1)
      // Dissolve on approach: the nearer the label to the camera, the fainter.
      const proximity =
        distance <= 0
          ? 0
          : smoothstep(YEAR_FADE_NEAR, YEAR_FADE_FAR, relative)
      const opacity = YEAR_OPACITY * factor * proximity
      if (opacity < 0.002) {
        sprite.visible = false
        return
      }
      let texture = yearTextures.get(year)
      if (!texture) {
        texture = createYearTexture(year)
        yearTextures.set(year, texture)
      }
      const material = sprite.material
      if (material.map !== texture) {
        material.map = texture
        material.needsUpdate = true
      }
      material.opacity = opacity
      sprite.position.set(0, YEAR_OFFSET_Y, labelZ)
      sprite.visible = true
    }

    const labelLayer = document.createElement('div')
    labelLayer.className = 'graph-labels'
    labelLayer.setAttribute('aria-hidden', 'true')
    element.appendChild(labelLayer)
    labelLayerRef.current = labelLayer

    const linkMaterial = new ShaderMaterial({
      uniforms: {
        uColor: { value: new Color(LINK_COLOR) },
        uFillColor: { value: new Color(CORE_COLOR) },
        uOpacity: { value: 1.8 },
        uFillStrength: { value: 1 },
        uNear: { value: DEPTH_NEAR },
        uFar: { value: DEPTH_FAR },
        uMinAlpha: { value: 0.1 },
      },
      vertexShader: LINK_VERTEX_SHADER,
      fragmentShader: LINK_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })

    let hoveredId: string | null = null
    /** Hover forced while the camera flies to a search result. */
    let forcedHoverId: string | null = null
    /** Target of the forced hover whose white wave has actually started. */
    let forcedWaveId: string | null = null
    /** True from the moment a search pick arrives until the card closes. */
    let focusLocked = false
    let wave: { startedAt: number; entries: WaveEntry[] } | null = null
    let fade: { startedAt: number; from: number } | null = null

    // A single Points object carries the soft glow at every wave front.
    let glowPoints: Points | null = null
    let glowPositions: BufferAttribute | null = null
    let glowColors: BufferAttribute | null = null
    let glowCapacity = 0
    let glowCount = -1

    const setGlowHead = (
      index: number,
      x: number,
      y: number,
      z: number,
      intensity: number,
    ) => {
      if (index >= glowCapacity || !glowPositions || !glowColors) {
        return
      }
      const glow = intensity * FILL_GLOW_STRENGTH
      glowPositions.setXYZ(index, x, y, z)
      glowColors.setXYZ(index, glow, glow, glow * 0.98)
    }

    const showGlowHeads = (count: number) => {
      if (!glowPoints) {
        return
      }
      if (count !== glowCount) {
        glowPoints.geometry.setDrawRange(0, count)
        glowCount = count
      }
      glowPoints.visible = count > 0
      if (count > 0 && glowPositions && glowColors) {
        glowPositions.needsUpdate = true
        glowColors.needsUpdate = true
      }
    }

    /** Writes the wave progress into the link's two vertices. */
    const setLinkFill = (line: Line, fill: number) => {
      const data = line.userData as { fill: number }
      if (data.fill === fill) {
        return
      }
      data.fill = fill
      const fillAttribute = line.geometry.getAttribute('aFill') as BufferAttribute
      fillAttribute.setX(0, fill)
      fillAttribute.setX(1, fill)
      fillAttribute.needsUpdate = true
    }

    const resetFills = () => {
      for (const line of linkObjects.values()) {
        setLinkFill(line, 0)
      }
    }

    const startFade = () => {
      wave = null
      const strength = linkMaterial.uniforms.uFillStrength.value as number
      if (strength <= 0) {
        return
      }
      fade = { startedAt: performance.now(), from: strength }
    }

    /** Starts the white wave from the hovered node down through its descendants. */
    const startWave = (nodeId: string) => {
      fade = null
      // Drop any wave still spreading from the previous node; an empty plan for
      // the new target must not leave it running on the old node's links.
      wave = null
      linkMaterial.uniforms.uFillStrength.value = 1
      resetFills()

      const entries: WaveEntry[] = []
      for (const entry of planHoverWave(nodeId, linksRef.current)) {
        if (
          dimmedRef.current.has(entry.sourceId) ||
          dimmedRef.current.has(entry.targetId)
        ) {
          continue
        }
        const line = linkObjects.get(`${entry.sourceId}->${entry.targetId}`)
        if (!line) {
          continue
        }
        entries.push({ line, depth: entry.depth })
      }
      if (entries.length === 0) {
        return
      }

      // Reduced motion gets the same highlight, just without the ripple.
      if (prefersReducedMotion) {
        for (const entry of entries) {
          setLinkFill(entry.line, 1)
        }
        return
      }

      wave = { startedAt: performance.now(), entries }
    }

    /** Advances the wave and the exit fade; both are time-based, not frame-based. */
    const updateFill = (now: number) => {
      if (fade) {
        const progress = Math.min((now - fade.startedAt) / FILL_FADE_MS, 1)
        const remaining = (1 - progress) * (1 - progress)
        linkMaterial.uniforms.uFillStrength.value = fade.from * remaining
        if (progress >= 1) {
          fade = null
          linkMaterial.uniforms.uFillStrength.value = 1
          resetFills()
        }
      }

      if (!wave) {
        showGlowHeads(0)
        return
      }

      const elapsed = now - wave.startedAt
      let running = false
      let heads = 0
      for (const entry of wave.entries) {
        // Each generation waits for the previous one to finish filling.
        const fill = Math.min(
          Math.max((elapsed - entry.depth * FILL_MS) / FILL_MS, 0),
          1,
        )
        if (fill < 1) {
          running = true
        }
        setLinkFill(entry.line, fill)

        // The glow rides the fill front and fades out at both ends.
        if (fill > 0 && fill < 1) {
          const position = entry.line.geometry.getAttribute(
            'position',
          ) as BufferAttribute
          const sourceX = position.getX(0)
          const sourceY = position.getY(0)
          const sourceZ = position.getZ(0)
          const targetX = position.getX(1)
          const targetY = position.getY(1)
          const targetZ = position.getZ(1)
          setGlowHead(
            heads,
            sourceX + (targetX - sourceX) * fill,
            sourceY + (targetY - sourceY) * fill,
            sourceZ + (targetZ - sourceZ) * fill,
            Math.sin(Math.PI * fill),
          )
          heads += 1
        }
      }
      showGlowHeads(heads)
      if (!running) {
        wave = null
      }
    }

    const hideLabel = (visual: NodeVisual) => {
      if (visual.label.style.opacity !== '0') {
        visual.label.style.opacity = '0'
      }
    }

    const isDimmedLink = (link: SimLink) =>
      dimmedRef.current.has(link.sourceId) ||
      dimmedRef.current.has(link.targetId)

    const createLinkObject = (link: SimLink) => {
      const geometry = new BufferGeometry()
      geometry.setAttribute(
        'position',
        new Float32BufferAttribute(new Float32Array(6), 3),
      )
      geometry.setAttribute(
        'aFade',
        new Float32BufferAttribute(new Float32Array([0, 1]), 1),
      )
      geometry.setAttribute(
        'aSide',
        new Float32BufferAttribute(new Float32Array([0, 1]), 1),
      )
      geometry.setAttribute(
        'aFill',
        new Float32BufferAttribute(new Float32Array([0, 0]), 1),
      )
      const dim = isDimmedLink(link) ? 0.3 : 1
      geometry.setAttribute(
        'aDim',
        new Float32BufferAttribute(new Float32Array([dim, dim]), 1),
      )

      const line = new Line(geometry, linkMaterial)
      line.userData = {
        sourceId: link.sourceId,
        targetId: link.targetId,
        fill: 0,
      }
      linkObjects.set(`${link.sourceId}->${link.targetId}`, line)

      return line
    }

    const createNodeObject = (node: SimNode) => {
      const dimmed = dimmedRef.current.has(node.id)
      const maxDegree = Math.max(maxDegreeRef.current, 1)
      const norm = Math.min(node.degree, maxDegree) / maxDegree
      const size =
        NODE_SIZE *
        (NODE_SCALE_MIN + NODE_SCALE_SPAN * Math.pow(norm, NODE_SCALE_CURVE))
      const haloSize = size * (HALO_SCALE_MIN + HALO_SCALE_SPAN * norm)
      const coreAlpha = dimmed ? 0.1 : 1
      const haloAlpha = dimmed
        ? 0.03
        : HALO_ALPHA_MIN + HALO_ALPHA_SPAN * Math.pow(norm, 1.2)

      const coreMaterial = new SpriteMaterial({
        map: discTexture,
        color: CORE_COLOR,
        transparent: true,
        opacity: coreAlpha,
        depthWrite: false,
      })
      const core = new Sprite(coreMaterial)
      core.scale.setScalar(size)
      core.renderOrder = 1

      const haloMaterial = new SpriteMaterial({
        map: haloTexture,
        color: mixHex(node.color, GLOW_COLOR, 0.62),
        transparent: true,
        opacity: haloAlpha,
        blending: AdditiveBlending,
        depthWrite: false,
      })
      const halo = new Sprite(haloMaterial)
      halo.scale.setScalar(haloSize)
      halo.renderOrder = 0

      const group = new Group()
      group.add(halo, core)

      const label = createLabelElement(labelLayer, node)
      label.style.opacity = '0'

      const visual: NodeVisual = {
        node,
        group,
        core,
        halo,
        coreMaterial,
        haloMaterial,
        norm,
        size,
        haloSize,
        coreAlpha,
        haloAlpha,
        hoverScale: 1,
        label,
        labelWidth: 0,
        labelHeight: 0,
      }
      group.userData = visual
      visuals.set(node.id, visual)

      return group
    }

    const syncStyles = () => {
      for (const visual of visuals.values()) {
        const dimmed = dimmedRef.current.has(visual.node.id)
        visual.coreAlpha = dimmed ? 0.1 : 1
        visual.haloAlpha = dimmed
          ? 0.03
          : HALO_ALPHA_MIN + HALO_ALPHA_SPAN * Math.pow(visual.norm, 1.2)
      }

      for (const line of linkObjects.values()) {
        const { sourceId, targetId } = line.userData as {
          sourceId: string
          targetId: string
        }
        const dim =
          dimmedRef.current.has(sourceId) || dimmedRef.current.has(targetId)
            ? 0.3
            : 1
        const attribute = line.geometry.getAttribute('aDim')
        const dimAttribute = attribute as BufferAttribute
        for (let index = 0; index < dimAttribute.count; index += 1) {
          dimAttribute.setX(index, dim)
        }
        dimAttribute.needsUpdate = true
      }

      updateVisualsRef.current?.()
    }
    syncStylesRef.current = syncStyles

    const camera = engine.camera()
    // OrbitControls is bypassed: the render loop must not overwrite our rig.
    const orbit = engine.controls() as unknown as { enabled: boolean }
    orbit.enabled = false

    const euler = new Euler()
    const projected = new Vector3()
    // The reference follows the scrolled depth by 1/10 of the gap each frame;
    // that trailing follow is what reads as inertia on a wheel.
    const DEPTH_EASE = 0.1
    const MOVE_EASE = 0.16
    const LOOK_EASE = 0.08
    const HOVER_EASE = 0.18
    let frozen = false
    let frame = 0

    const step = (now: number) => {
      if (flight) {
        const active = flight
        const progress =
          active.duration > 0
            ? Math.min((now - active.start) / active.duration, 1)
            : 1
        const eased = easeOut(progress)
        rig.depth = lerp(active.from.depth, active.to.depth, eased)
        rig.offset = lerp(active.from.offset, active.to.offset, eased)
        rig.x = lerp(active.from.x, active.to.x, eased)
        rig.y = lerp(active.from.y, active.to.y, eased)
        rig.lookX = lerp(active.from.lookX, active.to.lookX, eased)
        rig.lookY = lerp(active.from.lookY, active.to.lookY, eased)
        rig.depthTarget = rig.depth
        rig.offsetTarget = rig.offset
        rig.xTarget = rig.x
        rig.yTarget = rig.y
        rig.lookXTarget = rig.lookX
        rig.lookYTarget = rig.lookY
        if (progress >= 1) {
          applyTarget(active.to)
          flight = null
          active.onArrive?.()
        }
      } else {
        rig.momentum *= WHEEL_FRICTION
        if (Math.abs(rig.momentum) > 0.02) {
          const before = rig.depthTarget
          rig.depthTarget = Math.min(
            Math.max(before + rig.momentum, MIN_TARGET_Z),
            MAX_TARGET_Z,
          )
          if (rig.depthTarget === before) {
            rig.momentum = 0
          }
        } else {
          rig.momentum = 0
        }
        rig.depth += (rig.depthTarget - rig.depth) * DEPTH_EASE
        rig.offset += (rig.offsetTarget - rig.offset) * MOVE_EASE
        rig.x += (rig.xTarget - rig.x) * MOVE_EASE
        rig.y += (rig.yTarget - rig.y) * MOVE_EASE
        rig.lookX += (rig.lookXTarget - rig.lookX) * LOOK_EASE
        rig.lookY += (rig.lookYTarget - rig.lookY) * LOOK_EASE
      }

      camera.position.set(rig.x, rig.y, rig.depth + rig.offset)
      camera.quaternion.setFromEuler(
        euler.set(-rig.lookY * MAX_PITCH, -rig.lookX * MAX_YAW, 0),
      )

      updateVisualsRef.current?.()

      frame = requestAnimationFrame(step)
    }

    /**
     * Applies distance-based light: far nodes fade, grow a softer halo and lose
     * contrast; near ones stay crisp. Also drives hover scale and label placement.
     */
    const labelCandidates: {
      visual: NodeVisual
      x: number
      y: number
      dz: number
      fade: number
      hovered: boolean
      timeDistance: number
    }[] = []
    const placedLabels: {
      left: number
      top: number
      right: number
      bottom: number
    }[] = []

    const updateVisuals = () => {
      updateFill(performance.now())
      const cameraZ = camera.position.z
      const width = element.clientWidth || 1
      const height = element.clientHeight || 1
      const perspective = camera as unknown as { fov: number }
      const fovScale = Math.tan((perspective.fov * Math.PI) / 360)
      const dimmed = dimmedRef.current
      labelCandidates.length = 0
      placedLabels.length = 0

      for (const visual of visuals.values()) {
        const { node, group, core, halo } = visual
        const dz = Math.abs((node.z ?? 0) - cameraZ)
        const t = Math.min(
          Math.max((dz - DEPTH_NEAR) / (DEPTH_FAR - DEPTH_NEAR), 0),
          1,
        )
        const fade = 1 - (1 - DEPTH_MIN_FADE) * t

        visual.coreMaterial.opacity = visual.coreAlpha * fade
        visual.haloMaterial.opacity = visual.haloAlpha * fade * (1 - 0.35 * t)
        core.scale.setScalar(visual.size * (1 + 0.16 * t))
        halo.scale.setScalar(visual.haloSize * (1 + 0.55 * t))

        const isHovered = node.id === hoveredId
        const isSelected = node.id === selectedRef.current
        const targetScale = isHovered || isSelected ? HOVER_SCALE : 1
        visual.hoverScale += (targetScale - visual.hoverScale) * HOVER_EASE
        group.scale.setScalar(visual.hoverScale)

        if (visual.label.classList.contains('is-active') !== isHovered) {
          visual.label.classList.toggle('is-active', isHovered)
        }

        // While the card is open the label is rendered by the overlay instead.
        if (isSelected) {
          hideLabel(visual)
          continue
        }

        if (dimmed.has(node.id)) {
          hideLabel(visual)
          continue
        }

        projected.set(node.x ?? 0, node.y ?? 0, node.z ?? 0).project(camera)
        if (projected.z > 1) {
          hideLabel(visual)
          continue
        }

        const x = (projected.x * 0.5 + 0.5) * width
        const y = (-projected.y * 0.5 + 0.5) * height
        if (x < -160 || x > width + 160 || y < -60 || y > height + 60) {
          hideLabel(visual)
          continue
        }

        labelCandidates.push({
          visual,
          x,
          y,
          dz,
          fade,
          hovered: isHovered,
          timeDistance: Math.abs((node.z ?? 0) - rig.depth),
        })
      }

      // The year label is read straight off the timeline axis at the focus
      // plane and drawn on that year's January 1. Near the next boundary the
      // crossed year fades out while the coming one fades in on its own plane
      // in the distance. Only opacity animates, and reduced motion gets a hard
      // swap instead.
      const yearDomain = timeDomainRef.current
      const currentLabel = yearSpriteRef.current
      const incomingLabel = yearIncomingSpriteRef.current

      const depthDelta = rig.depth - lastDepth
      if (Math.abs(depthDelta) > 1e-4) {
        lastDirection = Math.sign(depthDelta)
      }
      lastDepth = rig.depth

      if (
        yearDomain &&
        yearDomain.max > yearDomain.min &&
        currentLabel &&
        incomingLabel
      ) {
        const moment = zToTime(
          rig.depth,
          yearDomain.min,
          yearDomain.max,
          TIMELINE_DEPTH,
        )
        const year = new Date(moment).getUTCFullYear()
        const yearStart = Date.UTC(year, 0, 1)
        const nextStart = Date.UTC(year + 1, 0, 1)
        const yearLength = Math.max(nextStart - yearStart, 1)
        const throughYear = Math.min(
          Math.max((moment - yearStart) / yearLength, 0),
          1,
        )
        const firstYear = new Date(yearDomain.min).getUTCFullYear()
        const lastYear = new Date(yearDomain.max).getUTCFullYear()

        let cross = 0
        let neighbour = year
        if (!prefersReducedMotion) {
          if (lastDirection < 0 && year + 1 <= lastYear) {
            // Traveling forward: fade 2024 out, 2025 in, just before Jan 1.
            const progress = Math.min(
              Math.max(
                (throughYear - (1 - YEAR_CROSSFADE)) / YEAR_CROSSFADE,
                0,
              ),
              1,
            )
            cross = progress * progress * (3 - 2 * progress)
            neighbour = year + 1
          } else if (lastDirection > 0 && year - 1 >= firstYear) {
            // Traveling back: the same crossfade into the previous year.
            const progress = Math.min(
              Math.max((YEAR_CROSSFADE - throughYear) / YEAR_CROSSFADE, 0),
              1,
            )
            cross = progress * progress * (3 - 2 * progress)
            neighbour = year - 1
          }
        }

        placeYearLabel(currentLabel, year, yearDomain, 1 - cross)
        if (cross > 0.001) {
          placeYearLabel(incomingLabel, neighbour, yearDomain, cross)
        } else {
          incomingLabel.visible = false
        }
      } else {
        if (currentLabel) {
          currentLabel.visible = false
        }
        if (incomingLabel) {
          incomingLabel.visible = false
        }
      }

      // Labels follow the current timeline position: the events closest to the
      // camera's time plane win, so scrolling re-annotates the scene. Hovered
      // nodes jump the queue, and overlapping labels stay hidden.
      labelCandidates.sort(
        (a, b) =>
          Number(b.hovered) - Number(a.hovered) ||
          a.timeDistance - b.timeDistance ||
          b.visual.node.degree - a.visual.node.degree,
      )

      let shown = 0
      for (const candidate of labelCandidates) {
        const { visual, x, y, dz, fade, hovered } = candidate
        if (!hovered && shown >= LABEL_LIMIT) {
          hideLabel(visual)
          continue
        }

        if (visual.labelWidth === 0) {
          visual.labelWidth = visual.label.offsetWidth
          visual.labelHeight = visual.label.offsetHeight
        }

        const radiusPx = (visual.size * height) / (2 * dz * fovScale)
        const left = x + Math.max(12, radiusPx + 9)
        const top = y - visual.labelHeight / 2
        const rect = {
          left,
          top,
          right: left + visual.labelWidth,
          bottom: top + visual.labelHeight,
        }
        const collides = placedLabels.some(
          (other) =>
            rect.left < other.right &&
            rect.right > other.left &&
            rect.top < other.bottom &&
            rect.bottom > other.top,
        )

        if (collides && !hovered) {
          hideLabel(visual)
          continue
        }

        placedLabels.push(rect)
        shown += 1
        visual.label.style.transform = `translate3d(${left}px, ${top}px, 0)`
        visual.label.style.opacity = String(fade * (hovered ? 1 : 0.88))
      }
    }
    updateVisualsRef.current = updateVisuals

    frame = requestAnimationFrame(step)

    let altHeld = false
    const setFrozen = (value: boolean) => {
      if (frozen === value) {
        return
      }
      frozen = value
      if (value) {
        rig.depthTarget = rig.depth
        rig.momentum = 0
      }
      element.classList.toggle('is-frozen', value)
    }

    // Any open overlay freezes the camera, just like holding Alt.
    const syncFreeze = () => setFrozen(altHeld || lockedRef.current)
    syncFreezeRef.current = syncFreeze

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Alt') {
        return
      }
      event.preventDefault()
      altHeld = true
      syncFreeze()
    }
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Alt') {
        altHeld = false
        syncFreeze()
      }
    }
    const handleBlur = () => {
      altHeld = false
      syncFreeze()
    }
    const handleMouseMove = (event: MouseEvent) => {
      if (frozen || flight || focusLocked) {
        return
      }
      const rect = element.getBoundingClientRect()
      rig.lookXTarget = ((event.clientX - rect.left) / rect.width - 0.5) * 2
      rig.lookYTarget = ((event.clientY - rect.top) / rect.height - 0.5) * 2
    }
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      if (frozen || flight || focusLocked) {
        return
      }
      const scale =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1
      const delta = event.deltaY * scale
      const before = rig.depthTarget
      const next = Math.min(
        Math.max(before - delta * WHEEL_SPEED, MIN_TARGET_Z),
        MAX_TARGET_Z,
      )
      if (next === before) {
        return
      }
      rig.depthTarget = next
      // The wheel adds distance now and a decaying impulse that carries the
      // camera a little further after the last event.
      rig.momentum += (next - before) * WHEEL_MOMENTUM
      handlersRef.current.onTraveled?.()
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', handleBlur)
    window.addEventListener('mousemove', handleMouseMove)
    element.addEventListener('wheel', handleWheel, { passive: false })

    // A related-pick lights the target up before the card has finished closing;
    // the flight started afterwards keeps that highlight instead of restarting it.
    const highlightNode = (id: string): boolean => {
      if (!visuals.get(id)) {
        return false
      }
      const already = forcedHoverId === id
      const dimmed = dimmedRef.current.has(id)
      focusLocked = true
      forcedHoverId = id
      hoveredId = id
      if (!already) {
        if (dimmed) {
          startFade()
          forcedWaveId = null
        } else {
          startWave(id)
          forcedWaveId = id
        }
      } else if (!dimmed && forcedWaveId !== id) {
        // The target was dimmed when first highlighted, so only the fade ran.
        // The graph has revealed it since (filter cleared) — start the wave now.
        startWave(id)
        forcedWaveId = id
      }

      return true
    }

    if (controlsRef) {
      controlsRef.current = {
        fit: () => {
          rig.depthTarget = -TIMELINE_DEPTH / 2
          rig.momentum = 0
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
        highlightNode,
        focusNode: (id, options) => {
          // Lock manual camera input from the very first attempt, so retries
          // before the node is rendered cannot move the view.
          if (!highlightNode(id)) {
            return false
          }
          const visual = visuals.get(id)
          if (!visual) {
            return false
          }
          const node = visual.node
          flyTo(
            {
              depth: Math.min(
                Math.max(node.z ?? 0, MIN_TARGET_Z),
                MAX_TARGET_Z,
              ),
              offset: Math.min(
                Math.max(rig.offset, MIN_OFFSET),
                FOCUS_MAX_OFFSET,
              ),
              x: node.x ?? 0,
              y: node.y ?? 0,
              lookX: 0,
              lookY: 0,
            },
            options?.onArrive,
            FOCUS_FLIGHT_MS,
          )

          return true
        },
        focusAxis: (options) => {
          focusLocked = false
          if (forcedHoverId !== null) {
            forcedHoverId = null
            forcedWaveId = null
            hoveredId = null
            startFade()
          }
          flyTo(
            {
              depth: rig.depth,
              offset: rig.offset,
              x: 0,
              y: 0,
              lookX: 0,
              lookY: 0,
            },
            options?.onArrive,
          )
        },
      }
    }

    // The clicked label is what flies into the card, so hand its box to the
    // overlay. Touch clicks have no visible label yet; fall back to the node.
    const anchorFor = (id: string): FocusAnchor | null => {
      const visual = visuals.get(id)
      if (!visual) {
        return null
      }
      if (visual.label.style.opacity !== '0') {
        const rect = visual.label.getBoundingClientRect()

        return {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        }
      }

      projected
        .set(visual.node.x ?? 0, visual.node.y ?? 0, visual.node.z ?? 0)
        .project(camera)
      if (projected.z > 1) {
        return null
      }
      if (visual.labelWidth === 0) {
        visual.labelWidth = visual.label.offsetWidth
        visual.labelHeight = visual.label.offsetHeight
      }
      const width = element.clientWidth || 1
      const height = element.clientHeight || 1
      const x = (projected.x * 0.5 + 0.5) * width
      const y = (-projected.y * 0.5 + 0.5) * height

      return {
        left: x + 12,
        top: y - visual.labelHeight / 2,
        width: visual.labelWidth,
        height: visual.labelHeight,
      }
    }

    const scene = engine.scene()
    scene.fog = new Fog(FOG_COLOR, 900, 3000)

    // Clicks are resolved here instead of trusting the library's hover object:
    // its raycast is throttled (50 ms) and the pointerup handler reads the
    // cached value, so a click landing right after the pointer reaches a node
    // is misrouted to the background handler.
    const clickRay = new Raycaster()
    const clickPointer = new Vector2()
    const pickAt = (event: MouseEvent): SimNode | 'link' | null => {
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) {
        return null
      }
      clickPointer.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      )
      clickRay.setFromCamera(clickPointer, camera)
      let onLink = false
      for (const hit of clickRay.intersectObjects(scene.children, true)) {
        let object: Object3D | null = hit.object
        while (object) {
          const data = object.userData as {
            node?: SimNode
            sourceId?: string
          }
          if (data.node) {
            return data.node
          }
          if (data.sourceId !== undefined) {
            onLink = true
            break
          }
          object = object.parent
        }
      }

      return onLink ? 'link' : null
    }

    // Links keep the old behavior: clicking one neither selects nor closes.
    const routeClick = (event: MouseEvent) => {
      const hit = pickAt(event)
      if (hit === 'link') {
        return
      }
      if (hit) {
        // A direct pick overrides a programmatic flight and its locks.
        flight = null
        focusLocked = false
        forcedHoverId = null
        forcedWaveId = null
        hoveredId = hit.id
        if (dimmedRef.current.has(hit.id)) {
          startFade()
        } else {
          startWave(hit.id)
        }
      }
      handlersRef.current.onSelect?.(
        hit?.id ?? null,
        hit ? anchorFor(hit.id) : null,
      )
    }

    // Selection is handled from our own pointer events: the library's click
    // pipeline depends on internal hover/drag state and can drop the first
    // click after a page load.
    const CLICK_DRAG_LIMIT = 4
    let press: { id: number; x: number; y: number } | null = null
    const handlePointerDown = (event: PointerEvent) => {
      press =
        event.button === 0
          ? { id: event.pointerId, x: event.clientX, y: event.clientY }
          : null
    }
    const handlePointerUp = (event: PointerEvent) => {
      const start = press
      press = null
      if (
        !start ||
        event.pointerId !== start.id ||
        event.button !== 0 ||
        Math.hypot(event.clientX - start.x, event.clientY - start.y) >
          CLICK_DRAG_LIMIT
      ) {
        return
      }
      routeClick(event)
    }
    const handlePointerCancel = () => {
      press = null
    }
    element.addEventListener('pointerdown', handlePointerDown)
    element.addEventListener('pointerup', handlePointerUp)
    element.addEventListener('pointercancel', handlePointerCancel)

    // Glow heads: one soft additive point per link currently being filled.
    const glowMaterial = new PointsMaterial({
      map: haloTexture,
      color: CORE_COLOR,
      size: FILL_GLOW_SIZE,
      sizeAttenuation: true,
      transparent: true,
      opacity: FILL_GLOW_OPACITY,
      vertexColors: true,
      blending: AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
    const glowObject = new Points(new BufferGeometry(), glowMaterial)
    glowObject.frustumCulled = false
    glowObject.renderOrder = 2
    glowObject.visible = false
    scene.add(glowObject)
    glowPoints = glowObject

    const setupGlow = (capacity: number) => {
      const count = Math.max(capacity, 1)
      glowObject.geometry.dispose()
      const geometry = new BufferGeometry()
      const positions = new Float32BufferAttribute(new Float32Array(count * 3), 3)
      const colors = new Float32BufferAttribute(new Float32Array(count * 3), 3)
      geometry.setAttribute('position', positions)
      geometry.setAttribute('color', colors)
      geometry.setDrawRange(0, 0)
      glowObject.geometry = geometry
      glowPositions = positions
      glowColors = colors
      glowCapacity = count
      glowCount = -1
    }
    setupGlow(0)
    setupGlowRef.current = setupGlow

    // Two year billboards: the current year and the one fading in at the next
    // boundary. Text and z are recomputed each frame from the timeline axis;
    // textures are cached per year.
    const makeYearSprite = () => {
      const material = new SpriteMaterial({
        transparent: true,
        opacity: YEAR_OPACITY,
        depthWrite: false,
        depthTest: true,
        fog: true,
      })
      const sprite = new Sprite(material)
      sprite.scale.set(YEAR_LABEL_HEIGHT * YEAR_ASPECT, YEAR_LABEL_HEIGHT, 1)
      sprite.renderOrder = 0
      sprite.visible = false
      scene.add(sprite)

      return sprite
    }
    const yearCurrent = makeYearSprite()
    const yearIncoming = makeYearSprite()
    yearSpriteRef.current = yearCurrent
    yearIncomingSpriteRef.current = yearIncoming

    engine
      .backgroundColor('rgba(0, 0, 0, 0)')
      .showNavInfo(false)
      .enableNodeDrag(false)
      .nodeThreeObject((node) => createNodeObject(node))
      .nodeLabel(() => '')
      .linkThreeObject((link) => createLinkObject(link))
      .warmupTicks(30)
      .cooldownTicks(180)
      .onNodeHover((node) => {
        if (forcedHoverId !== null || focusLocked) {
          return
        }
        const nextId = node?.id ?? null
        if (nextId === hoveredId) {
          return
        }
        hoveredId = nextId
        if (nextId === null) {
          startFade()
          return
        }
        if (dimmedRef.current.has(nextId)) {
          startFade()
          return
        }
        startWave(nextId)
      })
      // No-op handler: the library uses its presence for the hover cursor.
      .onNodeClick(() => {})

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
      size: 1.2,
      transparent: true,
      opacity: 0.22,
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

    const resetObjects = () => {
      flight = null
      wave = null
      fade = null
      showGlowHeads(0)
      linkMaterial.uniforms.uFillStrength.value = 1
      for (const visual of visuals.values()) {
        visual.coreMaterial.dispose()
        visual.haloMaterial.dispose()
        visual.label.remove()
      }
      visuals.clear()
      for (const line of linkObjects.values()) {
        line.geometry.dispose()
      }
      linkObjects.clear()
      labelLayer.replaceChildren()
      hoveredId = null
      forcedHoverId = null
      forcedWaveId = null
      focusLocked = false
    }
    resetObjectsRef.current = resetObjects

    return () => {
      cancelAnimationFrame(frame)
      element.removeEventListener('wheel', handleWheel)
      element.removeEventListener('pointerdown', handlePointerDown)
      element.removeEventListener('pointerup', handlePointerUp)
      element.removeEventListener('pointercancel', handlePointerCancel)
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
      scene.remove(glowObject)
      glowObject.geometry.dispose()
      glowMaterial.dispose()
      glowPoints = null
      glowPositions = null
      glowColors = null
      glowCapacity = 0
      glowCount = 0
      setupGlowRef.current = null
      resetObjects()
      scene.remove(yearCurrent, yearIncoming)
      yearCurrent.material.dispose()
      yearIncoming.material.dispose()
      for (const texture of yearTextures.values()) {
        texture.dispose()
      }
      yearTextures.clear()
      yearSpriteRef.current = null
      yearIncomingSpriteRef.current = null
      labelLayer.remove()
      linkMaterial.dispose()
      discTexture.dispose()
      haloTexture.dispose()
      labelLayerRef.current = null
      engine._destructor()
      engineRef.current = null
      resetObjectsRef.current = null
      syncStylesRef.current = null
      updateVisualsRef.current = null
      syncFreezeRef.current = null
      if (controlsRef) {
        controlsRef.current = null
      }
    }
  }, [controlsRef])

  useEffect(() => {
    dimmedRef.current = dimmedIds
    syncStylesRef.current?.()
  }, [dimmedIds])

  // The last overlay closing hands the wheel and pointer tilt back.
  useEffect(() => {
    lockedRef.current = locked
    syncFreezeRef.current?.()
  }, [locked])

  // Selecting a node highlights it; the card that opens registers the freeze.
  useEffect(() => {
    selectedRef.current = selectedId ?? null
  }, [selectedId])

  useEffect(() => {
    const engine = engineRef.current
    if (!engine) {
      return
    }

    resetObjectsRef.current?.()
    Object.assign(rigRef.current, initialRig())
    engine.camera().position.set(0, 0, START_OFFSET)
    engine.camera().quaternion.identity()
    maxDegreeRef.current = Math.max(graph.maxDegree, 1)

    engine.graphData(graph)
    linksRef.current = graph.links
    setupGlowRef.current?.(graph.links.length)

    // The label reads its year off this axis; nodes use the same domain.
    timeDomainRef.current = { min: graph.timeMin, max: graph.timeMax }
  }, [graph])

  return <div ref={containerRef} className="graph-stage__canvas" />
}

function createLabelElement(
  layer: HTMLDivElement,
  node: SimNode,
): HTMLDivElement {
  const label = document.createElement('div')
  label.className = 'graph-label'

  const title = document.createElement('span')
  title.className = 'graph-label__title'
  title.textContent = node.title

  const date = document.createElement('span')
  date.className = 'graph-label__date'
  date.textContent = formatEventDay(node.occurredAt)

  label.append(title, date)
  layer.appendChild(label)

  return label
}

/**
 * Year label texture: the number with short strokes on both sides, so the mark
 * reads as a tick on the time axis rather than a floating watermark.
 */
/** Hermite interpolation with clamped edges. */
function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(Math.max((value - edge0) / (edge1 - edge0), 0), 1)

  return t * t * (3 - 2 * t)
}

function createYearTexture(year: number): CanvasTexture {
  const width = 1024
  const height = 256
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (context) {
    const text = String(year)
    context.clearRect(0, 0, width, height)
    context.font = '900 168px system-ui, "Segoe UI", Roboto, sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillStyle = '#faf9f5'
    context.fillText(text, width / 2, height / 2)

    const textWidth = context.measureText(text).width
    const gap = 40
    const dash = 56
    const leftStart = width / 2 - textWidth / 2 - gap
    const rightStart = width / 2 + textWidth / 2 + gap
    context.strokeStyle = 'rgba(250, 249, 245, 0.6)'
    context.lineWidth = 5
    context.beginPath()
    context.moveTo(leftStart, height / 2)
    context.lineTo(leftStart - dash, height / 2)
    context.moveTo(rightStart, height / 2)
    context.lineTo(rightStart + dash, height / 2)
    context.stroke()
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.needsUpdate = true

  return texture
}
