import {calendarWindow,shootWindow,windowLabel} from '../../production/calendarWindow'
import dayGridPlugin from '@fullcalendar/daygrid'
import timeGridPlugin from '@fullcalendar/timegrid'
import interactionPlugin from '@fullcalendar/interaction'
import { useState, type ReactNode } from 'react'
import {softHoldsFor} from '../../production/readiness'
import {getCached,setCached} from '../../api/cache'
import { productionIsOnSite, statusLabels, type ProductionBrief } from '../../types/production'
import { localToday } from '../../format'
import BriefPanel from './BriefPanel'
import QuickHold, { type HoldDraft, type SaveHold } from './QuickHold'
import { usePickedDay } from '../../components/workspace/usePickedDay'
import { WorkspaceCalendar } from '../../components/workspace/WorkspaceCalendar'
import { Button } from '../../components/workspace/WorkspaceUI'
import { revealPanel } from '../../components/workspace/revealPanel'

type Kind = 'shoot' | 'tentative' | 'milestone'
type Entry = { allDay?:boolean; id: string; brief: ProductionBrief; kind: Kind; title: string; badge: string; when: string; start: string; end?: string }
const milestoneFields = [['conceptReview','Concept review'],['locationConfirmed','Location confirmed'],['paperworkDue','Signed paperwork due'],['assetsDue','Brand assets due'],['deliveryDate','Delivery'],['preProduction','Pre-production'],['roughCut','Rough cut'],['internalReview','Internal review'],['firstRevisions','Revisions'],['clientReview','Client review'],['secondRevisions','Client revisions'],['finalApproval','Final approval']] as const
const views = [{ value: 'dayGridMonth', label: 'Month' }, { value: 'timeGridWeek', label: 'Week' }]
const kindLabel: Record<Kind, string> = { shoot: 'Confirmed shoot', tentative: 'Soft hold (unconfirmed)', milestone: 'Milestone' }
// Brief dates are calendar days stored in UTC; format them without shifting into the viewer's zone.
const day = (value: string | number, options: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }) => new Date(value).toLocaleDateString(undefined, { ...options, ...(new Date(value).getUTCFullYear() !== new Date().getUTCFullYear() ? { year: 'numeric' } : {}), timeZone: 'UTC' })
const short = (value: string | number) => day(value, { month: 'short', day: 'numeric' })
const milestoneDate = (brief: ProductionBrief, key: string) => key === 'deliveryDate' ? brief.data.deliveryDate : brief.data.fields[key]

/** A brief's dated work: its confirmed or tentative shoot and each milestone with a date. */
function entries(brief: ProductionBrief, tentative: boolean, milestones: boolean): Entry[] {
  if (['denied','withdrawn'].includes(brief.status) || brief.status === 'draft' && !brief.softHolds?.length) return []
  const name = brief.data.projectName || 'Untitled brief', items: Entry[] = []
  if (brief.shootStartsAt) {
    const window=shootWindow(brief)
    items.push({id:`${brief.id}:shoot`,brief,kind:'shoot',title:name,badge:kindLabel.shoot,
      when:windowLabel(window),...calendarWindow(window)})
  } else if(tentative) {
    for(const hold of softHoldsFor(brief))items.push({id:`${brief.id}:${hold.id}`,brief,kind:'tentative',
      title:`${name} (unconfirmed)`,badge:'Unconfirmed soft hold',when:windowLabel(hold),...calendarWindow(hold)})
  }
  if (milestones) for (const [key,label] of milestoneFields) { const date = milestoneDate(brief, key); if (date) items.push({ id: `${brief.id}:${key}`, brief, kind: 'milestone', title: `${name} (${label})`, badge: `${label} milestone`, when: day(date), start: date }) }
  return items
}
const shortRange = (start: string | number, lastDay: string | number) => short(start) === short(lastDay) ? short(start) : `${short(start)} – ${short(lastDay)}`
function shootSummary(brief: ProductionBrief) {
  if (brief.shootStartsAt) return `${shootWindow(brief).allDay?shortRange(brief.shootStartsAt, Date.parse(brief.shootEndsAt!) - 1):windowLabel(shootWindow(brief))} (Confirmed)`
  const holds = softHoldsFor(brief)
  if (holds.length === 1) return `${holds[0].allDay?shortRange(holds[0].startsAt, Date.parse(holds[0].endsAt) - 1):windowLabel(holds[0])} (Tentative)`
  if (holds.length > 1) return `${holds.length} unconfirmed soft holds`
  return productionIsOnSite(brief.data) && brief.data.fields.shootEstimate ? `Estimate: ${brief.data.fields.shootEstimate}` : 'Not scheduled'
}

type QuickAdd = { draft: HoldDraft | null; busy: boolean; onDraft: (draft: HoldDraft | null) => void; onSave: SaveHold }
const wallTime = (date: Date) => `${localToday(date)}T${date.toTimeString().slice(0, 5)}`
/** Screen position of a range of day cells, so quick add can open beside them. */
function besideDays(first: string, last: string) {
  const cell = (key: string) => document.querySelector(`.ws-calendar td[data-date="${key}"]`)?.getBoundingClientRect()
  const start = cell(first), end = cell(last)
  return start && end && { left: start.left, right: end.right, top: end.top }
}

export default function ProductionCalendar({ briefs, onOpen, viewKey = 'default', filter, showSoftHoldsByDefault=false, quickAdd }: { quickAdd?: QuickAdd; briefs: ProductionBrief[]; onOpen: (id: string) => void; viewKey?: string; filter?: ReactNode;showSoftHoldsByDefault?:boolean }) {
  const [initial] = useState(()=>getCached<{date:string;view:string}>(`production-calendar-view:${viewKey}`,86_400_000))
  const [confirmed,setConfirmed]=useState(true), [tentative,setTentative] = useState(showSoftHoldsByDefault), [milestones,setMilestones] = useState(false), [selected,setSelected] = useState('')
  const pickedDay = usePickedDay()
  const addDays = (first: string, last: string) => quickAdd?.onDraft({ start: first, end: last, allDay: true, at: besideDays(first, last) })
  const addTimes = (start: Date, end: Date) => quickAdd?.onDraft({ start: wallTime(start), end: wallTime(end), allDay: false, at: besideDays(localToday(start), localToday(start)) })
  const all = briefs.flatMap(b => entries(b, tentative, milestones)).filter(e=>e.kind!=='shoot'||confirmed), current = all.find(e => e.id === selected)
  const events = all.map(e => ({ id: e.id, title: e.title, start: e.start, end: e.end, allDay: e.allDay ?? true, classNames: ['ws-event', `ws-event--${e.kind}`, ...(e.id === selected ? ['is-selected'] : [])], extendedProps: { label: `${e.badge}: ${e.title}, ${e.when}` } }))
  const unscheduled = briefs.filter(b => !['draft','denied','withdrawn'].includes(b.status) && !b.shootStartsAt && softHoldsFor(b).length===0 && b.data.productionTypes.some(t=>['Photography','Videography'].includes(t)))
  return <section className="production-calendar">
    {quickAdd && <BriefPanel open={Boolean(quickAdd.draft)} title="Add shoot" at={quickAdd.draft?.at} onClose={() => quickAdd.onDraft(null)}>
      {quickAdd.draft && <QuickHold draft={quickAdd.draft} busy={quickAdd.busy} onSave={quickAdd.onSave} onSaved={() => { setTentative(true); quickAdd.onDraft(null) }} />}
    </BriefPanel>}
    <div className="ws-calendar-filters">
      <div className="ws-calendar-filters-group">{filter}
        <div className="ws-calendar-toggles" role="group" aria-label="Show on calendar">
          <label className="ws-check-chip"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Confirmed shoots</label>
          <label className="ws-check-chip"><input type="checkbox" checked={tentative} onChange={e=>setTentative(e.target.checked)} />Soft holds (unconfirmed)</label>
          <label className="ws-check-chip"><input type="checkbox" checked={milestones} onChange={e=>setMilestones(e.target.checked)} />Milestones</label>
        </div>
      </div>
      <ul className="ws-calendar-legend" aria-label="Legend">{(['shoot','tentative','milestone'] as Kind[]).map(k => <li key={k}><span className={`ws-swatch ws-swatch--${k}`} aria-hidden="true" />{kindLabel[k]}</li>)}</ul>
    </div>
    <div className="ws-calendar-layout">
      <WorkspaceCalendar label="Production schedule" viewChoices={views} dateClick={arg => { pickedDay.dateClick(arg); if (arg.allDay) addDays(arg.dateStr, arg.dateStr); else addTimes(arg.date, new Date(arg.date.getTime() + 3600000)) }}
        selectable={Boolean(quickAdd)} selectMinDistance={5} select={arg => { if (arg.allDay) addDays(localToday(arg.start), localToday(new Date(arg.end.getTime() - 1))); else addTimes(arg.start, arg.end) }} dayCellClassNames={pickedDay.dayCellClassNames} plugins={[dayGridPlugin,timeGridPlugin,interactionPlugin]} initialView={initial?.view??'dayGridMonth'} initialDate={initial?.date} datesSet={arg=>setCached(`production-calendar-view:${viewKey}`,{date:arg.view.currentStart.toISOString(),view:arg.view.type})} timeZone="local" events={events} eventClick={e=>{setSelected(e.event.id);revealPanel('.ws-calendar-aside [aria-label="Selected production event"] h2')}} dayMaxEvents={3} moreLinkText={count => `+${count}`} />
      <aside className="ws-calendar-aside" aria-label="Event details">
        {current ? <SelectedEvent entry={current} onOpen={onOpen} /> : <section className="ws-calendar-card" aria-label="Selected production event"><h2 className="ws-calendar-card-title">Event details</h2><p>Select a shoot or milestone on the calendar to see its brief.</p></section>}
        {unscheduled.length > 0 && <section className="ws-calendar-card" aria-label="Awaiting shoot dates">
          <div><h2 className="ws-calendar-card-title">Awaiting shoot dates</h2></div>
          <ul className="ws-calendar-rows">{unscheduled.map(b=><li key={b.id}><button type="button" onClick={()=>onOpen(b.id)}><strong>{b.data.projectName || 'Untitled brief'}</strong><span>{b.data.fields.shootEstimate ? `Est. ${b.data.fields.shootEstimate}` : 'No estimate'}</span></button></li>)}</ul>
        </section>}
      </aside>
    </div>
  </section>
}

function SelectedEvent({ entry, onOpen }: { entry: Entry; onOpen: (id: string) => void }) {
  const { brief } = entry, crew = brief.crew?.length ?? 0
  const dated = milestoneFields.flatMap(([key,label]) => { const date = milestoneDate(brief, key); return date ? [{ key, label, date }] : [] }).sort((a,b) => a.date.localeCompare(b.date))
  return <section className="ws-calendar-card" aria-label="Selected production event">
    <header><span className={`ws-calendar-badge ws-event--${entry.kind}`}>{entry.badge}</span><h2>{brief.data.projectName || 'Untitled brief'}</h2><p>{[brief.data.client, statusLabels[brief.status]].filter(Boolean).join(', ')}</p></header>
    <dl className="ws-calendar-facts"><dt>This event</dt><dd className="is-strong">{entry.when}</dd><dt>Shoot</dt><dd>{shootSummary(brief)}</dd><dt>Crew</dt><dd>{crew ? `${crew} crew assigned` : 'Awaiting crew'}</dd></dl>
    {dated.length > 0 && <div><h3>Milestones</h3><ul className="ws-calendar-list">{dated.map(m => <li key={m.key}><span className="ws-milestone-label">{m.label}</span><span>{short(m.date)}</span></li>)}</ul></div>}
    <Button variant="primary" onClick={() => onOpen(brief.id)}>Open production brief</Button>
  </section>
}
