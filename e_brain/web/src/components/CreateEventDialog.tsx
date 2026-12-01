import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useCreateEvent, useCreateTag } from '../api/mutations'
import type { TagSummary } from '../api/tags'
import { toDateTimeLocal } from '../lib/format'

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
  const createTag = useCreateTag()
  const createEvent = useCreateEvent()
  const [title, setTitle] = useState('')
  const [start, setStart] = useState(() => toDateTimeLocal(new Date()))
  const [end, setEnd] = useState('')
  const [tagId, setTagId] = useState('')
  const [addingTag, setAddingTag] = useState(false)
  const [tagName, setTagName] = useState('')
  const [tagColor, setTagColor] = useState(DEFAULT_TAG_COLOR)
  const [error, setError] = useState<string | null>(null)
  const busy = createTag.isPending || createEvent.isPending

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
      const id = await createEvent.mutateAsync({
        title: trimmedTitle,
        occurred_at: occurredAt.toISOString(),
        occurred_until: occurredUntil,
        tag_id: resolvedTagId,
        parent_id: parentId,
      })
      onCreated(id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the event.')
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onClose()
        }
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="create-event-title">
        <form className="modal__form" onSubmit={(event) => void handleSubmit(event)}>
          <div className="panel__header">
            <h2 className="panel__title" id="create-event-title">
              New event
            </h2>
            <button
              type="button"
              className="icon-button"
              onClick={onClose}
              disabled={busy}
              aria-label="Close"
            >
              <X size={14} />
            </button>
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
              />
            </label>

            <div className="field-row">
              <label className="field">
                <span className="field__label">Start</span>
                <input
                  type="datetime-local"
                  value={start}
                  onChange={(event) => setStart(event.target.value)}
                />
              </label>
              <label className="field">
                <span className="field__label">End (optional)</span>
                <input
                  type="datetime-local"
                  value={end}
                  onChange={(event) => setEnd(event.target.value)}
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
                  />
                  <input
                    type="color"
                    value={tagColor}
                    onChange={(event) => setTagColor(event.target.value)}
                    aria-label="New tag color"
                  />
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => {
                      setAddingTag(false)
                      setTagName('')
                    }}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="field-inline">
                  <select value={tagId} onChange={(event) => setTagId(event.target.value)}>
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
                  >
                    New tag
                  </button>
                </div>
              )}
            </div>

            {error && (
              <p className="modal__error" role="alert">
                {error}
              </p>
            )}
          </div>

          <div className="modal__actions">
            <button type="button" className="button" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="button button--primary" disabled={busy}>
              {busy ? 'Saving…' : 'Create event'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
