import {act,cleanup,render,screen,waitFor,within} from '@testing-library/react'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import LiveDashboard from './Dashboard'
import {getCached,invalidateCache} from '../../api/cache'
import {dashboardKey} from './live'
const m=vi.hoisted(()=>({admin:false,inventory:vi.fn(),reservations:vi.fn(),reports:vi.fn(),alerts:vi.fn(),api:{} as Record<string,unknown>}))
m.api={inventory:m.inventory,reservations:m.reservations,reports:()=>({list:m.reports}),alerts:()=>({list:m.alerts})}
vi.mock('./live',async()=>({...await vi.importActual('./live'),useLiveOrganization:()=>({api:m.api,organization:{id:'org',name:'Agency'},admin:m.admin})}))
const page=(items:unknown[])=>({items,nextCursor:null}),future=new Date(Date.now()+3600000).toISOString(),past=new Date(Date.now()-3600000).toISOString(),base={startsAt:past,endsAt:future,equipmentIds:['camera'],status:'confirmed',fulfillmentStatus:'reserved',name:'Campaign',id:'booking'}
beforeEach(()=>{invalidateCache();vi.clearAllMocks();m.admin=false;m.inventory.mockResolvedValue(page([{id:'camera',name:'Camera',category:'Cameras',status:'available',checkedOut:false},{id:'mic',name:'Microphone',category:'Audio',status:'available',checkedOut:true}]));m.reservations.mockResolvedValue(page([base,{...base,id:'overdue',name:'Overdue shoot',endsAt:past,fulfillmentStatus:'checked_out'},{...base,id:'returned',name:'Returned shoot',fulfillmentStatus:'returned'},{...base,id:'cancelled',name:'Cancelled shoot',status:'cancelled'},{...base,id:'expired',name:'Missed pickup',endsAt:past}]));m.reports.mockResolvedValue(page([{id:'issue',title:'Loose mount',severity:'high',status:'open'}]));m.alerts.mockResolvedValue(page([{id:'alert',title:'Return overdue',message:'Please return gear.',readAt:null,createdAt:past}]))})
afterEach(cleanup)
describe('Live workspace and statistics',()=>{
 it('summarizes available gear and active bookings from persisted records',async()=>{render(<LiveDashboard/>);const summary=await screen.findByLabelText('Live workspace summary');expect(within(summary).getByText('Your active reservations').parentElement).toHaveTextContent('2');expect(within(summary).getByText('Available equipment').parentElement).toHaveTextContent('1');expect(screen.getByText('Overdue shoot')).toBeInTheDocument();expect(screen.queryByText('Returned shoot')).not.toBeInTheDocument();expect(screen.queryByText('Missed pickup')).not.toBeInTheDocument();expect(screen.getByText('Loose mount')).toBeInTheDocument();expect(screen.getByText('Return overdue')).toBeInTheDocument()})
 it('stores each section under the shared dashboard key that Calendar and Alerts read',async()=>{render(<LiveDashboard/>);await screen.findByLabelText('Live workspace summary');await waitFor(()=>expect(getCached(dashboardKey('org','alerts'))).toHaveLength(1));expect(getCached(dashboardKey('org','items'))).toHaveLength(2);expect(getCached(dashboardKey('org','bookings'))).toHaveLength(5);expect(getCached(dashboardKey('org','reports'))).toHaveLength(1);expect(getCached('dashboard:org')).toBeNull()})
 it('shows organization statistics only for administrators',async()=>{render(<LiveDashboard statistics/>);expect(screen.getByText('Organization administrators can view organization statistics.')).toBeInTheDocument();expect(m.inventory).not.toHaveBeenCalled()})
 it('shows category counts and confirmed history for administrators',async()=>{m.admin=true;render(<LiveDashboard statistics/>);expect(await screen.findByRole('heading',{name:'Equipment by category'})).toBeInTheDocument();expect(screen.getByText('Cameras')).toBeInTheDocument();expect(screen.getByLabelText('Confirmed reservations by month')).toBeInTheDocument()})
 it('reports API failure instead of showing zero activity',async()=>{m.inventory.mockRejectedValue(new Error('private'));render(<LiveDashboard/>);expect(await screen.findByRole('alert')).toHaveTextContent(/temporarily unavailable|couldn’t load|couldn’t be saved|didn’t respond/);expect(screen.queryByLabelText('Live workspace summary')).not.toBeInTheDocument()})
})

it('LOGIC-026: does not cache failed reports and alerts as empty lists',async()=>{
 m.reports.mockRejectedValue(new Error('Reports unavailable'))
 m.alerts.mockRejectedValue(new Error('Alerts unavailable'))
 const original=render(<LiveDashboard/>)
 await screen.findByRole('button',{name:'Retry reports'})
 original.unmount()
 m.reports.mockReturnValue(new Promise(()=>{}))
 m.alerts.mockReturnValue(new Promise(()=>{}))
 render(<LiveDashboard/>)
 expect(screen.queryByText('No open equipment reports.')).not.toBeInTheDocument()
 expect(screen.queryByText('You’re caught up.')).not.toBeInTheDocument()
 expect(within(screen.getByLabelText('Live workspace summary')).getByText('Open equipment reports').parentElement).not.toHaveTextContent('0')
})

it('ignores a slow load from a previous workspace client after it changes',async()=>{
 let finishOld:(value:unknown)=>void=()=>{}
 const oldApi=m.api
 m.inventory.mockReturnValueOnce(new Promise(resolve=>{finishOld=resolve}))
 const view=render(<LiveDashboard/>)
 const fresh={...oldApi,inventory:vi.fn().mockResolvedValue(page([{id:'tripod',name:'Tripod',category:'Support',status:'available',checkedOut:false}]))}
 m.api=fresh
 try {
  view.rerender(<LiveDashboard/>)
  await screen.findByLabelText('Live workspace summary')
  await act(async()=>{finishOld(page([{id:'old',name:'Old org camera',category:'Cameras',status:'available',checkedOut:false},{id:'old-2',name:'Old org lens',category:'Cameras',status:'available',checkedOut:false}]))})
  expect(within(screen.getByLabelText('Live workspace summary')).getByText('Available equipment').parentElement).toHaveTextContent('1')
 } finally { m.api=oldApi }
})
