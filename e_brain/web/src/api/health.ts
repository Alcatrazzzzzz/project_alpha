export interface HealthSnapshot {
  status: string
  database: string
  embeddingModel: string
  kafka: string
}

/**
 * Fetches `/health` and validates the fields the UI reads.
 */
export async function fetchHealth(signal?: AbortSignal): Promise<HealthSnapshot> {
  const response = await fetch('/health', { signal })
  if (!response.ok) {
    throw new Error(`health request failed with ${response.status}`)
  }

  return parseHealth(await response.json())
}

/**
 * Narrows the raw `/health` payload to a `HealthSnapshot`.
 */
export function parseHealth(payload: unknown): HealthSnapshot {
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('health response is not an object')
  }
  const record = payload as Record<string, unknown>

  return {
    status: readString(record, 'status'),
    database: readString(record, 'database'),
    embeddingModel: readString(record, 'embedding_model'),
    kafka: readString(record, 'kafka'),
  }
}

function readString(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  if (typeof value !== 'string') {
    throw new Error(`health field ${key} is missing`)
  }

  return value
}
