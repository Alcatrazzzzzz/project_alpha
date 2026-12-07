export type ModalSize = 'min' | 'mid' | 'max'

export const MODAL_SIZES: readonly ModalSize[] = ['min', 'mid', 'max']
export const MODAL_SIZE_STORAGE_KEY = 'modal-size'

export function nextModalSize(size: ModalSize): ModalSize {
  const index = MODAL_SIZES.indexOf(size)
  return MODAL_SIZES[(index + 1) % MODAL_SIZES.length]
}

export function parseModalSize(value: string | null): ModalSize {
  return MODAL_SIZES.find((size) => size === value) ?? 'min'
}
