import {dateLabel,dateTimeLabel} from '../format'

type Window = {startsAt:string; endsAt:string; allDay?:boolean}
type Shoot = {shootStartsAt?:string|null;shootEndsAt?:string|null;shootAllDay?:boolean|null}

export function shootWindow(shoot:Shoot):Window {
  const startsAt=shoot.shootStartsAt!, endsAt=shoot.shootEndsAt!
  // Legacy date inputs encoded both boundaries at midnight UTC. Explicit
  // timed records always win, including a 24-hour shoot starting at midnight.
  const allDay=shoot.shootAllDay??[startsAt,endsAt].every(value=>Date.parse(value)%86400000===0)
  return {startsAt,endsAt,allDay}
}

export function calendarWindow({startsAt,endsAt,allDay=false}:Window) {
  return allDay
    ? {allDay,start:startsAt.slice(0,10),end:endsAt.slice(0,10)}
    : {allDay,start:startsAt,end:endsAt}
}

export function windowLabel({startsAt,endsAt,allDay}:Window) {
  if(!allDay)return dateTimeLabel(startsAt)+' – '+dateTimeLabel(endsAt)
  const first=dateLabel(startsAt,{utc:true}),last=dateLabel(Date.parse(endsAt)-1,{utc:true})
  return first===last?first:first+' – '+last
}
