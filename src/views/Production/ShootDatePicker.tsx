import { useState } from 'react'
import DayGrid from '../../components/workspace/DayGrid'
import { dateLabel } from '../../format'

type Props = {
  start: string
  end: string
  lastEnd: string
  onChange: (start: string, end: string) => void
}

export default function ShootDatePicker({ start, end, lastEnd, onChange }: Props) {
  const [editingEnd, setEditingEnd] = useState(Boolean(start && !end))
  // Restore keyboard focus when picking a day switches between the start and end grids.
  const [picked, setPicked] = useState(false)
  const label = editingEnd ? 'Confirmed shoot ends' : 'Confirmed shoot starts'
  function edit(end: boolean) { setPicked(false); setEditingEnd(end) }
  function choose(day: string) {
    setPicked(true)
    if (editingEnd) onChange(start, day)
    else onChange(day, '')
    setEditingEnd(!editingEnd)
  }

  return <div className="shoot-picker">
    <div className="production-review-range">
      <label>Confirmed shoot starts
        <button type="button" aria-pressed={!editingEnd} onClick={() => edit(false)}>
          {dateLabel(start, { fallback: 'Pick start' })}
        </button>
      </label>
      <label>Confirmed shoot ends
        <button type="button" aria-pressed={editingEnd} disabled={!start} onClick={() => edit(true)}>
          {dateLabel(end, { fallback: 'Pick end' })}
        </button>
      </label>
    </div>
    <DayGrid key={editingEnd ? 'end' : end || 'start'} label={label} day={end || start} autoFocus={picked}
      min={editingEnd ? start : ''} max={editingEnd ? lastEnd : ''}
      isPicked={day => day === start || day === end} isBetween={day => day > start && day < end} onPick={choose} />
    {start && <button type="button" className="production-link-button" onClick={() => { onChange('', ''); edit(false) }}>Clear dates</button>}
  </div>
}
