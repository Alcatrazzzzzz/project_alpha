import { Maximize2, Minimize2 } from 'lucide-react'
import { nextDialogSize, type DialogSize } from '../lib/dialogSize'

const SIZE_LABELS: Record<DialogSize, string> = {
  min: 'minimum',
  mid: 'medium',
  max: 'large',
}

interface SizeToggleButtonProps {
  size: DialogSize
  onCycle: () => void
  className?: string
}

/** Icon button that cycles the shared window size preference. */
export function SizeToggleButton({ size, onCycle, className }: SizeToggleButtonProps) {
  const next = nextDialogSize(size)

  return (
    <button
      type="button"
      className={className ? `icon-button ${className}` : 'icon-button'}
      onClick={onCycle}
      aria-label={`Window size: ${SIZE_LABELS[size]}. Switch to ${SIZE_LABELS[next]}`}
    >
      {size === 'max' ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
    </button>
  )
}
