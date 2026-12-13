import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import ScanHandoff,{handoffFor} from './ScanHandoff'
import type {EquipmentRecord,EquipmentReservation} from '../../types/equipment'
import type {DatabaseApi} from './live'
import {agencyCheckInArea,type CheckInArea} from '../../types/campus'
const m=vi.hoisted(()=>({locate:vi.fn(),reservations:vi.fn(),checkout:vi.fn(),return:vi.fn(),onAdd:vi.fn(),onSaved:vi.fn()}))
vi.mock('../../components/EquipmentQrScanner',()=>({default:({onCode}:{onCode:(value:string)=>boolean})=><><button type="button" onClick={()=>onCode('CAM-1')}>Scan camera</button><button type="button" onClick={()=>onCode('NEW-9')}>Scan unknown</button></>}))
const now=Date.now(),start=new Date(now+5*60000).toISOString(),end=new Date(now+65*60000).toISOString()
const item={id:'camera',name:'Live camera',equipmentCode:'CAM-1',category:'Camera & Accessories',condition:'good',status:'available',checkedOut:false,version:1,photoId:null,createdAt:start} as EquipmentRecord
const booking={id:'booking',userId:'u',name:'Camera shoot',status:'confirmed',fulfillmentStatus:'reserved',version:1,equipmentIds:['camera'],startsAt:start,endsAt:end,checkedOutAt:null,returnedAt:null,createdAt:start} as EquipmentReservation
const onCampus={latitude:29.6478,longitude:-82.3473,accuracy:20}
const api={reservations:m.reservations,equipment:()=>({checkout:m.checkout,return:m.return})} as unknown as DatabaseApi
beforeEach(()=>{vi.clearAllMocks();Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition:m.locate}});m.locate.mockImplementation((success:(position:GeolocationPosition)=>void)=>success({coords:onCampus} as GeolocationPosition));m.reservations.mockResolvedValue({items:[booking],nextCursor:null});m.checkout.mockResolvedValue({...booking,fulfillmentStatus:'checked_out',version:2});m.return.mockResolvedValue({...booking,fulfillmentStatus:'returned',version:3})})
afterEach(cleanup)
function open(items=[item],admin=true,checkInArea:CheckInArea|null=agencyCheckInArea){const user=userEvent.setup();render(<ScanHandoff api={api} organizationId="org" checkInArea={checkInArea} items={items} admin={admin} onAdd={m.onAdd} onSaved={m.onSaved} onClose={()=>undefined}/>);return user}
describe('Scanned equipment handoff',()=>{
 it('returns an item on its open checkout',()=>{const out={...booking,fulfillmentStatus:'checked_out' as const};expect(handoffFor({...item,checkedOut:true},[booking,out],now)).toEqual({kind:'return',reservation:out})})
 it('checks out on the reservation whose pickup is open',()=>{const later={...booking,id:'later',startsAt:new Date(now+86400000).toISOString(),endsAt:new Date(now+90000000).toISOString()};expect(handoffFor(item,[later,booking],now)).toEqual({kind:'checkout',reservation:booking})})
 it('explains when pickup has not opened or no reservation includes the item',()=>{const later={...booking,startsAt:new Date(now+86400000).toISOString(),endsAt:new Date(now+90000000).toISOString()};expect(handoffFor(item,[later],now)).toMatchObject({kind:'none',reason:expect.stringContaining('Pickup for Camera shoot opens')});expect(handoffFor(item,[],now)).toMatchObject({kind:'none',reason:expect.stringContaining('No reservation includes Live camera')});expect(handoffFor({...item,status:'maintenance'},[booking],now)).toMatchObject({kind:'none',reason:expect.stringContaining('in maintenance')})})
 it('checks out a scanned item with the device location',async()=>{const user=open();await user.click(screen.getByRole('button',{name:'Use camera'}));await user.click(screen.getByRole('button',{name:'Scan camera'}));expect(await screen.findByRole('heading',{name:'Check out Live camera'})).toBeInTheDocument();expect(screen.getByText(/1 of 1 labels matched/)).toBeInTheDocument();await user.click(screen.getByRole('button',{name:'Check out equipment'}));await waitFor(()=>expect(m.checkout).toHaveBeenCalledWith('booking',expect.objectContaining({version:1,location:onCampus,conditions:[{equipmentId:'camera',label:'CAM-1',condition:'good',notes:''}]})));expect(await screen.findByRole('status')).toHaveTextContent('Live camera checked out on Camera shoot');expect(m.onSaved).toHaveBeenCalled()})
 it('returns a scanned item that is checked out',async()=>{m.reservations.mockResolvedValue({items:[{...booking,fulfillmentStatus:'checked_out',version:2}],nextCursor:null});const user=open([{...item,checkedOut:true}]);await user.type(screen.getByLabelText('Or enter equipment code'),'CAM-1{Enter}');await user.click(await screen.findByRole('button',{name:'Return equipment'}));await waitFor(()=>expect(m.return).toHaveBeenCalledWith('booking',expect.objectContaining({version:2,location:onCampus})));expect(await screen.findByRole('status')).toHaveTextContent('Live camera returned.')})
 it('refuses a handoff away from campus',async()=>{m.locate.mockImplementation((success:(position:GeolocationPosition)=>void)=>success({coords:{latitude:28.5384,longitude:-81.3789,accuracy:20}} as GeolocationPosition));const user=open();await user.click(screen.getByRole('button',{name:'Use camera'}));await user.click(screen.getByRole('button',{name:'Scan camera'}));await user.click(await screen.findByRole('button',{name:'Check out equipment'}));expect(await screen.findByRole('alert')).toHaveTextContent(/You appear to be \d+\.\d miles away/);expect(m.checkout).not.toHaveBeenCalled()})
 it('checks out without asking for location when the organization has no check-in area',async()=>{const user=open([item],true,null);await user.click(screen.getByRole('button',{name:'Use camera'}));await user.click(screen.getByRole('button',{name:'Scan camera'}));await user.click(await screen.findByRole('button',{name:'Check out equipment'}));await waitFor(()=>expect(m.checkout).toHaveBeenCalledWith('booking',{version:1,requestId:expect.any(String),conditions:[{equipmentId:'camera',label:'CAM-1',condition:'good',notes:''}]}));expect(m.locate).not.toHaveBeenCalled();expect(screen.queryByText(/Your location is checked/)).not.toBeInTheDocument()})
 it('opens on the code field without starting the camera and keeps it ready after an unknown code',async()=>{const user=open();const field=screen.getByLabelText('Or enter equipment code');expect(field).toHaveFocus();expect(screen.queryByRole('button',{name:'Scan camera'})).not.toBeInTheDocument();await user.type(field,'NOPE-1{Enter}');expect(screen.getByRole('alert')).toHaveTextContent('No equipment uses the code NOPE-1');expect(screen.getByLabelText('Or enter equipment code')).toHaveFocus();expect(screen.queryByRole('button',{name:'Scan another item'})).not.toBeInTheDocument();await user.type(screen.getByLabelText('Or enter equipment code'),'CAM-1{Enter}');expect(await screen.findByRole('heading',{name:'Check out Live camera'})).toBeInTheDocument()})
 it('offers administrators to add an unknown label',async()=>{const user=open();await user.click(screen.getByRole('button',{name:'Use camera'}));await user.click(screen.getByRole('button',{name:'Scan unknown'}));await user.click(screen.getByRole('button',{name:'Add NEW-9 as new equipment'}));expect(m.onAdd).toHaveBeenCalledWith('NEW-9');expect(m.reservations).not.toHaveBeenCalled()})
 it('does not offer members to add equipment',async()=>{const user=open([item],false);await user.click(screen.getByRole('button',{name:'Use camera'}));await user.click(screen.getByRole('button',{name:'Scan unknown'}));expect(screen.getByRole('alert')).toHaveTextContent('No equipment uses the code NEW-9');expect(screen.queryByRole('button',{name:/as new equipment/})).not.toBeInTheDocument()})
})

it('holds a wedge scan until inventory arrives and retries a failed lookup',async()=>{
  const user=userEvent.setup()
  const props={api,organizationId:'org',admin:true,checkInArea:null,onAdd:m.onAdd,onClose:vi.fn(),onSaved:m.onSaved}
  const view=render(<ScanHandoff {...props} ready={false} items={[]}/>)
  await user.keyboard('cam-1{Enter}')
  expect(screen.getByText(/Waiting for inventory/)).toBeInTheDocument()
  m.reservations.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  view.rerender(<ScanHandoff {...props} ready items={[item]}/>)
  await user.click(await screen.findByText('Retry lookup'))
  expect(await screen.findByLabelText('Scan or enter equipment code')).toHaveFocus()
})
it('deduplicates rapid matches and consumes marked bursts on a focused submit button',async()=>{
  open()
  const user=userEvent.setup({delay:15})
  await user.keyboard('CAM-1{Tab}')
  const submit=await screen.findByText('Check out equipment')
  await user.keyboard('cam-1{Enter}')
  submit.focus()
  await user.keyboard('{F9}CAM-1{Enter}')
  submit.focus()
  for(const key of 'CAM-1')fireEvent.keyDown(submit,{key})
  expect(fireEvent.keyDown(submit,{key:'Enter'})).toBe(false)
  expect(screen.getByText(/1 of 1 labels matched/)).toBeInTheDocument()
  expect(m.checkout).not.toHaveBeenCalled()
  expect(m.return).not.toHaveBeenCalled()
})
it('does not offer another borrower’s read-only reservation',()=>{
  expect(handoffFor(item,[{...booking,readOnly:true}],now)).toMatchObject({kind:'none'})
})
