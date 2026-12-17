'use client'
import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react'
import { PageHeader, Notice, Button, MoreLink, Skeleton, TableRegion, ButtonLink } from '../../components/workspace/WorkspaceUI'
import Link from 'next/link'
import {HiOutlinePlus} from 'react-icons/hi2'
import {allPages,dashboardKey,equipmentError,useLiveOrganization,type DatabaseApi} from './live'
import type {EquipmentRecord,EquipmentReport,EquipmentReservation} from '../../types/equipment'
import type {AppAlert} from '../../types/alerts'
import {reservationLabel} from './Reservations'
import {sentenceCase} from '../../utils/sentenceCase'
import {getCached,setCached} from '../../api/cache'
import { dateTimeLabel } from '../../format'
type SectionErrors = { items?: string; bookings?: string; reports?: string; alerts?: string }
export default function LiveDashboard({statistics=false,production}:{statistics?:boolean;production?:ReactNode}){const c=useLiveOrganization();if(c&&statistics&&!c.admin)return <main className="administration"><h1>Statistics</h1><p>Organization administrators can view organization statistics.</p></main>;return c?<DashboardWorkspace key={c.organization.id} api={c.api} org={c.organization.id} admin={c.admin} statistics={statistics} production={production}/>:<main className="administration"><h1>StudioStack</h1><p>Select an active organization in your account to open the workspace.</p></main>}
function DashboardWorkspace({api,org,admin,statistics,production}:{api:DatabaseApi;org:string;admin:boolean;statistics:boolean;production?:ReactNode}){
 const [items,setItems]=useState(()=>getCached<EquipmentRecord[]>(dashboardKey(org,'items')))
 const [bookings,setBookings]=useState(()=>getCached<EquipmentReservation[]>(dashboardKey(org,'bookings')))
 const [reports,setReports]=useState(()=>getCached<EquipmentReport[]>(dashboardKey(org,'reports')))
 const [alerts,setAlerts]=useState(()=>getCached<AppAlert[]>(dashboardKey(org,'alerts')))
 const [loading,setLoading]=useState(true),[globalError,setGlobalError]=useState(''),[errors,setErrors]=useState<SectionErrors>({})
 const [retrying,setRetrying]=useState<string|null>(null)
 // Only the newest load may write, so a response for a previous organization never lands after a switch.
 const generation=useRef(0)

 const load=useCallback(async()=>{
  if(statistics&&!admin)return
  const current=++generation.current
  setLoading(true);setGlobalError('')
  const [itemsRes,bookingsRes,reportsRes,alertsRes]=await Promise.allSettled([
    allPages(after=>api.inventory(org,{limit:100,after})),
    allPages(after=>api.reservations(org,{limit:100,after})),
    allPages(after=>api.reports(org).list(after)),
    allPages(after=>api.alerts(org).list(after))
  ])
  if(current!==generation.current)return
  const errs:SectionErrors={}

  if(itemsRes.status==='fulfilled'){setItems(itemsRes.value);setCached(dashboardKey(org,'items'),itemsRes.value)}else{errs.items=equipmentError(itemsRes.reason)}
  if(bookingsRes.status==='fulfilled'){setBookings(bookingsRes.value);setCached(dashboardKey(org,'bookings'),bookingsRes.value)}else{errs.bookings=equipmentError(bookingsRes.reason)}
  if(reportsRes.status==='fulfilled'){setReports(reportsRes.value);setCached(dashboardKey(org,'reports'),reportsRes.value)}else{errs.reports=equipmentError(reportsRes.reason)}
  if(alertsRes.status==='fulfilled'){setAlerts(alertsRes.value);setCached(dashboardKey(org,'alerts'),alertsRes.value)}else{errs.alerts=equipmentError(alertsRes.reason)}
  setErrors(errs)
  if(itemsRes.status==='rejected'||bookingsRes.status==='rejected'){setGlobalError(errs.items||errs.bookings||'The service is unavailable. Refresh to check whether your changes were saved.')}
  setLoading(false)
 },[api,org,admin,statistics])

 useEffect(()=>{
  const lifecycle=generation
  void load()
  return()=>{lifecycle.current++}
 },[load])
 async function refresh(){await load()}

 async function retrySection(section:'items'|'bookings'|'reports'|'alerts'){
  setRetrying(section)
  try{
    if(section==='items'){const res=await allPages(after=>api.inventory(org,{limit:100,after}));setItems(res);setCached(dashboardKey(org,'items'),res);setErrors(p=>({...p,items:undefined}))}
    else if(section==='bookings'){const res=await allPages(after=>api.reservations(org,{limit:100,after}));setBookings(res);setCached(dashboardKey(org,'bookings'),res);setErrors(p=>({...p,bookings:undefined}))}
    else if(section==='reports'){const res=await allPages(after=>api.reports(org).list(after));setReports(res);setCached(dashboardKey(org,'reports'),res);setErrors(p=>({...p,reports:undefined}))}
    else if(section==='alerts'){const res=await allPages(after=>api.alerts(org).list(after));setAlerts(res);setCached(dashboardKey(org,'alerts'),res);setErrors(p=>({...p,alerts:undefined}))}
  }catch(e){setErrors(p=>({...p,[section]:equipmentError(e)}))}
  finally{setRetrying(null)}
 }

 if(statistics&&!admin)return <main className="administration"><h1>Statistics</h1><p>Organization administrators can view organization statistics.</p></main>
 const active=bookings?.filter(r=>r.status==='confirmed'&&r.fulfillmentStatus!=='returned'&&(Date.parse(r.endsAt)>Date.now()||r.fulfillmentStatus==='checked_out'))??[]
 const upcoming=active.filter(r=>Date.parse(r.endsAt)>Date.now()||r.fulfillmentStatus==='checked_out').sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt))
 const overdue=active.filter(r=>r.fulfillmentStatus==='checked_out'&&Date.parse(r.endsAt)<Date.now())
 const openReports=reports?.filter(r=>r.status!=='resolved')??[]
 const unreadAlerts=alerts?.filter(a=>!a.readAt).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))??[]
 const categories=[...new Set(items?.map(i=>i.category)??[])].sort()
 const months=Array.from({length:6},(_,i)=>{const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-5+i);return {key:d.getFullYear()+'-'+d.getMonth(),label:d.toLocaleDateString(undefined,{month:'short',year:'numeric'}),count:bookings?.filter(r=>{const start=new Date(r.startsAt);return r.status==='confirmed'&&start.getFullYear()===d.getFullYear()&&start.getMonth()===d.getMonth()}).length??0}}),max=Math.max(1,...months.map(m=>m.count))
 const hasAnyData=items!==null&&bookings!==null

 const summary=hasAnyData&&<dl className="equipment-summary ws-stagger" aria-label={org==='preview'?'Preview workspace summary':'Live workspace summary'}>
      <div><dt>Available equipment</dt><dd>{items!==null?items.filter(i=>i.status==='available'&&!i.checkedOut).length:errors.items?'–':'…'}<small>{items!==null?`of ${items.length} items`:errors.items?'Unavailable':'Loading…'}</small></dd></div>
      <div><dt>{admin?'Active reservations':'Your active reservations'}</dt><dd>{bookings!==null?active.length:errors.bookings?'–':'…'}</dd></div>
      <div><dt>Overdue returns</dt><dd>{bookings!==null?overdue.length:errors.bookings?'–':'…'}</dd></div>
      <div><dt>Open equipment reports</dt><dd>{reports!==null?openReports.length:errors.reports?'–':'…'}</dd></div>
    </dl>
 return <main className={statistics?'administration':'dashboard-page administration live-dashboard'}>
  <PageHeader title={statistics?'Equipment statistics':'Home'} actions={<><Button disabled={loading} onClick={()=>void refresh()}>{loading?'Refreshing…':'Refresh'}</Button><ButtonLink variant="primary" href={statistics?'/create-reservation/':'/production/'}>{statistics?<><HiOutlinePlus aria-hidden="true"/>Book gear</>:'Open production'}</ButtonLink></>}/>
  {!statistics&&production&&<div className="ws-tray" role="group" aria-labelledby="home-tray-production"><p className="ws-tray-label" id="home-tray-production">Production</p>{production}</div>}
  {globalError&&<Notice kind="error">{globalError}</Notice>}
  {loading&&!hasAnyData&&<Skeleton label="Loading workspace…" variant="tile" count={4}/>}
  <>
    {statistics?<>{summary}
      <section><h2>Bookings by month</h2>
        {errors.bookings?<div className="section-inline-error"><p role="alert">{errors.bookings}</p><button disabled={retrying==='bookings'} onClick={()=>retrySection('bookings')}>{retrying==='bookings'?'Retrying…':'Retry reservations'}</button></div>:bookings===null&&loading?<Skeleton label="Loading reservations…" variant="row" count={4}/>:<ol className="equipment-chart ws-enter" aria-label="Confirmed reservations by month">{months.map(m=><li key={m.key}><span>{m.label}</span><div><span style={{width:Math.max(m.count?1:0,m.count/max*100)+'%'}}/></div><strong>{m.count}</strong></li>)}</ol>}
      </section>
      <section><h2>Equipment by category</h2>
        {errors.items?<div className="section-inline-error"><p role="alert">{errors.items}</p><button disabled={retrying==='items'} onClick={()=>retrySection('items')}>{retrying==='items'?'Retrying…':'Retry inventory'}</button></div>:items===null&&loading?<Skeleton label="Loading inventory…" variant="row" count={4}/>:<TableRegion label="Equipment by category"><table className="ws-numeric-table"><thead><tr><th>Category</th><th>Total</th><th>Checked out</th><th>Out of service</th></tr></thead><tbody className="ws-stagger">{categories.map(category=>{const catItems=items!.filter(i=>i.category===category);return <tr key={category}><td>{category}</td><td>{catItems.length}</td><td>{catItems.filter(i=>i.checkedOut).length}</td><td>{catItems.filter(i=>i.status!=='available').length}</td></tr>})}</tbody></table></TableRegion>}
      </section>
    </>:<>
      <div className="ws-tray" role="group" aria-labelledby="home-tray-equipment"><p className="ws-tray-label" id="home-tray-equipment">Equipment</p>
        {summary}
        <section><div className="equipment-section-heading"><h2>Pickup & return</h2><MoreLink href="/reservations/">All reservations</MoreLink></div>
          {errors.bookings?<div className="section-inline-error"><p role="alert">{errors.bookings}</p><button disabled={retrying==='bookings'} onClick={()=>retrySection('bookings')}>{retrying==='bookings'?'Retrying…':'Retry reservations'}</button></div>:bookings===null&&loading?<Skeleton label="Loading reservations…" variant="row" count={4}/>:<><TableRegion label="Pickups and returns" className="equipment-handoff-table"><table><thead><tr><th>Reservation</th><th>When</th><th>Status</th><th>Action</th></tr></thead><tbody className="ws-stagger">{upcoming.slice(0,8).map(r=><tr key={r.id}><td><Link href={`/reservations/?reservation=${r.id}`}>{r.name}</Link></td><td>{dateTimeLabel(r.startsAt)}<small>Return {dateTimeLabel(r.endsAt)}</small></td><td>{reservationLabel(r)}{overdue.some(o=>o.id===r.id)&&<small className="equipment-overdue">Overdue</small>}</td><td><Link href={`/check-in-out/?reservation=${r.id}`}>{r.fulfillmentStatus==='checked_out'?'Return':'Check out'}<span className="ws-sr-only"> for {r.name}</span></Link></td></tr>)}</tbody></table></TableRegion>{!upcoming.length&&<p className="equipment-empty">No upcoming pickups or returns.</p>}</>}
        </section>
        <section><div className="equipment-section-heading"><h2>Equipment needing attention</h2><MoreLink href="/reports/">All reports</MoreLink></div>
          {errors.reports?<div className="section-inline-error"><p role="alert">{errors.reports}</p><button disabled={retrying==='reports'} onClick={()=>retrySection('reports')}>{retrying==='reports'?'Retrying…':'Retry reports'}</button></div>:reports===null&&loading?<Skeleton label="Loading reports…"/>:<>
          <ul className="administration-list">{openReports.slice(0,5).map(r=><li key={r.id}><Link href={`/report-summary/?report=${r.id}`}>{r.title}</Link><span>{sentenceCase(r.severity)} severity, {sentenceCase(r.status.replaceAll('_',' '))}</span></li>)}</ul>{!openReports.length&&<p className="equipment-empty">No open equipment reports.</p>}</>}
        </section>
      </div>
      <section><div className="equipment-section-heading"><h2>Your unread alerts</h2><MoreLink href="/alerts/">All alerts / email preferences</MoreLink></div>
        {errors.alerts?<div className="section-inline-error"><p role="alert">{errors.alerts}</p><button disabled={retrying==='alerts'} onClick={()=>retrySection('alerts')}>{retrying==='alerts'?'Retrying…':'Retry alerts'}</button></div>:alerts===null&&loading?<Skeleton label="Loading alerts…"/>:<>
        <ul className="equipment-dashboard-alerts">{unreadAlerts.slice(0,5).map(a=><li key={a.id}><strong>{a.title}</strong><p>{a.message}</p><Link href="/alerts/">Open in Alerts<span className="ws-sr-only">: {a.title}</span></Link></li>)}</ul>{!unreadAlerts.length&&<p className="equipment-empty">You’re caught up.</p>}</>}
      </section>
    </>}
  </>
 </main>
}
