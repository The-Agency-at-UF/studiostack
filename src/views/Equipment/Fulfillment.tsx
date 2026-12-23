'use client'
import {applyReceipt,returnMessage,serviceHold,type Receipt} from './handoffResult'
import {pauseHandoff,pausedHandoff,discardHandoff} from '../../equipment/pausedHandoff'
import {useLabelInput} from './useLabelInput'
import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {sameEquipmentCode} from './equipmentCode'
import type {FormEvent,ReactNode,RefObject} from 'react'
import Link from 'next/link'
import {allPages,equipmentError,useLiveOrganization,type DatabaseApi} from './live'
import {equipmentConditions,type EquipmentRecord,type EquipmentReservation,type EquipmentEvent,type ItemCondition} from '../../types/equipment'
import {reservationLabel} from './Reservations'
import EquipmentQrScanner from '../../components/EquipmentQrScanner'
import {getCached,setCached,invalidateCache} from '../../api/cache'
import {uploadOrganizationPhoto} from '../../api/privatePhotos'
import {currentLocation,LocationError} from '../../api/location'
import {checkInProximity,checkInProximityMessage,formatDistance,maxAccuracyMeters,type CheckInArea,type DeviceLocation} from '../../types/campus'
import { Select, Skeleton, Notice, Button, ButtonLink, FieldError, StatusLabel } from '../../components/workspace/WorkspaceUI'
import ScanHandoff from './ScanHandoff'
import {PhotoThumbnail} from './EquipmentPhoto'
import {WorkflowSteps} from '../../components/workspace/WorkflowSteps'
import {useUnsavedGuard} from '../../components/workspace/useUnsavedGuard'
import ConfirmDialog from '../../components/workspace/ConfirmDialog'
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
/** What the desk would do with a reservation now. 'view' has nothing left to hand over, or isn't this person's to complete. */
type HandoffKind='checkout'|'return'|'view'
const kindOf=(r:EquipmentReservation):HandoffKind=>r.readOnly||r.status!=='confirmed'||r.fulfillmentStatus==='returned'?'view':r.fulfillmentStatus==='checked_out'?'return':'checkout'
const handoffSteps=['Reservation','Equipment','Condition']
/** The step frame shared by every step: progress, one card, and a footer with the step's actions. */
function HandoffStep({step,title,heading,gaps,problem=false,busy=false,onStep,onSubmit,form,footer,children}:{
  step:number; title:string; heading?:RefObject<HTMLHeadingElement>; gaps:{missing:number;fill:number}[]; problem?:boolean; busy?:boolean
  onStep:(step:number)=>void; onSubmit:(e:FormEvent)=>void; form?:RefObject<HTMLFormElement>; footer:ReactNode; children:ReactNode
}){
  return <form ref={form} className="equipment-editor equipment-flow report-flow handoff-flow" noValidate onSubmit={onSubmit}>
    <div className="production-page equipment-progress"><div className="production-steps">
      <WorkflowSteps label="Pickup and return steps" index={step} disabled={busy} onChange={onStep}
        steps={handoffSteps.map((title,i)=>({title,missing:gaps[i].missing,checked:i<step||(i===step&&problem),complete:i<step&&!gaps[i].missing,fill:i>step?0:gaps[i].fill}))}/>
    </div></div>
    <section aria-labelledby="handoff-step-title">
      <p>Step {step+1} of 3</p>
      <h2 id="handoff-step-title" tabIndex={-1} ref={heading}>{title}</h2>
      {children}
      <footer><ButtonLink variant="link" href="/reservations/">Cancel</ButtonLink>{footer}</footer>
    </section>
  </form>
}
function FulfillmentWorkspace({subject,operator,api,organizationId,checkInArea,admin=false }:{subject?:string;operator?:string;api:DatabaseApi;organizationId:string;checkInArea:CheckInArea|null;admin?:boolean}){
  const cacheKey = `fulfillment:${organizationId}`
  const cached = getCached<CachedFulfillment>(cacheKey)
  const cachedReservations = getCached<{ bookings: EquipmentReservation[]; items: EquipmentRecord[] }>(`reservations:${organizationId}`)
  const cachedInventory = getCached<EquipmentRecord[]>(`inventory:${organizationId}`)

  const initialRows = cached?.rows ?? cachedReservations?.bookings ?? []
  const initialItems = cached?.items ?? cachedReservations?.items ?? cachedInventory ?? []

  const [rows,setRows]=useState<EquipmentReservation[]>(initialRows),[items,setItems]=useState<EquipmentRecord[]>(initialItems),[loading,setLoading]=useState(!cached && !cachedReservations),[error,setError]=useState(''),toast=useToast(),[history,setHistory]=useState<EquipmentEvent[]>([]),[historyError,setHistoryError]=useState(''),[historyLoading,setHistoryLoading]=useState(false),[showClosed,setShowClosed]=useState(false),[refreshing,setRefreshing]=useState(false)
  // `picked` is the choice on step 1. `started` is the handoff under way, and holds what the desk set out to do with it.
  const [picked,setPicked]=useState(''),[missing,setMissing]=useState(false),[step,setStep]=useState(0),[notice,setNotice]=useState('')
  const [started,setStarted]=useState<{id:string;kind:HandoffKind;scanned:Record<string,string>}|null>(null)
  // A reservation in the address skips step 1 once it has loaded.
  const [opening,setOpening]=useState(()=>typeof window!=='undefined'&&Boolean(new URLSearchParams(window.location.search).get('reservation')))
  const start=useCallback((row:EquipmentReservation,scanned:Record<string,string>={})=>{
    setPicked(row.id);setMissing(false);setNotice('')
    setStarted({id:row.id,kind:kindOf(row),scanned})
    // Scanning the only item already matched every label.
    setStep(row.equipmentIds.every(id=>scanned[id])?2:1)
  },[])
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
  const view=useRef<EquipmentReservation>()
  const [verified,setVerified]=useState(false)
  const refresh=useCallback(async(initial=false)=>{
    const request=++generation.current
    setRefreshing(true)
    setVerified(false)
    try{
      const value=await load()
      if(generation.current!==request)return
      // A past reservation opened from a link isn't in the open list; keep it on screen.
      const viewing=view.current
      setRows(viewing&&!value.rows.some(r=>r.id===viewing.id)?[...value.rows,viewing]:value.rows)
      setItems(value.items)
      setCached(cacheKey,value)
      setError('')
      setVerified(true)
      if(initial){
        const id=new URLSearchParams(window.location.search).get('reservation')
        const row=value.rows.find(r=>r.id===id)
        if(row)start(row)
        // A link to a closed reservation still opens it, with its history.
        else if(id)try{
          const past=await api.reservation(organizationId,id)
          if(generation.current!==request)return
          setRows(list=>[...list.filter(r=>r.id!==id),past])
          start(past)
        }catch{if(generation.current===request)setNotice('That reservation couldn’t be opened. Scan a label or choose another reservation.')}
      }
    }catch(e){
      if(generation.current===request)setError('Inventory may be out of date. '+equipmentError(e,'load'))
    }finally{
      if(generation.current===request){setRefreshing(false);setLoading(false);setOpening(false)}
    }
  },[load,cacheKey,api,organizationId,start])
  useEffect(()=>{if(showClosed)void refresh()},[showClosed,refresh])
  useEffect(()=>{
    void refresh(true)
    const online=()=>void refresh()
    const requests=generation
    window.addEventListener('online',online)
    return ()=>{requests.current++;window.removeEventListener('online',online)}
  },[refresh])
  const found=started&&rows.find(r=>r.id===started.id)
  // Never carry on with a handoff that changed underneath: a pickup must not turn into a return.
  const current=found&&kindOf(found)===started.kind?found:undefined
  const viewed=current&&started?.kind==='view'?current:undefined
  view.current=viewed
  useEffect(()=>{
    if(!started||current)return
    setStarted(null);setPicked('');setStep(0)
    setNotice('That reservation changed. Scan a label or choose it again to see where it stands.')
  },[started,current])
  const shown=!current?0:viewed?-1:step
  const heading=useRef<HTMLHeadingElement>(null),frame=useRef<HTMLDivElement>(null),lastShown=useRef<number|null>(opening?null:shown)
  useEffect(()=>{
    if(opening||lastShown.current===shown)return
    const moved=lastShown.current!==null
    lastShown.current=shown
    // The first two steps put focus in the code field, ready for a scanner.
    if(shown===2||shown===-1)heading.current?.focus({preventScroll:true})
    if(moved)frame.current?.scrollIntoView?.({block:'start'})
  },[shown,opening])
  const currentId=current?.id,[historyAttempt,setHistoryAttempt]=useState(0)
  useEffect(()=>{let active=true;setHistory([]);setHistoryError('');if(!currentId){setHistoryLoading(false);return}setHistoryLoading(true);allPages(after=>lifecycle.activity(currentId,after)).then(value=>{if(active)setHistory(value)}).catch(()=>{if(active)setHistoryError('Equipment activity couldn’t load.')}).finally(()=>{if(active)setHistoryLoading(false)});return()=>{active=false}},[lifecycle,currentId,current?.version,historyAttempt])
  const now=Date.now()
  const byGroup:Record<HandoffGroup,EquipmentReservation[]>={overdue:[],ready:[],out:[],later:[],closed:[]}
  for(const r of rows)byGroup[handoffGroup(r,now)].push(r)
  const grouped=(['overdue','ready','out','later','closed'] as const).map(group=>[group,byGroup[group].sort((a,b)=>group==='closed'?Date.parse(b.startsAt)-Date.parse(a.startsAt):Date.parse(group==='overdue'||group==='out'?a.endsAt:a.startsAt)-Date.parse(group==='overdue'||group==='out'?b.endsAt:b.startsAt))] as const).filter(([group,list])=>list.length&&(group!=='closed'||showClosed||list.some(r=>r.id===picked)))
  const open=rows.length-byGroup.closed.length
  async function saved(row:EquipmentReservation,receipt:Receipt){
    invalidateCache(`fulfillment:${organizationId}`)
    invalidateCache(`reservations:${organizationId}`)
    invalidateCache(`inventory:${organizationId}`)
    invalidateCache(`dashboard:${organizationId}`)
    invalidateCache(`calendar:${organizationId}`)
    if (receipt.conditions.some(serviceHold)) invalidateCache(`reports:${organizationId}`)
    setRows(value=>value.map(r=>r.id===row.id?row:r));
    setItems(previous=>applyReceipt(previous,receipt))
    // Done: back to step 1 for the next person at the desk.
    setStarted(null);setPicked('');setStep(0)
    window.history.replaceState(null,'',window.location.pathname)
    toast.success(receipt.returning?returnMessage(row,receipt):'Equipment checked out.')
    await refresh()
  }
  function choose(){
    const row=rows.find(r=>r.id===picked)
    if(!row){setMissing(true);document.getElementById('handoff-reservation')?.focus();return}
    // Going back to the same reservation keeps what was matched and noted.
    if(current?.id===row.id){setMissing(false);setStep(1)}else start(row)
  }
  function scannedLabel(row:EquipmentReservation,scanned:Record<string,string>){
    setRows(list=>{const known=list.find(r=>r.id===row.id);return known&&known.version>row.version?list:[...list.filter(r=>r.id!==row.id),row]})
    start(row,scanned)
  }
  function leaveView(){
    setStarted(null);setPicked('');setStep(0)
    window.history.replaceState(null,'',window.location.pathname)
  }
  const historyCard=current&&(viewed||history.length>0||historyError)&&<section className="handoff-history"><h2>Condition & activity history</h2>{history.some(event=>Array.isArray(event.details.conditions)&&event.details.conditions.some(c=>c.returnPhotoUrl))&&<Button onClick={()=>setHistoryAttempt(n=>n+1)}>Refresh photo links</Button>}{historyError&&<Notice kind="error" action={<Button onClick={()=>setHistoryAttempt(n=>n+1)}>Retry</Button>}>{historyError}</Notice>}{historyLoading&&!history.length&&<Skeleton label="Loading activity…" variant="row" count={3}/>}<ol className="equipment-history ws-stagger">{[...history].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(event=><li key={event.id}><strong>{statusLabel(event.kind)}</strong><small>{event.actorName} on {dateTimeLabel(event.createdAt)}</small>{Array.isArray(event.details.conditions)&&(event.details.conditions as ItemCondition[]).map(c=><p key={c.equipmentId}>{items.find(i=>i.id===c.equipmentId)?.name??'Equipment'}, {titleCase(c.condition)}{c.notes&&<span>{c.notes}</span>}{c.returnPhotoUrl&&<a href={c.returnPhotoUrl} target="_blank" rel="noreferrer">View return photo</a>}{Boolean(c.missing?.length)&&<span>Missing: {c.missing?.join(', ')}</span>}</p>)}</li>)}</ol>{!history.length&&!historyError&&!historyLoading&&<p>No equipment activity recorded yet.</p>}</section>
  return <main className="administration workspace-surface inventory-workspace"><div ref={frame} className="equipment-create report-create handoff">
    <header><h1>Pickup & return</h1><Button disabled={loading||refreshing} onClick={()=>void refresh()}>{refreshing?'Refreshing…':'Refresh'}</Button></header>
    {error&&<Notice kind="error" action={<Button disabled={refreshing} onClick={()=>void refresh()}>{refreshing?'Retrying…':'Retry'}</Button>}>{error}</Notice>}
    {notice&&<Notice kind="warning" role="alert">{notice}</Notice>}
    {opening?<Skeleton label="Loading reservation…" variant="row" count={4}/>:<>
      {shown===0&&<HandoffStep step={0} title="Scan a label or choose a reservation" problem={missing} gaps={[{missing:picked?0:1,fill:picked?100:0},{missing:0,fill:0},{missing:0,fill:0}]}
        onStep={target=>{if(target)choose()}} onSubmit={e=>{e.preventDefault();choose()}} footer={<Button type="submit" variant="primary" disabled={!rows.length}>Next: Equipment</Button>}>
        <ScanHandoff ready={verified} api={api} organizationId={organizationId} items={items} admin={admin} onAdd={code=>router.push(`/inventory/?add=${encodeURIComponent(code)}`)} onFound={scannedLabel}/>
        <fieldset className="handoff-reservations">
          <legend id="handoff-reservation" tabIndex={-1}>{open?`Or choose a reservation (${open} open)`:'Or choose a reservation'}</legend>
          {missing&&<FieldError id="handoff-reservation-error">Scan a label or choose a reservation to continue.</FieldError>}
          {loading&&!rows.length&&<Skeleton label="Loading equipment handoffs…" variant="row" count={3}/>}
          {!loading&&!error&&!rows.length&&<p>No reservations yet. <Link href="/create-reservation/">Book gear</Link> to get started.</p>}
          {!loading&&!error&&rows.length>0&&!open&&!showClosed&&<p>No reservations are open for pickup or return. Turn on Show closed reservations to see past ones.</p>}
          {grouped.length>0&&<div className="report-items" role="radiogroup" aria-label="Reservation" aria-describedby={missing?'handoff-reservation-error':undefined}>
            {grouped.map(([group,list])=><div key={group} role="group" aria-label={groupLabels[group]}>
              <h3>{groupLabels[group]}</h3>
              {list.map(r=><label key={r.id} className="report-choice">
                <span>{r.name}<small>{[r.borrowerName,`${r.equipmentIds.length} item${r.equipmentIds.length===1?'':'s'}`,group==='closed'?reservationLabel(r):'',`${group==='overdue'?'Was due':group==='out'?'Due':'Pickup'} ${dateTimeLabel(group==='overdue'||group==='out'?r.endsAt:r.startsAt)}`].filter(Boolean).join(' · ')}</small></span>
                <input type="radio" name="reservation" value={r.id} checked={picked===r.id} onChange={()=>{setPicked(r.id);setMissing(false)}}/>
              </label>)}
            </div>)}
          </div>}
          <label className="administration-checkbox"><input type="checkbox" checked={showClosed} onChange={e=>setShowClosed(e.target.checked)}/>Show closed reservations</label>
        </fieldset>
      </HandoffStep>}
      {viewed&&<section className="handoff-history"><h2 tabIndex={-1} ref={heading}>{viewed.name}</h2><p>{reservationLabel(viewed)}, {dateTimeLabel(viewed.startsAt)} to {dateTimeLabel(viewed.endsAt)}</p>
        {viewed.checkedOutAt&&<p>Picked up {dateTimeLabel(viewed.checkedOutAt)}</p>}{viewed.returnedAt&&<p>Returned {dateTimeLabel(viewed.returnedAt)}</p>}
        <p>{viewed.readOnly?'View only. Ask the borrower or an organization administrator to complete this handoff.':'This reservation is closed. Its condition history remains available.'}</p>
        <Button onClick={leaveView}>Choose another reservation</Button>
      </section>}
      {current&&!viewed&&<ConditionForm key={current.id+':'+started?.kind} step={step} onStep={setStep} heading={heading} admin={admin} subject={subject} operator={operator} api={api} organizationId={organizationId} checkInArea={checkInArea} reservation={current} items={items.filter(i=>current.equipmentIds.includes(i.id))} initialScanned={started?.scanned} onSaved={saved}/>}
      {shown!==0&&historyCard}
    </>}
  </div></main>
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
/** Steps 2 and 3 of one reservation's handoff. It stays mounted on step 1 so going back keeps matches and notes. */
function ConditionForm({step,onStep,heading,admin=false,subject,operator,api,organizationId,checkInArea,reservation:r,items,onSaved,initialScanned}:{step:number;onStep:(step:number)=>void;heading:RefObject<HTMLHeadingElement>;admin?:boolean;subject?:string;operator?:string;api:DatabaseApi;organizationId:string;checkInArea:CheckInArea|null;reservation:EquipmentReservation;items:EquipmentRecord[];onSaved:(row:EquipmentReservation,receipt:Receipt)=>Promise<void>;initialScanned?:Record<string,string>}){
  const [previewOnCampus,setPreviewOnCampus]=useState(true)
  const paused=subject?pausedHandoff(subject,organizationId):undefined
  const resume=paused?.id===r.id&&paused.version===r.version?paused:undefined
  const returning=r.fulfillmentStatus==='checked_out',[conditions,setConditions]=useState<ItemCondition[]>(resume?.conditions??r.equipmentIds.map(id=>({equipmentId:id,condition:items.find(i=>i.id===id)?.condition??'good',notes:''}))),[busy,setBusy]=useState(false),[error,setError]=useState(''),[scan,setScan]=useState(false),[scanNote,setScanNote]=useState<{kind:'status'|'alert';text:string}|null>(null),[scannerCode,setScannerCode]=useState(''),[scanned,setScanned]=useState(resume?.scanned??initialScanned??{}),[clock,setClock]=useState(Date.now()),[locating,setLocating]=useState(false),[locationIssue,setLocationIssue]=useState<{reason:'denied'|'unavailable'|'unsupported'|'imprecise';accuracy:number|null}|null>(null)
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
  // Another label from this reservation, scanned back on step 1.
  useEffect(()=>{if(initialScanned)setScanned(value=>({...initialScanned,...value}))},[initialScanned])
  const [asked,setAsked]=useState(false)
  const input=useLabelInput(step>0&&!busy&&!scan,recordScan)
  useEffect(()=>{if(step===1)input.ref.current?.focus()},[step,input.ref])
  function recordScan(code:string){const item=items.find(i=>sameEquipmentCode(i.equipmentCode,code));setScannerCode('');setScan(false);requestAnimationFrame(()=>input.ref.current?.focus());if(!item){setScanNote({kind:'alert',text:code.trim()?`${code.trim()} is not part of this reservation. Scan the next label.`:'Enter or scan an equipment code.'});return false}const duplicate=Boolean(scanned[item.id]);setError('');setAsked(false);setScanned(v=>({...v,[item.id]:code.trim().toUpperCase()}));setScanNote({kind:'status',text:duplicate?`${item.name} was already matched (duplicate scan).`:item.name+' matched this reservation.'});return true}
  const mutation=useRef<{key:string;id:string}|null>(null)
  useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),30000);return()=>clearInterval(timer)},[])
  // Organizations without a check-in area never ask for location. With one, locating starts as soon as the handoff can proceed, so submitting rarely waits on GPS. A fix is reused for one minute; failures are retried on submit.
  const located=useRef<{at:number;fix:Promise<DeviceLocation>}|null>(null)
  const locate=useCallback((area:CheckInArea)=>{const at=Date.now();if(!located.current||at-located.current.at>60000){const fix=organizationId==='preview'?Promise.resolve({latitude:area.latitude+(previewOnCampus?0:1),longitude:area.longitude,accuracy:25}):currentLocation();fix.catch(()=>{if(located.current?.fix===fix)located.current=null});located.current={at,fix}}return located.current.fix},[organizationId,previewOnCampus])
  useEffect(()=>{located.current=null},[previewOnCampus])
  const ready=returning||Date.parse(r.startsAt)<=clock+15*60000&&Date.parse(r.endsAt)>clock,unavailable=!returning&&(items.length!==r.equipmentIds.length||items.some(i=>i.status!=='available'||i.checkedOut)),blocked=unavailable||!returning&&conditions.some(c=>c.condition==='damaged')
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
  async function submit(e:FormEvent){e.preventDefault();if(step<2){go(2);return}if(disabled)return;const unnoted=returning?included.filter(c=>c.condition==='damaged'&&!c.notes.trim()).map(c=>c.equipmentId):[];setNoteNeeded(unnoted);if(unnoted.length){document.getElementById(`notes-${unnoted[0]}`)?.focus();return}setBusy(true);setError('');setLocationIssue(null);try{let location:DeviceLocation|undefined;if(checkInArea){setLocating(true);location=await locate(checkInArea);setLocating(false);const proximity=checkInProximity(checkInArea,location);if(!proximity.allowed){if(proximity.reason==='imprecise'){located.current=null;setLocationIssue({reason:'imprecise',accuracy:location.accuracy})}else setError(checkInProximityMessage(checkInArea,proximity));return}}const value={version:r.version,...(partial?{partial:true}:{}),conditions:await prepareConditions()},key=JSON.stringify(value);if(mutation.current?.key!==key)mutation.current={key,id:crypto.randomUUID()};const client=api.equipment(organizationId),row=await (returning?client.return:client.checkout)(r.id,{...value,...(location?{location}:{}),requestId:mutation.current.id});mutation.current=null;setPartial(false);await onSaved(row,{returning,conditions:included})}catch(e){if(e instanceof LocationError)setLocationIssue({reason:e.reason,accuracy:null});else setError(equipmentError(e))}finally{setLocating(false);setBusy(false)}}
  const [leave,setLeave]=useState<(()=>void)|null>(null)
  useUnsavedGuard(included.length>0,proceed=>{if(!busy)setLeave(()=>proceed)})
  const waiting=partial?0:unmatched.length
  function go(target:number){
    if(busy||target===step)return
    if(target===2){
      if(!ready||unavailable)return
      if(waiting||!included.length){setAsked(true);input.ref.current?.focus();return}
    }
    setAsked(false);setScan(false);setScanNote(null);setError('')
    onStep(target)
  }
  if(!step)return null
  const nameOf=(id:string)=>items.find(i=>i.id===id)?.name??'Equipment item'
  const matched=r.equipmentIds.length-unmatched.length
  return <HandoffStep form={form} step={step} heading={heading} busy={busy} problem={asked||noteNeeded.length>0} onStep={go} onSubmit={submit}
    title={step===1?'Match the equipment':returning?'Check what came back':'Check the equipment before it goes out'}
    gaps={[{missing:0,fill:100},{missing:waiting,fill:partial?100:Math.round(100*matched/r.equipmentIds.length)},{missing:noteNeeded.length,fill:0}]}
    footer={<><Button disabled={busy} onClick={()=>go(step-1)}>Back</Button>{step===1
      ?<Button type="submit" variant="primary" disabled={!ready||unavailable}>Next: Condition</Button>
      :<Button type="submit" variant="primary" disabled={disabled} aria-describedby={ready&&!blocked&&unmatched.length?'handoff-unmatched':undefined}>{locating?'Confirming your location…':busy?'Saving…':partial?'Return '+included.length+' matched item(s)':returning?'Return equipment':'Check out equipment'}</Button>}</>}>
    {leave&&<ConfirmDialog title={returning?'Leave this return?':'Leave this pickup?'} description="Matched labels and notes haven’t been saved." cancelLabel="Keep going" confirmLabel="Leave"
      onCancel={()=>setLeave(null)} onConfirm={()=>{setLeave(null);leave()}}/>}
    <div className="equipment-review-row handoff-summary"><div><strong>{r.name}</strong><p>{returning?'Return':'Pickup'} · {returning?`due ${dateTimeLabel(r.endsAt)}`:dateTimeLabel(r.startsAt)}</p><p>Borrower <strong>{r.borrowerName||r.userId}</strong> · Operator <strong>{operator||'Current account'}</strong></p></div><Button variant="link" disabled={busy} onClick={()=>go(0)}>Change</Button></div>
    {step===1&&<fieldset disabled={busy}>
      <div className="handoff-scan"><label>Scan or enter equipment code<input aria-describedby="handoff-scan-feedback" value={scannerCode} autoComplete="off" autoCapitalize="characters" spellCheck={false} enterKeyHint="go" maxLength={128} onChange={e=>setScannerCode(e.target.value)} {...input.props}/></label>
        <Button onClick={()=>recordScan(scannerCode)}>Match code</Button>{!scan&&<Button onClick={()=>setScan(true)}>Use camera</Button>}</div>
      {/* Always one line: a hint that appeared on blur would move the button being clicked. */}
    <small>{input.paused?'Scanner paused until you select this field.':'Ready for a USB or Bluetooth scanner.'}</small>
      {scan&&<EquipmentQrScanner onCancel={()=>setScan(false)} onCode={recordScan}/>}
    </fieldset>}
    <div id="handoff-scan-feedback">{scanNote&&<Notice compact kind={scanNote.kind==='alert'?'error':'success'}>{scanNote.text}</Notice>}</div>
    {step===1&&<>
      <p className="handoff-count">{matched} of {r.equipmentIds.length} labels matched</p>
      <ul className="handoff-items" aria-label="Equipment to match">{r.equipmentIds.map(id=>{const item=items.find(i=>i.id===id);return <li key={id}>
        {item?<PhotoThumbnail api={api} organizationId={organizationId} item={item}/>:<span className="inventory-thumb" aria-hidden="true"/>}
        <span>{nameOf(id)}<small>{item?.equipmentCode??id}</small></span>
        <StatusLabel tone={scanned[id]?'success':'neutral'}>{scanned[id]?'Matched':'To match'}</StatusLabel>
      </li>})}</ul>
      {returning&&ids.length>1&&unmatched.length>0&&<label className="administration-checkbox"><input type="checkbox" checked={allowPartial} onChange={event=>{setPartial(event.target.checked);setAsked(false)}}/>Return matched items only. Unmatched items stay with the borrower.</label>}
    </>}
    {step===2&&<fieldset disabled={busy}>
      {included.map(c=><div className="equipment-condition-row" key={c.equipmentId}><div><strong>{nameOf(c.equipmentId)}</strong><small>{items.find(i=>i.id===c.equipmentId)?.equipmentCode??c.equipmentId}</small></div>
        {items.find(i=>i.id===c.equipmentId)?.kitComponents?.map(unit=><label key={unit}>{unit}
          <Select value={c.present?.includes(unit)?'present':c.missing?.includes(unit)?'missing':''} onChange={event=>checkUnit(c,unit,event.target.value)}>
            <option value="">Check component</option><option value="present">Present</option>
            {returning&&<option value="missing">Missing — place kit in maintenance</option>}
          </Select>
        </label>)}
        <label>Condition for {nameOf(c.equipmentId)}<Select value={c.condition} onChange={e=>update(c.equipmentId,{condition:e.target.value as ItemCondition['condition']})}>{equipmentConditions.map(value=><option key={value} value={value}>{value.charAt(0).toUpperCase()+value.slice(1)}</option>)}</Select></label>
        <label>Notes for {nameOf(c.equipmentId)}<textarea id={`notes-${c.equipmentId}`} rows={2} maxLength={1000} value={c.notes} onChange={e=>{update(c.equipmentId,{notes:e.target.value});setNoteNeeded(n=>n.filter(id=>id!==c.equipmentId))}} required={returning&&c.condition==='damaged'} aria-invalid={noteNeeded.includes(c.equipmentId)||undefined} aria-describedby={noteNeeded.includes(c.equipmentId)?`notes-${c.equipmentId}-error`:undefined}/></label>
        {noteNeeded.includes(c.equipmentId)&&<FieldError id={`notes-${c.equipmentId}-error`}>Describe the damage so the report has what the repair needs.</FieldError>}
        {returning&&admin&&<label>Return photo for {nameOf(c.equipmentId)} (optional)
          <input type="file" accept="image/*" onChange={event=>{
            const file=event.currentTarget.files?.[0]
            if(file)photos.current.set(c.equipmentId,{file})
            else photos.current.delete(c.equipmentId)
          }}/>
        </label>}
      </div>)}
      {incomplete&&<Notice compact kind="warning" role="alert">Check each required component of the matched kits.</Notice>}
      {returning&&<p>Describe any damage. Damaged returns create a report and remove the affected items from service.</p>}
      {checkInArea&&(organizationId==='preview'?<label className="administration-checkbox"><input type="checkbox" checked={previewOnCampus} onChange={e=>setPreviewOnCampus(e.target.checked)}/>Simulate being near {checkInArea.label} (preview only)</label>:<p>Your location is checked when you submit to confirm you are within {formatDistance(checkInArea.radiusMeters)} of {checkInArea.label}.</p>)}
    </fieldset>}
    {!ready&&<Notice compact kind="warning">Pickup opens 15 minutes before the reservation starts and closes at its end.</Notice>}
    {(step===1?unavailable:blocked)&&<Notice compact kind="error">Equipment is damaged, out of service or still checked out. Resolve its status before pickup.</Notice>}
    {ready&&!unavailable&&unmatched.length>0&&(step===2||asked||matched>0)&&<p id="handoff-unmatched" role={asked?'alert':undefined}>{partial?'Leaving unmatched items checked out.':<>Match every label before you {returning?'return':'check out'} the equipment.</>} Still to match: {unmatched.map(id=>items.find(item=>item.id===id)?.name??id).join(', ')}.</p>}
    {error&&<Notice compact kind="error">{error}</Notice>}
    {locationIssue&&checkInArea&&<LocationHelp area={checkInArea} {...locationIssue} busy={busy} onRetry={()=>form.current?.requestSubmit()}/>}
  </HandoffStep>
}
