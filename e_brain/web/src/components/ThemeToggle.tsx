import { Moon, Sun } from 'lucide-react'
import { useState } from 'react'
import { applyTheme, currentTheme, type Theme } from '../lib/theme'

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => currentTheme())
  const next = theme === 'dark' ? 'light' : 'dark'

  const toggle = () => {
    applyTheme(next)
    setTheme(next)
  }

  return (
    <button
      type="button"
      className="icon-button theme-toggle"
      onClick={toggle}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
    >
      <span className="theme-toggle__icons">
        <Sun
          className={`theme-toggle__icon${theme === 'light' ? ' is-active' : ''}`}
          size={16}
          aria-hidden="true"
        />
        <Moon
          className={`theme-toggle__icon${theme === 'dark' ? ' is-active' : ''}`}
          size={16}
          aria-hidden="true"
        />
      </span>
    </button>
  )
}
