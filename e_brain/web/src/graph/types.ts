/** Screen-space box of a node's label at the moment it was clicked. */
export interface FocusAnchor {
  left: number
  top: number
  width: number
  height: number
}

/** Callback fired once a programmatic camera move settles. */
export interface FocusNodeOptions {
  onArrive?: () => void
}

/** Imperative actions the stage's dashboard buttons can trigger. */
export interface GraphControls {
  fit: () => void
  zoom: (factor: number) => void
  /** Flies the 3D camera to a node; returns false while the node is not rendered. */
  focusNode?: (id: string, options?: FocusNodeOptions) => boolean
  /** Flies the 3D camera back to the timeline axis, keeping the current depth. */
  focusAxis?: (options?: FocusNodeOptions) => void
}
