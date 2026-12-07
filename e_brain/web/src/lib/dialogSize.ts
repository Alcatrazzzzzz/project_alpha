import { useCallback, useState } from 'react'

export type DialogSize = 'min' | 'mid' | 'max'

export const DIALOG_SIZES: readonly DialogSize[] = ['min', 'mid', 'max']
export const DIALOG_SIZE_STORAGE_KEY = 'dialog-size'

export function nextDialogSize(size: DialogSize): DialogSize {
  const index = DIALOG_SIZES.indexOf(size)
  return DIALOG_SIZES[(index + 1) % DIALOG_SIZES.length]
}

export function parseDialogSize(value: string | null): DialogSize {
  return DIALOG_SIZES.find((size) => size === value) ?? 'min'
}

export function readStoredDialogSize(): DialogSize {
  try {
    return parseDialogSize(localStorage.getItem(DIALOG_SIZE_STORAGE_KEY))
  } catch {
    // localStorage can be unavailable in private or embedded contexts
    return 'min'
  }
}

export function storeDialogSize(size: DialogSize): void {
  try {
    localStorage.setItem(DIALOG_SIZE_STORAGE_KEY, size)
  } catch {
    // the size still applies for this page even without persistence
  }
}

/** Shared size preference for every resizable window in the app. */
export function useDialogSize(): { size: DialogSize; cycle: () => void } {
  const [size, setSize] = useState<DialogSize>(readStoredDialogSize)

  const cycle = useCallback(() => {
    const next = nextDialogSize(size)
    setSize(next)
    storeDialogSize(next)
  }, [size])

  return { size, cycle }
}
