import type { Attachment } from '../api/attachments'

/** How the preview dialog should render an attachment. */
export type AttachmentPreviewKind = 'image' | 'pdf' | 'docx' | 'audio' | 'download'

const IMAGE_EXTENSIONS = new Set(['avif', 'gif', 'jpeg', 'jpg', 'png', 'svg', 'webp'])
const BLOCKED_IMAGE_EXTENSIONS = new Set(['bmp', 'heic', 'heif', 'tif', 'tiff'])
const AUDIO_EXTENSIONS = new Set(['aac', 'flac', 'm4a', 'mp3', 'oga', 'ogg', 'opus', 'wav', 'weba'])
const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

function fileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.')

  return dot === -1 ? '' : fileName.slice(dot + 1).toLowerCase()
}

/** Maps an attachment to the preview component that can show it. */
export function previewKind(
  attachment: Pick<Attachment, 'file_name' | 'content_type'>,
): AttachmentPreviewKind {
  const mime = attachment.content_type.toLowerCase().split(';')[0].trim()
  const extension = fileExtension(attachment.file_name)

  if (
    mime === 'image/bmp' ||
    mime === 'image/heic' ||
    mime === 'image/heif' ||
    mime === 'image/tiff' ||
    BLOCKED_IMAGE_EXTENSIONS.has(extension)
  ) {
    return 'download'
  }
  if (mime.startsWith('image/')) {
    return 'image'
  }
  if (mime === 'application/pdf') {
    return 'pdf'
  }
  if (mime === DOCX_MIME) {
    return 'docx'
  }
  if (mime.startsWith('audio/')) {
    return 'audio'
  }

  if (IMAGE_EXTENSIONS.has(extension)) {
    return 'image'
  }
  if (extension === 'pdf') {
    return 'pdf'
  }
  if (extension === 'docx') {
    return 'docx'
  }
  if (AUDIO_EXTENSIONS.has(extension)) {
    return 'audio'
  }

  return 'download'
}

/** Whether the attachment should be loaded as a thumbnail in the grid. */
export function isPreviewableImage(attachment: Attachment): boolean {
  return previewKind(attachment) === 'image'
}

/** Whether the attachment gets a player in the grid. */
export function isAudio(attachment: Attachment): boolean {
  return previewKind(attachment) === 'audio'
}
