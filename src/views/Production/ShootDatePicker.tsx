import { useRef, useState } from 'react'
import dayGridPlugin from '@fullcalendar/daygrid'
import { WorkspaceCalendar } from '../../components/workspace/WorkspaceCalendar'
import { dateLabel, localToday } from '../../format'

const views = [{ value: 'dayGridMonth', label: 'Month' }]
const plugins = [dayGridPlugin]

type Props = {
  start: string
  end: string
  lastEnd: string
  onChange: (start: string, end: string) => void
}

export default function ShootDatePicker({ start, end, lastEnd, onChange }: Props) {
  const [editingEnd, setEditingEnd] = useState(Boolean(start && !end))
  const focusDay = useRef('')
  const label = editingEnd ? 'Confirmed shoot ends' : 'Confirmed shoot starts'
  function choose(day: string) {
    // Restore keyboard focus when switching between the start and end grids.
    focusDay.current = day
    if (editingEnd) onChange(start, day)
    else onChange(day, '')
    setEditingEnd(!editingEnd)
  }

  return <div className="shoot-picker">
    <div className="production-review-range">
      <label>Confirmed shoot starts
        <button type="button" aria-pressed={!editingEnd} onClick={() => setEditingEnd(false)}>
          {dateLabel(start, { fallback: 'Pick start' })}
        </button>
      </label>
      <label>Confirmed shoot ends
        <button type="button" aria-pressed={editingEnd} disabled={!start} onClick={() => setEditingEnd(true)}>
          {dateLabel(end, { fallback: 'Pick end' })}
        </button>
      </label>
    </div>
    <WorkspaceCalendar key={editingEnd ? 'end' : end || 'start'} label={label} plugins={plugins} viewChoices={views}
      initialView="dayGridMonth" initialDate={end || start || undefined}
      dayHeaderFormat={{ weekday: 'short' }}
      dayCellContent={({ date, isToday }) => {
        const day = localToday(date)
        return <button type="button" aria-label={dateLabel(day)} aria-current={isToday ? 'date' : undefined}
          ref={button => {
            if (button && focusDay.current === day) {
              focusDay.current = ''
              button.focus({ preventScroll: true })
            }
          }}
          aria-pressed={day === start || day === end} data-between={day > start && day < end || undefined}
          disabled={editingEnd && (day < start || day > lastEnd)} onClick={() => choose(day)}>
          {date.getDate()}
        </button>
      }} />
    {start && <button type="button" className="production-link-button" onClick={() => { onChange('', ''); setEditingEnd(false) }}>Clear dates</button>}
  </div>
}
