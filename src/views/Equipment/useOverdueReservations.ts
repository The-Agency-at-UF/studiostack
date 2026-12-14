'use client'
import {useEffect,useRef,useState} from 'react'
import {allPages,useLiveOrganization} from './live'
import {getCached} from '../../api/cache'
import type {EquipmentReservation} from '../../types/equipment'

/** A confirmed checkout past its return time. Matches the overdue alert sweep in backend/alerts/records.ts. */
export const isOverdueReservation=(r:EquipmentReservation,now=Date.now())=>r.status==='confirmed'&&r.fulfillmentStatus==='checked_out'&&Date.parse(r.endsAt)<now

const REFRESH_MS=60000

/** A reservation list another page loaded within the last refresh interval, so the header can skip its own request. */
const freshReservations=(organizationId:string)=>getCached<{bookings:EquipmentReservation[]}>(`reservations:${organizationId}`,REFRESH_MS)?.bookings??getCached<EquipmentReservation[]>(`dashboard:${organizationId}:bookings`,REFRESH_MS)

/**
 * Counts the overdue reservations the current member can see. Reloads every minute, reusing a list a page loaded in that minute.
 * A failure keeps the last known count; with no count yet it returns null ("unknown"), never 0.
 */
export function useOverdueReservations():number|null{
  const context=useLiveOrganization(),api=context?.api,organizationId=context?.organization.id
  const [count,setCount]=useState<number|null>(0)
  // Whether this organization's count has loaded at least once; until then a failure means "unknown".
  const known=useRef<string|undefined>(undefined)
  useEffect(()=>{
    if(!api||!organizationId){setCount(0);return}
    let active=true
    const accept=(rows:EquipmentReservation[])=>{if(active){known.current=organizationId;setCount(rows.filter(r=>isOverdueReservation(r)).length)}}
    const load=()=>{const cached=freshReservations(organizationId);if(cached){accept(cached);return}allPages(after=>api.reservations(organizationId,{limit:100,after,open:true})).then(accept).catch(()=>{if(active&&known.current!==organizationId)setCount(null)})}
    load()
    const timer=setInterval(load,REFRESH_MS)
    return()=>{active=false;clearInterval(timer)}
  },[api,organizationId])
  return count
}
