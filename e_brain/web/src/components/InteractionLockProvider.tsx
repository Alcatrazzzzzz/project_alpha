import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import {
  InteractionLockContext,
  InteractionLockedContext,
} from '../lib/interactionLock'

/**
 * Counts the overlays that want the 3D camera held still, so nested windows
 * (a preview over a card, a card over the stage) keep it frozen until the last
 * one closes.
 */
export function InteractionLockProvider({ children }: { children: ReactNode }) {
  const [holders, setHolders] = useState(0)
  const lock = useCallback(() => {
    setHolders((count) => count + 1)

    return () => setHolders((count) => Math.max(count - 1, 0))
  }, [])

  return (
    <InteractionLockContext.Provider value={lock}>
      <InteractionLockedContext.Provider value={holders > 0}>
        {children}
      </InteractionLockedContext.Provider>
    </InteractionLockContext.Provider>
  )
}
