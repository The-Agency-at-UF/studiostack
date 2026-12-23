'use client'
import { Button, Notice } from '../../components/workspace/WorkspaceUI'
import {useLabelInput} from './useLabelInput'
import {sameEquipmentCode} from './equipmentCode'
import {useCallback,useEffect,useRef,useState} from 'react'
import {allPages,equipmentError,type DatabaseApi} from './live'
import type {EquipmentRecord,EquipmentReservation} from '../../types/equipment'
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
/** Finds the reservation a scanned or typed label belongs to. */
export default function ScanHandoff({ready=true,api,organizationId,items,admin,onAdd,onFound}:{ready?:boolean;api:DatabaseApi;organizationId:string;items:EquipmentRecord[];admin:boolean;onAdd:(code:string)=>void;onFound:(reservation:EquipmentReservation,scanned:Record<string,string>)=>void}){
  const [camera,setCamera]=useState(false),[code,setCode]=useState(''),[unknown,setUnknown]=useState(''),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [pending,setPending]=useState('')
  const found=useRef(onFound)
  found.current=onFound
  // Choosing a reservation from the list ends a lookup that is still loading.
  const mounted=useRef(true)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  const lookUp=useCallback((value:string)=>{
    const trimmed=value.trim();if(!trimmed)return false
    if(!ready){setPending(trimmed);setCamera(false);return true}
    const item=items.find(i=>sameEquipmentCode(i.equipmentCode,trimmed));setCamera(false);setCode(item?trimmed:'');setUnknown(item?'':trimmed);setReason('');setError('')
    if(!item)return true
    setBusy(true)
    allPages(after=>api.reservations(organizationId,{limit:100,after,open:true})).then(rows=>{
      if(!mounted.current)return
      const handoff=handoffFor(item,rows,Date.now())
      setCode('')
      if(handoff.kind==='none')setReason(handoff.reason)
      else found.current(handoff.reservation,{[item.id]:trimmed.toUpperCase()})
    }).catch(e=>{if(mounted.current)setError(equipmentError(e,'load'))}).finally(()=>{if(mounted.current)setBusy(false)})
    return true
  },[ready,items,api,organizationId])
  const input=useLabelInput(!busy&&!pending&&!camera,lookUp)
  useEffect(()=>{
    if(ready&&pending){setPending('');lookUp(pending)}
  },[ready,pending,lookUp])
  return <div className="handoff-lookup">
    <div className="handoff-scan"><label>Equipment code<input aria-describedby={unknown||reason?'equipment-scan-result':undefined} {...input.props} value={code} readOnly={busy||Boolean(pending)} autoComplete="off" autoCapitalize="characters" spellCheck={false} enterKeyHint="search" maxLength={128} onChange={e=>setCode(e.target.value)}/></label>
      <Button disabled={busy||Boolean(pending)} onClick={()=>lookUp(code)}>{error?'Retry lookup':'Look up'}</Button>{!camera&&<Button onClick={()=>setCamera(true)}>Use camera</Button>}</div>
    {/* Always one line: a hint that appeared on blur would move the button being clicked. */}
    <small>{input.paused?'Scanner paused until you select this field.':'Ready for a USB or Bluetooth scanner.'}</small>
    {camera&&<EquipmentQrScanner onCancel={()=>setCamera(false)} onCode={lookUp}/>}
    {busy&&<p role="status">Finding the reservation…</p>}
    {pending&&<p role="status">Waiting for inventory to check {pending}…</p>}
    {error&&<Notice compact kind="error">{error}</Notice>}
    {unknown&&<Notice compact kind="error" id="equipment-scan-result" action={admin&&<Button onClick={()=>onAdd(unknown)}>Add {unknown} as new equipment</Button>}>No equipment uses the code {unknown}. Scan or enter another code.</Notice>}
    {reason&&<Notice compact kind="warning" role="alert" id="equipment-scan-result">{reason}</Notice>}
  </div>
}
