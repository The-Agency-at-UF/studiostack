import { useState, type FormEvent } from 'react'
import { Button, Field, Notice } from '../../components/workspace/WorkspaceUI'
import type { SoftHold } from '../../types/production'
import { useLocalTime } from './LocalTimeField'

/** Where quick add starts: calendar days when all day, otherwise local "YYYY-MM-DDTHH:mm" times. `end` is included. */
export type HoldDraft = { start: string; end: string; allDay: boolean; at?: { left: number; right: number; top: number } }
export type SaveHold = (name: string, hold: Omit<SoftHold, 'id'>) => Promise<boolean>

/** Names a shoot and holds its dates; the rest of the brief is finished later. */
export default function QuickHold({ draft, busy, onSave, onSaved }: { draft: HoldDraft; busy: boolean; onSave: SaveHold; onSaved: () => void }) {
  const [name, setName] = useState(''), [allDay, setAllDay] = useState(draft.allDay), [error, setError] = useState('')
  const [first, setFirst] = useState(draft.start.slice(0, 10)), [last, setLast] = useState(draft.end.slice(0, 10))
  const starts = useLocalTime('Starts', busy, draft.allDay ? '' : draft.start), ends = useLocalTime('Ends', busy, draft.allDay ? '' : draft.end)
  const toggle = (next: boolean) => { setAllDay(next); if (!next && !starts.instant && !ends.instant) { starts.set(`${first}T09:00`); ends.set(`${last}T17:00`) } }
  const save = async (event: FormEvent) => {
    event.preventDefault()
    const startsAt = allDay ? first && `${first}T00:00:00.000Z` : starts.instant
    const endsAt = allDay ? last && new Date(Date.parse(last) + 86400000).toISOString() : ends.instant
    const length = Date.parse(endsAt) - Date.parse(startsAt)
    if (!name.trim()) return setError('Add a project name.')
    if (!startsAt || !endsAt) return setError('Choose a start and an end.')
    if (length <= 0) return setError('The shoot must end after it starts.')
    if (length > 31 * 86400000) return setError('A hold can last up to 31 days.')
    setError('')
    if (await onSave(name.trim(), { startsAt, endsAt, allDay })) onSaved()
    else setError('This hold wasn’t saved. Try again.')
  }
  return <form className="quick-hold" noValidate onSubmit={event => void save(event)}>
    {/* React drops the autofocus attribute, which is what showModal() reads to choose the first focus. */}
    <Field label="Project name"><input ref={element => element?.setAttribute('autofocus', '')} aria-required maxLength={160} value={name} disabled={busy} onChange={e => setName(e.target.value)} /></Field>
    <label className="quick-hold-check"><input type="checkbox" checked={allDay} disabled={busy} onChange={e => toggle(e.target.checked)} />All day</label>
    {allDay ? <div className="quick-hold-days">
      <Field label="First day"><input type="date" value={first} disabled={busy} onChange={e => { setFirst(e.target.value); if (last < e.target.value) setLast(e.target.value) }} /></Field>
      <Field label="Last day"><input type="date" value={last} min={first} disabled={busy} onChange={e => setLast(e.target.value)} /></Field>
    </div> : <>{starts.field}{ends.field}</>}
    {error && <Notice compact kind="error" role="alert">{error}</Notice>}
    <p>Saves a draft brief with an unconfirmed soft hold. Only you and administrators can see it until you submit the brief.</p>
    <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Save hold'}</Button>
  </form>
}
