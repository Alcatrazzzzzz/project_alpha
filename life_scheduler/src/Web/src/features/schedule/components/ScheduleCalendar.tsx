import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import type { ScheduleEntry, ScheduleKind } from '../api'
import {
  DEFAULT_EVENT_MINUTES,
  HOURS_IN_DAY,
  addDays,
  addMonths,
  filterByKinds,
  formatMonthTitle,
  formatWeekTitle,
  monthGridDays,
  monthGridRange,
  nextHalfHour,
  startOfToday,
  toDateString,
  toMinutes,
  toTimeString,
  weekDays,
  weekRange,
} from '../calendar'
import { useSchedulePrefetch, useScheduleWindow } from '../queries'
import { useNow } from '../useNow'
import { CreateScheduleDialog, type CreateDraft } from './CreateScheduleDialog'
import { HistoryView } from './HistoryView'
import { Loader } from './Loader'
import { MonthView } from './MonthView'
import { ScheduleDetailsDialog } from './ScheduleDetailsDialog'
import { WeekView } from './WeekView'

type CalendarView = 'week' | 'month' | 'history'

const LAST_MINUTE_OF_DAY = HOURS_IN_DAY * 60 - 1

const KIND_FILTERS: { value: ScheduleKind; label: string }[] = [
  { value: 'event', label: 'События' },
  { value: 'task', label: 'Задачи' },
  { value: 'habit', label: 'Привычки' },
]
const ALL_KINDS = KIND_FILTERS.map((option) => option.value)

export function ScheduleCalendar() {
  const [view, setView] = useState<CalendarView>('week')
  const [anchor, setAnchor] = useState(startOfToday)
  const [draft, setDraft] = useState<CreateDraft | null>(null)
  const [selectedEntry, setSelectedEntry] = useState<ScheduleEntry | null>(null)
  const [visibleKinds, setVisibleKinds] = useState<ReadonlySet<ScheduleKind>>(
    () => new Set(ALL_KINDS),
  )
  const now = useNow()

  const range = view === 'week' ? weekRange(anchor) : monthGridRange(anchor)
  const schedules = useScheduleWindow(range.from, range.to, view !== 'history')
  const entries = useMemo(
    () => filterByKinds(schedules.entries, visibleKinds),
    [schedules.entries, visibleKinds],
  )
  // Видимое окно собирается из уже загруженных месячных батчей, а лоадер нужен
  // только на первом кадре, когда показывать ещё нечего.
  useSchedulePrefetch(view !== 'history' && !schedules.isLoading && schedules.error === null)

  function toggleKind(kind: ScheduleKind) {
    setVisibleKinds((current) => {
      const next = new Set(current)
      if (next.has(kind)) next.delete(kind)
      else next.add(kind)
      return next
    })
  }

  function showAllKinds() {
    setVisibleKinds(new Set(ALL_KINDS))
  }

  function shiftPeriod(direction: -1 | 1) {
    setAnchor((current) =>
      view === 'week' ? addDays(current, direction * 7) : addMonths(current, direction),
    )
  }

  function openCreateAt(date: string, start: string | null) {
    if (start === null) {
      setDraft({ date, start: null, end: null })
      return
    }

    const startMinutes = toMinutes(start)
    setDraft({
      date,
      start,
      end: toTimeString(Math.min(startMinutes + DEFAULT_EVENT_MINUTES, LAST_MINUTE_OF_DAY)),
    })
  }

  function openCreateNow() {
    const now = new Date()
    const startMinutes = nextHalfHour(now)

    setDraft({
      date: toDateString(now),
      start: toTimeString(startMinutes),
      end: toTimeString(Math.min(startMinutes + DEFAULT_EVENT_MINUTES, LAST_MINUTE_OF_DAY)),
    })
  }

  return (
    <section className="calendar">
      <div className="calendar-toolbar">
        {view !== 'history' && (
          <div className="calendar-toolbar__nav">
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              onClick={() => shiftPeriod(-1)}
              aria-label="Предыдущий период"
            >
              <ChevronLeft size={18} strokeWidth={1.5} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setAnchor(startOfToday())}
            >
              Сегодня
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              onClick={() => shiftPeriod(1)}
              aria-label="Следующий период"
            >
              <ChevronRight size={18} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        )}

        <h1 className="calendar-title">
          {view === 'history'
            ? 'История'
            : view === 'week'
              ? formatWeekTitle(anchor)
              : formatMonthTitle(anchor)}
        </h1>

        <div className="calendar-toolbar__right">
          <div className="segmented" role="group" aria-label="Вид календаря">
            <button type="button" aria-pressed={view === 'week'} onClick={() => setView('week')}>
              Неделя
            </button>
            <button type="button" aria-pressed={view === 'month'} onClick={() => setView('month')}>
              Месяц
            </button>
            <button
              type="button"
              aria-pressed={view === 'history'}
              onClick={() => setView('history')}
            >
              История
            </button>
          </div>

          <button type="button" className="btn btn--primary" onClick={openCreateNow}>
            <Plus size={16} strokeWidth={1.5} className="icon-accent" aria-hidden="true" />
            Новая запись
          </button>
        </div>
      </div>

      {view !== 'history' && (
        <div className="calendar-filters" role="group" aria-label="Фильтр записей по типу">
          {KIND_FILTERS.map((option) => (
            <button
              key={option.value}
              type="button"
              className="calendar-filter"
              aria-pressed={visibleKinds.has(option.value)}
              onClick={() => toggleKind(option.value)}
            >
              {option.label}
            </button>
          ))}
          {visibleKinds.size < ALL_KINDS.length && (
            <button
              type="button"
              className="calendar-filter calendar-filter--reset"
              onClick={showAllKinds}
            >
              Показать все
            </button>
          )}
        </div>
      )}

      {schedules.error && <p className="schedule-error">{schedules.error.message}</p>}

      {view !== 'history' && visibleKinds.size === 0 ? (
        <p className="calendar-status">Выберите хотя бы один тип записей.</p>
      ) : (
        <div className="calendar-panel">
          <div className="calendar-panel__scroll">
            {schedules.isLoading ? (
              <Loader />
            ) : view === 'history' ? (
              <HistoryView onEntryClick={setSelectedEntry} />
            ) : view === 'week' ? (
              <WeekView
                days={weekDays(anchor)}
                entries={entries}
                now={now}
                onCreateAt={openCreateAt}
                onEntryClick={setSelectedEntry}
              />
            ) : (
              <MonthView
                anchor={anchor}
                days={monthGridDays(anchor)}
                entries={entries}
                now={now}
                onCreateAt={openCreateAt}
                onEntryClick={setSelectedEntry}
              />
            )}
          </div>
        </div>
      )}

      {draft && (
        <CreateScheduleDialog
          key={`${draft.date}-${draft.start ?? 'all-day'}`}
          draft={draft}
          onClose={() => setDraft(null)}
        />
      )}

      {selectedEntry && (
        <ScheduleDetailsDialog
          entry={selectedEntry}
          onClose={() => setSelectedEntry(null)}
        />
      )}
    </section>
  )
}
