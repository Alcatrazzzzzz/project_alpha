import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Maximize2, Minimize2, X } from 'lucide-react'
import {
  MODAL_SIZE_STORAGE_KEY,
  nextModalSize,
  parseModalSize,
  type ModalSize,
} from './modalSize'

interface ModalProps {
  title: ReactNode
  onClose: () => void
  className?: string
  resizable?: boolean
  children: ReactNode
}

const SIZE_LABELS: Record<ModalSize, string> = {
  min: 'минимальный',
  mid: 'средний',
  max: 'большой',
}

function readStoredSize(): ModalSize {
  return parseModalSize(localStorage.getItem(MODAL_SIZE_STORAGE_KEY))
}

export function Modal({ title, onClose, className, resizable = false, children }: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [size, setSize] = useState<ModalSize>(readStoredSize)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (!dialog.open) dialog.showModal()
    dialog.querySelector<HTMLElement>('input, textarea, select')?.focus()
  }, [])

  function handleClick(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === dialogRef.current) onClose()
  }

  function cycleSize() {
    const next = nextModalSize(size)
    setSize(next)
    localStorage.setItem(MODAL_SIZE_STORAGE_KEY, next)
  }

  const classes = ['modal']
  if (className) classes.push(className)
  if (resizable) classes.push(`modal--size-${size}`)

  const sizeLabel = `Размер окна: ${SIZE_LABELS[size]}. Переключить на ${SIZE_LABELS[nextModalSize(size)]}`

  return (
    <dialog
      ref={dialogRef}
      className={classes.join(' ')}
      onClose={onClose}
      onClick={handleClick}
    >
      <div className="modal__header">
        <h2 className="modal__title">{title}</h2>
        <div className="modal__header-actions">
          {resizable && (
            <button
              type="button"
              className="modal__size"
              onClick={cycleSize}
              aria-label={sizeLabel}
            >
              {size === 'max' ? (
                <Minimize2 size={16} strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Maximize2 size={16} strokeWidth={1.5} aria-hidden="true" />
              )}
            </button>
          )}
          <button type="button" className="modal__close" onClick={onClose} aria-label="Закрыть">
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="modal__body">{children}</div>
    </dialog>
  )
}
