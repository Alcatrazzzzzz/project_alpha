import { readArray, readJsonResponse, readRecord, readString } from './parse'

/** Who owns an attachment's metadata. */
export type AttachmentOwner = 'scheduler' | 'e_brain'

/** One file attached to a memory event. */
export interface Attachment {
  id: string
  file_name: string
  content_type: string
  size_bytes: number
  owner: AttachmentOwner
  created_at: string
}

/** Direct upload instructions returned by the API. */
export interface AttachmentUploadTicket {
  id: string
  file_name: string
  content_type: string
  size_bytes: number
  expires_at: string
  upload: {
    url: string
    method: string
    headers: Record<string, string>
  }
}

/** Short-lived presigned download URL. */
export interface AttachmentUrl {
  url: string
  expires_at: string
  content_type: string
  file_name: string
}

export const ATTACHMENT_LIMITS = {
  maxFileBytes: 25 * 1024 * 1024,
  maxFiles: 10,
  maxTotalBytes: 100 * 1024 * 1024,
} as const

export type AttachmentDisposition = 'inline' | 'attachment'

/** Validates `attachments` from the event card. */
export function parseAttachments(value: unknown): Attachment[] {
  return readArray({ attachments: value }, 'attachments').map(parseAttachment)
}

/** Validates one attachment record. */
export function parseAttachment(value: unknown): Attachment {
  const record = readRecord(value, 'attachment')
  const owner = readString(record, 'owner')
  if (owner !== 'scheduler' && owner !== 'e_brain') {
    throw new Error('attachment owner is invalid')
  }

  return {
    id: readString(record, 'id'),
    file_name: readString(record, 'file_name'),
    content_type: readString(record, 'content_type'),
    size_bytes: readNumber(record, 'size_bytes'),
    owner,
    created_at: readString(record, 'created_at'),
  }
}

/** Requests a presigned URL for preview or download. */
export async function fetchAttachmentUrl(
  eventId: string,
  attachmentId: string,
  disposition: AttachmentDisposition,
  signal?: AbortSignal,
): Promise<AttachmentUrl> {
  const response = await fetch(
    `/events/${encodeURIComponent(eventId)}/attachments/${encodeURIComponent(
      attachmentId,
    )}/url?disposition=${disposition}`,
    { signal },
  )
  const record = readRecord(
    await readJsonResponse(response, 'attachment url request'),
    'attachment url response',
  )

  return {
    url: readString(record, 'url'),
    expires_at: readString(record, 'expires_at'),
    content_type: readString(record, 'content_type'),
    file_name: readString(record, 'file_name'),
  }
}

/** Creates a pending attachment and returns its upload ticket. */
export async function createAttachment(
  eventId: string,
  input: { file_name: string; content_type: string; size_bytes: number },
): Promise<AttachmentUploadTicket> {
  const response = await fetch(`/events/${encodeURIComponent(eventId)}/attachments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  const record = readRecord(
    await readJsonResponse(response, 'attachment create request'),
    'attachment create response',
  )
  const upload = readRecord(record.upload, 'attachment upload ticket')
  const headersRecord = readRecord(upload.headers, 'attachment upload headers')
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries(headersRecord)) {
    if (typeof value !== 'string') {
      throw new Error('attachment upload header is invalid')
    }
    headers[key] = value
  }

  return {
    id: readString(record, 'id'),
    file_name: readString(record, 'file_name'),
    content_type: readString(record, 'content_type'),
    size_bytes: readNumber(record, 'size_bytes'),
    expires_at: readString(record, 'expires_at'),
    upload: {
      url: readString(upload, 'url'),
      method: readString(upload, 'method'),
      headers,
    },
  }
}

/** Uploads the file straight to S3 using the presigned ticket. */
export async function uploadAttachmentFile(
  ticket: AttachmentUploadTicket,
  file: File,
): Promise<void> {
  let response: Response

  try {
    response = await fetch(ticket.upload.url, {
      method: ticket.upload.method,
      headers: ticket.upload.headers,
      body: file,
    })
  } catch {
    throw new Error(
      'Could not reach file storage. Start it with "docker compose up -d" and try again.',
    )
  }

  if (!response.ok) {
    throw new Error(`upload failed with ${response.status}`)
  }
}

/** Confirms that the object reached storage and matches the ticket. */
export async function confirmAttachment(
  eventId: string,
  attachmentId: string,
): Promise<void> {
  const response = await fetch(
    `/events/${encodeURIComponent(eventId)}/attachments/${encodeURIComponent(
      attachmentId,
    )}/confirm`,
    { method: 'POST' },
  )
  if (!response.ok) {
    throw new Error(await errorMessage(response, 'attachment confirm request'))
  }
}

/** Deletes an e_brain-owned attachment and its object. */
export async function deleteAttachment(
  eventId: string,
  attachmentId: string,
): Promise<void> {
  const response = await fetch(
    `/events/${encodeURIComponent(eventId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { method: 'DELETE' },
  )
  if (!response.ok) {
    throw new Error(await errorMessage(response, 'attachment delete request'))
  }
}

/** Runs the create-upload-confirm flow and rolls back the pending row on failure. */
export async function uploadAttachment(eventId: string, file: File): Promise<void> {
  const ticket = await createAttachment(eventId, {
    file_name: file.name,
    content_type: file.type || 'application/octet-stream',
    size_bytes: file.size,
  })

  try {
    await uploadAttachmentFile(ticket, file)
    await confirmAttachment(eventId, ticket.id)
  } catch (error) {
    await deleteAttachment(eventId, ticket.id).catch(() => undefined)
    throw error
  }
}

/** Client-side pre-check against the same limits the API enforces. */
export function validateAttachmentFiles(
  files: File[],
  existing: Attachment[],
): string | null {
  const own = existing.filter((attachment) => attachment.owner === 'e_brain')

  if (own.length + files.length > ATTACHMENT_LIMITS.maxFiles) {
    return `An event can have at most ${ATTACHMENT_LIMITS.maxFiles} files.`
  }
  if (files.some((file) => file.size <= 0)) {
    return 'Empty files cannot be attached.'
  }
  if (files.some((file) => file.size > ATTACHMENT_LIMITS.maxFileBytes)) {
    return 'Each file must be 25 MiB or smaller.'
  }

  const total =
    own.reduce((sum, attachment) => sum + attachment.size_bytes, 0) +
    files.reduce((sum, file) => sum + file.size, 0)
  if (total > ATTACHMENT_LIMITS.maxTotalBytes) {
    return 'Total attachments must stay under 100 MiB.'
  }

  return null
}

function readNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`field ${key} is missing`)
  }

  return value
}

async function errorMessage(response: Response, label: string): Promise<string> {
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
