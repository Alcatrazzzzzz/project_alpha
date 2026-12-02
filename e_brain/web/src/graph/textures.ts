import { CanvasTexture, SRGBColorSpace } from 'three'

/**
 * Core texture: an opaque white disc that fades through a thin alpha gradient
 * at the rim, so the circle reads solid with a soft edge.
 */
export function createDiscTexture(): CanvasTexture {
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
    gradient.addColorStop(0.88, 'rgba(255, 255, 255, 1)')
    gradient.addColorStop(0.94, 'rgba(255, 255, 255, 0.85)')
    gradient.addColorStop(0.985, 'rgba(255, 255, 255, 0.25)')
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, size, size)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.needsUpdate = true

  return texture
}

/**
 * Halo texture: a broad, low-energy radial aura. It only tints the air around
 * a node, so large hubs glow without turning into neon.
 */
export function createHaloTexture(): CanvasTexture {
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
    gradient.addColorStop(0, 'rgba(255, 255, 255, 0.6)')
    gradient.addColorStop(0.3, 'rgba(255, 255, 255, 0.42)')
    gradient.addColorStop(0.55, 'rgba(255, 255, 255, 0.24)')
    gradient.addColorStop(0.78, 'rgba(255, 255, 255, 0.1)')
    gradient.addColorStop(0.92, 'rgba(255, 255, 255, 0.03)')
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, size, size)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.needsUpdate = true

  return texture
}
