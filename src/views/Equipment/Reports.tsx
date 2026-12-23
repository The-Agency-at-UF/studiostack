'use client'
import { Select, StatusLabel, Skeleton, LoadError, Notice, Button, ButtonLink, FieldError } from '../../components/workspace/WorkspaceUI'
import { Pagination } from '../../components/workspace/Pagination'
import { usePagination } from '../../components/workspace/usePagination'
import {sentenceCase} from '../../utils/sentenceCase'
import {dateTimeLabel} from '../../format'
import {useToast} from '../../components/workspace/Toast'
import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import type {FormEvent,RefObject} from 'react'
import Link from 'next/link'
import {useRouter,useSearchParams} from 'next/navigation'
import {allPages,equipmentError,useLiveOrganization,type DatabaseApi} from './live'
import {equipmentConditions,type EquipmentRecord,type EquipmentReport,type EquipmentReservation,type EquipmentEvent,type UpdateEquipmentReport} from '../../types/equipment'
import {getCached,setCached,invalidateCache} from '../../api/cache'
import {PhotoThumbnail,PrivatePhoto} from './EquipmentPhoto'
import {WorkflowSteps} from '../../components/workspace/WorkflowSteps'
import {useUnsavedGuard} from '../../components/workspace/useUnsavedGuard'
import ConfirmDialog from '../../components/workspace/ConfirmDialog'
import {invalidProps} from '../../components/workspace/fieldCheck'
import {HiOutlineArrowLeft,HiOutlineCamera,HiOutlineMagnifyingGlass,HiOutlinePlus} from 'react-icons/hi2'
type CachedReports = { rows: EquipmentReport[]; items: EquipmentRecord[]; bookings: EquipmentReservation[] }
const label=(status:string)=>sentenceCase(status.replaceAll('_',' '))
export default function LiveReports({create=false}:{create?:boolean}){const c=useLiveOrganization();return c?<ReportsWorkspace key={c.organization.id} api={c.api} org={c.organization.id} admin={c.admin} create={create}/>:<main className="administration"><h1>Equipment reports</h1><p>Select an active organization in your account to report equipment issues.</p></main>}
function ReportsWorkspace({api,org,admin,create}:{api:DatabaseApi;org:string;admin:boolean;create:boolean}){
  const cacheKey = `reports:${org}`
  const cached = getCached<CachedReports>(cacheKey)
  const cachedInventory = getCached<EquipmentRecord[]>(`inventory:${org}`)
  const cachedReservations = getCached<{ bookings: EquipmentReservation[] }>(`reservations:${org}`)
  const initialItems = cached?.items ?? cachedInventory ?? []
  const initialBookings = cached?.bookings ?? cachedReservations?.bookings ?? []

  const client=useMemo(()=>api.reports(org),[api,org]),[rows,setRows]=useState<EquipmentReport[]>(cached?.rows ?? []),[items,setItems]=useState<EquipmentRecord[]>(initialItems),[bookings,setBookings]=useState<EquipmentReservation[]>(initialBookings),[adding,setAdding]=useState(create),[filter,setFilter]=useState('active'),[loading,setLoading]=useState(!cached),[error,setError]=useState(''),toast=useToast()
  // The open report lives in the address (?report=), so Back, refresh and alert links all reach it.
  const router=useRouter(),params=useSearchParams(),selected=params.get('report')??params.get('reportID')
  const load=useCallback(async()=>{
    const [rows,items,bookings]=await Promise.all([
      allPages(after=>client.list(after)),
      allPages(after=>api.inventory(org,{limit:100,after})),
      allPages(after=>api.reservations(org,{limit:100,after}))
    ])
    return {rows,items,bookings}
  },[client,api,org])
  const accept=useCallback((v:Awaited<ReturnType<typeof load>>)=>{
    setRows(v.rows);setItems(v.items);setBookings(v.bookings)
    setCached(cacheKey, { rows: v.rows, items: v.items, bookings: v.bookings })
  },[cacheKey])
  useEffect(()=>{let active=true;load().then(v=>{if(!active)return;accept(v)}).catch(e=>{if(active)setError(equipmentError(e,'load'))}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[load,accept])
  async function refresh(){setLoading(true);setError('');try{accept(await load())}catch(e){setError(equipmentError(e,'load'))}finally{setLoading(false)}}
  async function saved(row:EquipmentReport){
    invalidateCache(`reports:${org}`)
    invalidateCache(`dashboard:${org}`)
    if(adding){
      setFilter('active')
      if(row.severity==='high')invalidateCache(`inventory:${org}`)
    }
    setError('')
    setRows(v=>[row,...v.filter(r=>r.id!==row.id)])
    if(adding)router.push(`/reports/?report=${row.id}`)
    setAdding(false)
    toast.success(adding?'Report submitted.':'Report saved.')
    try{accept(await load())}catch(e){setError(equipmentError(e,'load'))}
  }
  const filterNames:Record<string,string>={active:'active',resolved:'resolved',all:''}
  const trigger=useRef<HTMLButtonElement>(null)
  const lastRow=useRef<string|null>(null)
  const heading=useRef<HTMLHeadingElement>(null)
  const current=rows.find(r=>r.id===selected),currentId=current?.id
  useEffect(()=>{
    if(adding){lastRow.current=null;return}
    if(currentId){
      lastRow.current=currentId
      heading.current?.focus({preventScroll:true})
      heading.current?.closest('main')?.scrollIntoView?.({block:'start'})
      return
    }
    if(!selected&&lastRow.current){
      (document.querySelector<HTMLElement>(`[data-report="${lastRow.current}"]`)??trigger.current)?.focus()
      lastRow.current=null
    }
  },[selected,currentId,adding])
  function cancelReport(){
    setAdding(false)
    requestAnimationFrame(()=>trigger.current?.focus())
  }
  const unknown=Boolean(error)&&!rows.length
  const visible=rows.filter(r=>filter==='all'||(filter==='resolved'?r.status==='resolved':r.status!=='resolved')).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))
  const {pageRows,pagination}=usePagination(visible,[org,filter])
  if(adding)return <main className="administration workspace-surface inventory-workspace">
    <div className="equipment-create report-create">
      {error&&!items.length?<><LoadError what="Equipment" message={error} onRetry={()=>void refresh()} retrying={loading}/><Button onClick={cancelReport}>Cancel</Button></>:
        loading&&!items.length?<><Skeleton label="Loading equipment…" variant="row" count={4}/><Button onClick={cancelReport}>Cancel</Button></>:<>
          {error&&<Notice kind="warning" action={<Button disabled={loading} onClick={()=>void refresh()}>Retry</Button>}>Showing cached equipment. {error}</Notice>}
          <ReportForm api={api} org={org} items={items} bookings={bookings} admin={admin} onSaved={saved} onCancel={cancelReport}/>
        </>}
    </div>
  </main>
  const problem=error&&(unknown?<LoadError what="Equipment reports" message={error} onRetry={()=>void refresh()} retrying={loading}/>:<Notice kind="warning" action={<Button disabled={loading} onClick={()=>void refresh()}>Retry</Button>}>Showing reports saved on this device. {error}</Notice>)
  if(selected)return <main className="administration workspace-surface inventory-workspace">
    <div className="inventory-profile report-page">
      <div className="inventory-profile-bar"><ButtonLink variant="link" href="/reports/"><HiOutlineArrowLeft aria-hidden="true"/>Back to reports</ButtonLink></div>
      {problem}
      {current?<ReportDetails key={current.id} api={api} org={org} admin={admin} report={current} item={items.find(i=>i.id===current.equipmentId)} heading={heading} onSaved={saved}/>
        :loading?<Skeleton label="Loading report…" variant="row" count={4}/>
        :!error&&<Notice kind="warning">This report couldn’t be found. It may belong to another organization.</Notice>}
    </div>
  </main>
  return <main className="administration workspace-surface"><header><div><h1>Equipment reports</h1></div><div className="administration-actions"><button disabled={loading} onClick={()=>void refresh()}>Refresh</button><Button ref={trigger} variant="primary" onClick={()=>{setAdding(true)}}><HiOutlinePlus aria-hidden="true"/>Report an issue</Button></div></header>
    {problem}
    <div className="equipment-filter-row"><label className="equipment-filter">Show reports<Select value={filter} onChange={e=>setFilter(e.target.value)}><option value="active">Active reports</option><option value="resolved">Resolved reports</option><option value="all">All reports</option></Select></label>{!loading&&!unknown&&<p className="inventory-result-count" aria-live="polite">{visible.length} of {rows.length} {rows.length===1?'report':'reports'}</p>}</div>
    <section className="administration-table">{loading&&!rows.length?<Skeleton label="Loading equipment reports…" variant="row" count={4}/>:<table><thead><tr><th>Issue / equipment</th><th>Severity</th><th>Status</th></tr></thead><tbody className="ws-stagger">{pageRows.map(r=><tr key={r.id}><td>{(()=>{const item=items.find(i=>i.id===r.equipmentId);return <div className="inventory-item">{item?<PhotoThumbnail api={api} organizationId={org} item={item}/>:<span className="inventory-thumb" aria-hidden="true"/>}<div><Link className="equipment-item-link" data-report={r.id} href={`/reports/?report=${r.id}`}>{r.title}</Link><small>{item?.name??'Equipment item'}</small></div></div>})()}</td><td>{label(r.severity)}</td><td>{label(r.status)}</td></tr>)}</tbody></table>}{!loading&&!unknown&&!visible.length&&<div className="equipment-empty">{rows.length?<><p>No {filterNames[filter]} reports.</p><Button onClick={()=>setFilter('all')}>Show all reports</Button></>:<p>No reports yet. Use Report an issue when gear is damaged or missing.</p>}</div>}<Pagination label="Equipment reports" pagination={pagination}/></section>
  </main>
}
function useCommandId(){const command=useRef<{key:string;id:string}|null>(null);return (value:unknown)=>{const key=JSON.stringify(value);if(command.current?.key!==key)command.current={key,id:crypto.randomUUID()};return command.current.id}}
const reportSteps = ['Equipment', 'Issue', 'Review']
const severityHints = {low:'Minor issue', medium:'Needs attention', high:'Unsafe or unusable'}
const reportMessages = {
  equipment:'Choose the equipment this report is about.',
  title:'Enter an issue title.',
  description:'Describe what happened.',
}
function ReportForm({api,org,items,bookings,onSaved,onCancel,admin}:{
  api:DatabaseApi; org:string; items:EquipmentRecord[]; bookings:EquipmentReservation[]
  onSaved:(r:EquipmentReport)=>Promise<void>; onCancel:()=>void; admin:boolean
}){
  const [step,setStep]=useState(0)
  const [query,setQuery]=useState('')
  const [equipmentId,setEquipment]=useState('')
  const [reservationId,setReservation]=useState('')
  const [title,setTitle]=useState('')
  const [description,setDescription]=useState('')
  const [severity,setSeverity]=useState<EquipmentReport['severity']>('medium')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [missing,setMissing]=useState<keyof typeof reportMessages|null>(null)
  const [leave,setLeave]=useState<(()=>void)|null>(null)
  const commandId=useCommandId()
  const dirty=Boolean(equipmentId||title||description||severity!=='medium')
  useUnsavedGuard(dirty,proceed=>{if(!busy)setLeave(()=>proceed)})

  const item=items.find(i=>i.id===equipmentId)
  const related=bookings.filter(r=>r.equipmentIds.includes(equipmentId))
  const reservation=related.find(r=>r.id===reservationId)
  const search=query.trim().toLowerCase()
  const matches=step===0&&search?items.filter(i=>i.name.toLowerCase().includes(search)||i.equipmentCode.toLowerCase().includes(search)):items
  const choices=item&&!matches.includes(item)?[item,...matches]:matches
  const gaps=[item?0:1,Number(!title.trim())+Number(!description.trim()),0]
  const problem=missing?{field:missing,message:reportMessages[missing]}:null
  const heading=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{
    heading.current?.focus({preventScroll:true})
    heading.current?.closest('.equipment-create')?.scrollIntoView?.({block:'start'})
  },[step])

  function showProblem(field:keyof typeof reportMessages){
    setMissing(field)
    document.getElementById('report-'+field)?.focus()
  }

  function go(target:number){
    if(busy||target===step)return
    setError('')
    if(target>step&&!item){showProblem('equipment');return}
    if(target===2&&gaps[1]){
      if(step===0){setStep(1);setMissing(null)}
      else showProblem(title.trim()?'description':'title')
      return
    }
    setMissing(null)
    setStep(target)
  }

  async function submit(e:FormEvent){
    e.preventDefault()
    if(busy)return
    if(step<2){go(step+1);return}
    if(!item){go(0);return}
    setBusy(true)
    setError('')
    try{
      const input={equipmentId,...(reservation?{reservationId:reservation.id}:{}),title:title.trim(),description:description.trim(),severity}
      await onSaved(await api.reports(org).create({...input,requestId:commandId(input)}))
    }catch(e){setError(equipmentError(e))}finally{setBusy(false)}
  }

  return <>
    {leave&&<ConfirmDialog title="Discard this report?" description="Your changes haven’t been submitted." cancelLabel="Keep editing" confirmLabel="Discard report"
      onCancel={()=>setLeave(null)} onConfirm={()=>{setLeave(null);leave()}}/>}
    <header><h1>Report an equipment issue</h1><span className="administration-hint">{dirty?'Unsaved changes':'New report'}</span></header>
    <form className="equipment-editor equipment-flow report-flow" noValidate onSubmit={submit}>
      <div className="production-page equipment-progress"><div className="production-steps">
        <WorkflowSteps label="Report steps" index={step} disabled={busy} onChange={go}
          steps={reportSteps.map((title,i)=>({
            title,missing:gaps[i],checked:i<step||(i===step&&!!missing),complete:i<step&&!gaps[i],
            fill:i>step?0:100-gaps[i]*(i===1?50:100),
          }))}/>
      </div></div>
      <section aria-labelledby="report-step-title">
        <p>Step {step+1} of 3</p>
        <h2 id="report-step-title" tabIndex={-1} ref={heading}>{['Which item has an issue?','Describe the issue','Review your report'][step]}</h2>
        {step===0&&(!items.length?<p>There’s no equipment in this organization yet. {admin?<Link href="/inventory/">Add equipment</Link>:'Ask an administrator to add equipment.'}</p>:
          <fieldset>
            <legend>Equipment</legend>
            <div className="inventory-search">
              <HiOutlineMagnifyingGlass aria-hidden="true"/>
              <input id="report-equipment" type="search" aria-label="Search equipment" placeholder="Search by name or equipment code"
                value={query} onChange={e=>setQuery(e.target.value)} {...invalidProps(problem,'equipment','report')}/>
            </div>
            {missing==='equipment'&&<FieldError id="report-equipment-error">{reportMessages.equipment}</FieldError>}
            {!matches.length&&<p role="status">No matches. Try another name or code.{item?' Your selection is still shown.':''}</p>}
            <div className="report-items" role="radiogroup" aria-label="Equipment">
              {choices.map(i=><label key={i.id} className="report-choice">
                <PhotoThumbnail api={api} organizationId={org} item={i}/>
                <span>{i.name}<small>{i.equipmentCode}</small></span>
                <input type="radio" name="equipment" required checked={equipmentId===i.id} value={i.id}
                  onChange={()=>{setEquipment(i.id);setReservation('');setMissing(null)}}/>
              </label>)}
            </div>
            <label>Related reservation (optional)
              <Select value={reservation?.id??''} disabled={!item} onChange={e=>setReservation(e.target.value)}>
                <option value="">No reservation</option>
                {related.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
              </Select>
            </label>
          </fieldset>)}
        {step===1&&<>
          <div className="equipment-review-row"><div><strong>{item?.name}</strong> · {item?.equipmentCode}</div><Button variant="link" onClick={()=>go(0)}>Change</Button></div>
          <fieldset>
            <label>Issue title
              <input id="report-title" required maxLength={120} placeholder="e.g. Loose HDMI port" value={title}
                onChange={e=>{setTitle(e.target.value);if(missing==='title')setMissing(null)}} {...invalidProps(problem,'title','report')}/>
            </label>
            {missing==='title'&&<FieldError id="report-title-error">{reportMessages.title}</FieldError>}
            <label>What happened?
              <textarea id="report-description" required rows={4} maxLength={4000} placeholder="Describe what you noticed and when it happened."
                value={description} onChange={e=>{setDescription(e.target.value);if(missing==='description')setMissing(null)}} {...invalidProps(problem,'description','report')}/>
            </label>
            {missing==='description'&&<FieldError id="report-description-error">{reportMessages.description}</FieldError>}
            <fieldset className="report-severity"><legend>Severity</legend>
              {(['low','medium','high'] as const).map(level=><label className="report-choice" key={level}>
                <input type="radio" name="severity" value={level} checked={severity===level} onChange={()=>setSeverity(level)}/>
                <span>{label(level)}<small>{severityHints[level]}</small></span>
              </label>)}
            </fieldset>
          </fieldset>
        </>}
        {step===2&&[
          ['Equipment',item?.name+' · '+item?.equipmentCode,reservation?.name??'No reservation'],
          ['Issue',title.trim(),description.trim()],
          ['Severity',label(severity),severityHints[severity]],
        ].map(([name,value,detail],i)=><div className="equipment-review-row" key={name}>
          <div><p>{name}</p><strong>{value}</strong><p className="equipment-report-description">{detail}</p></div>
          <Button variant="link" disabled={busy} aria-label={'Edit '+name.toLowerCase()} onClick={()=>go(i?1:0)}>Edit</Button>
        </div>)}
        {step>0&&severity==='high'&&<Notice kind="warning">High-severity reports place this item in maintenance until an administrator resolves the issue and restores service.</Notice>}
        {error&&<Notice kind="error">{error}</Notice>}
        <footer>
          <Button variant="link" disabled={busy} onClick={()=>dirty?setLeave(()=>onCancel):onCancel()}>Cancel</Button>
          {step>0&&<Button disabled={busy} onClick={()=>go(step-1)}>Back</Button>}
          <Button type="submit" variant="primary" disabled={busy||!items.length}>{busy?'Submitting…':['Next: Issue','Review report','Submit report'][step]}</Button>
        </footer>
      </section>
    </form>
  </>
}
function ReportDetails({api,org,admin,report:r,item,heading,onSaved}:{api:DatabaseApi;org:string;admin:boolean;report:EquipmentReport;item?:EquipmentRecord;heading:RefObject<HTMLHeadingElement>;onSaved:(r:EquipmentReport)=>Promise<void>}){
  const client=useMemo(()=>api.reports(org),[api,org]),[history,setHistory]=useState<EquipmentEvent[]>([]),[historyError,setHistoryError]=useState(''),[historyLoading,setHistoryLoading]=useState(true),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0),commandId=useCommandId(),toast=useToast()
  useEffect(()=>{let active=true;setHistoryError('');setHistoryLoading(true);allPages(after=>client.activity(r.id,after)).then(v=>{if(active){setHistory(v);setSending(list=>list.filter(e=>e.id.startsWith('pending:')))}}).catch(()=>{if(active)setHistoryError('Report activity couldn’t load.')}).finally(()=>{if(active)setHistoryLoading(false)});return()=>{active=false}},[client,r.id,r.version,reload])
  // A comment joins the discussion at once and stays until the reloaded history includes it; a failed post takes it back out and restores the text.
  const [sending,setSending]=useState<EquipmentEvent[]>([])
  async function comment(e:FormEvent){e.preventDefault();if(busy)return;const text=message,id=crypto.randomUUID(),pending:EquipmentEvent={id:`pending:${id}`,actorName:'You',reservationId:null,equipmentId:null,reportId:r.id,kind:'commented',details:{message:text},createdAt:new Date().toISOString()}
    setBusy(true);setError('');setSending(v=>[...v,pending]);setMessage('')
    try{await client.comment(r.id,text,commandId({message:text,reload}));setSending(v=>v.map(e=>e.id===pending.id?{...e,id:`sent:${id}`}:e));setReload(v=>v+1);toast.success('Comment added.',{id:'report-comment'})}
    catch(e){setSending(v=>v.filter(e=>e.id!==pending.id));setMessage(m=>m||text);setError(equipmentError(e))}finally{setBusy(false)}}
  return <>
    <section className="inventory-overview">
      <div className="inventory-picture">
        {item?.photoId?<PrivatePhoto key={`${item.id}:${item.photoId}`} api={api} organizationId={org} item={item}/>
          :<><HiOutlineCamera aria-hidden="true"/>No photo</>}
      </div>
      <div className="inventory-description">
        <div className="inventory-title">
          <h1 ref={heading} tabIndex={-1}>{r.title}</h1>
          <StatusLabel tone={r.status==='resolved'?'success':r.status==='in_progress'?'accent':'warning'}>{label(r.status)}</StatusLabel>
        </div>
        <p>Reported {dateTimeLabel(r.createdAt)}</p>
        <p className="equipment-report-description">{r.description}</p>
        <dl className="inventory-facts">
          <div><dt>Equipment</dt><dd>{item?.name??'Equipment item'}</dd></div>
          <div><dt>Severity</dt><dd>{label(r.severity)}</dd></div>
          {item&&<div><dt>Service status</dt><dd>{label(item.status)}</dd></div>}
          {r.reservationId&&<div><dt>Reservation</dt><dd><Link href={`/reservations/?reservation=${r.reservationId}`}>View related reservation</Link></dd></div>}
        </dl>
      </div>
    </section>
    {r.resolution&&<section><h2>Resolution / progress notes</h2><p className="equipment-report-description">{r.resolution}</p></section>}
    {admin&&<ResolutionForm key={r.id+':'+r.version} api={api} org={org} report={r} onSaved={onSaved}/>}
    <section><h2>Discussion & history</h2>{historyError&&<Notice compact kind="error" action={<Button onClick={()=>setReload(v=>v+1)}>Retry activity</Button>}>{historyError}</Notice>}{historyLoading&&!history.length&&!sending.length&&<Skeleton label="Loading activity…" variant="row" count={2}/>}<ol className="equipment-history ws-stagger">{[...history,...sending].sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).map(event=>{const waiting=event.id.startsWith('pending:');return <li key={event.id} className={waiting?'is-sending':undefined} aria-busy={waiting||undefined}><strong>{label(event.kind)}</strong><small>{event.actorName}, {waiting?'Sending…':dateTimeLabel(event.createdAt)}</small>{typeof event.details.message==='string'&&<p className="equipment-report-description">{event.details.message}</p>}{typeof event.details.status==='string'&&<p>{label(event.details.status)}</p>}{typeof event.details.resolution==='string'&&<p className="equipment-report-description">{event.details.resolution}</p>}</li>})}</ol><form className="equipment-editor" noValidate onSubmit={comment}><fieldset disabled={busy}><label>Add a comment<textarea value={message} onChange={e=>setMessage(e.target.value)} maxLength={4000} required/></label>{error&&<Notice compact kind="error">{error}</Notice>}<button disabled={busy||!message.trim()}>{busy?'Saving comment…':'Post comment'}</button></fieldset></form></section>
  </>
}
function ResolutionForm({api,org,report:r,onSaved}:{api:DatabaseApi;org:string;report:EquipmentReport;onSaved:(r:EquipmentReport)=>Promise<void>}){
  const [status,setStatus]=useState(r.status),[resolution,setResolution]=useState(r.resolution),[restoreService,setRestore]=useState(false),[condition,setCondition]=useState('good'),[busy,setBusy]=useState(false),[error,setError]=useState(''),commandId=useCommandId()
  const [needsNote,setNeedsNote]=useState(false)
  async function submit(e:FormEvent){e.preventDefault();if(busy)return;if(status==='resolved'&&!resolution.trim()){setNeedsNote(true);document.getElementById(`resolution-${r.id}`)?.focus();return}setBusy(true);setError('');try{const input={version:r.version,status,resolution,restoreService,...(restoreService?{condition:condition as UpdateEquipmentReport['condition']}:{})};await onSaved(await api.reports(org).update(r.id,{...input,requestId:commandId(input)}))}catch(e){setError(equipmentError(e))}finally{setBusy(false)}}
  return <section><h2>Review & resolution</h2><form className="equipment-editor" noValidate onSubmit={submit}><fieldset disabled={busy}><label>Report status<Select value={status} onChange={e=>{setStatus(e.target.value as EquipmentReport['status']);setRestore(false)}}><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></Select></label><label>Resolution or progress notes{status==='resolved'&&<span className="ws-sr-only"> (required to resolve)</span>}<textarea id={`resolution-${r.id}`} value={resolution} onChange={e=>{setResolution(e.target.value);setNeedsNote(false)}} maxLength={4000} required={status==='resolved'} aria-invalid={needsNote||undefined} aria-describedby={needsNote?`resolution-${r.id}-error`:undefined}/></label>{needsNote&&<FieldError id={`resolution-${r.id}-error`}>Describe the fix or outcome before resolving the report.</FieldError>}{status==='resolved'&&<><label className="administration-checkbox"><input type="checkbox" checked={restoreService} onChange={e=>setRestore(e.target.checked)}/>Restore equipment to service</label>{restoreService&&<label>Repaired condition<Select value={condition} onChange={e=>setCondition(e.target.value)}>{equipmentConditions.filter(c=>c!=='damaged').map(c=><option key={c} value={c}>{label(c)}</option>)}</Select></label>}<p className="administration-hint">Restoring service requires all high-severity issues to be resolved. Resolving alone leaves the current service status unchanged.</p></>}{status!=='resolved'&&r.severity==='high'&&<p className="administration-hint">An open high-severity issue keeps this equipment in maintenance.</p>}{error&&<Notice compact kind="error">{error}</Notice>}<button className="ws-button-primary" disabled={busy}>{busy?'Saving resolution…':'Save report status'}</button></fieldset></form></section>
}
