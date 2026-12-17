import {PreviewError} from './errors'
import type {createDatabaseApiClient} from '../api/database'
import type {EquipmentRecord,EquipmentReservation,EquipmentEvent,EquipmentReport,CreateEquipmentReport,FulfillReservation} from '../types/equipment'
import type {CreateReservation,ApiOrganization} from '../types/database-api'
import {checkInProximity,checkInProximityMessage} from '../types/campus'
import {isOverdue,isServiceable} from '../equipment/reservationPolicy'
import {createPreviewProductionClient,readPreviewProductionState} from '../production/preview'
import {productionReadiness} from '../production/readiness'
import {createPreviewAccounts} from './accounts'
import {defaultPreviewPerson} from './people'
import {previewFileUrl,previewPhotoKey,readPreviewFile} from './media'
import {readWorkspace,mutateWorkspace,memberFor,previewIdentity,previewAdmin,requirePreviewAdmin,previewVersion,previewReceipt,addPreviewAlert,previewActivity,type PreviewWorkspace} from './workspace'
export type PreviewDatabase=ReturnType<typeof createDatabaseApiClient>
const page=<T>(items:T[])=>({items:structuredClone(items),nextCursor:null})
const missing=():never=>{throw new PreviewError('This preview record is unavailable.')}
const text=(value:string,max:number)=>{if(!value.trim()||value.length>max)throw new PreviewError('Check the required fields and text length.');return value.trim()}
const history=(r:EquipmentReservation)=>r.status==='cancelled'||r.fulfillmentStatus==='returned'||Date.parse(r.endsAt)<=Date.now()&&r.fulfillmentStatus!=='checked_out'
function event(s:PreviewWorkspace,person:string,kind:string,details:Record<string,unknown>,refs:Partial<Pick<EquipmentEvent,'reservationId'|'equipmentId'|'reportId'>>={}){const e:EquipmentEvent={id:crypto.randomUUID(),actorName:memberFor(person,s).displayName??'Preview teammate',kind,details,createdAt:new Date().toISOString(),reservationId:null,equipmentId:null,reportId:null,...refs};s.events.push(e);return e}
function notifyReport(s:PreviewWorkspace,report:EquipmentReport,e:EquipmentEvent){for(const m of s.members.filter(m=>m.status==='active'&&(['owner','admin'].includes(m.role)||m.id===report.reportedBy)))addPreviewAlert(s,m.id,'report_update','Equipment report updated',report.title,`/report-summary/?report=${report.id}`,'report:'+e.id)}
function reportCreated(s:PreviewWorkspace,person:string,input:CreateEquipmentReport){
 const item=s.inventory.find(i=>i.id===input.equipmentId)??missing(),now=new Date().toISOString()
 const r:EquipmentReport={id:crypto.randomUUID(),equipmentId:item.id,reservationId:input.reservationId??null,reportedBy:person,title:text(input.title,120),description:text(input.description,4000),severity:input.severity,status:'open',resolution:'',resolvedBy:null,resolvedAt:null,version:1,createdAt:now,updatedAt:now};s.reports.push(r)
 if(r.severity==='high'&&item.status!=='retired'){item.status='maintenance';item.version++}
 notifyReport(s,r,event(s,person,'report_created',{title:r.title,severity:r.severity},{reportId:r.id,equipmentId:item.id,reservationId:r.reservationId}));return r
}
function occupancyStart(r:EquipmentReservation) {
 return r.checkedOutAt && Date.parse(r.checkedOutAt)<Date.parse(r.startsAt)?r.checkedOutAt:r.startsAt
}
function validateBooking(s:PreviewWorkspace,person:string,input:CreateReservation,old?:EquipmentReservation){
 const newBooking=!old||old.fulfillmentStatus==='reserved'&&Date.parse(old.endsAt)<=Date.now()
 if(newBooking&&!previewAdmin(person,s)&&s.reservations.some(r=>r.userId===person&&isOverdue(r)))throw new PreviewError('Return your overdue equipment before making a new reservation.');
 if(!input.equipmentIds.length||input.equipmentIds.length>50||new Set(input.equipmentIds).size!==input.equipmentIds.length)throw new PreviewError('Select 1 to 50 different equipment items.')
 const start=Date.parse(input.startsAt),end=Date.parse(input.endsAt)
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end<=Date.now()||!old&&start<Date.now()||end-start>s.settings.reservationDays*86400000)throw new PreviewError(`Choose valid dates within ${s.settings.reservationDays} days.`)
 if(input.clientAccountId){const clients=readPreviewProductionState(s).clients??[];if(!clients.some(c=>c.id===input.clientAccountId&&(!c.deletedAt||old?.clientAccountId===c.id)))throw new PreviewError('Choose an active client account.')}
 for(const id of input.equipmentIds){const item=s.inventory.find(i=>i.id===id);if(!item||!isServiceable(item))throw new PreviewError('Selected equipment is unavailable.');if(s.reservations.some(r=>r.id!==old?.id&&r.status==='confirmed'&&r.fulfillmentStatus!=='returned'&&r.equipmentIds.includes(id)&&(isOverdue(r)||Date.parse(occupancyStart(r))<end&&Date.parse(r.endsAt)>start)))throw new PreviewError('Equipment is already reserved or overdue on another checkout.')}
}
export function createPreviewDatabaseApi(person=defaultPreviewPerson):PreviewDatabase {
 const current=()=>{const s=readWorkspace();memberFor(person,s);return s}
 const production=createPreviewProductionClient(person)
 const reservationAccess=(s:PreviewWorkspace)=>{
  const admin=previewAdmin(person,s)
  return {admin,lead:admin||readPreviewProductionState(s).settings.reviewerIds.includes(person)}
 }
 const reservation=(s:PreviewWorkspace,id:string,write=false)=>{
  const row=s.reservations.find(r=>r.id===id)??missing(),{admin,lead}=reservationAccess(s)
  if(!admin&&row.userId!==person&&(write||!lead))return missing()
  if(!lead&&history(row))return missing()
  return row
 }
 const mutate=<T>(input:unknown,requestId:string,run:(s:PreviewWorkspace)=>T)=>mutateWorkspace(s=>{memberFor(person,s);return previewReceipt(s,person,requestId,input,()=>run(s))})
 const handoff=(id:string,input:FulfillReservation,returning:boolean)=>mutate({id,input:{...input,location:undefined},returning},input.requestId,s=>{
  const r=reservation(s,id,true);previewVersion(r,input.version)
  const area=s.settings.checkInArea;if(area){if(!input.location)throw new PreviewError('Share your location to check equipment out or in.');const proximity=checkInProximity(area,input.location);if(!proximity.allowed)throw new PreviewError(checkInProximityMessage(area,proximity))}
  if(r.status!=='confirmed'||(returning?r.fulfillmentStatus!=='checked_out':r.fulfillmentStatus!=='reserved'||Date.parse(r.startsAt)>Date.now()+15*60000||Date.parse(r.endsAt)<=Date.now()))throw new PreviewError('This reservation is not ready for pickup or return.')
  const now=Date.now()
  if(!returning&&Date.parse(r.startsAt)>now&&s.reservations.some(other=>other.id!==r.id&&other.status==='confirmed'&&other.fulfillmentStatus==='reserved'&&Date.parse(other.startsAt)<Date.parse(r.startsAt)&&Date.parse(other.endsAt)>now&&other.equipmentIds.some(i=>r.equipmentIds.includes(i))))throw new PreviewError('Another reservation still has this equipment booked.')
  const selected=new Set(input.conditions.map(c=>c.equipmentId))
  const partial=returning&&input.partial===true
  if(!selected.size||selected.size!==input.conditions.length||input.conditions.some(c=>!r.equipmentIds.includes(c.equipmentId))||(partial?selected.size>=r.equipmentIds.length:selected.size!==r.equipmentIds.length))throw new PreviewError('Record the condition of every reserved item.')
  for(const c of input.conditions){const item=s.inventory.find(i=>i.id===c.equipmentId)??missing()
    const units=[...c.present??[],...c.missing??[]]
    const expected=item.kitComponents??[]
    if(units.length!==expected.length||!expected.every(name=>units.includes(name))||(!returning&&c.missing?.length))throw new PreviewError('Verify all components.')
    if(!returning&&(!isServiceable(item)||c.condition==='damaged'||s.reservations.some(other=>other.id!==id&&other.fulfillmentStatus==='checked_out'&&other.equipmentIds.includes(item.id))))throw new PreviewError('Equipment is damaged, unavailable or still checked out.');item.condition=c.condition;item.version++;if(returning&&(c.condition==='damaged'||c.missing?.length))reportCreated(s,person,{equipmentId:item.id,reservationId:id,title:`${item.name} returned damaged`.slice(0,120),description:c.missing?.length?'Missing: '+c.missing.join(', '):c.notes||'Damage recorded during return.',severity:'high',requestId:crypto.randomUUID()})}
  if(partial){
    r.originalEquipmentIds??=[...r.equipmentIds]
    r.equipmentIds=r.equipmentIds.filter(id=>!selected.has(id))
  }else if(returning){
    r.fulfillmentStatus='returned'
    r.returnedAt=new Date().toISOString()
    r.equipmentIds=r.originalEquipmentIds??r.equipmentIds
  }else{
    r.fulfillmentStatus='checked_out'
    r.checkedOutAt=new Date().toISOString()
  }
  r.version++;event(s,person,returning?'returned':'checked_out',{conditions:input.conditions,simulatedLocation:true},{reservationId:id});return r
 })
 const organizations=async()=>{const s=readWorkspace(),m=previewIdentity(person,s);const logoUrl=s.settings.logoPhotoId?(await previewFileUrl(previewPhotoKey(s.settings.logoPhotoId))).url:undefined;return page<ApiOrganization>(m.status==='active'?[{id:'preview',name:s.settings.name,slug:'preview',role:m.role,logoUrl,checkInArea:s.settings.checkInArea}]:[])}
 return {
  me:async()=>{const s=readWorkspace(),m=previewIdentity(person,s);return {id:m.id,email:m.email,displayName:m.displayName,onboardedAt:s.onboarded?.[person]??(m.status==='active'?'2026-01-01T00:00:00.000Z':null)}},
  register:async displayName=>mutateWorkspace(s=>{const m=previewIdentity(person,s);if(displayName)m.displayName=text(displayName,120);return {id:m.id,email:m.email,displayName:m.displayName,onboardedAt:s.onboarded?.[person]??null}}),
  completeOnboarding:async()=>mutateWorkspace(s=>{const m=memberFor(person,s),onboardedAt=new Date().toISOString();(s.onboarded??={})[person]=onboardedAt;return {id:m.id,email:m.email,displayName:m.displayName,onboardedAt}}),
  deleteAccount:async()=>mutateWorkspace(s=>{const m=memberFor(person,s);if(m.role==='owner'&&!s.members.some(other=>other.id!==person&&other.role==='owner'&&other.status==='active'))throw new PreviewError('Make another teammate an owner before deleting this preview account.');m.status='suspended';m.email=null;m.displayName=null;m.version++;return {deleted:true as const}}),
  searchOrganizations:async query=>{const s=readWorkspace(),m=previewIdentity(person,s);return {items:s.settings.name.toLowerCase().includes(query.trim().toLowerCase())?[{organizationId:'preview',name:s.settings.name,location:s.settings.location??null,policy:m.status==='active'?'member' as const:s.invitations.some(i=>i.email===m.email&&i.status==='pending')?'invite' as const:s.requests.some(r=>r.userId===person&&r.status==='pending')?'pending' as const:s.domains.some(d=>d.autoJoin&&m.email?.endsWith('@'+d.domain))?'open' as const:'request' as const}]:[]}},
  organizations,
  members:async()=>page(current().members),
  accounts:()=>createPreviewAccounts(person),production:()=>production,
  inventory:async()=>{
   const s=current()
   const checkedOut=new Set(s.reservations.filter(r=>r.status==='confirmed'&&r.fulfillmentStatus==='checked_out').flatMap(r=>r.equipmentIds))
   return page(s.inventory.map(i=>({...i,checkedOut:checkedOut.has(i.id)})))
  },
  createEquipment:async(_org,input)=>mutateWorkspace(s=>{requirePreviewAdmin(person,s);if(s.inventory.some(i=>i.equipmentCode.toUpperCase()===input.equipmentCode.toUpperCase()))throw new PreviewError('Equipment code already exists.');if(input.photoId&&!s.photos[input.photoId]?.ready)throw new PreviewError('Complete the photo upload first.');const row:EquipmentRecord={...input,id:crypto.randomUUID(),name:text(input.name,120),status:'available',condition:'good',version:1,checkedOut:false,photoId:input.photoId??null,createdAt:new Date().toISOString()};s.inventory.push(row);return row}),
  deleteEquipment:async(_org,id,version)=>mutateWorkspace(s=>{
   requirePreviewAdmin(person,s)
   const row=s.inventory.find(i=>i.id===id)??missing()
   previewVersion(row,version)
   if(row.checkedOut||s.reservations.some(r=>r.equipmentIds.includes(id)||r.originalEquipmentIds?.includes(id))
    ||s.reports.some(r=>r.equipmentId===id)
    ||s.events.some(e=>e.equipmentId===id||(e.kind==='reservation_edited'&&Array.isArray(e.details.previousEquipmentIds)&&e.details.previousEquipmentIds.includes(id))))
    throw new PreviewError('This item has history. Archive it instead to keep its records.')
   s.inventory=s.inventory.filter(i=>i.id!==id)
   return {id}
  }),
  updateEquipment:async(_org,id,input)=>mutateWorkspace(s=>{requirePreviewAdmin(person,s);const row=s.inventory.find(i=>i.id===id)??missing();if('equipmentCode' in input)throw new PreviewError('Equipment codes cannot be changed.');previewVersion(row,input.version);if(input.status&&input.status!=='available'&&s.reservations.some(r=>r.status==='confirmed'&&r.fulfillmentStatus!=='returned'&&r.equipmentIds.includes(id)&&(Date.parse(r.endsAt)>Date.now()||r.fulfillmentStatus==='checked_out')))throw new PreviewError('Cancel bookings and return equipment before archiving or taking it out of service.');if(input.status==='available'&&row.condition==='damaged')throw new PreviewError('Record a repaired condition before restoring service.');if(input.status==='available'&&s.reports.some(r=>r.equipmentId===id&&r.severity==='high'&&r.status!=='resolved'))throw new PreviewError('Resolve high-severity reports before restoring service.');if(input.photoId&&!s.photos[input.photoId]?.ready)throw new PreviewError('Complete the photo upload first.');if(input.status&&input.status!==row.status)event(s,person,'equipment_status_changed',{from:row.status,to:input.status},{equipmentId:id});Object.assign(row,input,{version:row.version+1});return row}),
  reservations:async(_org:string,options?:{open?:boolean})=>{
   const s=current(),{admin,lead}=reservationAccess(s)
   const visible=s.reservations.filter(r=>lead ? !options?.open||!history(r) : r.userId===person&&!history(r))
   return page(visible.map(r=>({...r,readOnly:!admin&&r.userId!==person})))
  },
  reservation:async(_org,id)=>{const s=current(),r=reservation(s,id);return {...structuredClone(r),readOnly:!previewAdmin(person,s)&&r.userId!==person}},
  createReservation:async(_org,input)=>mutate(input,input.requestId,s=>{validateBooking(s,person,input);const r:EquipmentReservation={...input,id:crypto.randomUUID(),userId:person,name:text(input.name,120),status:'confirmed',fulfillmentStatus:'reserved',version:1,createdAt:new Date().toISOString(),checkedOutAt:null,returnedAt:null};s.reservations.push(r);event(s,person,'reservation_created',{name:r.name},{reservationId:r.id});return r}),
  cancelReservation:async(_org,id,version)=>mutateWorkspace(s=>{memberFor(person,s);const r=s.reservations.find(r=>r.id===id)??missing();if(!previewAdmin(person,s)&&r.userId!==person)return missing();if(r.status==='cancelled'&&r.version===version+1)return r;previewVersion(r,version);if(r.fulfillmentStatus!=='reserved')throw new PreviewError('Return equipment before closing this reservation.');if(r.status!=='cancelled'){r.status='cancelled';r.version++;event(s,person,'reservation_cancelled',{}, {reservationId:id})}return r}),
  equipment:()=>({
   availability:async(startsAt,endsAt)=>page(current().reservations.filter(r=>r.status==='confirmed'&&r.fulfillmentStatus!=='returned'&&(isOverdue(r)||Date.parse(occupancyStart(r))<Date.parse(endsAt)&&Date.parse(r.endsAt)>Date.parse(startsAt))).map(r=>({id:r.id,equipmentIds:r.equipmentIds,startsAt:occupancyStart(r),endsAt:r.endsAt,fulfillmentStatus:r.fulfillmentStatus as 'reserved'|'checked_out'}))),
   activity:async id=>{
     const s=current()
     reservation(s,id)
     const history=page(previewAdmin(person,s)?s.events.filter(e=>e.reservationId===id):[])
     for(const event of history.items){
       if(event.kind!=='returned'||!Array.isArray(event.details.conditions))continue
       for(const c of event.details.conditions){
         if(c.returnPhotoId)c.returnPhotoUrl=(await previewFileUrl(previewPhotoKey(c.returnPhotoId))).url
       }
     }
     return history
   },
   edit:async(id,input)=>mutate({id,input},input.requestId,s=>{const r=reservation(s,id,true);previewVersion(r,input.version);if(r.status!=='confirmed'||r.fulfillmentStatus==='returned')throw new PreviewError('This booking is closed.');if(r.fulfillmentStatus==='checked_out'&&(r.startsAt!==input.startsAt||JSON.stringify([...r.equipmentIds].sort())!==JSON.stringify([...input.equipmentIds].sort())))throw new PreviewError('Checked-out bookings keep their start and equipment.');validateBooking(s,person,input,r);const previousEquipmentIds=r.equipmentIds;Object.assign(r,{name:text(input.name,120),startsAt:input.startsAt,endsAt:input.endsAt,equipmentIds:input.equipmentIds,clientAccountId:input.clientAccountId,version:r.version+1});event(s,person,'reservation_edited',{name:r.name,previousEquipmentIds},{reservationId:id});return r}),
   checkout:(id,input)=>handoff(id,input,false),return:(id,input)=>handoff(id,input,true),
  }),
  reports:()=>({
   list:async()=>page(current().reports),get:async id=>structuredClone(current().reports.find(r=>r.id===id)??missing()),
   create:async input=>mutate(input,input.requestId,s=>reportCreated(s,person,input)),
   activity:async id=>page(current().events.filter(e=>e.reportId===id)),
   comment:async(id,message,requestId)=>mutate({id,message},requestId,s=>{const report=s.reports.find(r=>r.id===id)??missing();const e=event(s,person,'commented',{message:text(message,4000)},{reportId:id});notifyReport(s,report,e);return e}),
   update:async(id,input)=>mutate({id,input},input.requestId,s=>{requirePreviewAdmin(person,s);const r=s.reports.find(r=>r.id===id)??missing();previewVersion(r,input.version);if(input.status==='resolved'&&!input.resolution.trim())throw new PreviewError('Add resolution notes.');if(input.restoreService&&(input.status!=='resolved'||input.condition==='damaged'||s.reports.some(other=>other.id!==id&&other.equipmentId===r.equipmentId&&other.status!=='resolved'&&other.severity==='high')))throw new PreviewError('Resolve all high-severity issues before restoring service.');Object.assign(r,{status:input.status,resolution:input.resolution,version:r.version+1,updatedAt:new Date().toISOString(),resolvedBy:input.status==='resolved'?person:null,resolvedAt:input.status==='resolved'?new Date().toISOString():null});if(input.restoreService){const item=s.inventory.find(i=>i.id===r.equipmentId)??missing();if(item.status!=='retired')item.status='available';item.condition=input.condition??'good';item.version++}else if(r.severity==='high'&&r.status!=='resolved'){const item=s.inventory.find(i=>i.id===r.equipmentId)??missing();if(item.status!=='retired'){item.status='maintenance';item.version++}}notifyReport(s,r,event(s,person,'report_updated',{status:r.status,resolution:r.resolution},{reportId:id}));return r}),
  }),
  alerts:()=>({
   list:async()=>{const briefs=(await production.list()).items;return mutateWorkspace(s=>{memberFor(person,s);for(const r of s.reservations.filter(r=>isOverdue(r)))for(const m of s.members.filter(m=>m.status==='active'&&(m.id===r.userId||['owner','admin'].includes(m.role))))addPreviewAlert(s,m.id,'overdue_equipment','Equipment return overdue',`${r.name} has equipment past its return time.`,`/check-in-out/?reservation=${r.id}`,'overdue:'+r.id);for(const b of briefs){const ready=productionReadiness(b);if(ready.flagged)for(const m of s.members.filter(m=>m.status==='active'&&(m.id===b.ownerId||['owner','admin'].includes(m.role))))addPreviewAlert(s,m.id,'production_readiness','Shoot readiness needs attention',`${b.data.projectName}: ${ready.missing.join(', ')}.`,`/production/?brief=${b.id}`,'readiness:'+b.id+':'+new Date().toISOString().slice(0,10)+':'+ready.missing.join(':'))}return page(s.alerts.filter(a=>a.recipientId===person))})},
   preferences:async()=>structuredClone(current().preferences[person]??{equipmentEmail:false,version:0}),
   updatePreferences:async input=>mutateWorkspace(s=>{memberFor(person,s);previewVersion(s.preferences[person]??{version:0},input.version);return s.preferences[person]={equipmentEmail:input.equipmentEmail,version:input.version+1}}),
   read:async id=>mutateWorkspace(s=>{memberFor(person,s);const a=s.alerts.find(a=>a.id===id&&a.recipientId===person)??missing();a.readAt??=new Date().toISOString();return a}),
  }),
  createPhotoUpload:async input=>mutate(input,input.requestId,s=>{requirePreviewAdmin(person,s);if(input.size<1||input.size>10*1024*1024)throw new PreviewError('Use a photo up to 10 MiB.');const photoId=crypto.randomUUID();s.photos[photoId]={contentType:input.contentType,size:input.size,ready:false};return {photoId,url:'local-preview://photo/'+photoId,fields:{}}}),
  completePhoto:async(_org,id)=>{const file=await readPreviewFile(previewPhotoKey(id));return mutateWorkspace(s=>{requirePreviewAdmin(person,s);const photo=s.photos[id]??missing();if(file.size!==photo.size)throw new PreviewError('The saved photo does not match the upload.');photo.ready=true;return {photoId:id,width:0,height:0,size:file.size}})},
  photo:async(_org,id)=>{const s=current(),item=s.inventory.find(i=>i.id===id)??missing();if(!item.photoId||!s.photos[item.photoId]?.ready)return missing();return {photoId:item.photoId,...await previewFileUrl(previewPhotoKey(item.photoId))}},
  bugReports:async(_org,_options,kind='bug')=>page(current().feedback.filter(r=>r.userId===person&&r.kind===kind)),
  submitBugReport:async(_org,input)=>mutate(input,input.requestId,s=>{const r={id:crypto.randomUUID(),title:text(input.title,160),description:text(input.description,4000),pagePath:input.pagePath,createdAt:new Date().toISOString(),kind:input.kind??'bug' as const,userId:person};s.feedback.push(r);return {id:r.id}}),
  pendingInvitations:async()=>{const s=readWorkspace(),email=previewIdentity(person,s).email;return {items:s.invitations.filter(i=>i.email===email&&i.status==='pending').map(i=>({id:i.id,organizationId:'preview',organizationName:s.settings.name,role:i.role,expiresAt:i.expiresAt}))}},
  acceptInvitation:async(id)=>mutateWorkspace(s=>{const m=previewIdentity(person,s),i=s.invitations.find(i=>i.id===id&&i.email===m.email&&i.status==='pending')??missing();if(Date.parse(i.expiresAt)<=Date.now())throw new PreviewError('This invitation expired.');i.status='accepted';i.version++;m.status='active';m.role=i.role;m.version++;previewActivity(s,person,'invitation_accepted',id);return {organizationId:'preview'}}),
  onboarding:async()=>{const s=readWorkspace(),m=previewIdentity(person,s);return {email:m.email??'',displayName:m.displayName,invitations:s.invitations.filter(i=>i.email===m.email&&i.status==='pending'&&Date.parse(i.expiresAt)>Date.now()).map(i=>({id:i.id,organizationId:'preview',organizationName:s.settings.name,role:i.role,displayName:i.displayName,expiresAt:i.expiresAt})),domainMatches:s.domains.filter(d=>m.email?.endsWith('@'+d.domain)).map(d=>({organizationId:'preview',organizationName:s.settings.name,autoJoin:d.autoJoin})),requests:s.requests.filter(r=>r.userId===person).map(r=>({...r,organizationId:'preview',organizationName:s.settings.name,status:r.status==='approved'?'pending':r.status}))}},
  joinByDomain:async(_org,role)=>mutateWorkspace(s=>{const m=previewIdentity(person,s);if(m.status==='suspended')throw new PreviewError('You were removed from this workspace. Accept an administrator’s invitation to return.');if(!s.domains.some(d=>d.autoJoin&&m.email?.endsWith('@'+d.domain)))throw new PreviewError('No matching direct-join domain.');if(m.status==='active')return {organizationId:'preview'};m.status='active';m.role=role;m.version++;previewActivity(s,person,'member_joined_domain',m.id);return {organizationId:'preview'}}),
  joinByCode:async(code,role)=>mutateWorkspace(s=>{const m=previewIdentity(person,s);if(m.status==='suspended')throw new PreviewError('You were removed from this workspace. Accept an administrator’s invitation to return.');const row=s.codes.find(c=>c.code===code.trim().toUpperCase()&&!c.revokedAt&&(!c.expiresAt||Date.parse(c.expiresAt)>Date.now())&&(!c.maxUses||c.uses<c.maxUses))??missing();if(m.status==='active')return {organizationId:'preview'};row.uses++;row.version++;m.status='active';m.role=role;m.version++;previewActivity(s,person,'member_joined_code',row.id);return {organizationId:'preview'}}),
  requestAccess:async(_org,role,message)=>mutateWorkspace(s=>{const m=previewIdentity(person,s);if(m.status==='suspended')throw new PreviewError('Accept an administrator’s invitation to return.');const row={id:crypto.randomUUID(),userId:person,role,email:m.email??'',displayName:m.displayName,message:message??null,status:'pending' as const,version:1,createdAt:new Date().toISOString(),decidedAt:null};s.requests.push(row);return {...row,organizationId:'preview',organizationName:s.settings.name}}),
  withdrawAccessRequest:async id=>mutateWorkspace(s=>{previewIdentity(person,s);const row=s.requests.find(r=>r.id===id&&r.userId===person&&r.status==='pending')??missing();row.status='withdrawn';row.version++;return {id,status:'withdrawn' as const}}),
 }
}
