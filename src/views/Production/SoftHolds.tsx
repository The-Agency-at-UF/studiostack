import { Notice } from '../../components/workspace/WorkspaceUI'
import {useLocalTime} from './LocalTimeField'
import {windowLabel,shootWindow} from '../../production/calendarWindow'
import { useState } from 'react'
import type { BriefCommand, ProductionBrief, SoftHold } from '../../types/production'
import { softHoldsFor } from '../../production/readiness'
export default function SoftHolds({brief,canPropose,disabled,onAction,embedded=false}:{embedded?:boolean;brief:ProductionBrief;canPropose:boolean;disabled:boolean;onAction:(command:Omit<BriefCommand,'version'|'requestId'>)=>unknown}) {
  const startTime=useLocalTime('Soft hold starts',disabled),endTime=useLocalTime('Soft hold ends',disabled)
  const start=startTime.instant,end=endTime.instant
  const [holds,setHolds]=useState(()=>softHoldsFor(brief).map(h=>({...h,id:h.id==='projected'?crypto.randomUUID():h.id})))
  const [error,setError]=useState('')
  const add=()=>{if(!start||!end||Date.parse(end)<=Date.parse(start)){setError('Choose a start and a later end.');return}setHolds(v=>[...v,{id:crypto.randomUUID(),startsAt:start,endsAt:end}]);startTime.clear();endTime.clear();setError('')}
  const save=()=>{if(start||end){setError('Add the soft hold you entered, or clear its times, before saving.');return}if(holds.some(h=>Date.parse(h.endsAt)<=Date.parse(h.startsAt))){setError('Each soft hold must end after it starts.');return}setError('');onAction({action:'propose_dates',softHolds:holds})}
  const confirmed=(h:SoftHold)=>Boolean(brief.shootStartsAt)&&Date.parse(h.startsAt)===Date.parse(brief.shootStartsAt!)&&Date.parse(h.endsAt)===Date.parse(brief.shootEndsAt??'')
  return <section className={embedded?'production-step-dates':'production-settings'}><h3>Proposed dates / soft holds</h3><p>Client Services proposes options. Production leadership confirms the final date. Soft holds do not reserve equipment or crew.</p>
    {softHoldsFor(brief).length===0&&!canPropose&&<p>No dates proposed.</p>}
    <ul>{(canPropose?holds:softHoldsFor(brief)).map((h:SoftHold)=><li key={h.id}>{windowLabel(h)} {confirmed(h)?'(Confirmed)':'(Unconfirmed)'} {canPropose&&<button type="button" disabled={disabled} onClick={()=>setHolds(v=>v.filter(item=>item.id!==h.id))} aria-label={`Remove soft hold ${windowLabel(h)}`}>Remove</button>}</li>)}</ul>
    {canPropose&&<><div className="production-fields">{startTime.field}{endTime.field}</div><p className="production-muted">Times use your device’s timezone. Add up to 10 options, then save proposals.</p>{error&&<Notice compact kind="error">{error}</Notice>}<div className="production-row-actions"><button type="button" disabled={disabled||holds.length>=10} onClick={add}>+ Add soft hold</button><button type="button" disabled={disabled} onClick={save}>Save date proposals</button></div></>}
    {brief.shootStartsAt&&<p className="production-confirmed">Confirmed: {windowLabel(shootWindow(brief))}</p>}
  </section>
}
