import { parseAttachment, type Attachment } from './attachments'
import {
  readArray,
  readJsonResponse,
  readNullableString,
  readRecord,
  readString,
} from './parse'

export type LinkCandidateKind = 'image' | 'audio' | 'document'

export interface PageMetadata {
  title: string | null
  description: string | null
  site_name: string | null
  image_url: string | null
}

export interface LinkCandidate {
  url: string
  kind: LinkCandidateKind
  content_type_guess: string
  name: string | null
  width: number | null
  height: number | null
}

export interface LinkPreview {
  url: string
  metadata: PageMetadata
  files: LinkCandidate[]
}

export interface LinkImportItem {
  url: string
  status: 'imported' | 'failed'
  attachment: Attachment | null
  error: string | null
}

export interface LinkImportResult {
  results: LinkImportItem[]
}

/** Parses a link preview through the static HTML endpoint. */
export async function previewLink(
  url: string,
  signal?: AbortSignal,
): Promise<LinkPreview> {
  const response = await fetch('/links/preview', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
    signal,
  })

  return parseLinkPreview(await readJsonResponse(response, 'link preview request'))
}

/** URL of the server-side preview for one candidate file. */
export function linkFileUrl(url: string): string {
  return `/links/file?url=${encodeURIComponent(url)}`
}

/** Validates `POST /links/preview`. */
export function parseLinkPreview(payload: unknown): LinkPreview {
  const record = readRecord(payload, 'link preview response')

  return {
    url: readString(record, 'url'),
    metadata: parsePageMetadata(record.metadata),
    files: readArray(record, 'files').map(parseLinkCandidate),
  }
}

/** Imports the selected files into the event card. */
export async function importLinkFiles(
  eventId: string,
  urls: string[],
): Promise<LinkImportResult> {
  const response = await fetch(
    `/events/${encodeURIComponent(eventId)}/links/import`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ urls }),
    },
  )

  return parseLinkImportResult(
    await readJsonResponse(response, 'link import request'),
  )
}

/** Validates `POST /events/{id}/links/import`. */
export function parseLinkImportResult(payload: unknown): LinkImportResult {
  const record = readRecord(payload, 'link import response')

  return {
    results: readArray(record, 'results').map(parseImportItem),
  }
}

/** Appends the page metadata to a description without clobbering existing text. */
export function appendPageMetadata(
  current: string | null,
  metadata: PageMetadata,
): string {
  const block = [metadata.title?.trim(), metadata.description?.trim()]
    .filter((part): part is string => Boolean(part))
    .join(' — ')

  if (!block) {
    return current?.trim() ?? ''
  }

  const existing = current?.trim()

  return existing ? `${existing}\n\n${block}` : block
}

function parsePageMetadata(value: unknown): PageMetadata {
  const record = readRecord(value, 'page metadata')

  return {
    title: readNullableString(record, 'title'),
    description: readNullableString(record, 'description'),
    site_name: readNullableString(record, 'site_name'),
    image_url: readNullableString(record, 'image_url'),
  }
}

function parseLinkCandidate(value: unknown): LinkCandidate {
  const record = readRecord(value, 'link candidate')
  const kind = readString(record, 'kind')
  if (kind !== 'image' && kind !== 'audio' && kind !== 'document') {
    throw new Error('link candidate kind is invalid')
  }

  return {
    url: readString(record, 'url'),
    kind,
    content_type_guess: readString(record, 'content_type_guess'),
    name: readNullableString(record, 'name'),
    width: readNullableNumber(record, 'width'),
    height: readNullableNumber(record, 'height'),
  }
}

function parseImportItem(value: unknown): LinkImportItem {
  const record = readRecord(value, 'link import item')
  const status = readString(record, 'status')
  if (status !== 'imported' && status !== 'failed') {
    throw new Error('link import status is invalid')
  }

  return {
    url: readString(record, 'url'),
    status,
    attachment:
      record.attachment === null || record.attachment === undefined
        ? null
        : parseAttachment(record.attachment),
    error: readNullableString(record, 'error'),
  }
}

function readNullableNumber(
  record: Record<string, unknown>,
  key: string,
): number | null {
  const value = record[key]
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`field ${key} is invalid`)
  }

  return value
}
