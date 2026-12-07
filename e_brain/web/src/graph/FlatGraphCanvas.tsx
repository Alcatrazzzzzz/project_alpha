import { useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  InstancedMesh,
  LineBasicMaterial,
  LineLoop,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  OrthographicCamera,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Raycaster,
  Scene,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import type { GraphResponse } from '../api/graph'
import { formatEventDay } from '../lib/format'
import {
  buildFlatGraph,
  type FlatGroup,
  type FlatNode,
  type GroupingMode,
} from './flatLayout'
import {
  CORE_COLOR,
  FOG_HEX,
  GLOW_COLOR,
  LINK_COLOR,
  mixHex,
  STAR_COLOR,
} from './palette'
import { mulberry32 } from './random'
import { createDiscTexture, createHaloTexture } from './textures'
import type { FocusAnchor, GraphControls } from './types'

/** World radius multiplier of the colored halo around a node core. */
const HALO_FACTOR = 3.4
/** Scale of the hovered or selected node. */
const HOVER_SCALE = 1.3
/** Default opacity of parent-child links. */
const EDGE_OPACITY = 0.2
/** Zoom bounds, in screen pixels per world unit. */
const MIN_ZOOM = 0.02
const MAX_ZOOM = 8
/** Fit keeps this share of the viewport free around the graph. */
const FIT_SPAN = 0.92
/** Extra world padding around a node used for hit-testing. */
const PICK_PADDING = 8
/** Star count of the decorative dust field. */
const STAR_COUNT = 1200
/** Screen-space padding of the star tile around the viewport, in pixels. */
const STAR_MARGIN = 96
/** Share of the camera pan the star field follows, for depth separation. */
const STAR_PARALLAX = 0.12
/** Group labels disappear when the region gets smaller than this on screen. */
const MIN_GROUP_LABEL_RADIUS = 6
/** Pointer travel below this threshold still counts as a click. */
const DRAG_THRESHOLD = 4
/** Per-frame share of the remaining scale difference. */
const SCALE_EASE = 0.22

interface FlatGraphCanvasProps {
  data: GraphResponse
  grouping: GroupingMode
  dimmedIds: ReadonlySet<string>
  selectedId?: string | null
  controlsRef?: RefObject<GraphControls | null>
  onSelect?: (id: string | null, anchor: FocusAnchor | null) => void
}

interface FlatController {
  setSelected: (id: string | null) => void
  setDimmed: (ids: ReadonlySet<string>) => void
}

interface NodeVisual {
  node: FlatNode
  index: number
}

interface GroupVisual {
  group: FlatGroup
  fillMaterial: MeshBasicMaterial
  outlineMaterial: LineBasicMaterial
  label: HTMLDivElement
}

/** Flat grouped map rendered with three.js and an orthographic camera. */
export function FlatGraphCanvas({
  data,
  grouping,
  dimmedIds,
  selectedId,
  controlsRef,
  onSelect,
}: FlatGraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const controllerRef = useRef<FlatController | null>(null)
  const handlersRef = useRef({ onSelect })
  const latestRef = useRef({ selectedId: selectedId ?? null, dimmedIds })
  const scene = useMemo(() => buildFlatGraph(data, grouping), [data, grouping])

  useEffect(() => {
    handlersRef.current = { onSelect }
    latestRef.current = { selectedId: selectedId ?? null, dimmedIds }
  })

  useEffect(() => {
    controllerRef.current?.setSelected(latestRef.current.selectedId)
  }, [selectedId])

  useEffect(() => {
    controllerRef.current?.setDimmed(latestRef.current.dimmedIds)
  }, [dimmedIds])

  useEffect(() => {
    const element = containerRef.current
    if (!element) {
      return
    }

    let renderer: WebGLRenderer
    try {
      renderer = new WebGLRenderer({ alpha: true, antialias: true })
    } catch {
      const fallback = document.createElement('div')
      fallback.className = 'graph-stage__state'
      const hint = document.createElement('p')
      hint.className = 'graph-stage__hint'
      hint.textContent = 'The grouped view needs WebGL.'
      fallback.appendChild(hint)
      element.appendChild(fallback)

      return () => fallback.remove()
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setClearColor(0x000000, 0)
    renderer.domElement.className = 'flat-graph__canvas'
    element.appendChild(renderer.domElement)

    const prefersReducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches
    const graphScene = new Scene()
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 5000)
    const view = { cx: 0, cy: 0, zoom: 1 }
    const disposables: Array<{ dispose: () => void }> = []

    const discTexture = createDiscTexture()
    const haloTexture = createHaloTexture()
    disposables.push(discTexture, haloTexture)

    const planeGeometry = new PlaneGeometry(1, 1)
    disposables.push(planeGeometry)
    const coreMaterial = new MeshBasicMaterial({
      map: discTexture,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    })
    const haloMaterial = new MeshBasicMaterial({
      map: haloTexture,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: AdditiveBlending,
    })
    const pickMaterial = new MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
      colorWrite: false,
    })
    disposables.push(coreMaterial, haloMaterial, pickMaterial)

    const count = scene.nodes.length
    const coreMesh = new InstancedMesh(planeGeometry, coreMaterial, count)
    const haloMesh = new InstancedMesh(planeGeometry, haloMaterial, count)
    const pickMesh = new InstancedMesh(planeGeometry, pickMaterial, count)
    coreMesh.renderOrder = 5
    haloMesh.renderOrder = 4
    pickMesh.renderOrder = 6
    coreMesh.frustumCulled = false
    haloMesh.frustumCulled = false
    pickMesh.frustumCulled = false
    graphScene.add(coreMesh, haloMesh, pickMesh)

    const visuals = new Map<string, NodeVisual>()
    scene.nodes.forEach((node, index) => {
      visuals.set(node.id, { node, index })
    })

    const scales = new Float32Array(count).fill(1)
    const targets = new Float32Array(count).fill(1)
    const animated = new Set<number>()
    let hoveredId: string | null = null
    let selectedToShow = latestRef.current.selectedId
    let selectedIndex =
      selectedToShow === null ? -1 : visuals.get(selectedToShow)?.index ?? -1
    let dimmed = latestRef.current.dimmedIds

    const dummy = new Object3D()
    const tint = new Color()

    const setInstanceTransform = (index: number, scale: number) => {
      const node = scene.nodes[index]
      dummy.position.set(node.x, node.y, 0)
      dummy.rotation.set(0, 0, 0)

      const coreSize = node.radius * 2 * scale
      dummy.scale.set(coreSize, coreSize, 1)
      dummy.updateMatrix()
      coreMesh.setMatrixAt(index, dummy.matrix)

      const haloSize = node.radius * 2 * HALO_FACTOR * scale
      dummy.scale.set(haloSize, haloSize, 1)
      dummy.updateMatrix()
      haloMesh.setMatrixAt(index, dummy.matrix)

      const pickSize = node.radius * 2 + PICK_PADDING * 2
      dummy.scale.set(pickSize, pickSize, 1)
      dummy.updateMatrix()
      pickMesh.setMatrixAt(index, dummy.matrix)
    }

    const applyColors = () => {
      if (count === 0) {
        return
      }
      scene.nodes.forEach((node, index) => {
        const isDimmed = dimmed.has(node.id)
        const isHovered = node.id === hoveredId
        const core = isDimmed
          ? mixHex(CORE_COLOR, FOG_HEX, 0.88)
          : isHovered
            ? mixHex(CORE_COLOR, GLOW_COLOR, 0.18)
            : CORE_COLOR
        const halo = isDimmed
          ? mixHex(node.color, FOG_HEX, 0.86)
          : mixHex(node.color, GLOW_COLOR, isHovered ? 0.3 : 0.62)
        coreMesh.setColorAt(index, tint.set(core))
        haloMesh.setColorAt(index, tint.set(halo))
      })
      if (coreMesh.instanceColor) {
        coreMesh.instanceColor.needsUpdate = true
      }
      if (haloMesh.instanceColor) {
        haloMesh.instanceColor.needsUpdate = true
      }
    }

    const setTarget = (index: number) => {
      if (index < 0) {
        return
      }
      const id = scene.nodes[index].id
      const target = id === hoveredId || id === selectedToShow ? HOVER_SCALE : 1
      if (targets[index] === target) {
        return
      }
      targets[index] = target
      if (prefersReducedMotion) {
        scales[index] = target
        setInstanceTransform(index, target)
      } else {
        animated.add(index)
      }
    }

    const setHovered = (node: FlatNode | null) => {
      const id = node?.id ?? null
      if (id === hoveredId) {
        return
      }
      const previous = hoveredId === null ? -1 : visuals.get(hoveredId)?.index ?? -1
      hoveredId = id
      const next = id === null ? -1 : visuals.get(id)?.index ?? -1
      setTarget(previous)
      setTarget(next)
      applyColors()
      applyEdgeColors()
      applyGroupHighlight()
      updateNodeLabelContent()
      element.style.cursor = dragging
        ? 'grabbing'
        : id === null
          ? 'grab'
          : 'pointer'
    }

    // --- links -------------------------------------------------------------
    const edgePositions = new Float32Array(scene.edges.length * 6)
    const edgeColors = new Float32Array(scene.edges.length * 6)
    scene.edges.forEach((edge, index) => {
      const source = visuals.get(edge.sourceId)?.node
      const target = visuals.get(edge.targetId)?.node
      if (!source || !target) {
        return
      }
      const offset = index * 6
      edgePositions[offset] = source.x
      edgePositions[offset + 1] = source.y
      edgePositions[offset + 2] = 0
      edgePositions[offset + 3] = target.x
      edgePositions[offset + 4] = target.y
      edgePositions[offset + 5] = 0
    })
    const edgeGeometry = new BufferGeometry()
    edgeGeometry.setAttribute(
      'position',
      new Float32BufferAttribute(edgePositions, 3),
    )
    const edgeColorAttribute = new Float32BufferAttribute(edgeColors, 3)
    edgeGeometry.setAttribute('color', edgeColorAttribute)
    const edgeMaterial = new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: EDGE_OPACITY,
      blending: AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    })
    const edgeMesh = new LineSegments(edgeGeometry, edgeMaterial)
    edgeMesh.renderOrder = 3
    edgeMesh.frustumCulled = false
    graphScene.add(edgeMesh)
    disposables.push(edgeGeometry, edgeMaterial)

    const baseEdge = new Color(LINK_COLOR)
    const brightEdge = new Color(mixHex(LINK_COLOR, CORE_COLOR, 0.5))
    const dimEdge = new Color(mixHex(LINK_COLOR, FOG_HEX, 0.72))

    const applyEdgeColors = () => {
      scene.edges.forEach((edge, index) => {
        const isDimmed = dimmed.has(edge.sourceId) || dimmed.has(edge.targetId)
        const incident =
          hoveredId !== null &&
          (edge.sourceId === hoveredId || edge.targetId === hoveredId)
        const color = incident ? brightEdge : isDimmed || hoveredId !== null ? dimEdge : baseEdge
        const offset = index * 6
        edgeColors[offset] = color.r
        edgeColors[offset + 1] = color.g
        edgeColors[offset + 2] = color.b
        edgeColors[offset + 3] = color.r
        edgeColors[offset + 4] = color.g
        edgeColors[offset + 5] = color.b
      })
      edgeColorAttribute.needsUpdate = true
    }

    // --- groups ------------------------------------------------------------
    const labelLayer = document.createElement('div')
    labelLayer.className = 'flat-graph-labels'
    labelLayer.setAttribute('aria-hidden', 'true')
    element.appendChild(labelLayer)

    const groupVisuals = new Map<string, GroupVisual>()
    for (const group of scene.groups) {
      const shape = new Shape()
      group.outline.forEach((point, index) => {
        if (index === 0) {
          shape.moveTo(point.x, point.y)
        } else {
          shape.lineTo(point.x, point.y)
        }
      })
      shape.closePath()
      const fillGeometry = new ShapeGeometry(shape)
      const fillMaterial = new MeshBasicMaterial({
        color: group.color,
        transparent: true,
        opacity: 0.07,
        depthWrite: false,
        depthTest: false,
      })
      const fill = new Mesh(fillGeometry, fillMaterial)
      fill.position.z = -10
      fill.renderOrder = 1
      fill.frustumCulled = false
      graphScene.add(fill)
      disposables.push(fillGeometry, fillMaterial)

      const outlineGeometry = new BufferGeometry()
      const outlinePositions = new Float32Array(group.outline.length * 3)
      group.outline.forEach((point, index) => {
        outlinePositions[index * 3] = point.x
        outlinePositions[index * 3 + 1] = point.y
        outlinePositions[index * 3 + 2] = 0
      })
      outlineGeometry.setAttribute(
        'position',
        new Float32BufferAttribute(outlinePositions, 3),
      )
      const outlineMaterial = new LineBasicMaterial({
        color: group.color,
        transparent: true,
        opacity: 0.35,
        blending: AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      })
      const outline = new LineLoop(outlineGeometry, outlineMaterial)
      outline.position.z = -9
      outline.renderOrder = 2
      outline.frustumCulled = false
      graphScene.add(outline)
      disposables.push(outlineGeometry, outlineMaterial)

      const label = document.createElement('div')
      label.className = 'flat-group-label'
      const name = document.createElement('span')
      name.className = 'flat-group-label__name'
      name.textContent = group.label
      const amount = document.createElement('span')
      amount.className = 'flat-group-label__count'
      amount.textContent = String(group.memberIds.length)
      label.append(name, amount)
      labelLayer.appendChild(label)

      groupVisuals.set(group.id, {
        group,
        fillMaterial,
        outlineMaterial,
        label,
      })
    }

    const applyGroupHighlight = () => {
      const hoveredGroup =
        hoveredId === null ? null : visuals.get(hoveredId)?.node.groupId ?? null
      for (const [id, visual] of groupVisuals) {
        const active = id === hoveredGroup
        visual.fillMaterial.opacity = active ? 0.14 : 0.07
        visual.outlineMaterial.opacity = active ? 0.65 : 0.35
      }
    }

    // --- node label --------------------------------------------------------
    const nodeLabel = document.createElement('div')
    nodeLabel.className = 'graph-label flat-node-label'
    const nodeTitle = document.createElement('span')
    nodeTitle.className = 'graph-label__title'
    const nodeDate = document.createElement('span')
    nodeDate.className = 'graph-label__date'
    nodeLabel.append(nodeTitle, nodeDate)
    nodeLabel.style.opacity = '0'
    labelLayer.appendChild(nodeLabel)
    let nodeLabelHeight = 0
    let labelNodeId: string | null = null

    const updateNodeLabelContent = () => {
      const id = hoveredId ?? selectedToShow
      const node = id === null ? null : visuals.get(id)?.node ?? null
      labelNodeId = node?.id ?? null
      if (!node) {
        nodeLabel.style.opacity = '0'
        return
      }
      nodeTitle.textContent = node.title
      nodeDate.textContent = formatEventDay(node.occurredAt)
      nodeLabelHeight = 0
    }

    // --- star dust ---------------------------------------------------------
    // The dust lives in screen space and wraps around the viewport, so it never
    // runs out of stars at any zoom or pan. A slight parallax against the camera
    // pan keeps it reading as a distant backdrop rather than a frozen overlay.
    const starGeometry = new BufferGeometry()
    const starPositions = new Float32Array(STAR_COUNT * 3)
    const starBase = new Float32Array(STAR_COUNT * 2)
    const random = mulberry32(20261201)
    for (let index = 0; index < STAR_COUNT; index += 1) {
      starBase[index * 2] = random()
      starBase[index * 2 + 1] = random()
      starPositions[index * 3 + 2] = -30
    }
    // BufferAttribute (not Float32BufferAttribute) keeps the array reference
    // instead of copying it, so the per-frame position updates reach the GPU.
    const starPositionAttribute = new BufferAttribute(starPositions, 3)
    starGeometry.setAttribute('position', starPositionAttribute)
    const starMaterial = new PointsMaterial({
      color: STAR_COLOR,
      size: 1.2,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.22,
      blending: AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    })
    const stars = new Points(starGeometry, starMaterial)
    stars.renderOrder = 0
    stars.frustumCulled = false
    graphScene.add(stars)
    disposables.push(starGeometry, starMaterial)

    const wrap = (value: number, span: number) => ((value % span) + span) % span

    const syncStars = () => {
      const width = element.clientWidth || 1
      const height = element.clientHeight || 1
      const tileWidth = width + STAR_MARGIN * 2
      const tileHeight = height + STAR_MARGIN * 2
      const shiftX = view.cx * view.zoom * STAR_PARALLAX
      const shiftY = view.cy * view.zoom * STAR_PARALLAX
      for (let index = 0; index < STAR_COUNT; index += 1) {
        const screenX = wrap(starBase[index * 2] * tileWidth - shiftX, tileWidth)
        const screenY = wrap(
          starBase[index * 2 + 1] * tileHeight + shiftY,
          tileHeight,
        )
        starPositions[index * 3] = view.cx + (screenX - tileWidth / 2) / view.zoom
        starPositions[index * 3 + 1] =
          view.cy - (screenY - tileHeight / 2) / view.zoom
      }
      starPositionAttribute.needsUpdate = true
    }

    // --- camera, labels, input --------------------------------------------
    const clamp = (value: number, min: number, max: number) =>
      Math.min(Math.max(value, min), max)

    const updateCamera = () => {
      const width = element.clientWidth || 1
      const height = element.clientHeight || 1
      camera.left = -width / (2 * view.zoom)
      camera.right = width / (2 * view.zoom)
      camera.top = height / (2 * view.zoom)
      camera.bottom = -height / (2 * view.zoom)
      camera.position.set(view.cx, view.cy, 1000)
      camera.lookAt(view.cx, view.cy, 0)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      syncStars()
    }

    const fit = () => {
      const width = element.clientWidth || 1
      const height = element.clientHeight || 1
      const spanWidth = Math.max(scene.bounds.maxX - scene.bounds.minX, 1)
      const spanHeight = Math.max(scene.bounds.maxY - scene.bounds.minY, 1)
      view.zoom = clamp(
        Math.min(width / spanWidth, height / spanHeight) * FIT_SPAN,
        MIN_ZOOM,
        MAX_ZOOM,
      )
      view.cx = (scene.bounds.minX + scene.bounds.maxX) / 2
      view.cy = (scene.bounds.minY + scene.bounds.maxY) / 2
      updateCamera()
    }

    const zoom = (factor: number) => {
      view.zoom = clamp(view.zoom / factor, MIN_ZOOM, MAX_ZOOM)
      updateCamera()
    }

    if (controlsRef) {
      controlsRef.current = { fit, zoom }
    }

    const projected = new Vector3()
    const project = (x: number, y: number) => {
      const width = element.clientWidth || 1
      const height = element.clientHeight || 1
      projected.set(x, y, 0).project(camera)

      return {
        x: (projected.x * 0.5 + 0.5) * width,
        y: (-projected.y * 0.5 + 0.5) * height,
      }
    }

    const anchorFor = (id: string): FocusAnchor | null => {
      const visual = visuals.get(id)
      if (!visual) {
        return null
      }
      const point = project(visual.node.x, visual.node.y)
      const bounds = element.getBoundingClientRect()
      if (labelNodeId === id && nodeLabel.style.opacity !== '0') {
        const box = nodeLabel.getBoundingClientRect()

        return {
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height,
        }
      }
      if (nodeLabelHeight === 0) {
        nodeLabelHeight = nodeLabel.offsetHeight
      }

      return {
        left: bounds.left + point.x + 12,
        top: bounds.top + point.y - nodeLabelHeight / 2,
        width: nodeLabel.offsetWidth,
        height: nodeLabelHeight,
      }
    }

    const screenToWorld = (x: number, y: number) => {
      const width = element.clientWidth || 1
      const height = element.clientHeight || 1

      return {
        x: view.cx + (x - width / 2) / view.zoom,
        y: view.cy - (y - height / 2) / view.zoom,
      }
    }

    const raycaster = new Raycaster()
    const pointer = new Vector2()
    const pickAt = (clientX: number, clientY: number): FlatNode | null => {
      const bounds = element.getBoundingClientRect()
      const width = element.clientWidth || 1
      const height = element.clientHeight || 1
      pointer.set(
        ((clientX - bounds.left) / width) * 2 - 1,
        -((clientY - bounds.top) / height) * 2 + 1,
      )
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObject(pickMesh, false)
      const hit = hits[0]
      if (!hit || hit.instanceId === undefined) {
        return null
      }

      return scene.nodes[hit.instanceId] ?? null
    }

    let dragging = false
    let moveDistance = 0
    let lastPointer = { x: 0, y: 0 }

    const handlePointerDown = (event: PointerEvent) => {
      if (event.button !== 0 && event.pointerType === 'mouse') {
        return
      }
      dragging = true
      moveDistance = 0
      lastPointer = { x: event.clientX, y: event.clientY }
      element.setPointerCapture(event.pointerId)
      element.style.cursor = 'grabbing'
    }

    const handlePointerMove = (event: PointerEvent) => {
      if (dragging) {
        const dx = event.clientX - lastPointer.x
        const dy = event.clientY - lastPointer.y
        lastPointer = { x: event.clientX, y: event.clientY }
        moveDistance += Math.hypot(dx, dy)
        view.cx -= dx / view.zoom
        view.cy += dy / view.zoom
        updateCamera()
        return
      }
      setHovered(pickAt(event.clientX, event.clientY))
    }

    const handlePointerUp = (event: PointerEvent) => {
      if (!dragging) {
        return
      }
      dragging = false
      if (element.hasPointerCapture(event.pointerId)) {
        element.releasePointerCapture(event.pointerId)
      }
      element.style.cursor = hoveredId === null ? 'grab' : 'pointer'
      if (moveDistance >= DRAG_THRESHOLD) {
        return
      }
      const node = pickAt(event.clientX, event.clientY)
      setHovered(node)
      handlersRef.current.onSelect?.(
        node?.id ?? null,
        node === null ? null : anchorFor(node.id),
      )
    }

    const handlePointerCancel = () => {
      dragging = false
      element.style.cursor = 'grab'
    }

    const handlePointerLeave = () => {
      if (!dragging) {
        setHovered(null)
      }
    }

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const bounds = element.getBoundingClientRect()
      const x = event.clientX - bounds.left
      const y = event.clientY - bounds.top
      const before = screenToWorld(x, y)
      view.zoom = clamp(
        view.zoom * Math.exp(-event.deltaY * 0.001),
        MIN_ZOOM,
        MAX_ZOOM,
      )
      const after = screenToWorld(x, y)
      view.cx += before.x - after.x
      view.cy += before.y - after.y
      updateCamera()
    }

    element.addEventListener('pointerdown', handlePointerDown)
    element.addEventListener('pointermove', handlePointerMove)
    element.addEventListener('pointerup', handlePointerUp)
    element.addEventListener('pointercancel', handlePointerCancel)
    element.addEventListener('pointerleave', handlePointerLeave)
    element.addEventListener('wheel', handleWheel, { passive: false })
    element.style.cursor = 'grab'
    element.style.touchAction = 'none'

    let width = 0
    let height = 0
    let sized = false
    const resize = () => {
      const nextWidth = element.clientWidth
      const nextHeight = element.clientHeight
      if (nextWidth === 0 || nextHeight === 0) {
        return
      }
      if (nextWidth === width && nextHeight === height) {
        return
      }
      width = nextWidth
      height = nextHeight
      renderer.setSize(width, height, false)
      updateCamera()
      if (!sized) {
        sized = true
        fit()
      }
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()

    const initialSelected =
      selectedToShow === null ? -1 : visuals.get(selectedToShow)?.index ?? -1
    if (initialSelected >= 0) {
      scales[initialSelected] = HOVER_SCALE
      targets[initialSelected] = HOVER_SCALE
    }
    for (let index = 0; index < count; index += 1) {
      setInstanceTransform(index, scales[index])
    }
    coreMesh.instanceMatrix.needsUpdate = true
    haloMesh.instanceMatrix.needsUpdate = true
    pickMesh.instanceMatrix.needsUpdate = true
    applyColors()
    applyEdgeColors()
    updateNodeLabelContent()

    controllerRef.current = {
      setSelected: (id) => {
        const next = id === null ? -1 : visuals.get(id)?.index ?? -1
        if (next === selectedIndex && id === selectedToShow) {
          return
        }
        const previous = selectedIndex
        selectedToShow = id
        selectedIndex = next
        setTarget(previous)
        setTarget(next)
        updateNodeLabelContent()
      },
      setDimmed: (ids) => {
        dimmed = ids
        applyColors()
        applyEdgeColors()
      },
    }

    const tick = () => {
      frameId = requestAnimationFrame(tick)

      if (animated.size > 0) {
        for (const index of animated) {
          const difference = targets[index] - scales[index]
          if (Math.abs(difference) < 0.002) {
            scales[index] = targets[index]
            animated.delete(index)
          } else {
            scales[index] += difference * SCALE_EASE
          }
          setInstanceTransform(index, scales[index])
        }
        coreMesh.instanceMatrix.needsUpdate = true
        haloMesh.instanceMatrix.needsUpdate = true
        pickMesh.instanceMatrix.needsUpdate = true
      }

      const nodeId = hoveredId ?? selectedToShow
      const node = nodeId === null ? null : visuals.get(nodeId)?.node ?? null
      if (node) {
        const point = project(node.x, node.y)
        if (nodeLabelHeight === 0) {
          nodeLabelHeight = nodeLabel.offsetHeight
        }
        nodeLabel.style.opacity = '1'
        nodeLabel.style.transform = `translate(${point.x + 12}px, ${point.y - nodeLabelHeight / 2}px)`
      } else {
        nodeLabel.style.opacity = '0'
      }

      const occupied: Array<{ left: number; top: number; right: number; bottom: number }> = []
      const labels = [...groupVisuals.values()].sort(
        (first, second) => second.group.radius - first.group.radius,
      )
      for (const visual of labels) {
        if (visual.group.radius * view.zoom < MIN_GROUP_LABEL_RADIUS) {
          visual.label.style.opacity = '0'
          continue
        }
        const point = project(visual.group.labelPos.x, visual.group.labelPos.y)
        const labelWidth = visual.label.offsetWidth
        const labelHeight = visual.label.offsetHeight
        const box = {
          left: point.x - labelWidth / 2,
          top: point.y - labelHeight,
          right: point.x + labelWidth / 2,
          bottom: point.y,
        }
        const collides = occupied.some(
          (other) =>
            box.left < other.right &&
            box.right > other.left &&
            box.top < other.bottom &&
            box.bottom > other.top,
        )
        if (collides) {
          visual.label.style.opacity = '0'
          continue
        }
        occupied.push(box)
        visual.label.style.left = `${point.x}px`
        visual.label.style.top = `${point.y}px`
        visual.label.style.opacity = '1'
      }

      renderer.render(graphScene, camera)
    }

    let frameId = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(frameId)
      observer.disconnect()
      element.removeEventListener('pointerdown', handlePointerDown)
      element.removeEventListener('pointermove', handlePointerMove)
      element.removeEventListener('pointerup', handlePointerUp)
      element.removeEventListener('pointercancel', handlePointerCancel)
      element.removeEventListener('pointerleave', handlePointerLeave)
      element.removeEventListener('wheel', handleWheel)
      labelLayer.remove()
      renderer.dispose()
      renderer.domElement.remove()
      for (const disposable of disposables) {
        disposable.dispose()
      }
      if (controlsRef) {
        controlsRef.current = null
      }
      controllerRef.current = null
    }
  }, [scene, controlsRef])

  return <div ref={containerRef} className="graph-stage__canvas" />
}
