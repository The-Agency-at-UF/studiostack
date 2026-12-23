import {cleanup,render,screen,waitFor} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import ScanHandoff,{handoffFor} from './ScanHandoff'
import type {EquipmentRecord,EquipmentReservation} from '../../types/equipment'
import type {DatabaseApi} from './live'
const m=vi.hoisted(()=>({reservations:vi.fn(),onAdd:vi.fn(),onFound:vi.fn()}))
vi.mock('../../components/EquipmentQrScanner',()=>({default:({onCode}:{onCode:(value:string)=>boolean})=><><button type="button" onClick={()=>onCode('CAM-1')}>Scan camera</button><button type="button" onClick={()=>onCode('NEW-9')}>Scan unknown</button></>}))
const now=Date.now(),start=new Date(now+5*60000).toISOString(),end=new Date(now+65*60000).toISOString()
const item={id:'camera',name:'Live camera',equipmentCode:'CAM-1',category:'Camera & Accessories',condition:'good',status:'available',checkedOut:false,version:1,photoId:null,createdAt:start} as EquipmentRecord
const booking={id:'booking',userId:'u',name:'Camera shoot',status:'confirmed',fulfillmentStatus:'reserved',version:1,equipmentIds:['camera'],startsAt:start,endsAt:end,checkedOutAt:null,returnedAt:null,createdAt:start} as EquipmentReservation
const api={reservations:m.reservations} as unknown as DatabaseApi
beforeEach(()=>{vi.clearAllMocks();m.reservations.mockResolvedValue({items:[booking],nextCursor:null})})
afterEach(cleanup)
function open(items=[item],admin=true){const user=userEvent.setup();render(<ScanHandoff api={api} organizationId="org" items={items} admin={admin} onAdd={m.onAdd} onFound={m.onFound}/>);return user}
describe('Scanned equipment handoff',()=>{
 it('returns an item on its open checkout',()=>{const out={...booking,fulfillmentStatus:'checked_out' as const};expect(handoffFor({...item,checkedOut:true},[booking,out],now)).toEqual({kind:'return',reservation:out})})
 it('checks out on the reservation whose pickup is open',()=>{const later={...booking,id:'later',startsAt:new Date(now+86400000).toISOString(),endsAt:new Date(now+90000000).toISOString()};expect(handoffFor(item,[later,booking],now)).toEqual({kind:'checkout',reservation:booking})})
 it('explains when pickup has not opened or no reservation includes the item',()=>{const later={...booking,startsAt:new Date(now+86400000).toISOString(),endsAt:new Date(now+90000000).toISOString()};expect(handoffFor(item,[later],now)).toMatchObject({kind:'none',reason:expect.stringContaining('Pickup for Camera shoot opens')});expect(handoffFor(item,[],now)).toMatchObject({kind:'none',reason:expect.stringContaining('No reservation includes Live camera')});expect(handoffFor({...item,status:'maintenance'},[booking],now)).toMatchObject({kind:'none',reason:expect.stringContaining('in maintenance')})})
 it('hands a scanned item over with its reservation and matched label',async()=>{const user=open();await user.click(screen.getByRole('button',{name:'Use camera'}));await user.click(screen.getByRole('button',{name:'Scan camera'}));await waitFor(()=>expect(m.onFound).toHaveBeenCalledWith(booking,{camera:'CAM-1'}))})
 it('says why a scanned item has no handoff and stays ready for the next label',async()=>{m.reservations.mockResolvedValue({items:[],nextCursor:null});const user=open();await user.type(screen.getByLabelText('Equipment code'),'CAM-1{Enter}');expect(await screen.findByRole('alert')).toHaveTextContent('No reservation includes Live camera');expect(screen.getByLabelText('Equipment code')).toHaveFocus();expect(m.onFound).not.toHaveBeenCalled()})
 it('opens on the code field without starting the camera and keeps it ready after an unknown code',async()=>{const user=open();const field=screen.getByLabelText('Equipment code');expect(field).toHaveFocus();expect(screen.queryByRole('button',{name:'Scan camera'})).not.toBeInTheDocument();await user.type(field,'NOPE-1{Enter}');expect(screen.getByRole('alert')).toHaveTextContent('No equipment uses the code NOPE-1');expect(screen.getByLabelText('Equipment code')).toHaveFocus();await user.type(screen.getByLabelText('Equipment code'),'CAM-1{Enter}');await waitFor(()=>expect(m.onFound).toHaveBeenCalledWith(booking,{camera:'CAM-1'}))})
 it('offers administrators to add an unknown label',async()=>{const user=open();await user.click(screen.getByRole('button',{name:'Use camera'}));await user.click(screen.getByRole('button',{name:'Scan unknown'}));await user.click(screen.getByRole('button',{name:'Add NEW-9 as new equipment'}));expect(m.onAdd).toHaveBeenCalledWith('NEW-9');expect(m.reservations).not.toHaveBeenCalled()})
 it('does not offer members to add equipment',async()=>{const user=open([item],false);await user.click(screen.getByRole('button',{name:'Use camera'}));await user.click(screen.getByRole('button',{name:'Scan unknown'}));expect(screen.getByRole('alert')).toHaveTextContent('No equipment uses the code NEW-9');expect(screen.queryByRole('button',{name:/as new equipment/})).not.toBeInTheDocument()})
})

it('holds a wedge scan until inventory arrives and retries a failed lookup',async()=>{
  const user=userEvent.setup()
  const props={api,organizationId:'org',admin:true,onAdd:m.onAdd,onFound:m.onFound}
  const view=render(<ScanHandoff {...props} ready={false} items={[]}/>)
  await user.keyboard('cam-1{Enter}')
  expect(screen.getByText(/Waiting for inventory/)).toBeInTheDocument()
  m.reservations.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  view.rerender(<ScanHandoff {...props} ready items={[item]}/>)
  await user.click(await screen.findByText('Retry lookup'))
  await waitFor(()=>expect(m.onFound).toHaveBeenCalledWith(booking,{camera:'CAM-1'}))
})
it('does not offer another borrower’s read-only reservation',()=>{
  expect(handoffFor(item,[{...booking,readOnly:true}],now)).toMatchObject({kind:'none'})
})
