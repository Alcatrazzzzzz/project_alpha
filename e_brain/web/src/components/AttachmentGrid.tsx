import { File, FileText, Image as ImageIcon, Loader2, Music, Plus, X } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Attachment } from '../api/attachments'
import { validateAttachmentFiles } from '../api/attachments'
import { useDeleteAttachment, useUploadAttachment } from '../api/mutations'
import { useAttachmentUrl } from '../api/queries'
import { previewKind } from '../lib/attachmentPreview'
import { formatFileSize } from '../lib/format'
import { AttachmentPreviewDialog } from './AttachmentPreviewDialog'
import { AudioPlayer } from './AudioPlayer'

interface AttachmentGridProps {
  eventId: string
  attachments: Attachment[]
}

interface PreviewState {
  id: string
  startTime: number
}

/** Thumbnail grid with upload and preview entry points. */
export function AttachmentGrid({ eventId, attachments }: AttachmentGridProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const upload = useUploadAttachment(eventId)
  const remove = useDeleteAttachment(eventId)
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState<string | null>(null)
  const [preview, setPreview] = useState<PreviewState | null>(null)

  const previewIndex = preview
    ? attachments.findIndex((attachment) => attachment.id === preview.id)
    : -1
  const previewAttachment = previewIndex >= 0 ? attachments[previewIndex] : null

  const handleFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) {
      return
    }

    const files = Array.from(list)
    const validation = validateAttachmentFiles(files, attachments)
    if (validation) {
      setError(validation)
      return
    }

    setError(null)
    for (const file of files) {
      setUploading(file.name)
      try {
        await upload.mutateAsync(file)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not upload the file.')
        break
      }
    }
    setUploading(null)
    if (inputRef.current) {
      inputRef.current.value = ''
    }
  }

  const handleRemove = async (attachment: Attachment) => {
    setError(null)
    try {
      await remove.mutateAsync(attachment.id)
      if (preview?.id === attachment.id) {
        setPreview(null)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete the file.')
    }
  }

  return (
    <section className="attachments" aria-label="Files">
      <div className="attachments__header">
        <h3 className="attachments__title">Files</h3>
        {attachments.length > 0 && (
          <span className="attachments__count">{attachments.length}</span>
        )}
      </div>

      <div className="attachments__grid">
        {attachments.map((attachment, index) => (
          <AttachmentTile
            key={attachment.id}
            eventId={eventId}
            attachment={attachment}
            index={index}
            previewOpen={preview?.id === attachment.id}
            onOpen={(startTime) => setPreview({ id: attachment.id, startTime })}
            onRemove={() => void handleRemove(attachment)}
            removing={remove.isPending && remove.variables === attachment.id}
          />
        ))}

        <button
          type="button"
          className="attachment-tile attachment-tile--upload"
          onClick={() => inputRef.current?.click()}
          disabled={uploading !== null}
        >
          {uploading ? (
            <Loader2 className="attachment-tile__spinner" size={18} aria-hidden="true" />
          ) : (
            <Plus size={18} aria-hidden="true" />
          )}
          <span className="attachment-tile__name">
            {uploading ? 'Uploading…' : 'Add file'}
          </span>
        </button>
      </div>

      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => void handleFiles(event.target.files)}
      />

      {attachments.length === 0 && !uploading && (
        <p className="attachments__hint">
          Images, PDF, DOCX, or audio up to 25 MiB each.
        </p>
      )}

      {error && (
        <p className="attachments__error" role="alert">
          {error}
        </p>
      )}

      {previewAttachment && (
        <AttachmentPreviewDialog
          eventId={eventId}
          attachments={attachments}
          index={previewIndex}
          startTime={preview?.startTime ?? 0}
          onIndexChange={(next) => {
            const attachment = attachments[next]
            setPreview({ id: attachment.id, startTime: preview?.startTime ?? 0 })
          }}
          onClose={() => setPreview(null)}
        />
      )}
    </section>
  )
}

interface AttachmentTileProps {
  eventId: string
  attachment: Attachment
  index: number
  previewOpen: boolean
  onOpen: (startTime: number) => void
  onRemove: () => void
  removing: boolean
}

function AttachmentTile({
  eventId,
  attachment,
  index,
  previewOpen,
  onOpen,
  onRemove,
  removing,
}: AttachmentTileProps) {
  const kind = previewKind(attachment)
  const wantsMediaUrl = kind === 'image' || kind === 'audio'
  const mediaUrl = useAttachmentUrl(eventId, attachment.id, 'inline', wantsMediaUrl)
  const [audioTime, setAudioTime] = useState(0)

  const icon =
    kind === 'pdf' || kind === 'docx' ? (
      <FileText size={22} aria-hidden="true" />
    ) : kind === 'audio' ? (
      <Music size={22} aria-hidden="true" />
    ) : kind === 'image' ? (
      <ImageIcon size={22} aria-hidden="true" />
    ) : (
      <File size={22} aria-hidden="true" />
    )

  return (
    <div
      className={`attachment-tile attachment-tile--${kind}${previewOpen ? ' is-open' : ''}`}
      style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
    >
      <button
        type="button"
        className="attachment-tile__open"
        onClick={() => onOpen(kind === 'audio' ? audioTime : 0)}
        title={attachment.file_name}
      >
        <span className="attachment-tile__media">
          {kind === 'image' && mediaUrl.data ? (
            <img
              className="attachment-tile__img"
              src={mediaUrl.data.url}
              alt=""
              loading="lazy"
            />
          ) : (
            icon
          )}
        </span>
        <span className="attachment-tile__name">{attachment.file_name}</span>
        <span className="attachment-tile__meta">
          {formatFileSize(attachment.size_bytes)}
        </span>
      </button>

      {kind === 'audio' && mediaUrl.data && (
        <div className="attachment-tile__player">
          <AudioPlayer
            variant="compact"
            url={mediaUrl.data.url}
            fileName={attachment.file_name}
            paused={previewOpen}
            onTimeChange={setAudioTime}
          />
        </div>
      )}

      {attachment.owner === 'e_brain' && (
        <button
          type="button"
          className="attachment-tile__remove"
          onClick={onRemove}
          disabled={removing}
          aria-label={`Delete ${attachment.file_name}`}
        >
          {removing ? (
            <Loader2 className="attachment-tile__spinner" size={12} aria-hidden="true" />
          ) : (
            <X size={12} aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  )
}
