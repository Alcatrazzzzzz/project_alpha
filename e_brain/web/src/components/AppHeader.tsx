import { BrainCircuit } from 'lucide-react'
import { HealthIndicator } from './HealthIndicator'
import { ThemeToggle } from './ThemeToggle'

export function AppHeader() {
  return (
    <header className="app-header">
      <div className="app-logo">
        <BrainCircuit className="app-logo__mark" size={20} aria-hidden="true" />
        <span>e_brain</span>
      </div>
      <div className="app-header__actions">
        <HealthIndicator />
        <ThemeToggle />
      </div>
    </header>
  )
}
