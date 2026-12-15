import { receipts } from '../database/receipts'
import {isServiceable} from '../../src/equipment/reservationPolicy'
import {reportAlerts} from '../alerts/records'
import type {DatabaseClient} from '../database/client'
import {ApiError,object,pagination,date} from '../database/api-validation'
import {editReservation,fulfillReservation} from './validation'
import type {EquipmentRequest} from './routes'
import type {EquipmentReservation} from '../../src/types/equipment'
import {checkInProximity,checkInProximityMessage,type CheckInArea} from '../../src/types/campus'
import {outstandingItem,reservationColumns,eventColumns} from './columns'
import {checkInAreaColumn,isAdmin,pageOf,requestHash} from '../database/repository-utils'
import type {PhotoStorage} from '../database/photo-storage'
type Context={organizationId:string;user:{id:string};membership:{role:string}}
export async function requireBookingEligibility(client:DatabaseClient, organizationId:string, userId:string, role:string, checkedAt:number) {
  if (isAdmin(role)) return
  const overdue = await client.query("SELECT id FROM app.reservations WHERE organization_id=$1 AND user_id=$2 AND status='confirmed' AND fulfillment_status='checked_out' AND ends_at<$3 LIMIT 1", [organizationId,userId,new Date(checkedAt).toISOString()])
  if (overdue.rows.length) throw new ApiError(409, 'Return your overdue equipment before making a new reservation')
}

export async function dispatchEquipment(client:DatabaseClient,request:EquipmentRequest,context:Context,now:()=>number,storage?:PhotoStorage){
  const {organizationId:org,user,membership}=context,admin=isAdmin(membership.role)
  if(request.resource==='availability'){
    const q=object(request.query,['startsAt','endsAt','limit','after']),startsAt=date(q.startsAt),endsAt=date(q.endsAt),page=pagination({...(q.limit?{limit:String(q.limit)}:{}),...(q.after?{after:String(q.after)}:{})})
    if(Date.parse(endsAt)<=Date.parse(startsAt)||Date.parse(endsAt)-Date.parse(startsAt)>93*86400000)throw new ApiError(400,'Choose an availability window of up to 93 days')
    const {rows}=await client.query(`SELECT r.id,least(r.starts_at,r.checked_out_at) AS "startsAt",r.ends_at AS "endsAt",r.fulfillment_status AS "fulfillmentStatus",ARRAY(SELECT equipment_id FROM app.reservation_items i WHERE i.organization_id=r.organization_id AND i.reservation_id=r.id AND ${outstandingItem}) AS "equipmentIds" FROM app.reservations r WHERE r.organization_id=$1 AND r.status='confirmed' AND r.fulfillment_status<>'returned' AND ((least(r.starts_at,r.checked_out_at)<$3 AND r.ends_at>$2) OR (r.fulfillment_status='checked_out' AND r.ends_at<now())) AND ($4::uuid IS NULL OR r.id>$4) ORDER BY r.id LIMIT $5`,[org,startsAt,endsAt,page.after,page.limit+1])
    return pageOf(rows,page.limit)
  }
  const get=async(lock=false)=>{const row=(await client.query(`SELECT ${reservationColumns} FROM app.reservations r WHERE r.organization_id=$1 AND r.id=$2${lock?' FOR UPDATE OF r':''}`,[org,request.reservationId])).rows[0] as EquipmentReservation|undefined;if(!row||!admin&&row.userId!==user.id)throw new ApiError(404,'Reservation not found');return row}
  if(request.resource==='activity'){
    await get()
    if(!admin)return {items:[],nextCursor:null}
    const page=pagination(request.query)
    const {rows}=await client.query(`SELECT ${eventColumns} FROM app.equipment_events e JOIN app.users u ON u.id=e.actor_id WHERE e.organization_id=$1 AND e.reservation_id=$2 AND ($3::uuid IS NULL OR e.id>$3) ORDER BY e.id LIMIT $4`,[org,request.reservationId,page.after,page.limit+1])
    const events=pageOf(rows,page.limit)
    if(events.items.some(e=>e.kind==='checked_out'||e.kind==='returned')){
      const checkouts=(await client.query(`SELECT ec.equipment_id,ec.checkout_notes,ec.return_notes,ec.expected_components,ec.missing_components,p.object_key
        FROM app.equipment_checkouts ec LEFT JOIN app.photo_uploads p
          ON p.id=ec.return_photo_id AND p.organization_id=ec.organization_id AND p.status='ready'
        WHERE ec.organization_id=$1 AND ec.reservation_id=$2`,[org,request.reservationId])).rows
      if(storage)await Promise.all(checkouts.map(async row=>{
        if(row.object_key)row.returnPhotoUrl=(await storage.signDownload(row.object_key)).url
      }))
      const byItem=new Map(checkouts.map(row=>[row.equipment_id,row]))
      for(const e of events.items){
        if((e.kind==='checked_out'||e.kind==='returned')&&Array.isArray(e.details.conditions))
          e.details.conditions=e.details.conditions.map((c:{equipmentId:string;notes?:string})=>({...c,
            ...(e.kind==='returned'&&byItem.get(c.equipmentId)?.returnPhotoUrl?{returnPhotoUrl:byItem.get(c.equipmentId)?.returnPhotoUrl}:{}),
            ...(byItem.get(c.equipmentId)?.expected_components?.length?{
            present:byItem.get(c.equipmentId)?.expected_components.filter((name:string)=>e.kind!=='returned'||!byItem.get(c.equipmentId)?.missing_components.includes(name)),
            missing:e.kind==='returned'?byItem.get(c.equipmentId)?.missing_components:[]
          }:{}),notes:c.notes??(e.kind==='returned'?byItem.get(c.equipmentId)?.return_notes:byItem.get(c.equipmentId)?.checkout_notes)??''}))
      }
    }
    return events
  }
  const editing=request.method==='PATCH',input=editing?editReservation(request.body):fulfillReservation(request.body),hash=requestHash({resource:request.resource,reservationId:request.reservationId,input:{...input,location:undefined}})
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`equipment:${org}:${user.id}:${input.requestId}`])
  const r=await get(true),previous=(await client.query('SELECT request_hash FROM app.equipment_events WHERE organization_id=$1 AND actor_id=$2 AND request_id=$3',[org,user.id,input.requestId])).rows[0]
  const receipt=receipts(client,org,user.id,'equipment:'+request.resource)
  if(previous){if(previous.request_hash!==hash)throw new ApiError(409,'Request ID was used for another equipment action');return receipt.replay(input.requestId,()=>r)}
  if(r.version!==input.version||r.status!=='confirmed'||r.fulfillmentStatus==='returned')throw new ApiError(409,'Refresh the current reservation before changing it')
  const itemIds=editing?[...new Set([...r.equipmentIds,...editReservation(request.body).equipmentIds])].sort():r.equipmentIds
  const inventory=(await client.query<{id:string;name:string;status:string;condition:string;equipment_code:string;kit_components:string[]}>('SELECT id,name,status,condition,equipment_code,kit_components FROM app.inventory WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[org,itemIds])).rows
  let kind='',details:Record<string,unknown>={}
  if(editing){const checkedAt=now(),v=editReservation(request.body),sameStart=new Date(r.startsAt).getTime()===Date.parse(v.startsAt),sameItems=JSON.stringify([...r.equipmentIds].sort())===JSON.stringify(v.equipmentIds)
    if(Date.parse(v.endsAt)<=checkedAt||!sameStart&&Date.parse(v.startsAt)<checkedAt||r.fulfillmentStatus==='checked_out'&&(!sameStart||!sameItems))throw new ApiError(409,'Checked-out reservations can change their end time, but cannot change their start or equipment')
    if (r.fulfillmentStatus === 'reserved' && new Date(r.endsAt).getTime() <= checkedAt) {
      await requireBookingEligibility(client, org, user.id, membership.role, checkedAt)
    }
    const days=(await client.query('SELECT reservation_days AS days FROM app.organizations WHERE id=$1',[org])).rows[0].days
    if(Date.parse(v.endsAt)-Date.parse(v.startsAt)>days*86400000)throw new ApiError(400,'Reservation exceeds the organization maximum length')
    if(v.equipmentIds.some(id=>!inventory.some(item=>item.id===id&&isServiceable(item))))throw new ApiError(409,'Selected equipment is unavailable')
    const conflicts=await client.query(`SELECT 1 FROM app.reservation_items i JOIN app.reservations r ON r.organization_id=i.organization_id AND r.id=i.reservation_id WHERE i.organization_id=$1 AND i.equipment_id=ANY($2::uuid[]) AND ${outstandingItem} AND r.id<>$3 AND r.status='confirmed' AND r.fulfillment_status<>'returned' AND ((least(r.starts_at,r.checked_out_at)<$5 AND r.ends_at>$4) OR (r.fulfillment_status='checked_out' AND r.ends_at<$6)) LIMIT 1`,[org,v.equipmentIds,r.id,v.startsAt,v.endsAt,new Date(checkedAt)]);if(conflicts.rows.length)throw new ApiError(409,'Equipment is reserved for the requested time')
    if(v.clientAccountId&&v.clientAccountId!==r.clientAccountId){const c=await client.query('SELECT id FROM app.client_accounts WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL FOR SHARE',[org,v.clientAccountId]);if(!c.rows.length)throw new ApiError(400,'Choose an active client account in this organization')}
    // Release outgoing items before changing the window to avoid transient conflicts.
    if(!sameItems)await client.query('DELETE FROM app.reservation_items WHERE organization_id=$1 AND reservation_id=$2',[org,r.id]);
    await client.query('UPDATE app.reservations SET name=$3,starts_at=$4,ends_at=$5,client_account_id=CASE WHEN $6 THEN $7 ELSE client_account_id END,version=version+1 WHERE organization_id=$1 AND id=$2',[org,r.id,v.name,v.startsAt,v.endsAt,v.clientAccountId!==undefined,v.clientAccountId??null]);if(!sameItems)await client.query('INSERT INTO app.reservation_items(organization_id,reservation_id,equipment_id) SELECT $1,$2,unnest($3::uuid[])',[org,r.id,v.equipmentIds]);kind='reservation_edited';details={before:{name:r.name,startsAt:r.startsAt,endsAt:r.endsAt,equipmentIds:r.equipmentIds},after:{name:v.name,startsAt:v.startsAt,endsAt:v.endsAt,equipmentIds:v.equipmentIds}}
  }else{const v=fulfillReservation(request.body),returning=request.resource==='return',currentTime=now()
    // Organizations with a check-in area only accept handoffs from inside it; the rest accept them anywhere.
    const area=(await client.query<{area:CheckInArea|null}>(`SELECT ${checkInAreaColumn()} AS area FROM app.organizations o WHERE o.id=$1`,[org])).rows[0]?.area??null
    if(area&&!v.location)throw new ApiError(400,'Share your location to check equipment out or in')
    const proximity=area&&v.location?checkInProximity(area,v.location):null
    if(proximity&&!proximity.allowed)throw new ApiError(403,checkInProximityMessage(area!,proximity))
    const partial=returning&&v.partial===true
    if(v.conditions.some(c=>!r.equipmentIds.includes(c.equipmentId))||
       (partial?v.conditions.length>=r.equipmentIds.length:v.partial||v.conditions.length!==r.equipmentIds.length))
      throw new ApiError(400,'Record each reserved item or choose a partial return')
    if(v.conditions.some(c=>inventory.find(item=>item.id===c.equipmentId)?.equipment_code.toUpperCase()!==c.label))
      throw new ApiError(400,'Match the label on each item before submitting')
    if(returning?r.fulfillmentStatus!=='checked_out':r.fulfillmentStatus!=='reserved'||new Date(r.startsAt).getTime()>currentTime+15*60000||new Date(r.endsAt).getTime()<=currentTime)throw new ApiError(409,'The reservation is not ready for this checkout or return')
    if(!returning){
      if(inventory.length!==r.equipmentIds.length||inventory.some(item=>!isServiceable(item))||v.conditions.some(c=>c.condition==='damaged'))throw new ApiError(409,'Damaged or out-of-service equipment cannot be checked out')
      const active=await client.query('SELECT id FROM app.equipment_checkouts WHERE organization_id=$1 AND equipment_id=ANY($2::uuid[]) AND returned_at IS NULL LIMIT 1',[org,r.equipmentIds])
      if(active.rows.length)throw new ApiError(409,'Equipment is still checked out on another reservation')
      if (new Date(r.startsAt).getTime()>currentTime) {
        const earlier=await client.query(`SELECT 1 FROM app.reservation_items i
          JOIN app.reservations previous ON previous.organization_id=i.organization_id AND previous.id=i.reservation_id
          WHERE i.organization_id=$1 AND i.equipment_id=ANY($2::uuid[]) AND previous.id<>$3
            AND previous.status='confirmed' AND previous.fulfillment_status='reserved'
            AND previous.starts_at<$5::timestamptz AND previous.ends_at>$4::timestamptz LIMIT 1`,[org,r.equipmentIds,r.id,new Date(currentTime).toISOString(),r.startsAt])
        if(earlier.rows.length)throw new ApiError(409,'Another reservation still has this equipment booked')
      }
    }
    const manifests=new Map(inventory.map(item=>[item.id,item.kit_components]))
    if(returning){
      const open=await client.query<{equipment_id:string;expected_components:string[]}>(
        'SELECT equipment_id,expected_components FROM app.equipment_checkouts WHERE organization_id=$1 AND reservation_id=$2 AND returned_at IS NULL',[org,r.id])
      for(const row of open.rows)manifests.set(row.equipment_id,row.expected_components)
    }
    const reports:string[]=[]
    for(const c of v.conditions){
      if(c.returnPhotoId){
        if(!returning||!admin)throw new ApiError(403,'Only administrators can attach return photos')
        const photo=await client.query("SELECT id FROM app.photo_uploads WHERE organization_id=$1 AND id=$2 AND uploaded_by=$3 AND status='ready' FOR UPDATE",[org,c.returnPhotoId,user.id])
        if(!photo.rows.length)throw new ApiError(409,'Complete your return photo upload first')
        const catalog=await client.query('SELECT 1 FROM app.inventory WHERE organization_id=$1 AND photo_id=$2 UNION ALL SELECT 1 FROM app.organizations WHERE id=$1 AND logo_photo_id=$2 UNION ALL SELECT 1 FROM app.client_accounts WHERE organization_id=$1 AND logo_photo_id=$2',[org,c.returnPhotoId])
        if(catalog.rows.length)throw new ApiError(409,'Use a separate photo for return evidence')
      }
      const expected=manifests.get(c.equipmentId)??[]
      const missing=c.missing??[]
      const actual=[...c.present??[],...missing]
      if((!returning&&missing.length)||actual.length!==expected.length||!expected.every(unit=>actual.includes(unit)))
        throw new ApiError(400,'Verify every kit component before completing the handoff')
      const problem=missing.length>0||c.condition==='damaged'
      const issue=missing.length?' returned incomplete':' returned damaged'
      const description=[missing.length?'Missing: '+missing.join(', '):'',c.notes].filter(Boolean).join('\n')
      if(returning){const result=await client.query('UPDATE app.equipment_checkouts SET returned_by=$4,returned_at=$9,return_condition=$5,return_notes=$6,missing_components=$7,return_photo_id=$8 WHERE organization_id=$1 AND reservation_id=$2 AND equipment_id=$3 AND returned_at IS NULL RETURNING id',[org,r.id,c.equipmentId,user.id,c.condition,c.notes,missing,c.returnPhotoId??null,new Date(currentTime)]);if(result.rows.length!==1)throw new ApiError(409,'Checkout history changed. Refresh before returning equipment')}
      else await client.query('INSERT INTO app.equipment_checkouts(organization_id,reservation_id,equipment_id,checked_out_by,checkout_condition,checkout_notes,expected_components,checked_out_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[org,r.id,c.equipmentId,user.id,c.condition,c.notes,expected,new Date(currentTime)])
      await client.query("UPDATE app.inventory SET condition=$3,status=CASE WHEN $4 THEN 'maintenance' ELSE status END,version=version+1 WHERE organization_id=$1 AND id=$2",[org,c.equipmentId,c.condition,problem])
      if(returning&&problem){const item=inventory.find(i=>i.id===c.equipmentId)!;const row=(await client.query("INSERT INTO app.equipment_reports(organization_id,equipment_id,reservation_id,reported_by,title,description,severity) VALUES($1,$2,$3,$4,$5,$6,'high') RETURNING id",[org,c.equipmentId,r.id,user.id,(item.name+issue).slice(0,120),description])).rows[0];reports.push(row.id);const reportHash=requestHash({automaticReport:row.id,returnRequestId:input.requestId});await client.query("INSERT INTO app.equipment_events(organization_id,actor_id,reservation_id,equipment_id,report_id,kind,details,request_id,request_hash) VALUES($1,$2,$3,$4,$5,'report_created',$6,$5,$7)",[org,user.id,r.id,c.equipmentId,row.id,{title:item.name+issue,severity:'high',source:'return'},reportHash]);await reportAlerts(client,org,row.id,row.id,user.id)}
    }
    // Refresh occupancy through the reservation trigger for partially returned kits.
    if(partial)await client.query('UPDATE app.reservations SET fulfillment_status=fulfillment_status,version=version+1 WHERE organization_id=$1 AND id=$2',[org,r.id])
    else await client.query(`UPDATE app.reservations SET fulfillment_status=$3,${returning?'returned_at':'checked_out_at'}=$4,version=version+1 WHERE organization_id=$1 AND id=$2`,[org,r.id,returning?'returned':'checked_out',new Date(currentTime)])
    kind=returning?'returned':'checked_out'
    details={partial,conditions:v.conditions.map(({equipmentId,condition})=>({equipmentId,condition})),reportIds:reports,checkInDistanceMeters:proximity?.distanceMeters??null}
  }
  await client.query('INSERT INTO app.equipment_events(organization_id,actor_id,reservation_id,kind,details,request_id,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7)',[org,user.id,r.id,kind,details,input.requestId,hash])
  return receipt.save(input.requestId,await get())
}
