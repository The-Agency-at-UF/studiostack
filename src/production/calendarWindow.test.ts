// @vitest-environment node
import {expect,it} from 'vitest'
import {calendarWindow,shootWindow,windowLabel} from './calendarWindow'
import {softHoldsFor} from './readiness'
import {emptyBrief,type ProductionBrief} from '../types/production'

it.each(['America/New_York','America/Los_Angeles','UTC','Asia/Tokyo'])('keeps exclusive date windows and timed instants separate in %s',zone=>{
  const previous=process.env.TZ
  process.env.TZ=zone
  try{
    const data=emptyBrief()
    data.productionTypes=['Videography']
    data.fields.proposedStart='2026-07-10'
    data.fields.proposedEnd='2026-07-10'
    const [hold]=softHoldsFor({data} as ProductionBrief)
    expect(calendarWindow(hold)).toEqual({allDay:true,start:'2026-07-10',end:'2026-07-11'})
    const timed=shootWindow({shootStartsAt:'2026-07-11T01:00:00.000Z',shootEndsAt:'2026-07-11T02:00:00.000Z',shootAllDay:false})
    expect(calendarWindow(timed)).toEqual({start:timed.startsAt,end:timed.endsAt,allDay:false})
    if(zone==='America/New_York')expect(windowLabel(timed)).toContain('Jul 10')
    expect(shootWindow({shootStartsAt:hold.startsAt,shootEndsAt:hold.endsAt,shootAllDay:false}).allDay).toBe(false)
  } finally {
    if(previous===undefined)delete process.env.TZ
    else process.env.TZ=previous
  }
})
