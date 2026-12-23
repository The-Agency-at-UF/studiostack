'use client'
import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { dateLabel } from '../../format'
import { Button, Field, Select } from './WorkspaceUI'

const DayGrid = lazy(() => import('./DayGrid'))

// shortcut: quarter-hour choices only, add a typed time if someone needs 10:05.
const quarterHours = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String(i % 4 * 15).padStart(2, '0')}`)
// A fixed January day, so a wall time skipped by daylight saving still reads as the person chose it.
const timeLabel = (time: string) => new Date(`2026-01-15T${time}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

type Props = {
  label: ReactNode
  /** Local "YYYY-MM-DD", or "YYYY-MM-DDTHH:mm" with `withTime`. Empty when nothing is chosen. */
  value: string
  onChange: (value: string) => void
  withTime?: boolean
  min?: string
  disabled?: boolean
  /** Required fields can be changed but not cleared. */
  required?: boolean
  className?: string
  'aria-required'?: boolean
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}

/** A date (or date and time) field that opens the workspace calendar instead of the browser's own picker. */
export function DateField({ label, value, onChange, withTime = false, min = '', disabled = false, required = false, className = '', ...aria }: Props) {
  const id = useId(), [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null)
  const [day = '', time = ''] = value.split('T'), shown = open && !disabled
  const close = () => { setOpen(false); trigger.current?.focus() }

  useLayoutEffect(() => {
    const box = panel.current, button = trigger.current
    if (!shown || !box || !button) return
    // The top layer keeps the calendar above dialogs and unclipped by cards. React 18 has no popover prop.
    box.setAttribute('popover', 'manual')
    box.showPopover?.()
    const place = () => {
      const at = button.getBoundingClientRect(), gap = 4, edge = 8
      const below = at.bottom + gap, above = at.top - gap - box.offsetHeight
      const top = below + box.offsetHeight <= window.innerHeight - edge ? below : above >= edge ? above : window.innerHeight - edge - box.offsetHeight
      box.style.top = `${Math.max(edge, top)}px`
      box.style.left = `${Math.max(edge, Math.min(at.left, window.innerWidth - edge - box.offsetWidth))}px`
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [shown])
  useEffect(() => {
    if (!shown) return
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [shown])

  return <div ref={root} className={`ws-combo ws-date ${className}`}
    onBlur={e => { if (e.relatedTarget && !root.current?.contains(e.relatedTarget)) setOpen(false) }}
    onKeyDown={e => { if (shown && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }}>
    <label><span id={`${id}-label`}>{label}</span>
      <button ref={trigger} type="button" role="combobox" className="ws-combo-trigger" aria-haspopup="dialog" aria-expanded={shown} aria-controls={shown ? `${id}-panel` : undefined}
        aria-labelledby={`${id}-label ${id}-value`} aria-required={required || undefined} {...aria} disabled={disabled} onClick={() => setOpen(!open)}>
        <span id={`${id}-value`} className="ws-combo-value">{day ? `${dateLabel(day)}${withTime ? `, ${timeLabel(time)}` : ''}` : withTime ? 'Choose a date and time' : 'Choose a date'}</span>
      </button>
    </label>
    {shown && <div ref={panel} id={`${id}-panel`} className="ws-date-panel" role="dialog" aria-labelledby={`${id}-label`}>
      <Suspense fallback={<p className="ws-date-loading" role="status">Loading calendar…</p>}>
        <DayGrid label="Choose a day" day={day} min={min.slice(0, 10)} autoFocus isPicked={d => d === day}
          onPick={d => { onChange(withTime ? `${d}T${time || '09:00'}` : d); if (!withTime) close() }} />
      </Suspense>
      {(withTime || (value && !required)) && <div className="ws-date-foot">
        {withTime && <Field label="Time"><Select value={time} disabled={!day} onChange={e => onChange(`${day}T${e.target.value}`)}>
          {!time && <option value="">Pick a day first</option>}
          {(!time || quarterHours.includes(time) ? quarterHours : [...quarterHours, time].sort()).map(t => <option key={t} value={t} disabled={t !== time && `${day}T${t}` < min}>{timeLabel(t)}</option>)}
        </Select></Field>}
        {value && !required && <Button onClick={() => { onChange(''); close() }}>Clear</Button>}
        {withTime && <Button variant="primary" onClick={close}>Done</Button>}
      </div>}
    </div>}
  </div>
}
