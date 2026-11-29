import { useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Popover } from './Popover'
import { ICON_OPTIONS, resolveIcon, type EntryIconKind } from './icons'

interface IconPickerProps {
  label: string
  value: string | null
  kind: EntryIconKind
  onChange: (value: string | null) => void
  disabled?: boolean
}

export function IconPicker({
  label,
  value,
  kind,
  onChange,
  disabled,
}: IconPickerProps) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const selected = resolveIcon(value, kind)
  const SelectedIcon = selected.Icon
  const isDefault = !value

  function pick(next: string | null) {
    onChange(next)
    setOpen(false)
    triggerRef.current?.focus()
  }

  return (
    <div className="field">
      <span className="field__label">{label}</span>

      <div className="field__control">
        <button
          ref={triggerRef}
          type="button"
          className="field-trigger"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`${label}: ${selected.label}${isDefault ? ' (по умолчанию)' : ''}`}
          disabled={disabled}
          onClick={() => setOpen((current) => !current)}
        >
          <SelectedIcon
            className="field-trigger__icon"
            size={16}
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span className="field-trigger__value">{selected.label}</span>
          <ChevronDown
            className="field-trigger__chevron"
            size={15}
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </button>

        <Popover
          open={open}
          anchorRef={triggerRef}
          onClose={() => setOpen(false)}
          label={label}
        >
          <div className="icon-picker" role="listbox" aria-label={label}>
            <button
              type="button"
              role="option"
              aria-selected={isDefault}
              className="icon-picker__option icon-picker__default"
              title="Иконка по типу записи"
              onClick={() => pick(null)}
            >
              По умолчанию
            </button>

            {ICON_OPTIONS.map((option) => {
              const Icon = option.Icon

              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  className="icon-picker__option"
                  title={option.label}
                  aria-label={option.label}
                  onClick={() => pick(option.value)}
                >
                  <Icon size={18} strokeWidth={1.5} aria-hidden="true" />
                </button>
              )
            })}
          </div>
        </Popover>
      </div>
    </div>
  )
}
