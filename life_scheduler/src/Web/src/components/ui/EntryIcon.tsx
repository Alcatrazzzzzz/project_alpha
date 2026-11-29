import { resolveIcon, type EntryIconKind } from './icons'

interface EntryIconProps {
  icon: string | null | undefined
  kind: EntryIconKind
  size?: number
  className?: string
}

/** Иконка записи с дефолтом по типу. Декоративна: смысл передаёт заголовок рядом. */
export function EntryIcon({ icon, kind, size = 13, className = 'entry-icon' }: EntryIconProps) {
  const { Icon } = resolveIcon(icon, kind)

  return (
    <Icon
      className={className}
      size={size}
      strokeWidth={1.5}
      aria-hidden="true"
    />
  )
}
