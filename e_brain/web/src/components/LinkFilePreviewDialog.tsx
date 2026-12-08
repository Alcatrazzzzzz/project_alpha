import { Download, Loader2, Music, Play, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { linkFileUrl, type LinkCandidate } from '../api/links'
import { useInteractionLock } from '../lib/interactionLock'
import {
  candidateHost,
  candidateLabel,
  candidatePreviewKind,
  type LinkPreviewKind,
} from '../lib/linkPreview'
import { AudioPlayer } from './AudioPlayer'

interface LinkFilePreviewDialogProps {
  file: LinkCandidate
  onClose: () => void
}

const KIND_LABELS: Record<LinkPreviewKind, string> = {
  image: 'Image',
  audio: 'Audio',
  pdf: 'PDF',
}

/** Modal preview of a page candidate, served through the e_brain proxy. */
export function LinkFilePreviewDialog({
  file,
  onClose,
}: LinkFilePreviewDialogProps) {
  useInteractionLock()
  const kind = candidatePreviewKind(file)
  const url = linkFileUrl(file.url)
  const label = candidateLabel(file)
  const [imageState, setImageState] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  )

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return
      }
      event.preventDefault()
      // Capture-phase stop keeps the import dialog from closing at the same time.
      event.stopPropagation()
      onClose()
    }

    window.addEventListener('keydown', handleKey, true)

    return () => window.removeEventListener('keydown', handleKey, true)
  }, [onClose])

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
        className="preview link-file-preview"
        role="dialog"
        aria-modal="true"
        aria-labelledby="link-file-preview-title"
      >
        <div className="preview__header">
          <div className="preview__heading">
            <h2 className="preview__title" id="link-file-preview-title">
              {label}
            </h2>
            <p className="preview__meta">
              {candidateHost(file)}
              {kind ? ` · ${KIND_LABELS[kind]}` : ''}
            </p>
          </div>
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

        <div className="preview__body link-file-preview__body">
          {kind === 'image' && (
            <div className="link-file-preview__image">
              {imageState === 'loading' && (
                <PreviewStatus message="Loading image…" />
              )}
              {imageState !== 'error' && (
                <img
                  className="preview__image"
                  src={url}
                  alt={label}
                  onLoad={() => setImageState('ready')}
                  onError={() => setImageState('error')}
                />
              )}
              {imageState === 'error' && <PreviewFallback url={url} />}
            </div>
          )}

          {kind === 'audio' && (
            <div className="preview__audio">
              <Music size={28} aria-hidden="true" />
              <AudioPlayer variant="full" url={url} fileName={label} />
            </div>
          )}

          {kind === 'pdf' && (
            <div className="link-file-preview__pdf">
              <iframe className="preview__frame" src={url} title={label} />
              <a
                className="link-button link-file-preview__open"
                href={url}
                target="_blank"
                rel="noreferrer noopener"
              >
                Open in new tab
              </a>
            </div>
          )}

          {kind === null && <PreviewFallback url={url} />}
        </div>
      </div>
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

function PreviewFallback({ url }: { url: string }) {
  return (
    <div className="preview__fallback">
      <Play size={28} aria-hidden="true" />
      <p className="preview__fallback-text">
        Preview isn&apos;t available for this file.
      </p>
      <a
        className="button button--primary"
        href={url}
        target="_blank"
        rel="noreferrer noopener"
      >
        <Download size={16} aria-hidden="true" />
        Open file
      </a>
    </div>
  )
}
