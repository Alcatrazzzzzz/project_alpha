import { createContext, useContext, useEffect } from 'react'

type Lock = () => () => void

/** Stable lock action; registering does not resubscribe when the count changes. */
export const InteractionLockContext = createContext<Lock | null>(null)
/** True while any overlay holds the camera lock. */
export const InteractionLockedContext = createContext(false)

/**
 * Registers the calling overlay as a camera lock holder while it is mounted.
 * Every modal and panel that should stop the 3D camera calls this hook.
 */
export function useInteractionLock(active = true): void {
  const lock = useContext(InteractionLockContext)

  useEffect(() => {
    if (!active || !lock) {
      return
    }

    return lock()
  }, [active, lock])
}

/** True while any overlay holds the camera lock. */
export function useInteractionLocked(): boolean {
  return useContext(InteractionLockedContext)
}
