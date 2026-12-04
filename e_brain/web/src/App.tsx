import { AppHeader } from './components/AppHeader'
import { GraphStage } from './components/GraphStage'
import { InteractionLockProvider } from './components/InteractionLockProvider'

export default function App() {
  return (
    <InteractionLockProvider>
      <div className="app-shell">
        <AppHeader />
        <GraphStage />
      </div>
    </InteractionLockProvider>
  )
}
