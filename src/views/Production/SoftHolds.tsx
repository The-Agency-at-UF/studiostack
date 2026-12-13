import { useState } from 'react'
import { dateTimeLabel } from '../../format'
import type { BriefCommand, ProductionBrief, SoftHold } from '../../types/production'
import { softHoldsFor } from '../../production/readiness'
/** A projected window is date-only (stored at UTC midnight). Read it as local calendar days so it never shifts a day earlier west of UTC. */
const localDay=(day:string)=>new Date(`${day}T00:00:00`).toISOString()
export function localHolds(holds:SoftHold[]):SoftHold[]{return holds.map(h=>h.id==='projected'?{...h,startsAt:localDay(h.startsAt.slice(0,10)),endsAt:localDay(h.endsAt.slice(0,10))}:h)}
export default function SoftHolds({brief,canPropose,disabled,onAction,embedded=false}:{embedded?:boolean;brief:ProductionBrief;canPropose:boolean;disabled:boolean;onAction:(command:Omit<BriefCommand,'version'|'requestId'>)=>unknown}) {
  const [holds,setHolds]=useState(()=>localHolds(softHoldsFor(brief)).map(h=>({...h,id:h.id==='projected'?crypto.randomUUID():h.id})))
  const [start,setStart]=useState(''),[end,setEnd]=useState(''),[error,setError]=useState('')
  const add=()=>{if(!start||!end||Date.parse(end)<=Date.parse(start)){setError('Choose a start and a later end.');return}setHolds(v=>[...v,{id:crypto.randomUUID(),startsAt:new Date(start).toISOString(),endsAt:new Date(end).toISOString()}]);setStart('');setEnd('');setError('')}
  const save=()=>{if(start||end){setError('Add the soft hold you entered, or clear its times, before saving.');return}if(holds.some(h=>Date.parse(h.endsAt)<=Date.parse(h.startsAt))){setError('Each soft hold must end after it starts.');return}setError('');onAction({action:'propose_dates',softHolds:holds})}
  const confirmed=(h:SoftHold)=>Boolean(brief.shootStartsAt)&&Date.parse(h.startsAt)===Date.parse(brief.shootStartsAt!)&&Date.parse(h.endsAt)===Date.parse(brief.shootEndsAt??'')
  return <section className={embedded?'production-step-dates':'production-settings'}><h3>Proposed dates / soft holds</h3><p>Client Services proposes options. Production leadership confirms the final date. Soft holds do not reserve equipment or crew.</p>
    {softHoldsFor(brief).length===0&&!canPropose&&<p>No dates proposed.</p>}
    <ul>{(canPropose?holds:localHolds(softHoldsFor(brief))).map((h:SoftHold)=><li key={h.id}>{dateTimeLabel(h.startsAt)} – {dateTimeLabel(h.endsAt)} {confirmed(h)?'(Confirmed)':'(Unconfirmed)'} {canPropose&&<button type="button" disabled={disabled} onClick={()=>setHolds(v=>v.filter(item=>item.id!==h.id))} aria-label={`Remove soft hold ${dateTimeLabel(h.startsAt)}`}>Remove</button>}</li>)}</ul>
    {canPropose&&<><div className="production-fields"><label>Soft hold starts<input type="datetime-local" value={start} disabled={disabled} onChange={e=>setStart(e.target.value)}/></label><label>Soft hold ends<input type="datetime-local" min={start} value={end} disabled={disabled} onChange={e=>setEnd(e.target.value)}/></label></div><p className="production-muted">Times use your device’s timezone. Add up to 10 options, then save proposals.</p>{error&&<p role="alert">{error}</p>}<div className="production-row-actions"><button type="button" disabled={disabled||holds.length>=10} onClick={add}>+ Add soft hold</button><button type="button" disabled={disabled} onClick={save}>Save date proposals</button></div></>}
    {brief.shootStartsAt&&<p className="production-confirmed">Confirmed: {dateTimeLabel(brief.shootStartsAt)} – {dateTimeLabel(brief.shootEndsAt!)}</p>}
  </section>
}
