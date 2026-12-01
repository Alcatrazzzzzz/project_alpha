import { useHealth } from '../api/queries'

type HealthState = 'loading' | 'online' | 'degraded' | 'offline'

const LABELS: Record<HealthState, string> = {
  loading: 'Checking memory…',
  online: 'Memory online',
  degraded: 'Memory degraded',
  offline: 'Memory offline',
}

export function HealthIndicator() {
  const { data, isError, isPending } = useHealth()

  let state: HealthState = 'offline'
  if (isPending) {
    state = 'loading'
  } else if (!isError && data) {
    state = data.status === 'ok' ? 'online' : 'degraded'
  }

  const details = data
    ? `database: ${data.database} · kafka: ${data.kafka} · model: ${data.embeddingModel}`
    : 'e_brain did not respond'

  return (
    <span className={`health health--${state}`} title={details}>
      <span className="health__dot" aria-hidden="true" />
      {LABELS[state]}
    </span>
  )
}
