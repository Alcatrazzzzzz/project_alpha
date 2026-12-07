import { useState, type ChangeEvent } from 'react'
import { Database, Download, FileImage, FileText, Flame, Paperclip, Pencil, Repeat, Trash2 } from 'lucide-react'
import { attachmentDownloadUrl } from '../api'
import { EntryIcon } from '../../../components/ui/EntryIcon'
import type { HabitDay, ScheduleEntry, ScheduleKind, ScheduleRecurrence } from '../api'
import { attachmentPreviewKind } from '../attachmentPreview'
import { MAX_FILE_BYTES, MAX_FILES, MAX_TOTAL_BYTES } from '../attachmentLimits'
import { formatDateTime, formatFullDate, formatTimeRange, parseDateString } from '../calendar'
import { formatFileSize } from '../format'
import {
  useAddAttachment,
  useCompleteSchedule,
  useDeleteAttachment,
  useDeleteSchedule,
  useSchedule,
  useUncompleteSchedule,
} from '../queries'
import { AttachmentPreviewDialog } from './AttachmentPreviewDialog'
import { EditScheduleDialog } from './EditScheduleDialog'
import { Modal } from '../../../components/ui/Modal'

const RECURRENCE_LABELS: Record<ScheduleRecurrence, string> = {
  none: 'Не повторять',
  daily: 'Каждый день',
  weekly: 'Каждую неделю',
}

const KIND_LABELS: Record<ScheduleKind, string> = {
  event: 'Событие',
  task: 'Задача',
  habit: 'Привычка',
}

const WEEKDAY_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']

function weekdayLabel(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return WEEKDAY_SHORT[new Date(year, month - 1, day).getDay()]
}

interface ScheduleDetailsDialogProps {
  entry: ScheduleEntry
  onClose: () => void
}

export function ScheduleDetailsDialog({ entry, onClose }: ScheduleDetailsDialogProps) {
  const removeSchedule = useDeleteSchedule()
  const detail = useSchedule(entry.id, entry.date, !removeSchedule.isPending)
  const addAttachment = useAddAttachment(entry.id)
  const removeAttachment = useDeleteAttachment(entry.id)
  const completeSchedule = useCompleteSchedule()
  const uncompleteSchedule = useUncompleteSchedule()
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [previewAttachmentId, setPreviewAttachmentId] = useState<string | null>(null)
  const [completed, setCompleted] = useState(entry.result === 'completed')
  const [editing, setEditing] = useState(false)

  const habit = detail.data && detail.data.kind === 'habit' ? detail.data : null
  const todayDay = habit?.habitDays?.find((day) => day.date === habit.today) ?? null
  const habitAtRisk =
    habit !== null &&
    (habit.missedTwice ||
      (habit.lastOccurrenceMissed && todayDay?.scheduled === true && !todayDay.completed))

  const recurring = entry.recurrence !== 'none'
  const completable = entry.kind === 'task' || entry.kind === 'habit'
  const completionBusy = completeSchedule.isPending || uncompleteSchedule.isPending
  const completionError = completeSchedule.error ?? uncompleteSchedule.error
  const completionHint =
    entry.kind === 'habit'
      ? 'Отметка относится только к этому дню.'
      : entry.result === 'missed'
        ? 'Задача была пропущена — можно отметить задним числом.'
        : 'Отмеченная задача перейдёт в историю.'
  const attachments = detail.data?.attachments ?? []
  const previewAttachment =
    attachments.find((attachment) => attachment.id === previewAttachmentId) ?? null
  const attachmentBusy = removeAttachment.isPending || removeSchedule.isPending
  const deletingSchedule =
    removeSchedule.isPending ||
    removeAttachment.isPending ||
    addAttachment.isPending ||
    completionBusy

  function handleDelete() {
    removeSchedule.mutate(entry.id, { onSuccess: onClose })
  }

  function toggleCompletion() {
    const next = !completed
    setCompleted(next)

    const mutation = next ? completeSchedule : uncompleteSchedule
    mutation.mutate(
      { id: entry.id, date: entry.date },
      // Откатываем чекбокс, если сервер отклонил отметку.
      { onError: () => setCompleted(!next) },
    )
  }

  async function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    setUploadError(null)

    let count = attachments.length
    let totalBytes = attachments.reduce((sum, attachment) => sum + attachment.sizeBytes, 0)

    for (const file of files) {
      if (file.size > MAX_FILE_BYTES) {
        setUploadError(`«${file.name}» больше 25 МБ.`)
        return
      }

      if (count >= MAX_FILES) {
        setUploadError('К записи можно приложить не больше 10 файлов.')
        return
      }

      if (totalBytes + file.size > MAX_TOTAL_BYTES) {
        setUploadError('Суммарный размер файлов превысит 100 МБ.')
        return
      }

      try {
        await addAttachment.mutateAsync(file)
        count += 1
        totalBytes += file.size
      } catch (error) {
        setUploadError(error instanceof Error ? error.message : 'Не удалось загрузить файл.')
        return
      }
    }
  }

  return (
    <>
      <Modal
        title={
          <span className="modal__title-with-icon">
            <EntryIcon
              icon={entry.icon}
              kind={entry.kind}
              size={18}
              className="modal__title-icon"
            />
            {entry.title}
          </span>
        }
        onClose={onClose}
        resizable
      >
        <div className="entry-details">
          <dl className="entry-details__meta">
            <div>
              <dt>Тип</dt>
              <dd>{KIND_LABELS[entry.kind]}</dd>
            </div>
            <div>
              <dt>Дата</dt>
              <dd>{formatFullDate(parseDateString(entry.date))}</dd>
            </div>
            <div>
              <dt>Время</dt>
              <dd>{formatTimeRange(entry.start, entry.end)}</dd>
            </div>
            {recurring && (
              <div>
                <dt>Повторение</dt>
                <dd>{RECURRENCE_LABELS[entry.recurrence]}</dd>
              </div>
            )}
            {detail.data?.memorySyncedAt && (
              <div>
                <dt>Память</dt>
                <dd className="entry-details__synced">
                  <Database size={14} strokeWidth={1.5} aria-hidden="true" />
                  Сохранено {formatDateTime(detail.data.memorySyncedAt)}
                </dd>
              </div>
            )}
          </dl>

          {recurring && (
            <p className="entry-details__hint">
              <Repeat size={14} strokeWidth={1.5} aria-hidden="true" />
              <span>Запись повторяется: удаление уберёт все повторы.</span>
            </p>
          )}
  
          {entry.notes && <p className="entry-details__notes">{entry.notes}</p>}

          {habit && (
            <section className="entry-habit">
              <div className="entry-habit__stats">
                <span>
                  <strong>{habit.currentStreak}</strong> текущая серия
                </span>
                <span>
                  <strong>{habit.longestStreak}</strong> рекорд
                </span>
                {habit.completionRate !== null && (
                  <span>
                    <strong>{Math.round(habit.completionRate * 100)}%</strong> за 30 дней
                  </span>
                )}
              </div>

              {habit.stackAfterTitle && (
                <p className="entry-habit__line">После: {habit.stackAfterTitle}</p>
              )}
              {habit.reward && (
                <p className="entry-habit__line">Награда: {habit.reward}</p>
              )}

              {habitAtRisk && (
                <p className="entry-habit__warning">
                  {habit.missedTwice
                    ? 'Пропущено дважды — самое время восстановить цепочку.'
                    : 'Вчера пропущено — сегодня не пропустите.'}
                </p>
              )}

              {habit.habitDays && (
                <div className="entry-habit__week" aria-label="Неделя привычки">
                  {habit.habitDays.map((day: HabitDay) => {
                    const state = !day.scheduled
                      ? 'off'
                      : day.completed
                        ? 'done'
                        : day.date < habit.today
                          ? 'missed'
                          : day.date > habit.today
                            ? 'future'
                            : 'planned'

                    return (
                      <span
                        key={day.date}
                        className={`entry-habit__day entry-habit__day--${state}`}
                        title={`${day.date}: ${day.completed ? 'выполнено' : 'нет отметки'}`}
                      >
                        {weekdayLabel(day.date)}
                      </span>
                    )
                  })}
                </div>
              )}
            </section>
          )}
  
          <section className="attachment-section">
            <div className="attachment-section__head">
              <h3 className="attachment-section__title">Файлы</h3>
              {attachments.length > 0 && (
                <span className="attachment-section__count">{attachments.length}</span>
              )}
            </div>
  
            {detail.isPending && <p className="attachment-hint">Загрузка файлов…</p>}
            {detail.isError && <p className="schedule-error">{detail.error.message}</p>}
  
            {attachments.length > 0 ? (
              <ul className="attachment-list">
                {attachments.map((attachment) => {
                  const isImage =
                    attachmentPreviewKind(attachment.fileName, attachment.contentType) === 'image'
                  const Icon = isImage ? FileImage : FileText
  
                  return (
                    <li className="attachment-row" key={attachment.id}>
                      <Icon
                        className="attachment-row__icon"
                        size={15}
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      <button
                        type="button"
                        className="attachment-row__name attachment-row__name--action"
                        onClick={() => setPreviewAttachmentId(attachment.id)}
                      >
                        {attachment.fileName}
                      </button>
                      <span className="attachment-row__size">
                        {formatFileSize(attachment.sizeBytes)}
                      </span>
                      <a
                        className="btn btn--row attachment-row__action"
                        href={attachmentDownloadUrl(entry.id, attachment.id)}
                        aria-label={`Скачать ${attachment.fileName}`}
                      >
                        <Download size={14} strokeWidth={1.5} aria-hidden="true" />
                      </a>
                      <button
                        type="button"
                        className="btn btn--row attachment-row__action"
                        onClick={() => removeAttachment.mutate(attachment.id)}
                        disabled={attachmentBusy}
                        aria-label={`Удалить ${attachment.fileName}`}
                      >
                        <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : (
              !detail.isPending && <p className="attachment-hint">Файлов пока нет.</p>
            )}
  
            <label
              className={`attachment-upload${
                attachmentBusy ? ' attachment-upload--busy' : ''
              }`}
            >
              <Paperclip size={14} strokeWidth={1.5} aria-hidden="true" />
              <span>{addAttachment.isPending ? 'Загружаю…' : 'Приложить файлы'}</span>
              <input
                type="file"
                multiple
                hidden
                onChange={handleFiles}
                disabled={attachmentBusy}
              />
            </label>
  
            {uploadError && <p className="schedule-error">{uploadError}</p>}
            {removeAttachment.isError && (
              <p className="schedule-error">{removeAttachment.error.message}</p>
            )}
          </section>

          {completable && (
            <div className="entry-complete">
              <label className="entry-complete__control">
                <input
                  type="checkbox"
                  checked={completed}
                  onChange={toggleCompletion}
                  disabled={completionBusy}
                />
                <span>Выполнено</span>
              </label>
              <span className="entry-complete__hint">{completionHint}</span>
              {completionError && <p className="schedule-error">{completionError.message}</p>}
              {completed && habit && (
                <p className="entry-reward">
                  <Flame size={14} strokeWidth={1.5} aria-hidden="true" />
                  <span>
                    Серия: {habit.currentStreak}
                    {habit.reward ? ` · Награда: ${habit.reward}` : ''}
                  </span>
                </p>
              )}
            </div>
          )}

          {removeSchedule.isError && (
            <p className="schedule-error">{removeSchedule.error.message}</p>
          )}

          <div className="modal__actions">
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              Закрыть
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setEditing(true)}
              disabled={!detail.data}
            >
              <Pencil size={14} strokeWidth={1.5} aria-hidden="true" />
              Редактировать
            </button>
            <button
              type="button"
              className="btn btn--danger"
              onClick={handleDelete}
              disabled={deletingSchedule}
            >
              {removeSchedule.isPending ? 'Удаляю…' : 'Удалить'}
            </button>
          </div>
        </div>
      </Modal>

      {editing && detail.data && (
        <EditScheduleDialog detail={detail.data} onClose={() => setEditing(false)} />
      )}

      {previewAttachment && (
        <AttachmentPreviewDialog
          scheduleId={entry.id}
          attachments={attachments}
          initialAttachmentId={previewAttachment.id}
          onClose={() => setPreviewAttachmentId(null)}
        />
      )}
    </>
  )
}
