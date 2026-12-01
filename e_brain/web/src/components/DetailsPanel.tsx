import { X } from 'lucide-react'
import { useSetEventTag } from '../api/mutations'
import { useEventDetail, useTags } from '../api/queries'
import { formatEventTime } from '../lib/format'

interface DetailsPanelProps {
  eventId: string
  onClose: () => void
  onNewChild: (id: string) => void
}

/** Slide-over card for the selected event, including tag editing. */
export function DetailsPanel({ eventId, onClose, onNewChild }: DetailsPanelProps) {
  const detail = useEventDetail(eventId)
  const tags = useTags()
  const setTag = useSetEventTag()
  const event = detail.data
  const selectedTagId =
    setTag.isPending && setTag.variables ? (setTag.variables.tagId ?? '') : (event?.tag?.id ?? '')

  return (
    <aside className="panel details" aria-label="Event details">
      <div className="panel__header">
        <h2 className="panel__title">Event</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close details">
          <X size={14} />
        </button>
      </div>

      {detail.isPending && <p className="details__status">Loading…</p>}
      {detail.isError && <p className="details__status">Could not load the event.</p>}

      {event && (
        <div className="details__body">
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

          <p className="details__content">{event.raw_content}</p>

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
        </div>
      )}
    </aside>
  )
}
