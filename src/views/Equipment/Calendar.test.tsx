import {useEffect,useRef} from 'react'
import {act,cleanup,render,screen,waitFor} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import LiveEquipmentCalendar from './Calendar'
import {setCached} from '../../api/cache'
import {dashboardKey} from './live'
const m=vi.hoisted(()=>({availability:vi.fn(),inventory:vi.fn(),reservations:vi.fn(),api:{} as Record<string,unknown>}))
m.api={inventory:m.inventory,reservations:m.reservations,equipment:()=>({availability:m.availability})}
vi.mock('./live',async()=>({...await vi.importActual('./live'),useLiveOrganization:()=>({api:m.api,organization:{id:'org'}})}))
vi.mock('@fullcalendar/react',()=>({default:function CalendarStub({datesSet,events,eventClick,initialDate,initialView}:{datesSet:(arg:unknown)=>void;events:{id:string;title:string}[];eventClick:(arg:unknown)=>void;initialDate?:string;initialView:string}){const opened=useRef(false);useEffect(()=>{if(opened.current)return;opened.current=true;datesSet({start:new Date('2026-10-01'),end:new Date('2026-11-08'),view:{currentStart:new Date(initialDate??'2026-10-01'),type:initialView}})},[datesSet,initialDate,initialView]);return <div><output>{initialDate??'default month'}/{initialView}</output><button onClick={()=>datesSet({start:new Date('2026-11-01'),end:new Date('2026-12-06'),view:{currentStart:new Date('2026-11-01'),type:initialView}})}>Next range</button>{events.map(e=><button key={e.id} onClick={()=>eventClick({event:{id:e.id}})}>{e.title}</button>)}</div>}}))
const date='2026-10-28T12:00:00Z',row={id:'mine',equipmentIds:['camera'],startsAt:date,endsAt:'2026-10-28T13:00:00Z',fulfillmentStatus:'reserved'},page=(items:unknown[])=>({items,nextCursor:null})
beforeEach(()=>{vi.clearAllMocks();m.inventory.mockResolvedValue(page([{id:'camera',name:'Camera',equipmentCode:'CAM-1',status:'available',condition:'good'},{id:'mic',name:'Microphone',equipmentCode:'MIC-1'}]));m.reservations.mockResolvedValue(page([{...row,name:'My campaign'}]));m.availability.mockResolvedValue(page([row,{...row,id:'private'}]))})
afterEach(cleanup)
describe('Live equipment calendar',()=>{
 it('restores the selected calendar view after a normal route unmount',async()=>{
   setCached('calendar-view:org',{date:'2026-11-01T00:00:00.000Z',view:'timeGridWeek'})
   const first=render(<LiveEquipmentCalendar/>);await screen.findByRole('button',{name:'My campaign'});first.unmount()
   render(<LiveEquipmentCalendar/>);expect(screen.getByText('2026-11-01T00:00:00.000Z/timeGridWeek')).toBeInTheDocument()
   await screen.findByRole('button',{name:'My campaign'})
 })
 it('keeps equipment and booking names from the Dashboard snapshot when the lists fail to reload',async()=>{
   setCached(dashboardKey('org','items'),[{id:'camera',name:'Cached camera',equipmentCode:'CAM-9'}])
   setCached(dashboardKey('org','bookings'),[{...row,name:'Cached campaign'}])
   m.inventory.mockRejectedValue(new Error('offline'));m.reservations.mockRejectedValue(new Error('offline'))
   render(<LiveEquipmentCalendar/>)
   expect(screen.getByRole('option',{name:'Cached camera (CAM-9)'})).toBeInTheDocument()
   expect(await screen.findByRole('button',{name:'Cached campaign'})).toBeInTheDocument()
 })
 it('loads only the visible window and keeps other borrower details private',async()=>{render(<LiveEquipmentCalendar/>);expect(await screen.findByRole('button',{name:'My campaign'})).toBeInTheDocument();expect(screen.getByRole('button',{name:'Reserved equipment'})).toBeInTheDocument();expect(m.availability).toHaveBeenCalledWith('2026-10-01T00:00:00.000Z','2026-11-08T00:00:00.000Z',undefined)})
 it('links owned bookings to their real reservation and hides that action for foreign bookings',async()=>{const u=userEvent.setup();render(<LiveEquipmentCalendar/>);await u.click(await screen.findByRole('button',{name:'My campaign'}));expect(screen.getByRole('link',{name:/View reservation/})).toHaveAttribute('href','/reservations?reservation=mine');await u.click(screen.getByRole('button',{name:'Reserved equipment'}));expect(screen.queryByRole('link',{name:/View reservation/})).not.toBeInTheDocument();expect(screen.getByLabelText('Selected equipment booking')).toHaveTextContent('Camera')})
 it('filters by actual equipment IDs',async()=>{const u=userEvent.setup();render(<LiveEquipmentCalendar/>);await screen.findByRole('button',{name:'My campaign'});await u.selectOptions(screen.getByLabelText('Filter equipment'),'mic');expect(screen.queryByRole('button',{name:'My campaign'})).not.toBeInTheDocument();expect(screen.getByText(/^No reservations for .+ in this period.$/)).toBeInTheDocument();await u.click(screen.getByRole('button',{name:'Show all equipment'}));expect(await screen.findByRole('button',{name:'My campaign'})).toBeInTheDocument()})
 it('shows a service failure without pretending the calendar is empty',async()=>{m.availability.mockRejectedValue(new Error('secret'));render(<LiveEquipmentCalendar/>);await waitFor(()=>expect(screen.getByRole('alert')).toBeInTheDocument());expect(screen.queryByText('No equipment bookings in this period.')).not.toBeInTheDocument()})
})

it('clears stale holds and reports a failed production feed until recovery',async()=>{
  const user=userEvent.setup()
  const list=vi.fn().mockResolvedValueOnce(page([{id:'b',status:'submitted',data:{projectName:'Photo'},softHolds:[{id:'h',startsAt:date,endsAt:row.endsAt}]}]))
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValue(page([]))
  m.api.production=()=>({list})
  try {
    render(<LiveEquipmentCalendar/>)
    expect(screen.getByRole('list',{name:'Legend'})).toHaveTextContent('Production soft hold')
    await user.click(screen.getByRole('checkbox',{name:'Production soft holds'}))
    expect(await screen.findByRole('button',{name:'Photo (unconfirmed)'})).toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Refresh'}))
    expect(await screen.findByText(/Production soft holds couldn’t load/)).toBeInTheDocument()
    expect(screen.queryByRole('button',{name:'Photo (unconfirmed)'})).not.toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Retry'}))
    await waitFor(()=>expect(screen.queryByText(/Production soft holds couldn’t load/)).not.toBeInTheDocument())
  } finally { delete m.api.production }
})

it('updates overdue handoffs on returning to the calendar',async()=>{
  const now=vi.spyOn(Date,'now').mockReturnValue(Date.parse(row.endsAt)-1000)
  m.reservations.mockResolvedValue(page([{...row,name:'Camera due',status:'confirmed',fulfillmentStatus:'checked_out'}]))
  try {
    render(<LiveEquipmentCalendar/>)
    await screen.findByRole('button',{name:'Camera due'})
    expect(screen.queryByText('Overdue return')).not.toBeInTheDocument()
    now.mockReturnValue(Date.parse(row.endsAt)+1000)
    act(()=>{document.dispatchEvent(new Event('visibilitychange'))})
    expect(await screen.findByText('Overdue return')).toBeInTheDocument()
  } finally {now.mockRestore()}
})

it('changing the date range reloads only availability',async()=>{
  const user=userEvent.setup()
  render(<LiveEquipmentCalendar/>)
  await screen.findByRole('button',{name:'My campaign'})
  await user.click(screen.getByRole('button',{name:'Next range'}))
  await waitFor(()=>expect(m.availability).toHaveBeenCalledWith('2026-11-01T00:00:00.000Z','2026-12-06T00:00:00.000Z',undefined))
  expect(m.availability).toHaveBeenCalledTimes(2)
  expect(m.inventory).toHaveBeenCalledTimes(1)
  expect(m.reservations).toHaveBeenCalledTimes(1)
})

it('ignores a slow availability response for a range the user already left',async()=>{
  const user=userEvent.setup()
  let finishOld:(value:unknown)=>void=()=>{}
  m.availability.mockReturnValueOnce(new Promise(resolve=>{finishOld=resolve})).mockResolvedValueOnce(page([]))
  render(<LiveEquipmentCalendar/>)
  await user.click(screen.getByRole('button',{name:'Next range'}))
  expect(await screen.findByText(/No reservations in this period/)).toBeInTheDocument()
  await act(async()=>{finishOld(page([row]))})
  expect(screen.queryByRole('button',{name:'My campaign'})).not.toBeInTheDocument()
})
