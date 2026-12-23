import { useRef, useState, type KeyboardEvent } from 'react'
import dayGridPlugin from '@fullcalendar/daygrid'
import { WorkspaceCalendar } from './WorkspaceCalendar'
import { addDays, dateLabel, localToday } from '../../format'

const views = [{ value: 'dayGridMonth', label: 'Month' }]
const plugins = [dayGridPlugin]
const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }

type Props = {
  label: string
  /** Where the grid opens, as YYYY-MM-DD; today when empty. */
  day?: string
  min?: string
  max?: string
  autoFocus?: boolean
  isPicked: (day: string) => boolean
  isBetween?: (day: string) => boolean
  onPick: (day: string) => void
}

/** The compact month grid for picking a day. One day is a Tab stop; arrow keys move between days and months. */
export default function DayGrid({ label, day, min = '', max = '', autoFocus = false, isPicked, isBetween, onPick }: Props) {
  const inRange = (d: string) => (!min || d >= min) && (!max || d <= max)
  const [cursor, setCursor] = useState(() => { const today = localToday(); return day || (min > today ? min : today) })
  // Bumped when an arrow key leaves the visible weeks, to reopen the calendar on the new month.
  const [jump, setJump] = useState(0)
  const root = useRef<HTMLDivElement>(null), focusCursor = useRef(autoFocus)

  function onKeyDown(event: KeyboardEvent) {
    const from = (event.target as HTMLElement).dataset.day, step = steps[event.key]
    if (!from || !step) return
    event.preventDefault()
    const next = addDays(from, step)
    if (!inRange(next)) return
    setCursor(next)
    const cell = root.current?.querySelector<HTMLElement>(`[data-day="${next}"]`)
    if (cell) cell.focus()
    else { focusCursor.current = true; setJump(n => n + 1) }
  }

  return <div className="ws-day-grid" ref={root} onKeyDown={onKeyDown}>
    <WorkspaceCalendar key={jump} label={label} plugins={plugins} viewChoices={views}
      initialView="dayGridMonth" initialDate={cursor} fixedWeekCount
      dayHeaderFormat={{ weekday: 'short' }}
      datesSet={({ view }) => {
        const first = localToday(view.currentStart)
        setCursor(c => c >= localToday(view.activeStart) && c < localToday(view.activeEnd) ? c : first < min ? min : first)
      }}
      dayCellContent={({ date, isToday }) => {
        const d = localToday(date)
        return <button type="button" data-day={d} aria-label={dateLabel(d)} aria-current={isToday ? 'date' : undefined}
          ref={button => {
            if (button && focusCursor.current && d === cursor) {
              focusCursor.current = false
              button.focus({ preventScroll: true })
            }
          }}
          tabIndex={d === cursor ? 0 : -1} aria-pressed={isPicked(d)} data-between={isBetween?.(d) || undefined}
          disabled={!inRange(d)} onClick={() => { setCursor(d); onPick(d) }}>
          {date.getDate()}
        </button>
      }} />
  </div>
}
