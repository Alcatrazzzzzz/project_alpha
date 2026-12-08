import { X } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { uploadAttachment, validateAttachmentFiles } from '../api/attachments'
import { appendPageMetadata, importLinkFiles } from '../api/links'
import { useCreateEvent, useCreateTag } from '../api/mutations'
import type { TagSummary } from '../api/tags'
import { formatFileSize, toDateTimeLocal } from '../lib/format'
import { useDialogSize } from '../lib/dialogSize'
import { useInteractionLock } from '../lib/interactionLock'
import { useWindowFlip } from '../lib/windowFlip'
import { LinkPreviewDialog } from './LinkPreviewDialog'
import { SizeToggleButton } from './SizeToggleButton'

const MarkdownEditor = lazy(() =>
  import('./MarkdownEditor').then((module) => ({ default: module.MarkdownEditor })),
)

interface CreateEventDialogProps {
  parentId: string | null
  tags: TagSummary[]
  onClose: () => void
  onCreated: (id: string) => void
}

const DEFAULT_TAG_COLOR = '#d97757'

/** Modal for adding a manual event, optionally under the selected one. */
export function CreateEventDialog({
  parentId,
  tags,
  onClose,
  onCreated,
}: CreateEventDialogProps) {
  useInteractionLock()
  const { size, cycle } = useDialogSize()
  const { ref: dialogRef, capture } = useWindowFlip<HTMLDivElement>(size)
  const createTag = useCreateTag()
  const createEvent = useCreateEvent()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [start, setStart] = useState(() => toDateTimeLocal(new Date()))
  const [end, setEnd] = useState('')
  const [tagId, setTagId] = useState('')
  const [addingTag, setAddingTag] = useState(false)
  const [tagName, setTagName] = useState('')
  const [tagColor, setTagColor] = useState(DEFAULT_TAG_COLOR)
  const [files, setFiles] = useState<File[]>([])
  const [createdId, setCreatedId] = useState<string | null>(null)
  const [uploadingName, setUploadingName] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [parseUrl, setParseUrl] = useState<string | null>(null)
  const [pendingLinkUrls, setPendingLinkUrls] = useState<string[]>([])
  const busy = createTag.isPending || createEvent.isPending || uploadingName !== null
  const locked = createdId !== null

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKey)

    return () => window.removeEventListener('keydown', handleKey)
  }, [busy, onClose])

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()

    if (createdId) {
      onCreated(createdId)
      return
    }

    setError(null)

    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setError('Title is required.')
      return
    }
    const occurredAt = new Date(start)
    if (Number.isNaN(occurredAt.getTime())) {
      setError('Start date is invalid.')
      return
    }
    let occurredUntil: string | null = null
    if (end) {
      const until = new Date(end)
      if (Number.isNaN(until.getTime()) || until < occurredAt) {
        setError('End must be after the start.')
        return
      }
      occurredUntil = until.toISOString()
    }

    let eventId: string | null = null

    try {
      let resolvedTagId = tagId || null
      if (addingTag) {
        const name = tagName.trim()
        if (!name) {
          setError('Tag name is required.')
          return
        }
        const tag = await createTag.mutateAsync({ name, color: tagColor })
        resolvedTagId = tag.id
      }

      eventId = await createEvent.mutateAsync({
        title: trimmedTitle,
        occurred_at: occurredAt.toISOString(),
        occurred_until: occurredUntil,
        description: description.trim() || null,
        tag_id: resolvedTagId,
        parent_id: parentId,
      })
      setCreatedId(eventId)

      for (const file of files) {
        setUploadingName(file.name)
        await uploadAttachment(eventId, file)
      }

      if (pendingLinkUrls.length > 0) {
        setUploadingName('files from the link')
        const imported = await importLinkFiles(eventId, pendingLinkUrls)
        const failed = imported.results.filter((item) => item.status === 'failed')
        if (failed.length > 0) {
          setUploadingName(null)
          setError(
            `Event created, but ${failed.length} file(s) from the link could not be imported: ${
              failed[0].error ?? 'unknown error'
            }. Open the event to add them from the card.`,
          )
          return
        }
      }

      setUploadingName(null)
      onCreated(eventId)
    } catch (cause) {
      setUploadingName(null)
      const message = cause instanceof Error ? cause.message : 'Could not save the event.'
      setError(
        eventId
          ? `Event created, but a file failed to upload: ${message} Open the event to add it from the card.`
          : message,
      )
    }
  }

  const addFiles = (list: FileList | null) => {
    if (!list || list.length === 0) {
      return
    }

    const next = [...files, ...Array.from(list)]
    const validation = validateAttachmentFiles(next, [])
    if (validation) {
      setError(validation)
      return
    }

    setFiles(next)
    setError(null)
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const removeFile = (index: number) => {
    setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))
  }

  return (
    <>
      <div
        className="modal-backdrop"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) {
            onClose()
          }
        }}
      >
      <div
        ref={dialogRef}
        className={`modal modal--size-${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-event-title"
      >
        <form className="modal__form" onSubmit={(event) => void handleSubmit(event)}>
          <div className="panel__header">
            <h2 className="panel__title" id="create-event-title">
              New event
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
                disabled={busy}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="modal__body">
            {parentId && (
              <p className="modal__note">Will be created as a child of the selected event.</p>
            )}

            <label className="field">
              <span className="field__label">Title</span>
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={200}
                autoFocus
                placeholder="What happened?"
                disabled={locked}
              />
            </label>

            <div className="field">
              <span className="field__label">Description (optional)</span>
              <Suspense fallback={<p className="md-editor__loading">Preparing editor…</p>}>
                <MarkdownEditor
                  value={description}
                  onChange={setDescription}
                  placeholder="Any details worth remembering"
                  disabled={locked}
                  minHeight={96}
                  onParse={setParseUrl}
                  ariaLabel="Description"
                />
              </Suspense>
            </div>

            <div className="field-row">
              <label className="field">
                <span className="field__label">Start</span>
                <input
                  type="datetime-local"
                  value={start}
                  onChange={(event) => setStart(event.target.value)}
                  disabled={locked}
                />
              </label>
              <label className="field">
                <span className="field__label">End (optional)</span>
                <input
                  type="datetime-local"
                  value={end}
                  onChange={(event) => setEnd(event.target.value)}
                  disabled={locked}
                />
              </label>
            </div>

            <div className="field">
              <span className="field__label">Tag</span>
              {addingTag ? (
                <div className="tag-editor">
                  <input
                    value={tagName}
                    onChange={(event) => setTagName(event.target.value)}
                    maxLength={64}
                    placeholder="Tag name"
                    aria-label="New tag name"
                    disabled={locked}
                  />
                  <input
                    type="color"
                    value={tagColor}
                    onChange={(event) => setTagColor(event.target.value)}
                    aria-label="New tag color"
                    disabled={locked}
                  />
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => {
                      setAddingTag(false)
                      setTagName('')
                    }}
                    disabled={busy || locked}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="field-inline">
                  <select
                    value={tagId}
                    onChange={(event) => setTagId(event.target.value)}
                    disabled={locked}
                  >
                    <option value="">Untagged</option>
                    {tags.map((tag) => (
                      <option key={tag.id} value={tag.id}>
                        {tag.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => setAddingTag(true)}
                    disabled={busy || locked}
                  >
                    New tag
                  </button>
                </div>
              )}
            </div>

            <div className="field">
              <span className="field__label">Files (optional)</span>

              {files.length > 0 && (
                <ul className="staged-files">
                  {files.map((file, index) => (
                    <li key={`${file.name}-${index}`} className="staged-file">
                      <span className="staged-file__name">{file.name}</span>
                      <span className="staged-file__size">
                        {formatFileSize(file.size)}
                      </span>
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => removeFile(index)}
                        disabled={busy || locked}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                onChange={(event) => addFiles(event.target.files)}
              />

              <div className="staged-files__actions">
                <button
                  type="button"
                  className="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={busy || locked}
                >
                  Add files
                </button>
                {uploadingName && (
                  <span className="modal__note">Uploading {uploadingName}…</span>
                )}
              </div>

              {pendingLinkUrls.length > 0 && (
                <p className="modal__note">
                  {pendingLinkUrls.length} file(s) from the link will be imported after
                  the event is created.{' '}
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => setPendingLinkUrls([])}
                    disabled={busy || locked}
                  >
                    Clear
                  </button>
                </p>
              )}

              <p className="modal__note">
                Images, PDF, DOCX, or audio; up to 25 MiB each, 10 files and 100 MiB total.
              </p>
            </div>

            {error && (
              <p className="modal__error" role="alert">
                {error}
              </p>
            )}
          </div>

          <div className="modal__actions">
            <button type="button" className="button" onClick={onClose} disabled={busy}>
              {locked ? 'Close' : 'Cancel'}
            </button>
            {locked ? (
              <button
                type="button"
                className="button button--primary"
                onClick={() => {
                  if (createdId) {
                    onCreated(createdId)
                  }
                }}
                disabled={busy}
              >
                Open event
              </button>
            ) : (
              <button type="submit" className="button button--primary" disabled={busy}>
                {uploadingName ? `Uploading ${uploadingName}…` : busy ? 'Saving…' : 'Create event'}
              </button>
            )}
          </div>
        </form>
      </div>
      </div>

      {parseUrl && (
        <LinkPreviewDialog
          key={parseUrl}
          sourceUrl={parseUrl}
          onClose={() => setParseUrl(null)}
          onAddDescription={(metadata) => {
            setDescription((current) => appendPageMetadata(current, metadata))
            setParseUrl(null)
          }}
          onImport={async (urls) => {
            setPendingLinkUrls(urls)
          }}
        />
      )}
    </>
  )
}
