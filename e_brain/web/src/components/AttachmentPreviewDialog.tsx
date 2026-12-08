import { Download, File, Loader2, Music, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Attachment } from '../api/attachments'
import { useAttachmentUrl } from '../api/queries'
import { previewKind, type AttachmentPreviewKind } from '../lib/attachmentPreview'
import { useDialogSize } from '../lib/dialogSize'
import { formatFileSize } from '../lib/format'
import { useInteractionLock } from '../lib/interactionLock'
import { useWindowFlip } from '../lib/windowFlip'
import { AudioPlayer } from './AudioPlayer'
import { SizeToggleButton } from './SizeToggleButton'

interface AttachmentPreviewDialogProps {
  eventId: string
  attachments: Attachment[]
  index: number
  startTime?: number
  onIndexChange: (index: number) => void
  onClose: () => void
}

const KIND_LABELS: Record<AttachmentPreviewKind, string> = {
  image: 'Image',
  pdf: 'PDF',
  docx: 'Word document',
  audio: 'Audio',
  download: 'File',
}

/** Modal preview for one attachment, with tabs and circular keyboard navigation. */
export function AttachmentPreviewDialog({
  eventId,
  attachments,
  index,
  startTime = 0,
  onIndexChange,
  onClose,
}: AttachmentPreviewDialogProps) {
  useInteractionLock()
  const { size, cycle } = useDialogSize()
  const { ref: dialogRef, capture } = useWindowFlip<HTMLDivElement>(size)
  const attachment = attachments[index]
  const kind = previewKind(attachment)
  const count = attachments.length

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        // Capture-phase stop keeps the event card from closing behind the preview.
        event.stopPropagation()
        onClose()
        return
      }
      if (count < 2) {
        return
      }
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea, select')) {
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        event.stopPropagation()
        onIndexChange((index + 1) % count)
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        event.stopPropagation()
        onIndexChange((index - 1 + count) % count)
      }
    }

    window.addEventListener('keydown', handleKey, true)

    return () => window.removeEventListener('keydown', handleKey, true)
  }, [count, index, onClose, onIndexChange])

  return (
    <div
      className="preview-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        ref={dialogRef}
        className={`preview preview--size-${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="attachment-preview-title"
      >
        <div className="preview__header">
          <div className="preview__heading">
            <h2 className="preview__title" id="attachment-preview-title">
              {attachment.file_name}
            </h2>
            <p className="preview__meta">
              {KIND_LABELS[kind]} · {formatFileSize(attachment.size_bytes)}
            </p>
          </div>
          <div className="preview__actions">
            <SizeToggleButton
              size={size}
              onCycle={() => {
                capture()
                cycle()
              }}
            />
            <button
              type="button"
              className="icon-button"
              onClick={onClose}
              aria-label="Close preview"
              autoFocus
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {count > 1 && (
          <div className="preview__tabs" role="tablist" aria-label="Attachments">
            {attachments.map((item, itemIndex) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={itemIndex === index}
                className={`preview__tab${itemIndex === index ? ' is-active' : ''}`}
                onClick={() => onIndexChange(itemIndex)}
              >
                {item.file_name}
              </button>
            ))}
          </div>
        )}

        <div className="preview__body">
          <AttachmentPreviewBody
            key={attachment.id}
            eventId={eventId}
            attachment={attachment}
            kind={kind}
            startTime={startTime}
          />
        </div>
      </div>
    </div>
  )
}

interface PreviewBodyProps {
  eventId: string
  attachment: Attachment
  kind: AttachmentPreviewKind
  startTime: number
}

function AttachmentPreviewBody({
  eventId,
  attachment,
  kind,
  startTime,
}: PreviewBodyProps) {
  switch (kind) {
    case 'image':
      return <ImagePreview eventId={eventId} attachment={attachment} />
    case 'pdf':
      return <PdfPreview eventId={eventId} attachment={attachment} />
    case 'docx':
      return <DocxPreview eventId={eventId} attachment={attachment} />
    case 'audio':
      return (
        <AudioPreview
          eventId={eventId}
          attachment={attachment}
          startTime={startTime}
        />
      )
    default:
      return <DownloadPreview eventId={eventId} attachment={attachment} />
  }
}

function ImagePreview({ eventId, attachment }: BodyProps) {
  const url = useAttachmentUrl(eventId, attachment.id, 'inline')

  if (url.isPending) {
    return <PreviewStatus message="Loading image…" />
  }
  if (url.isError) {
    return <DownloadPreview eventId={eventId} attachment={attachment} />
  }

  return <img className="preview__image" src={url.data.url} alt={attachment.file_name} />
}

function PdfPreview({ eventId, attachment }: BodyProps) {
  const url = useAttachmentUrl(eventId, attachment.id, 'inline')

  if (url.isPending) {
    return <PreviewStatus message="Loading PDF…" />
  }
  if (url.isError) {
    return <DownloadPreview eventId={eventId} attachment={attachment} />
  }

  return (
    <iframe
      className="preview__frame"
      src={url.data.url}
      title={attachment.file_name}
    />
  )
}

function DocxPreview({ eventId, attachment }: BodyProps) {
  const url = useAttachmentUrl(eventId, attachment.id, 'inline')
  const hostRef = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    const source = url.data?.url
    const host = hostRef.current
    if (!source || !host) {
      return
    }

    let cancelled = false
    setStatus('loading')
    host.replaceChildren()

    void (async () => {
      try {
        const response = await fetch(source)
        if (!response.ok) {
          throw new Error(`document download failed with ${response.status}`)
        }
        const blob = await response.blob()
        const { renderAsync } = await import('docx-preview')
        if (cancelled) {
          return
        }
        await renderAsync(blob, host, undefined, {
          className: 'docx',
          inWrapper: true,
          breakPages: true,
        })
        if (!cancelled) {
          setStatus('ready')
        }
      } catch {
        if (!cancelled) {
          setStatus('error')
        }
      }
    })()

    return () => {
      cancelled = true
      host.replaceChildren()
    }
  }, [url.data?.url])

  if (url.isError || status === 'error') {
    return <DownloadPreview eventId={eventId} attachment={attachment} />
  }

  return (
    <div className="preview__docx-wrap">
      {status !== 'ready' && <PreviewStatus message="Rendering document…" />}
      <div ref={hostRef} className="preview__docx" />
    </div>
  )
}

function AudioPreview({
  eventId,
  attachment,
  startTime,
}: BodyProps & { startTime: number }) {
  const inline = useAttachmentUrl(eventId, attachment.id, 'inline')
  const download = useAttachmentUrl(eventId, attachment.id, 'attachment')

  if (inline.isPending) {
    return <PreviewStatus message="Loading audio…" />
  }
  if (inline.isError) {
    return <DownloadPreview eventId={eventId} attachment={attachment} />
  }

  return (
    <div className="preview__audio">
      <Music size={28} aria-hidden="true" />
      <AudioPlayer
        variant="full"
        url={inline.data.url}
        fileName={attachment.file_name}
        initialTime={startTime}
        downloadUrl={download.data?.url ?? null}
      />
    </div>
  )
}

function DownloadPreview({ eventId, attachment }: BodyProps) {
  const url = useAttachmentUrl(eventId, attachment.id, 'attachment')

  return (
    <div className="preview__fallback">
      <File size={36} aria-hidden="true" />
      <p className="preview__fallback-text">
        Preview isn&apos;t available for this format.
      </p>
      {url.isPending ? (
        <span className="preview__status">Preparing download…</span>
      ) : url.isError ? (
        <span className="preview__status">Download is unavailable.</span>
      ) : (
        <a className="button button--primary" href={url.data.url} download={attachment.file_name}>
          <Download size={16} aria-hidden="true" />
          Download
        </a>
      )}
    </div>
  )
}

function PreviewStatus({ message }: { message: string }) {
  return (
    <p className="preview__status" role="status">
      <Loader2 className="preview__spinner" size={18} aria-hidden="true" />
      {message}
    </p>
  )
}

interface BodyProps {
  eventId: string
  attachment: Attachment
}
