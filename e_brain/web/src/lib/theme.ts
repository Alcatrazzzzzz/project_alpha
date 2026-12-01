export type Theme = 'light' | 'dark'

const STORAGE_KEY = 'theme'

export function readStoredTheme(): Theme | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return value === 'light' || value === 'dark' ? value : null
  } catch {
    // localStorage can be unavailable in private or embedded contexts
    return null
  }
}

export function systemTheme(): Theme {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function currentTheme(): Theme {
  const attribute = document.documentElement.dataset.theme
  if (attribute === 'light' || attribute === 'dark') {
    return attribute
  }

  return readStoredTheme() ?? systemTheme()
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme
  try {
    localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // the theme still applies for this page even without persistence
  }
}
