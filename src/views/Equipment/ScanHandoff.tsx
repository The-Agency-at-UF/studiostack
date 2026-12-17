'use client'
import { Notice } from '../../components/workspace/WorkspaceUI'
import {returnMessage,type Receipt} from './handoffResult'
import {useLabelInput} from './useLabelInput'
import {sameEquipmentCode} from './equipmentCode'
import {useCallback,useEffect,useRef,useState} from 'react'
import {useToast} from '../../components/workspace/Toast'
import {allPages,equipmentError,type DatabaseApi} from './live'
import type {EquipmentRecord,EquipmentReservation} from '../../types/equipment'
import {ConditionForm} from './Fulfillment'
import type {CheckInArea} from '../../types/campus'
import {reservationLabel} from './Reservations'
import {dateTimeLabel} from '../../format'
import EquipmentQrScanner from '../../components/EquipmentQrScanner'
type ScannedHandoff={kind:'checkout'|'return';reservation:EquipmentReservation}|{kind:'none';reason:string}
/** Picks the reservation a scanned item belongs to: its open checkout when it is out, otherwise the earliest pickup that is open now. */
export function handoffFor(item:EquipmentRecord,reservations:EquipmentReservation[],now:number):ScannedHandoff{
  const relevant=reservations.filter(r=>r.status==='confirmed'&&r.equipmentIds.includes(item.id))
  const mine=relevant.filter(r=>!r.readOnly)
  if(relevant.length&&!mine.length)return {kind:'none',reason:'View only. Ask the borrower or an organization administrator to complete this handoff.'}
  if(item.checkedOut){const reservation=mine.find(r=>r.fulfillmentStatus==='checked_out');return reservation?{kind:'return',reservation}:{kind:'none',reason:`${item.name} is checked out on a reservation you cannot return. Ask a Production Lead or organization admin to return it.`}}
  if(item.status!=='available')return {kind:'none',reason:`${item.name} is ${item.status==='maintenance'?'in maintenance':'archived'} and cannot be checked out.`}
  const upcoming=mine.filter(r=>r.fulfillmentStatus==='reserved'&&Date.parse(r.endsAt)>now).sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt)),ready=upcoming.find(r=>Date.parse(r.startsAt)<=now+15*60000)
  if(ready)return {kind:'checkout',reservation:ready}
  const missed=mine.filter(r=>r.fulfillmentStatus==='reserved'&&Date.parse(r.endsAt)<=now).sort((a,b)=>Date.parse(b.endsAt)-Date.parse(a.endsAt))[0]
  return {kind:'none',reason:upcoming[0]?`Pickup for ${upcoming[0].name} opens 15 minutes before ${dateTimeLabel(upcoming[0].startsAt)}.`:missed?`${missed.name} ended ${dateTimeLabel(missed.endsAt)} without a pickup. Book ${item.name} again to check it out.`:`No reservation includes ${item.name}. Book it before checking it out.`}
}
type Scan={label:string;item:EquipmentRecord;handoff:ScannedHandoff}|{unknown:string}
/** `checkInArea`: the organization's area for handoffs, or null when they can happen anywhere. */
export default function ScanHandoff({subject,reservations,ready=true,operator,api,organizationId,checkInArea,items,admin,onAdd,onSaved,onClose}:{subject?:string;reservations?:EquipmentReservation[];ready?:boolean;operator?:string;api:DatabaseApi;organizationId:string;checkInArea:CheckInArea|null;items:EquipmentRecord[];admin:boolean;onAdd:(code:string)=>void;onSaved:(row:EquipmentReservation,receipt:Receipt)=>Promise<void>;onClose:()=>void}){
  const [submitting,setSubmitting]=useState(false),[camera,setCamera]=useState(false),[code,setCode]=useState(''),[scan,setScan]=useState<Scan|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),toast=useToast()
  const [pending,setPending]=useState('')
  const opener=useRef(typeof document==='undefined'?null:document.activeElement)
  const lookUp=useCallback((value:string)=>{
    const trimmed=value.trim();if(!trimmed)return false
    if(!ready){setPending(trimmed);setCamera(false);return true}
    const item=items.find(i=>sameEquipmentCode(i.equipmentCode,trimmed));setCamera(false);setCode(item?trimmed:'');setScan(null);setError('');
    if(!item){setScan({unknown:trimmed});return true}
    setBusy(true)
    allPages(after=>api.reservations(organizationId,{limit:100,after,open:true})).then(rows=>setScan({label:trimmed.toUpperCase(),item,handoff:handoffFor(item,rows,Date.now())})).catch(e=>setError(equipmentError(e,'load'))).finally(()=>setBusy(false))
    return true
  },[ready,items,api,organizationId])
  const input=useLabelInput((!scan||'unknown' in scan)&&!busy&&!pending,lookUp)
  useEffect(()=>{
    if(ready&&pending){setPending('');lookUp(pending)}
  },[ready,pending,lookUp])
  // Refresh the selected reservation only. Never silently switch borrower or intent.
  const selected=scan&&'item' in scan&&scan.handoff.kind!=='none'?scan.handoff.reservation:null
  useEffect(()=>{
    if(!selected||!ready)return
    let active=true
    const reconcile=(row?:EquipmentReservation)=>{
      if(!active||row&&row.version<selected.version)return
      setScan(previous=>{
        if(!previous||!('item' in previous)||previous.handoff.kind==='none'||previous.handoff.reservation!==selected)return previous
        if(!row||row.readOnly||row.status!=='confirmed'||row.fulfillmentStatus!==selected.fulfillmentStatus||!row.equipmentIds.includes(previous.item.id))
          return {...previous,handoff:{kind:'none',reason:'Reservation changed. Scan again to confirm the current handoff.'}}
        return row.version===selected.version?previous:{...previous,handoff:{...previous.handoff,reservation:row}}
      })
    }
    if(reservations)reconcile(reservations.find(row=>row.id===selected.id))
    else if(api.reservation)void api.reservation(organizationId,selected.id).then(reconcile).catch(e=>{if(active)setError(equipmentError(e,'load'))})
    return ()=>{active=false}
  },[selected,ready,items,reservations,api,organizationId])
  function again(){setCode('');setScan(null);setError('');setCamera(false)}
  // A scan result takes focus so it is read out; closing returns focus to whatever opened the scanner.
  const result=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{if(scan&&'item' in scan){if(scan.handoff.kind==='none')result.current?.focus()}else input.ref.current?.focus()},[scan,input.ref,busy,pending])
  useEffect(()=>{const element=opener.current;return()=>{if(element instanceof HTMLElement&&element.isConnected)element.focus()}},[])
  async function saved(row:EquipmentReservation,receipt:Receipt){
    const name=scan&&'item' in scan?scan.item.name:'Equipment'
    toast.success(receipt.returning?returnMessage(row,receipt,name):`${name} checked out on ${row.name}.`);setScan(null);setCode('');setSubmitting(false)
    await onSaved(row,receipt)
  }
  return <section className="equipment-scan" aria-label="Scan equipment"><div className="equipment-scan-header"><div><h2>Scan equipment</h2></div><button type="button" className="equipment-scan-close" disabled={submitting} onClick={onClose}>Close scanner</button></div>
    {error&&<Notice compact kind="error">{error}</Notice>}{busy&&<p role="status">Finding the reservation…</p>}
    {pending&&<p role="status">Waiting for inventory to check {pending}…</p>}
    {(!scan||"unknown" in scan)&&!busy&&!pending&&<>{camera?<EquipmentQrScanner onCancel={()=>setCamera(false)} onCode={lookUp}/>:<button type="button" onClick={()=>setCamera(true)}>Use camera</button>}
      <form className="equipment-scan-manual" onSubmit={e=>{e.preventDefault();lookUp(code)}}><label>Or enter equipment code<input aria-describedby={scan?'equipment-scan-unknown':undefined} {...input.props} value={code} autoComplete="off" autoCapitalize="characters" spellCheck={false} enterKeyHint="search" maxLength={128} onChange={e=>setCode(e.target.value)}/></label><button>{error?'Retry lookup':'Look up equipment'}</button>{input.paused&&<small>Scanner paused. Focus the code field to resume.</small>}</form></>}
    {scan&&'unknown' in scan&&<div><h3>Code not found</h3><Notice compact kind="error" id="equipment-scan-unknown">No equipment uses the code {scan.unknown}. Scan or enter another code.</Notice>{admin&&<button type="button" className="ws-button-primary" onClick={()=>onAdd(scan.unknown)}>Add {scan.unknown} as new equipment</button>}</div>}
    {scan&&'item' in scan&&<div><h3 aria-live="polite" ref={result} tabIndex={-1}>{scan.handoff.kind==='return'?'Return':scan.handoff.kind==='checkout'?'Check out':''} {scan.item.name}</h3><small>{scan.item.equipmentCode}</small>
      {scan.handoff.kind==='none'?<Notice compact kind="warning" role="alert">{scan.handoff.reason}</Notice>:<><p>{scan.handoff.reservation.name}, {reservationLabel(scan.handoff.reservation)}</p>{scan.handoff.reservation.equipmentIds.length>1&&<p className="administration-hint">This reservation has {scan.handoff.reservation.equipmentIds.length} items. Record the condition of each one.</p>}
        <ConditionForm admin={admin} subject={subject} operator={operator} key={scan.handoff.reservation.id+':'+scan.handoff.kind} api={api} organizationId={organizationId} checkInArea={checkInArea} reservation={scan.handoff.reservation} items={items.filter(i=>scan.handoff.kind!=='none'&&scan.handoff.reservation.equipmentIds.includes(i.id))} initialScanned={{[scan.item.id]:scan.label}} onSaved={saved} onBusyChange={setSubmitting}/></>}
      <button type="button" disabled={submitting} onClick={again}>Scan another item</button></div>}
  </section>
}
