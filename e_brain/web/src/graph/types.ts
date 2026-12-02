/** Screen-space box of a node's label at the moment it was clicked. */
export interface FocusAnchor {
  left: number
  top: number
  width: number
  height: number
}

/** Imperative actions the stage's dashboard buttons can trigger. */
export interface GraphControls {
  fit: () => void
  zoom: (factor: number) => void
}
