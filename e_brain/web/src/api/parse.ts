/** Narrowing helpers for API payloads, shared by the feature clients. */

export function readRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} is not an object`)
  }

  return value as Record<string, unknown>
}

export function readArray(record: Record<string, unknown>, key: string): unknown[] {
  const value = record[key]
  if (!Array.isArray(value)) {
    throw new Error(`field ${key} is missing`)
  }

  return value
}

export function readString(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  if (typeof value !== 'string') {
    throw new Error(`field ${key} is missing`)
  }

  return value
}

export function readNullableString(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = record[key]
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value !== 'string') {
    throw new Error(`field ${key} is invalid`)
  }

  return value
}

export function readStringArray(record: Record<string, unknown>, key: string): string[] {
  const value = record[key]
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`field ${key} is missing`)
  }

  return value
}

export function readBoolean(record: Record<string, unknown>, key: string): boolean {
  const value = record[key]
  if (typeof value !== 'boolean') {
    throw new Error(`field ${key} is missing`)
  }

  return value
}

export function readNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`field ${key} is missing`)
  }

  return value
}

/** Reads a JSON body and reports the server's error message for non-2xx responses. */
export async function readJsonResponse(response: Response, label: string): Promise<unknown> {
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, label))
  }

  return response.json()
}

async function readErrorMessage(response: Response, label: string): Promise<string> {
  try {
    const body: unknown = await response.json()
    if (
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof (body as { error: unknown }).error === 'string'
    ) {
      return (body as { error: string }).error
    }
  } catch {
    // Non-JSON error bodies fall back to the status code below.
  }

  return `${label} failed with ${response.status}`
}

