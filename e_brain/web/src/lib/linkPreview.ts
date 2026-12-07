import type { LinkCandidate } from '../api/links'

/** How the preview dialog should render a candidate file. */
export type LinkPreviewKind = 'image' | 'audio' | 'pdf'

/** Narrows a candidate to a preview that e_brain can serve. */
export function candidatePreviewKind(
  file: LinkCandidate,
): LinkPreviewKind | null {
  const mime = file.content_type_guess.toLowerCase().split(';')[0].trim()
  const name = (file.name ?? '').toLowerCase()

  if (mime === 'image/svg+xml' || name.endsWith('.svg')) {
    return null
  }
  if (file.kind === 'image' || mime.startsWith('image/')) {
    return 'image'
  }
  if (file.kind === 'audio' || mime.startsWith('audio/')) {
    return 'audio'
  }
  if (mime === 'application/pdf' || name.endsWith('.pdf')) {
    return 'pdf'
  }

  return null
}

/** Human-readable file name for a candidate. */
export function candidateLabel(file: LinkCandidate): string {
  if (file.name) {
    return file.name
  }

  try {
    const url = new URL(file.url)

    return url.pathname.split('/').filter(Boolean).pop() ?? url.host
  } catch {
    return file.url
  }
}

/** Host of a candidate URL, for the compact row meta. */
export function candidateHost(file: LinkCandidate): string {
  try {
    return new URL(file.url).host
  } catch {
    return file.url
  }
}
