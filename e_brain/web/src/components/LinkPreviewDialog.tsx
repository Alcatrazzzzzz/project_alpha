import { Eye, FileText, Image as ImageIcon, Loader2, Music, Play, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  previewLink,
  type LinkCandidate,
  type LinkCandidateKind,
  type PageMetadata,
} from '../api/links'
import { useInteractionLock } from '../lib/interactionLock'
import {
  candidateHost,
  candidateLabel,
  candidatePreviewKind,
} from '../lib/linkPreview'
import { useDialogSize } from '../lib/dialogSize'
import { useWindowFlip } from '../lib/windowFlip'
import { LinkFilePreviewDialog } from './LinkFilePreviewDialog'
import { SizeToggleButton } from './SizeToggleButton'

interface LinkPreviewDialogProps {
  sourceUrl: string
  onClose: () => void
  onAddDescription: (metadata: PageMetadata) => void
  onImport: (urls: string[]) => Promise<void>
}

const KIND_LABELS: Record<LinkCandidateKind, string> = {
  image: 'Image',
  audio: 'Audio',
  document: 'Document',
}

/** Shows the metadata of a fetched page and lets the user pick files to import. */
export function LinkPreviewDialog({
  sourceUrl,
  onClose,
  onAddDescription,
  onImport,
}: LinkPreviewDialogProps) {
  useInteractionLock()
  const { size, cycle } = useDialogSize()
  const { ref: dialogRef, capture } = useWindowFlip<HTMLDivElement>(size)
  const preview = useQuery({
    queryKey: ['link-preview', sourceUrl],
    queryFn: ({ signal }) => previewLink(sourceUrl, signal),
    retry: false,
    staleTime: 5 * 60_000,
  })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [previewFile, setPreviewFile] = useState<LinkCandidate | null>(null)

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return
      }
      event.preventDefault()
      // Capture-phase stop keeps the event card from closing behind this dialog.
      event.stopPropagation()
      if (!importing) {
        onClose()
      }
    }

    window.addEventListener('keydown', handleKey, true)

    return () => window.removeEventListener('keydown', handleKey, true)
  }, [importing, onClose])

  const files = preview.data?.files ?? []
  const allSelected =
    files.length > 0 && files.every((file) => selected.has(file.url))

  const toggle = (url: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(url)) {
        next.delete(url)
      } else {
        next.add(url)
      }

      return next
    })
  }

  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(files.map((file) => file.url)))
  }

  const handleImport = async () => {
    if (selected.size === 0) {
      return
    }
    setImporting(true)
    setError(null)
    try {
      await onImport([...selected])
      onClose()
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not import the selected files.',
      )
    } finally {
      setImporting(false)
    }
  }

  return (
    <>
      <div
        className="modal-backdrop"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !importing) {
            onClose()
          }
        }}
      >
      <div
        ref={dialogRef}
        className={`modal link-preview modal--size-${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="link-preview-title"
      >
        <div className="panel__header">
          <h2 className="panel__title" id="link-preview-title">
            Import from link
          </h2>
          <div className="panel__actions">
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
              disabled={importing}
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="link-preview__body">
          {preview.isPending && (
            <p className="preview__status" role="status">
              <Loader2 className="preview__spinner" size={18} aria-hidden="true" />
              Fetching the page…
            </p>
          )}

          {preview.isError && (
            <p className="modal__error" role="alert">
              {preview.error instanceof Error
                ? preview.error.message
                : 'Could not fetch the page.'}
            </p>
          )}

          {preview.data && (
            <>
              <section className="link-preview__meta" aria-label="Page information">
                {preview.data.metadata.site_name && (
                  <p className="link-preview__site">
                    {preview.data.metadata.site_name}
                  </p>
                )}
                <h3 className="link-preview__title">
                  {preview.data.metadata.title ?? preview.data.url}
                </h3>
                {preview.data.metadata.description && (
                  <p className="link-preview__description">
                    {preview.data.metadata.description}
                  </p>
                )}
                <a
                  className="link-preview__source"
                  href={preview.data.url}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {preview.data.url}
                </a>
                <button
                  type="button"
                  className="button link-preview__add-description"
                  onClick={() => onAddDescription(preview.data.metadata)}
                  disabled={importing}
                >
                  Add to description
                </button>
              </section>

              <section className="link-preview__files" aria-label="Page files">
                <div className="link-preview__files-head">
                  <h3 className="attachments__title">
                    Files ({files.length})
                  </h3>
                  {files.length > 0 && (
                    <button
                      type="button"
                      className="link-button"
                      onClick={toggleAll}
                      disabled={importing}
                    >
                      {allSelected ? 'Clear all' : 'Select all'}
                    </button>
                  )}
                </div>

                {files.length === 0 ? (
                  <p className="attachments__hint">
                    No images, audio, PDF, or Word files were found on the page.
                  </p>
                ) : (
                  <ul className="link-preview__list">
                    {files.map((file) => {
                      const previewKind = candidatePreviewKind(file)

                      return (
                        <li key={file.url} className="link-preview__row">
                          <label className="link-preview__label">
                            <input
                              type="checkbox"
                              checked={selected.has(file.url)}
                              onChange={() => toggle(file.url)}
                              disabled={importing}
                            />
                            <CandidateIcon kind={file.kind} />
                            <span
                              className="link-preview__file-name"
                              title={file.content_type_guess}
                            >
                              {candidateLabel(file)}
                            </span>
                            <span className="link-preview__file-meta">
                              {candidateHost(file)} · {KIND_LABELS[file.kind]}
                            </span>
                          </label>
                          {previewKind && (
                            <button
                              type="button"
                              className="link-preview__preview"
                              onClick={() => setPreviewFile(file)}
                              disabled={importing}
                              aria-label={`Preview ${candidateLabel(file)}`}
                            >
                              {previewKind === 'audio' ? (
                                <Play size={16} aria-hidden="true" />
                              ) : (
                                <Eye size={16} aria-hidden="true" />
                              )}
                            </button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>
            </>
          )}

          {error && (
            <p className="modal__error" role="alert">
              {error}
            </p>
          )}
        </div>

        <div className="modal__actions">
          <button
            type="button"
            className="button"
            onClick={onClose}
            disabled={importing}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button--primary"
            onClick={() => void handleImport()}
            disabled={importing || selected.size === 0}
          >
            {importing
              ? 'Importing…'
              : `Add ${selected.size} file${selected.size === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
      </div>

      {previewFile && (
        <LinkFilePreviewDialog
          key={previewFile.url}
          file={previewFile}
          onClose={() => setPreviewFile(null)}
        />
      )}
    </>
  )
}

function CandidateIcon({ kind }: { kind: LinkCandidateKind }) {
  const size = 16

  if (kind === 'image') {
    return <ImageIcon size={size} aria-hidden="true" />
  }
  if (kind === 'audio') {
    return <Music size={size} aria-hidden="true" />
  }

  return <FileText size={size} aria-hidden="true" />
}
