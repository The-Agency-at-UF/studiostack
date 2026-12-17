'use client'
import {applyReceipt,returnMessage,serviceHold,type Receipt} from './handoffResult'
import {pauseHandoff,pausedHandoff,discardHandoff} from '../../equipment/pausedHandoff'
import {useLabelInput} from './useLabelInput'
import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {sameEquipmentCode} from './equipmentCode'
import type {FormEvent} from 'react'
import Link from 'next/link'
import {allPages,equipmentError,useLiveOrganization,type DatabaseApi} from './live'
import {equipmentConditions,type EquipmentRecord,type EquipmentReservation,type EquipmentEvent,type ItemCondition} from '../../types/equipment'
import {reservationLabel} from './Reservations'
import EquipmentQrScanner from '../../components/EquipmentQrScanner'
import {getCached,setCached,invalidateCache} from '../../api/cache'
import {uploadOrganizationPhoto} from '../../api/privatePhotos'
import {currentLocation,LocationError} from '../../api/location'
import {checkInProximity,checkInProximityMessage,formatDistance,maxAccuracyMeters,type CheckInArea,type DeviceLocation} from '../../types/campus'
import { Select, Skeleton, Notice, Button, FieldError } from '../../components/workspace/WorkspaceUI'
import ScanHandoff from './ScanHandoff'
import {useRouter} from 'next/navigation'
import {useToast} from '../../components/workspace/Toast'
import { dateTimeLabel, statusLabel, titleCase } from '../../format'
type CachedFulfillment = { rows: EquipmentReservation[]; items: EquipmentRecord[] }
export default function LiveFulfillment(){const context=useLiveOrganization();return context?<FulfillmentWorkspace subject={context.subject} operator={context.operator} key={context.organization.id} api={context.api} organizationId={context.organization.id} checkInArea={context.organization.checkInArea??null} admin={context.admin}/>:<main className="administration"><h1>Pickup & return</h1><p>Select an active organization in your account.</p></main>}
/** Which reservations the desk can act on right now, in the order they're needed. */
type HandoffGroup='overdue'|'ready'|'out'|'later'|'closed'
function handoffGroup(r:EquipmentReservation,now:number):HandoffGroup{
  if(r.status!=='confirmed'||r.fulfillmentStatus==='returned')return 'closed'
  if(r.fulfillmentStatus==='checked_out')return Date.parse(r.endsAt)<now?'overdue':'out'
  if(Date.parse(r.endsAt)<=now)return 'closed'
  return Date.parse(r.startsAt)<=now+15*60000?'ready':'later'
}
const groupLabels={overdue:'Overdue returns',ready:'Ready for pickup now',out:'Out now',later:'Later pickups',closed:'Closed reservations'} as const
function FulfillmentWorkspace({subject,operator,api,organizationId,checkInArea,admin=false }:{subject?:string;operator?:string;api:DatabaseApi;organizationId:string;checkInArea:CheckInArea|null;admin?:boolean}){
  const cacheKey = `fulfillment:${organizationId}`
  const cached = getCached<CachedFulfillment>(cacheKey)
  const cachedReservations = getCached<{ bookings: EquipmentReservation[]; items: EquipmentRecord[] }>(`reservations:${organizationId}`)
  const cachedInventory = getCached<EquipmentRecord[]>(`inventory:${organizationId}`)

  const initialRows = cached?.rows ?? cachedReservations?.bookings ?? []
  const initialItems = cached?.items ?? cachedReservations?.items ?? cachedInventory ?? []

  const [rows,setRows]=useState<EquipmentReservation[]>(initialRows),[items,setItems]=useState<EquipmentRecord[]>(initialItems),[selected,setSelected]=useState(''),[loading,setLoading]=useState(!cached && !cachedReservations),[error,setError]=useState(''),toast=useToast(),[history,setHistory]=useState<EquipmentEvent[]>([]),[historyError,setHistoryError]=useState(''),[historyLoading,setHistoryLoading]=useState(false),[showClosed,setShowClosed]=useState(false),[refreshing,setRefreshing]=useState(false)
  // Without a reservation in the address the page opens on the scanner: scan a label to find its reservation.
  const [scanning,setScanning]=useState(()=>typeof window==='undefined'||!new URLSearchParams(window.location.search).get('reservation'))
  const router=useRouter()
  const lifecycle=useMemo(()=>api.equipment(organizationId),[api,organizationId])
  // Closed rows are only fetched while the desk asks to see them.
  const closedShown=useRef(showClosed)
  closedShown.current=showClosed
  const load=useCallback(async()=>{
    const [rows,items]=await Promise.all([
      allPages(after=>api.reservations(organizationId,{limit:100,after,open:!closedShown.current})),
      allPages(after=>api.inventory(organizationId,{limit:100,after}))
    ])
    return {rows,items}
  },[api,organizationId])
  const generation=useRef(0)
  const [verified,setVerified]=useState(false)
  const refresh=useCallback(async(initial=false)=>{
    const request=++generation.current
    setRefreshing(true)
    setVerified(false)
    try{
      const value=await load()
      if(generation.current!==request)return
      setRows(value.rows)
      setItems(value.items)
      setCached(cacheKey,value)
      setError('')
      setVerified(true)
      if(initial){
        const id=new URLSearchParams(window.location.search).get('reservation')
        if(id&&value.rows.some(r=>r.id===id))setSelected(id)
        // A link to a closed reservation still opens it, with its history.
        else if(id)void api.reservation(organizationId,id).then(row=>{if(generation.current!==request)return;setRows(list=>list.some(r=>r.id===row.id)?list:[...list,row]);setSelected(row.id)}).catch(()=>undefined)
      }
    }catch(e){
      if(generation.current===request)setError('Inventory may be out of date. '+equipmentError(e,'load'))
    }finally{
      if(generation.current===request){setRefreshing(false);setLoading(false)}
    }
  },[load,cacheKey,api,organizationId])
  useEffect(()=>{if(showClosed)void refresh()},[showClosed,refresh])
  useEffect(()=>{
    void refresh(true)
    const online=()=>void refresh()
    const requests=generation
    window.addEventListener('online',online)
    return ()=>{requests.current++;window.removeEventListener('online',online)}
  },[refresh])
  const current=rows.find(r=>r.id===selected)
  const [historyAttempt,setHistoryAttempt]=useState(0)
  useEffect(()=>{let active=true;setHistory([]);setHistoryError('');if(!selected){setHistoryLoading(false);return}setHistoryLoading(true);allPages(after=>lifecycle.activity(selected,after)).then(value=>{if(active)setHistory(value)}).catch(()=>{if(active)setHistoryError('Equipment activity couldn’t load.')}).finally(()=>{if(active)setHistoryLoading(false)});return()=>{active=false}},[lifecycle,selected,current?.version,historyAttempt])
  const now=Date.now()
  const byGroup:Record<HandoffGroup,EquipmentReservation[]>={overdue:[],ready:[],out:[],later:[],closed:[]}
  for(const r of rows)byGroup[handoffGroup(r,now)].push(r)
  const grouped=(['overdue','ready','out','later','closed'] as const).map(group=>[group,byGroup[group].sort((a,b)=>group==='closed'?Date.parse(b.startsAt)-Date.parse(a.startsAt):Date.parse(group==='overdue'||group==='out'?a.endsAt:a.startsAt)-Date.parse(group==='overdue'||group==='out'?b.endsAt:b.startsAt))] as const).filter(([group,list])=>list.length&&(group!=='closed'||showClosed||list.some(r=>r.id===selected)))
  const open=rows.length-byGroup.closed.length
  async function saved(row:EquipmentReservation,receipt:Receipt,announce=true){
    invalidateCache(`fulfillment:${organizationId}`)
    invalidateCache(`reservations:${organizationId}`)
    invalidateCache(`inventory:${organizationId}`)
    invalidateCache(`dashboard:${organizationId}`)
    invalidateCache(`calendar:${organizationId}`)
    if (receipt.conditions.some(serviceHold)) invalidateCache(`reports:${organizationId}`)
    setRows(value=>value.map(r=>r.id===row.id?row:r));
    setItems(previous=>applyReceipt(previous,receipt))
    if(announce)toast.success(receipt.returning?returnMessage(row,receipt):'Equipment checked out.')
    await refresh()
  }
  return <main className="administration workspace-surface"><header><div><h1>Pickup & return</h1></div><div className="administration-actions">{!scanning&&<button type="button" className="ws-button-primary" onClick={()=>{setScanning(true);setSelected('')}}>Scan equipment</button>}<button type="button" disabled={loading||refreshing} onClick={()=>void refresh()}>{refreshing?'Refreshing…':'Refresh'}</button></div></header>
    {error&&<Notice kind="error" action={<Button disabled={refreshing} onClick={()=>void refresh()}>{refreshing?'Retrying…':'Retry'}</Button>}>{error}</Notice>}
    {refreshing&&<p className="administration-hint ws-shimmer-text" role="status">Refreshing reservations…</p>}
    {scanning&&<ScanHandoff subject={subject} operator={operator} ready={verified} reservations={rows} api={api} organizationId={organizationId} checkInArea={checkInArea} items={items} admin={admin} onClose={()=>setScanning(false)} onAdd={code=>router.push(`/inventory/?add=${encodeURIComponent(code)}`)} onSaved={(row,receipt)=>saved(row,receipt,false)}/>}
    <div className="equipment-booking-picker">{scanning&&<p className="administration-hint">No label to scan? Choose the reservation instead.</p>}<label className="equipment-booking-select">Reservation<Select value={selected} onChange={e=>{setSelected(e.target.value);if(e.target.value)setScanning(false)}}><option value="">{open?`Choose a reservation (${open} open)`:'Choose a reservation'}</option>{grouped.map(([group,list])=><optgroup key={group} label={groupLabels[group]}>{list.map(r=><option key={r.id} value={r.id}>{r.name}, {group==='overdue'||group==='out'?`due ${dateTimeLabel(r.endsAt)}`:dateTimeLabel(r.startsAt)}{group==='closed'?`, ${reservationLabel(r)}`:''}</option>)}</optgroup>)}</Select></label>
      <label className="administration-checkbox"><input type="checkbox" checked={showClosed} onChange={e=>setShowClosed(e.target.checked)}/>Show closed reservations</label></div>
    {loading&&!rows.length&&<Skeleton label="Loading equipment handoffs…" variant="row" count={3}/>}
    {!loading&&!error&&!rows.length&&<p>No reservations yet. <Link href="/create-reservation/">Book gear</Link> to get started.</p>}
    {!loading&&!error&&rows.length>0&&!open&&!showClosed&&<p className="equipment-empty">No reservations are open for pickup or return. Turn on Show closed reservations to see past ones.</p>}
    {current&&<div className="equipment-handoff-layout"><section><h2>{current.name}</h2><p>{reservationLabel(current)}, {dateTimeLabel(current.startsAt)} to {dateTimeLabel(current.endsAt)}</p>
      {current.checkedOutAt&&<p className="administration-hint">Picked up {dateTimeLabel(current.checkedOutAt)}</p>}{current.returnedAt&&<p className="administration-hint">Returned {dateTimeLabel(current.returnedAt)}</p>}
      {current.readOnly?<p>View only. Ask the borrower or an organization administrator to complete this handoff.</p>:current.status==='confirmed'&&current.fulfillmentStatus!=='returned'?<ConditionForm admin={admin} subject={subject} operator={operator} key={current.id+':'+current.fulfillmentStatus} api={api} organizationId={organizationId} checkInArea={checkInArea} reservation={current} items={items.filter(i=>current.equipmentIds.includes(i.id))} onSaved={saved}/>:<p className="equipment-empty">This reservation is closed. Its condition history remains available.</p>}
    </section><section><h2>Condition & activity history</h2>{history.some(event=>Array.isArray(event.details.conditions)&&event.details.conditions.some(c=>c.returnPhotoUrl))&&<Button onClick={()=>setHistoryAttempt(n=>n+1)}>Refresh photo links</Button>}{historyError&&<Notice kind="error" action={<Button onClick={()=>setHistoryAttempt(n=>n+1)}>Retry</Button>}>{historyError}</Notice>}{historyLoading&&!history.length&&<Skeleton label="Loading activity…" variant="row" count={3}/>}<ol className="equipment-history ws-stagger">{[...history].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(event=><li key={event.id}><strong>{statusLabel(event.kind)}</strong><small>{event.actorName} on {dateTimeLabel(event.createdAt)}</small>{Array.isArray(event.details.conditions)&&(event.details.conditions as ItemCondition[]).map(c=><p key={c.equipmentId}>{items.find(i=>i.id===c.equipmentId)?.name??'Equipment'}, {titleCase(c.condition)}{c.notes&&<span>{c.notes}</span>}{c.returnPhotoUrl&&<a href={c.returnPhotoUrl} target="_blank" rel="noreferrer">View return photo</a>}{Boolean(c.missing?.length)&&<span>Missing: {c.missing?.join(', ')}</span>}</p>)}</li>)}</ol>{!history.length&&!historyError&&!historyLoading&&<p>No equipment activity recorded yet.</p>}</section></div>}
  </main>
}
/** Steps to turn location back on. A browser that was told "no" won't ask again, so retrying alone can't fix it. */
function LocationHelp({area,reason,accuracy,onRetry,busy}:{area:CheckInArea;reason:'denied'|'unavailable'|'unsupported'|'imprecise';accuracy:number|null;onRetry:()=>void;busy:boolean}){
  const apple=typeof navigator!=='undefined'&&(/iPhone|iPad|iPod/.test(navigator.userAgent)||navigator.userAgent.includes('Macintosh')&&navigator.maxTouchPoints>1)
  const steps={
    safari:<li><strong>iPhone or iPad (Safari):</strong> tap <b>aA</b> in the address bar, choose <b>Website Settings</b>, set <b>Location</b> to <b>Allow</b>. If Location isn’t listed, open <b>Settings → Privacy &amp; Security → Location Services</b> and turn on <b>Safari Websites</b> with <b>Precise Location</b>.</li>,
    chrome:<li><strong>Chrome (Android or computer):</strong> tap the <b>site settings icon</b> left of the address, choose <b>Permissions → Location → Allow</b>. On Android, also turn on <b>Use precise location</b> for Chrome in the phone’s settings.</li>,
  }
  return <Notice kind="error" action={<Button disabled={busy} onClick={onRetry}>{busy?'Checking location…':'Try location again'}</Button>}>
    <p><strong>{reason==='denied'?'Location access is off for StudioStack.':reason==='imprecise'?`Your location isn’t precise enough to confirm you’re near ${area.label}.`:reason==='unsupported'?'This browser can’t share its location.':'Your location couldn’t be determined.'}</strong> {reason==='unsupported'?'Use a phone or a browser with location services.':`Pickups and returns are confirmed near ${area.label}.`}{accuracy!==null&&` Last reading was accurate to about ${Math.round(accuracy).toLocaleString()} m; it needs to be within ${maxAccuracyMeters(area).toLocaleString()} m.`}</p>
    {reason!=='unsupported'&&<><p>To turn it on:</p><ol>{apple?<>{steps.safari}{steps.chrome}</>:<>{steps.chrome}{steps.safari}</>}</ol><p>Indoors, move near a window or step outside for a moment.</p></>}
  </Notice>
}
export function ConditionForm({admin=false,subject,operator,api,organizationId,checkInArea,reservation:r,items,onSaved,initialScanned={},onBusyChange}:{admin?:boolean;subject?:string;operator?:string;api:DatabaseApi;organizationId:string;checkInArea:CheckInArea|null;reservation:EquipmentReservation;items:EquipmentRecord[];onSaved:(row:EquipmentReservation,receipt:Receipt)=>Promise<void>;initialScanned?:Record<string,string>;onBusyChange?:(busy:boolean)=>void}){
  const [previewOnCampus,setPreviewOnCampus]=useState(true)
  const paused=subject?pausedHandoff(subject,organizationId):undefined
  const resume=paused?.id===r.id&&paused.version===r.version?paused:undefined
  const returning=r.fulfillmentStatus==='checked_out',[conditions,setConditions]=useState<ItemCondition[]>(resume?.conditions??r.equipmentIds.map(id=>({equipmentId:id,condition:items.find(i=>i.id===id)?.condition??'good',notes:''}))),[busy,setBusy]=useState(false),[error,setError]=useState(''),[scan,setScan]=useState(false),[scanNote,setScanNote]=useState<{kind:'status'|'alert';text:string}|null>(null),[scannerCode,setScannerCode]=useState(''),[scanned,setScanned]=useState(resume?.scanned??initialScanned),[clock,setClock]=useState(Date.now()),[locating,setLocating]=useState(false),[locationIssue,setLocationIssue]=useState<{reason:'denied'|'unavailable'|'unsupported'|'imprecise';accuracy:number|null}|null>(null)
  useEffect(()=>{
    if(!subject)return
    if(resume)discardHandoff()
    function save(){
      if(subject&&!busy)pauseHandoff({subject,org:organizationId,id:r.id,version:r.version,scanned,conditions})
    }
    window.addEventListener('studiostack:pause',save)
    return ()=>window.removeEventListener('studiostack:pause',save)
  },[subject,organizationId,r.id,r.version,scanned,conditions,busy,resume])
  const ids=r.equipmentIds
  if(conditions.length!==ids.length||conditions.some((row,index)=>row.equipmentId!==ids[index])){
    setConditions(ids.map(id=>conditions.find(c=>c.equipmentId===id)??{equipmentId:id,condition:items.find(i=>i.id===id)?.condition??'good',notes:''}))
    setScanned(Object.fromEntries(Object.entries(scanned).filter(([id])=>ids.includes(id))))
    setScanNote(null)
  }
  useEffect(()=>{setError('')},[r.version])
  const form=useRef<HTMLFormElement>(null)
  useEffect(()=>{onBusyChange?.(busy)},[busy,onBusyChange])
  const input=useLabelInput(!busy&&!scan,recordScan)
  function recordScan(code:string){const item=items.find(i=>sameEquipmentCode(i.equipmentCode,code));setScannerCode('');setScan(false);requestAnimationFrame(()=>input.ref.current?.focus());if(!item){setScanNote({kind:'alert',text:code.trim()?`${code.trim()} is not part of this reservation. Scan the next label.`:'Enter or scan an equipment code.'});return false}const duplicate=Boolean(scanned[item.id]);setError('');setScanned(v=>({...v,[item.id]:code.trim().toUpperCase()}));setScanNote({kind:'status',text:duplicate?`${item.name} was already matched (duplicate scan).`:item.name+' matched this reservation.'});return true}
  const mutation=useRef<{key:string;id:string}|null>(null)
  useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),30000);return()=>clearInterval(timer)},[])
  // Organizations without a check-in area never ask for location. With one, locating starts as soon as the handoff can proceed, so submitting rarely waits on GPS. A fix is reused for one minute; failures are retried on submit.
  const located=useRef<{at:number;fix:Promise<DeviceLocation>}|null>(null)
  const locate=useCallback((area:CheckInArea)=>{const at=Date.now();if(!located.current||at-located.current.at>60000){const fix=organizationId==='preview'?Promise.resolve({latitude:area.latitude+(previewOnCampus?0:1),longitude:area.longitude,accuracy:25}):currentLocation();fix.catch(()=>{if(located.current?.fix===fix)located.current=null});located.current={at,fix}}return located.current.fix},[organizationId,previewOnCampus])
  useEffect(()=>{located.current=null},[previewOnCampus])
  const ready=returning||Date.parse(r.startsAt)<=clock+15*60000&&Date.parse(r.endsAt)>clock,blocked=!returning&&(items.length!==r.equipmentIds.length||items.some(i=>i.status!=='available'||i.checkedOut)||conditions.some(c=>c.condition==='damaged'))
  useEffect(()=>{if(checkInArea&&ready&&!blocked)locate(checkInArea).catch(()=>undefined)},[locate,checkInArea,ready,blocked])
  function update(id:string,value:Partial<ItemCondition>){setConditions(rows=>rows.map(row=>row.equipmentId===id?{...row,...value}:row))}
  const unmatched=r.equipmentIds.filter(id=>!scanned[id])
  const [allowPartial,setPartial]=useState(false)
  const partial=returning&&allowPartial&&unmatched.length>0
  const included=conditions.filter(c=>scanned[c.equipmentId])
  const incomplete=included.some(c=>items.find(i=>i.id===c.equipmentId)?.kitComponents?.some(name=>!c.present?.includes(name)&&!c.missing?.includes(name)))
  const disabled=busy||!ready||blocked||scan||!included.length||(!partial&&unmatched.length>0)||incomplete
  function checkUnit(c:ItemCondition,unit:string,outcome:string){
    const present=(c.present??[]).filter(name=>name!==unit)
    const missing=(c.missing??[]).filter(name=>name!==unit)
    if(outcome==='present')present.push(unit)
    if(outcome==='missing')missing.push(unit)
    update(c.equipmentId,{present,missing})
  }
  const photos=useRef(new Map<string,{file:File;id?:string}>())
  async function prepareConditions(){
    const result:ItemCondition[]=[]
    for(const c of included){
      const photo=photos.current.get(c.equipmentId)
      if(admin&&returning&&photo&&!photo.id){
        photo.id=(await uploadOrganizationPhoto(photo.file,organizationId,api)).photoId
      }
      result.push({...c,label:scanned[c.equipmentId],...(photo?.id?{returnPhotoId:photo.id}:{})})
    }
    return result
  }
  // Damaged returns need a note on each damaged item, shown on that item's field.
  const [noteNeeded,setNoteNeeded]=useState<string[]>([])
  async function submit(e:FormEvent){e.preventDefault();if(disabled)return;const unnoted=returning?included.filter(c=>c.condition==='damaged'&&!c.notes.trim()).map(c=>c.equipmentId):[];setNoteNeeded(unnoted);if(unnoted.length){document.getElementById(`notes-${unnoted[0]}`)?.focus();return}setBusy(true);setError('');setLocationIssue(null);try{let location:DeviceLocation|undefined;if(checkInArea){setLocating(true);location=await locate(checkInArea);setLocating(false);const proximity=checkInProximity(checkInArea,location);if(!proximity.allowed){if(proximity.reason==='imprecise'){located.current=null;setLocationIssue({reason:'imprecise',accuracy:location.accuracy})}else setError(checkInProximityMessage(checkInArea,proximity));return}}const value={version:r.version,...(partial?{partial:true}:{}),conditions:await prepareConditions()},key=JSON.stringify(value);if(mutation.current?.key!==key)mutation.current={key,id:crypto.randomUUID()};const client=api.equipment(organizationId),row=await (returning?client.return:client.checkout)(r.id,{...value,...(location?{location}:{}),requestId:mutation.current.id});mutation.current=null;setPartial(false);await onSaved(row,{returning,conditions:included})}catch(e){if(e instanceof LocationError)setLocationIssue({reason:e.reason,accuracy:null});else setError(equipmentError(e))}finally{setLocating(false);setBusy(false)}}
  return <form ref={form} className="equipment-condition-form" noValidate onSubmit={submit}><fieldset disabled={busy}><p>Operator <strong>{operator||'Current account'}</strong> · Borrower <strong>{r.borrowerName||r.userId}</strong></p><label>Scan or enter equipment code<input aria-describedby="handoff-scan-feedback" value={scannerCode} autoComplete="off" autoCapitalize="characters" spellCheck={false} enterKeyHint="go" maxLength={128} onChange={e=>setScannerCode(e.target.value)} {...input.props}/></label><div id="handoff-scan-feedback">{scanNote&&<Notice compact kind={scanNote.kind==='alert'?'error':'success'}>{scanNote.text}</Notice>}</div>{input.paused&&<small>Scanner paused. Focus the code field to resume.</small>}<button type="button" onClick={()=>recordScan(scannerCode)}>Match equipment code</button><p>{r.equipmentIds.length-unmatched.length} of {r.equipmentIds.length} labels matched. USB/Bluetooth scanners can type here and press Enter. You can also enter a label manually.</p><button type="button" onClick={()=>setScan(true)}>Scan equipment code</button>{scan&&<EquipmentQrScanner onCancel={()=>setScan(false)} onCode={recordScan}/>}
    {conditions.map(c=><div className="equipment-condition-row" key={c.equipmentId}><div><strong>{items.find(i=>i.id===c.equipmentId)?.name??'Equipment item'}{scanned[c.equipmentId]?' (Label matched)':''}</strong><small>{items.find(i=>i.id===c.equipmentId)?.equipmentCode??c.equipmentId}</small></div>
      {items.find(i=>i.id===c.equipmentId)?.kitComponents?.map(unit=><label key={unit}>{unit}
        <Select value={c.present?.includes(unit)?'present':c.missing?.includes(unit)?'missing':''} onChange={event=>checkUnit(c,unit,event.target.value)}>
          <option value="">Check component</option><option value="present">Present</option>
          {returning&&<option value="missing">Missing — place kit in maintenance</option>}
        </Select>
      </label>)}
      {returning&&admin&&<label>Return photo for {items.find(i=>i.id===c.equipmentId)?.name} (optional)
        <input type="file" accept="image/*" onChange={event=>{
          const file=event.currentTarget.files?.[0]
          if(file)photos.current.set(c.equipmentId,{file})
          else photos.current.delete(c.equipmentId)
        }}/>
      </label>}
      <label>Condition for {items.find(i=>i.id===c.equipmentId)?.name??'equipment'}<Select value={c.condition} onChange={e=>update(c.equipmentId,{condition:e.target.value as ItemCondition['condition']})}>{equipmentConditions.map(value=><option key={value} value={value}>{value.charAt(0).toUpperCase()+value.slice(1)}</option>)}</Select></label><label>Notes for {items.find(i=>i.id===c.equipmentId)?.name??'equipment'}<textarea id={`notes-${c.equipmentId}`} maxLength={1000} value={c.notes} onChange={e=>{update(c.equipmentId,{notes:e.target.value});setNoteNeeded(n=>n.filter(id=>id!==c.equipmentId))}} required={returning&&c.condition==='damaged'} aria-invalid={noteNeeded.includes(c.equipmentId)||undefined} aria-describedby={noteNeeded.includes(c.equipmentId)?`notes-${c.equipmentId}-error`:undefined}/></label>{noteNeeded.includes(c.equipmentId)&&<FieldError id={`notes-${c.equipmentId}-error`}>Describe the damage so the report has what the repair needs.</FieldError>}</div>)}
    {returning&&ids.length>1&&unmatched.length>0&&<label><input type="checkbox" checked={allowPartial} onChange={event=>setPartial(event.target.checked)}/>Return matched items only. Unmatched items stay with the borrower.</label>}
    {incomplete&&<Notice compact kind="warning" role="alert">Check each required component of the matched kits.</Notice>}
    {!ready&&<p>Pickup opens 15 minutes before the reservation starts and closes at its end.</p>}{blocked&&<Notice compact kind="error">Equipment is damaged, out of service or still checked out. Resolve its status before pickup.</Notice>}{returning&&<p className="administration-hint">Describe any damage. Damaged returns create a report and remove the affected items from service.</p>}{checkInArea&&(organizationId==='preview'?<label><input type="checkbox" checked={previewOnCampus} onChange={e=>setPreviewOnCampus(e.target.checked)}/>Simulate being near {checkInArea.label} (preview only)</label>:<p className="administration-hint">Your location is checked when you submit to confirm you are within {formatDistance(checkInArea.radiusMeters)} of {checkInArea.label}.</p>)}{error&&<Notice compact kind="error">{error}</Notice>}{locationIssue&&checkInArea&&<LocationHelp area={checkInArea} {...locationIssue} busy={busy} onRetry={()=>form.current?.requestSubmit()}/>}{ready&&!blocked&&unmatched.length>0&&<p className="administration-hint" id="handoff-unmatched">{partial?'Leaving unmatched items checked out.':<>Match every label before you {returning?'return':'check out'} the equipment.</>} Still to match: {unmatched.map(id=>items.find(item=>item.id===id)?.name??id).join(', ')}.</p>}<button className="ws-button-primary" disabled={disabled} aria-describedby={ready&&!blocked&&unmatched.length?'handoff-unmatched':undefined}>{locating?'Confirming your location…':busy?'Saving…':partial?'Return '+included.length+' matched item(s)':returning?'Return equipment':'Check out equipment'}</button>
  </fieldset></form>
}
