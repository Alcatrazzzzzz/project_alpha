import { Pencil, X } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { appendPageMetadata } from '../api/links'
import {
  useImportLinkFiles,
  useSetEventDescription,
  useSetEventTag,
} from '../api/mutations'
import { useEventDetail, useTags } from '../api/queries'
import type { RelatedNodes } from '../graph/relations'
import { formatEventTime } from '../lib/format'
import { useInteractionLock } from '../lib/interactionLock'
import { AttachmentGrid } from './AttachmentGrid'
import { LinkPreviewDialog } from './LinkPreviewDialog'
import { RelatedNodesMenu } from './RelatedNodesMenu'

const MarkdownEditor = lazy(() =>
  import('./MarkdownEditor').then((module) => ({ default: module.MarkdownEditor })),
)
const MarkdownView = lazy(() =>
  import('./MarkdownView').then((module) => ({ default: module.MarkdownView })),
)

interface DetailsPanelProps {
  eventId: string
  related: RelatedNodes
  onClose: () => void
  onNewChild: (id: string) => void
  onNavigate: (id: string) => void
}

/** Slide-over card for the selected event, kept as the narrow-screen fallback. */
export function DetailsPanel({
  eventId,
  related,
  onClose,
  onNewChild,
  onNavigate,
}: DetailsPanelProps) {
  useInteractionLock()

  return (
    <aside className="panel details" aria-label="Event details">
      <div className="panel__header">
        <h2 className="panel__title">Event</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close details">
          <X size={16} />
        </button>
      </div>
      <RelatedNodesMenu variant="inline" related={related} onPick={onNavigate} />
      <EventDetailsContent key={eventId} eventId={eventId} onNewChild={onNewChild} heading />
    </aside>
  )
}

interface EventDetailsContentProps {
  eventId: string
  onNewChild: (id: string) => void
  /** Keeps title, date and tag in the content; the focus card moves them into its header. */
  heading?: boolean
}

/** Event body shared by the focus card and the fallback side panel. */
export function EventDetailsContent({
  eventId,
  onNewChild,
  heading = false,
}: EventDetailsContentProps) {
  const detail = useEventDetail(eventId)
  const tags = useTags()
  const setTag = useSetEventTag()
  const setDescription = useSetEventDescription()
  const importLinks = useImportLinkFiles(eventId)
  const [editingDescription, setEditingDescription] = useState(false)
  const [descriptionDraft, setDescriptionDraft] = useState('')
  const [parseUrl, setParseUrl] = useState<string | null>(null)
  const event = detail.data
  const selectedTagId =
    setTag.isPending && setTag.variables ? (setTag.variables.tagId ?? '') : (event?.tag?.id ?? '')

  if (detail.isPending) {
    return <p className="details__status">Loading…</p>
  }
  if (detail.isError) {
    return <p className="details__status">Could not load the event.</p>
  }
  if (!event) {
    return null
  }

  const startDescriptionEdit = () => {
    setDescription.reset()
    setDescriptionDraft(event.description ?? '')
    setEditingDescription(true)
  }

  const saveDescription = () => {
    setDescription.mutate(
      { id: event.id, description: descriptionDraft.trim() || null },
      { onSuccess: () => setEditingDescription(false) },
    )
  }

  return (
    <div className="details__body">
      {heading ? (
        <>
          <h3 className="details__title">{event.title}</h3>
          <p className="details__date">
            {formatEventTime(event.occurred_at)}
            {event.occurred_until ? ` — ${formatEventTime(event.occurred_until)}` : ''}
          </p>

          {event.tag && (
            <span className="tag-chip">
              <span className="tag-chip__dot" style={{ background: event.tag.color }} />
              {event.tag.name}
            </span>
          )}
        </>
      ) : (
        <p className="details__date">
          {formatEventTime(event.occurred_at)}
          {event.occurred_until ? ` — ${formatEventTime(event.occurred_until)}` : ''}
        </p>
      )}

      <p className="details__content">{event.raw_content}</p>

      {editingDescription ? (
        <div className="details__description-editor">
          <div className="field">
            <span className="field__label">Description</span>
            <Suspense fallback={<p className="md-editor__loading">Preparing editor…</p>}>
              <MarkdownEditor
                value={descriptionDraft}
                onChange={setDescriptionDraft}
                onParse={setParseUrl}
                autoFocus
                disabled={setDescription.isPending}
                ariaLabel="Description"
              />
            </Suspense>
          </div>
          <div className="details__description-actions">
            <button
              type="button"
              className="button button--primary"
              onClick={saveDescription}
              disabled={setDescription.isPending}
            >
              {setDescription.isPending ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className="link-button"
              onClick={() => setEditingDescription(false)}
              disabled={setDescription.isPending}
            >
              Cancel
            </button>
          </div>
          {setDescription.isError && (
            <p className="details__error" role="alert">
              {setDescription.error instanceof Error
                ? setDescription.error.message
                : 'Could not save the description.'}
            </p>
          )}
        </div>
      ) : event.description ? (
        <div className="details__section">
          <div className="details__section-head">
            <h4 className="details__section-title">Description</h4>
            <button
              type="button"
              className="icon-button"
              onClick={startDescriptionEdit}
              aria-label="Edit description"
            >
              <Pencil size={16} />
            </button>
          </div>
          <Suspense
            fallback={
              <p className="details__content details__description">{event.description}</p>
            }
          >
            <MarkdownView markdown={event.description} onParse={setParseUrl} />
          </Suspense>
        </div>
      ) : (
        <button
          type="button"
          className="link-button details__add-description"
          onClick={startDescriptionEdit}
        >
          Add description
        </button>
      )}

      {!editingDescription && setDescription.isError && (
        <p className="details__error" role="alert">
          {setDescription.error instanceof Error
            ? setDescription.error.message
            : 'Could not save the description.'}
        </p>
      )}

      <dl className="details__facts">
        <div>
          <dt>Source</dt>
          <dd>{event.source}</dd>
        </div>
        {event.source_ref && (
          <div>
            <dt>Source ref</dt>
            <dd>{event.source_ref}</dd>
          </div>
        )}
      </dl>

      {event.entity_refs.length > 0 && (
        <ul className="details__refs">
          {event.entity_refs.map((ref) => (
            <li key={ref} className="details__ref">
              {ref}
            </li>
          ))}
        </ul>
      )}

      <AttachmentGrid eventId={event.id} attachments={event.attachments} />

      <label className="field">
        <span className="field__label">Tag</span>
        <select
          value={selectedTagId}
          onChange={(changeEvent) => {
            setTag.mutate({ id: event.id, tagId: changeEvent.target.value || null })
          }}
          disabled={setTag.isPending}
        >
          <option value="">Untagged</option>
          {(tags.data ?? []).map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name}
            </option>
          ))}
        </select>
      </label>
      {setTag.isError && (
        <p className="details__error" role="alert">
          {setTag.error instanceof Error ? setTag.error.message : 'Could not change the tag.'}
        </p>
      )}

      <button type="button" className="details__action" onClick={() => onNewChild(event.id)}>
        New child event
      </button>

      {parseUrl && (
        <LinkPreviewDialog
          key={parseUrl}
          sourceUrl={parseUrl}
          onClose={() => setParseUrl(null)}
          onAddDescription={(metadata) => {
            const next = appendPageMetadata(
              editingDescription ? descriptionDraft : event.description,
              metadata,
            )
            if (editingDescription) {
              setDescriptionDraft(next)
            } else {
              setDescription.mutate({ id: event.id, description: next || null })
            }
            setParseUrl(null)
          }}
          onImport={async (urls) => {
            const result = await importLinks.mutateAsync(urls)
            const failed = result.results.filter((item) => item.status === 'failed')
            if (failed.length > 0) {
              throw new Error(
                `${failed.length} file(s) could not be imported: ${
                  failed[0].error ?? 'unknown error'
                }`,
              )
            }
          }}
        />
      )}
    </div>
  )
}
