import {cleanup,render,screen} from '@testing-library/react'
import {useState} from 'react'
import userEvent from '@testing-library/user-event'
import {afterEach,expect,it,vi} from 'vitest'
import ProductionCalendar from './ProductionCalendar'
import type {HoldDraft,SaveHold} from './QuickHold'
import {emptyBrief,type ProductionBrief} from '../../types/production'
vi.mock('@fullcalendar/react',()=>({default:function CalendarStub({events,eventClick,dateClick,select,selectable}:{events:{id:string;title:string;classNames:string[]}[];eventClick:(arg:unknown)=>void;dateClick:(arg:unknown)=>void;select:(arg:unknown)=>void;selectable:boolean}){return <div>{selectable&&<><button onClick={()=>dateClick({allDay:true,dateStr:'2027-01-19',date:new Date(2027,0,19),view:{type:'dayGridMonth'}})}>Click Jan 19</button><button onClick={()=>select({allDay:true,start:new Date(2027,0,28),end:new Date(2027,0,31)})}>Drag Jan 28 to 30</button><button onClick={()=>select({allDay:false,start:new Date(2027,0,19,9),end:new Date(2027,0,19,13)})}>Drag 9 to 1</button></>}{events.map(e=><button key={e.id} data-kind={e.classNames.join(' ')} onClick={()=>eventClick({event:{id:e.id}})}>{e.title}</button>)}</div>}}))
afterEach(cleanup)
function brief(id:string,changes:Partial<ProductionBrief>,data:Partial<ProductionBrief['data']>,fields:Record<string,string>={}):ProductionBrief{
  const base=emptyBrief()
  return {id,organizationId:'org',ownerId:'author',ownerName:'Author',status:'approved',version:1,submission:1,shootStartsAt:null,shootEndsAt:null,attachments:[],events:[],crew:[],createdAt:'2026-11-01T00:00:00Z',updatedAt:'2026-11-01T00:00:00Z',...changes,data:{...base,projectName:id,client:'Athletics',productionTypes:['Videography'],...data,fields:{...base.fields,...fields}}} as ProductionBrief
}
const briefs=[
  brief('Recruitment film',{shootStartsAt:'2026-11-17T00:00:00.000Z',shootEndsAt:'2026-11-20T00:00:00.000Z',crew:[{userId:'a',name:'A',role:'Camera'},{userId:'b',name:'B',role:'Audio'}]} as Partial<ProductionBrief>,{deliveryDate:'2026-12-18'},{roughCut:'2026-12-02'}),
  brief('Alumni portraits',{status:'submitted'},{},{proposedStart:'2026-11-12',proposedEnd:'2026-11-13'}),
  brief('Library promo',{},{},{shootEstimate:'1 day'}),
]
it('shows a selected event in the side panel and opens its brief from there',async()=>{
  const user=userEvent.setup(),onOpen=vi.fn()
  render(<ProductionCalendar briefs={briefs} onOpen={onOpen}/>)
  expect(screen.getByText('Select a shoot or milestone on the calendar to see its brief.')).toBeInTheDocument()
  await user.click(screen.getByRole('button',{name:'Recruitment film'}))
  const panel=screen.getByLabelText('Selected production event')
  expect(panel).toHaveTextContent('Confirmed shoot')
  expect(panel).toHaveTextContent('Nov 17 – Nov 19 (Confirmed)')
  expect(panel).toHaveTextContent('2 crew assigned')
  expect(panel).toHaveTextContent('Rough cut')
  expect(onOpen).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button',{name:'Open production brief'}))
  expect(onOpen).toHaveBeenCalledWith('Recruitment film')
})
it('shows shoot dates by default and adds milestones only on request',async()=>{
  const user=userEvent.setup()
  render(<ProductionCalendar briefs={briefs} onOpen={vi.fn()} showSoftHoldsByDefault/>)
  expect(screen.getByRole('button',{name:'Recruitment film'})).toHaveAttribute('data-kind',expect.stringContaining('ws-event--shoot'))
  expect(screen.getByRole('button',{name:'Alumni portraits (unconfirmed)'})).toHaveAttribute('data-kind',expect.stringContaining('ws-event--tentative'))
  expect(screen.queryByRole('button',{name:'Recruitment film (Delivery)'})).not.toBeInTheDocument()
  await user.click(screen.getByRole('checkbox',{name:'Milestones'}))
  expect(screen.getByRole('button',{name:'Recruitment film (Delivery)'})).toHaveAttribute('data-kind',expect.stringContaining('ws-event--milestone'))
  await user.click(screen.getByRole('checkbox',{name:'Soft holds (unconfirmed)'}))
  await user.click(screen.getByRole('checkbox',{name:'Milestones'}))
  expect(screen.queryByRole('button',{name:'Alumni portraits (unconfirmed)'})).not.toBeInTheDocument()
  expect(screen.queryByRole('button',{name:'Recruitment film (Delivery)'})).not.toBeInTheDocument()
})
it('lists photo and video briefs that still need a shoot date',async()=>{
  const user=userEvent.setup(),onOpen=vi.fn()
  render(<ProductionCalendar briefs={briefs} onOpen={onOpen}/>)
  await user.click(screen.getByRole('button',{name:/Library promo/}))
  expect(onOpen).toHaveBeenCalledWith('Library promo')
  expect(screen.getByLabelText('Awaiting shoot dates')).toHaveTextContent('Est. 1 day')
})

function QuickAddCalendar({onSave,briefs=[]}:{onSave:SaveHold;briefs?:ProductionBrief[]}){
  const [draft,onDraft]=useState<HoldDraft|null>(null)
  return <ProductionCalendar briefs={briefs} onOpen={vi.fn()} quickAdd={{draft,busy:false,onDraft,onSave}}/>
}
it('holds a clicked day once the shoot is named',async()=>{
  const user=userEvent.setup(),onSave=vi.fn<SaveHold>().mockResolvedValueOnce(false).mockResolvedValue(true)
  render(<QuickAddCalendar onSave={onSave}/>)
  await user.click(screen.getByRole('button',{name:'Click Jan 19'}))
  await user.click(screen.getByRole('button',{name:'Save hold'}))
  expect(screen.getByRole('alert')).toHaveTextContent('Add a project name.')
  expect(onSave).not.toHaveBeenCalled()
  await user.type(screen.getByLabelText('Project name'),'Move-in recap{Enter}')
  expect(onSave).toHaveBeenLastCalledWith('Move-in recap',{startsAt:'2027-01-19T00:00:00.000Z',endsAt:'2027-01-20T00:00:00.000Z',allDay:true})
  expect(await screen.findByRole('alert')).toHaveTextContent('wasn’t saved')
  await user.click(screen.getByRole('button',{name:'Save hold'}))
  expect(screen.queryByLabelText('Project name')).not.toBeInTheDocument()
  expect(screen.getByRole('checkbox',{name:/Soft holds/})).toBeChecked()
})
it('holds dragged days and dragged hours',async()=>{
  const user=userEvent.setup(),onSave=vi.fn<SaveHold>().mockResolvedValue(true)
  render(<QuickAddCalendar onSave={onSave}/>)
  await user.click(screen.getByRole('button',{name:'Drag Jan 28 to 30'}))
  await user.type(screen.getByLabelText('Project name'),'Winter concert{Enter}')
  expect(onSave).toHaveBeenLastCalledWith('Winter concert',{startsAt:'2027-01-28T00:00:00.000Z',endsAt:'2027-01-31T00:00:00.000Z',allDay:true})
  await user.click(screen.getByRole('button',{name:'Drag 9 to 1'}))
  await user.type(screen.getByLabelText('Project name'),'Interview{Enter}')
  expect(onSave).toHaveBeenLastCalledWith('Interview',{startsAt:new Date(2027,0,19,9).toISOString(),endsAt:new Date(2027,0,19,13).toISOString(),allDay:false})
})
it('shows a draft only once it holds dates, and offers no quick add without permission',()=>{
  const hold=[{id:'h',startsAt:'2027-01-19T00:00:00.000Z',endsAt:'2027-01-20T00:00:00.000Z',allDay:true}]
  render(<ProductionCalendar showSoftHoldsByDefault onOpen={vi.fn()} briefs={[brief('Held draft',{status:'draft',softHolds:hold},{}),brief('Plain draft',{status:'draft'},{},{proposedStart:'2027-01-19',proposedEnd:'2027-01-19'})]}/>)
  expect(screen.getByRole('button',{name:'Held draft (unconfirmed)'})).toBeInTheDocument()
  expect(screen.queryByText(/Plain draft/)).not.toBeInTheDocument()
  expect(screen.queryByRole('button',{name:'Click Jan 19'})).not.toBeInTheDocument()
})
