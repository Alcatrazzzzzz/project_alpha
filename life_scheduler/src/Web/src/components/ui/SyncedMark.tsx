import { Database } from 'lucide-react'

interface SyncedMarkProps {
  synced: boolean
}

/** Отметка, что запись сохранена в памяти e_brain. */
export function SyncedMark({ synced }: SyncedMarkProps) {
  if (!synced) return null

  return (
    <Database
      className="entry-synced"
      size={13}
      strokeWidth={1.5}
      role="img"
      aria-label="Сохранено в памяти"
    />
  )
}
