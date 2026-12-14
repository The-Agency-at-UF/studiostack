import {act,cleanup,render,screen,waitFor} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {invalidateCache} from '../../api/cache'
import LiveFulfillment from './Fulfillment'
import {agencyCheckInArea} from '../../types/campus'
const m=vi.hoisted(()=>({area:null as unknown,push:vi.fn(),locate:vi.fn(),reservations:vi.fn(),inventory:vi.fn(),activity:vi.fn(),checkout:vi.fn(),return:vi.fn(),api:{} as Record<string,unknown>}))
m.api={reservations:m.reservations,inventory:m.inventory,equipment:()=>({activity:m.activity,checkout:m.checkout,return:m.return})}
vi.mock('./live',async()=>({...await vi.importActual('./live'),useLiveOrganization:()=>({api:m.api,organization:{id:'org',checkInArea:m.area},admin:false})}))
vi.mock('next/navigation',()=>({useRouter:()=>({push:m.push,replace:vi.fn()})}))
vi.mock('../../components/EquipmentQrScanner',()=>({default:({onCode}:{onCode:(value:string)=>boolean})=><button type="button" onClick={()=>onCode('CAM-1')}>Scan camera</button>}))
const start=new Date(Date.now()+5*60000).toISOString(),end=new Date(Date.now()+65*60000).toISOString(),item={id:'camera',name:'Live camera',equipmentCode:'CAM-1',condition:'good',status:'available',checkedOut:false,version:1},booking={id:'booking',name:'Camera shoot',status:'confirmed',fulfillmentStatus:'reserved',version:1,equipmentIds:['camera'],startsAt:start,endsAt:end,checkedOutAt:null,returnedAt:null}
const onCampus={latitude:29.6478,longitude:-82.3473,accuracy:20}
function locateAt(coords:typeof onCampus){m.locate.mockImplementation((success:(position:GeolocationPosition)=>void)=>success({coords} as GeolocationPosition))}
beforeEach(()=>{invalidateCache();vi.clearAllMocks();m.area=agencyCheckInArea;Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition:m.locate}});locateAt(onCampus);window.history.replaceState(null,'','/check-in-out/');m.reservations.mockResolvedValue({items:[booking],nextCursor:null});m.inventory.mockResolvedValue({items:[item],nextCursor:null});m.activity.mockResolvedValue({items:[],nextCursor:null});m.checkout.mockImplementation(async()=>{const row={...booking,fulfillmentStatus:'checked_out',version:2,checkedOutAt:new Date().toISOString()};m.reservations.mockResolvedValue({items:[row],nextCursor:null});return row});m.return.mockImplementation(async()=>{const row={...booking,fulfillmentStatus:'returned',version:3,checkedOutAt:start,returnedAt:end};m.reservations.mockResolvedValue({items:[row],nextCursor:null});return row})})
afterEach(cleanup)
async function open(match=true){const user=userEvent.setup();render(<LiveFulfillment/>)
  const option=await screen.findByRole('option',{name:/Camera shoot/})
  await user.selectOptions(screen.getByLabelText('Reservation'),option);if(match){await user.type(screen.getByLabelText('Scan or enter equipment code'),'CAM-1{Enter}')}return user}
describe('Persistent equipment handoff',()=>{
 it('waits for every label to be matched before checkout',async()=>{const user=await open(false);expect(screen.getByRole('button',{name:'Check out equipment'})).toBeDisabled();expect(screen.getByText(/Still to match: Live camera/)).toBeInTheDocument();await user.type(screen.getByLabelText('Scan or enter equipment code'),'nope{Enter}');expect(screen.getByRole('alert')).toHaveTextContent('nope is not part of this reservation');expect(screen.getByLabelText('Scan or enter equipment code')).toHaveValue('');await user.type(screen.getByLabelText('Scan or enter equipment code'),'cam-1{Enter}');expect(screen.getByRole('button',{name:'Check out equipment'})).toBeEnabled()})
 it('records each item condition and current reservation version at pickup',async()=>{const user=await open();await user.click(screen.getByRole('button',{name:'Check out equipment'}));await waitFor(()=>expect(m.checkout).toHaveBeenCalledWith('booking',{version:1,requestId:expect.any(String),location:onCampus,conditions:[{equipmentId:'camera',label:'CAM-1',condition:'good',notes:''}]}));expect(await screen.findByRole('status')).toHaveTextContent('Equipment checked out')})
 it('returns damaged gear with notes and explains the resulting report',async()=>{m.reservations.mockResolvedValue({items:[{...booking,fulfillmentStatus:'checked_out',version:2,checkedOutAt:start}],nextCursor:null});m.inventory.mockResolvedValue({items:[{...item,checkedOut:true}],nextCursor:null});const user=await open();await user.selectOptions(screen.getByLabelText('Condition for Live camera'),'damaged');await user.type(screen.getByLabelText('Notes for Live camera'),'Cracked camera mount.');await user.click(screen.getByRole('button',{name:'Return equipment'}));await waitFor(()=>expect(m.return).toHaveBeenCalledWith('booking',expect.objectContaining({version:2,conditions:[{equipmentId:'camera',label:'CAM-1',condition:'damaged',notes:'Cracked camera mount.'}]})));expect(await screen.findByRole('status')).toHaveTextContent('damage report was created')})
 it('refuses pickup outside the allowed window',async()=>{m.reservations.mockResolvedValue({items:[{...booking,startsAt:new Date(Date.now()+86400000).toISOString(),endsAt:new Date(Date.now()+90000000).toISOString()}],nextCursor:null});await open();expect(screen.getByRole('button',{name:'Check out equipment'})).toBeDisabled();expect(m.checkout).not.toHaveBeenCalled();expect(m.locate).not.toHaveBeenCalled()})
 it('locates the device when a ready reservation opens and reuses that fix on submit',async()=>{const checkout=m.checkout.getMockImplementation()!;let locatesAtCheckout=0;m.checkout.mockImplementation(async(...args:unknown[])=>{locatesAtCheckout=m.locate.mock.calls.length;return checkout(...args)});const user=await open();await waitFor(()=>expect(m.locate).toHaveBeenCalledTimes(1));await user.click(screen.getByRole('button',{name:'Check out equipment'}));await waitFor(()=>expect(m.checkout).toHaveBeenCalledWith('booking',expect.objectContaining({location:onCampus})));expect(locatesAtCheckout).toBe(1)})
 it('refuses pickup away from campus before contacting the service',async()=>{locateAt({latitude:28.5384,longitude:-81.3789,accuracy:20});const user=await open();await user.click(screen.getByRole('button',{name:'Check out equipment'}));expect(await screen.findByRole('alert')).toHaveTextContent(/within 1\.0 miles of Weimer Hall\. You appear to be \d+\.\d miles away/);expect(m.checkout).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'Check out equipment'})).toBeEnabled()})
 it('names the organization’s own area and its radius',async()=>{m.area={label:'Studio B',latitude:40.7128,longitude:-74.006,radiusMeters:150};locateAt({latitude:40.716,longitude:-74.006,accuracy:20});const user=await open();expect(screen.getByText('Your location is checked when you submit to confirm you are within 150 m of Studio B.')).toBeInTheDocument();await user.click(screen.getByRole('button',{name:'Check out equipment'}));expect(await screen.findByRole('alert')).toHaveTextContent(/within 150 m of Studio B\. You appear to be 3\d\d m away/);expect(m.checkout).not.toHaveBeenCalled()})
 it('never asks for location when the organization has no check-in area',async()=>{m.area=null;const user=await open();expect(screen.queryByText(/Your location is checked/)).not.toBeInTheDocument();await user.click(screen.getByRole('button',{name:'Check out equipment'}));await waitFor(()=>expect(m.checkout).toHaveBeenCalledWith('booking',{version:1,requestId:expect.any(String),conditions:[{equipmentId:'camera',label:'CAM-1',condition:'good',notes:''}]}));expect(m.locate).not.toHaveBeenCalled()})
 it('explains how to allow location access when it is denied',async()=>{m.locate.mockImplementation((_:unknown,failure:(error:GeolocationPositionError)=>void)=>failure({code:1,PERMISSION_DENIED:1} as GeolocationPositionError));m.reservations.mockResolvedValue({items:[{...booking,fulfillmentStatus:'checked_out',version:2,checkedOutAt:start}],nextCursor:null});m.inventory.mockResolvedValue({items:[{...item,checkedOut:true}],nextCursor:null});const user=await open();await user.click(screen.getByRole('button',{name:'Return equipment'}));const help=await screen.findByRole('alert');expect(help).toHaveTextContent('Location access is off for StudioStack.');expect(help).toHaveTextContent(/Website Settings/);expect(help).toHaveTextContent(/Permissions → Location → Allow/);expect(m.return).not.toHaveBeenCalled();expect(m.locate).toHaveBeenCalledTimes(2);await user.click(screen.getByRole('button',{name:'Try location again'}));await waitFor(()=>expect(m.locate).toHaveBeenCalledTimes(3))})
 it('matches physical QR codes against the chosen reservation',async()=>{const user=await open(false);await user.click(screen.getByRole('button',{name:'Scan equipment code'}));await user.click(screen.getByRole('button',{name:'Scan camera'}));expect(await screen.findByRole('status')).toHaveTextContent('Live camera matched this reservation')})
 it('retains a failed handoff without exposing internal errors',async()=>{m.checkout.mockRejectedValue(new Error('private SQL detail'));const user=await open();await user.click(screen.getByRole('button',{name:'Check out equipment'}));expect(await screen.findByRole('alert')).toHaveTextContent(/temporarily unavailable|couldn’t load|couldn’t be saved|didn’t respond/);expect(screen.queryByText('private SQL detail')).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'Check out equipment'})).toBeEnabled()})
})

it('flags a repeated scan as a duplicate and keeps the scan field ready',async()=>{const user=await open();const field=screen.getByLabelText('Scan or enter equipment code');expect(screen.getByRole('status')).toHaveTextContent('Live camera matched this reservation');await user.type(field,'CAM-1{Enter}');expect(screen.getByRole('status')).toHaveTextContent('Live camera was already matched (duplicate scan)');await user.type(field,'nope{Enter}');expect(field).toHaveAccessibleDescription('nope is not part of this reservation. Scan the next label.');expect(field).toHaveFocus();expect(m.checkout).not.toHaveBeenCalled()})
it('matches hardware scanner input without submitting a checkout on Enter',async()=>{const user=userEvent.setup();render(<LiveFulfillment/>);const select=await screen.findByLabelText('Reservation');const options=Array.from(select.querySelectorAll('option')).filter(o=>o.value);await user.selectOptions(select,options[0].value);const field=await screen.findByLabelText('Scan or enter equipment code');await user.type(field,'CAM-1{Enter}');expect(await screen.findByText(/1 of 1 labels matched/)).toBeInTheDocument();expect(m.checkout).not.toHaveBeenCalled();await user.type(field,'UNKNOWN{Enter}');expect(screen.getByRole('alert')).toHaveTextContent('not part of this reservation')})

it('opens on the scanner and lists only open reservations, grouped by what the desk needs next',async()=>{
 m.reservations.mockImplementation(async(_org:string,page:{open?:boolean})=>({items:page.open?[booking]:[booking,{...booking,id:'old',name:'Old shoot',fulfillmentStatus:'returned',version:4}],nextCursor:null}))
 const user=userEvent.setup();render(<LiveFulfillment/>)
 expect(await screen.findByRole('region',{name:'Scan equipment'})).toBeInTheDocument()
 const select=await screen.findByLabelText('Reservation')
 await waitFor(()=>expect(select.querySelector('optgroup[label="Ready for pickup now"]')).not.toBeNull())
 expect(select.querySelector('option[value="old"]')).toBeNull()
 expect(m.reservations).toHaveBeenCalledWith('org',expect.objectContaining({open:true}))
 await user.click(screen.getByLabelText('Show closed reservations'))
 await waitFor(()=>expect(select.querySelector('optgroup[label="Closed reservations"] option[value="old"]')).not.toBeNull())
 expect(m.reservations).toHaveBeenLastCalledWith('org',expect.objectContaining({open:false}))
 await user.selectOptions(select,'booking')
 expect(screen.queryByRole('region',{name:'Scan equipment'})).not.toBeInTheDocument()
})

it('reconciles a changed item set on reconnect while retaining unchanged notes',async()=>{
  const mic={...item,id:'mic',name:'Mic',equipmentCode:'MIC'}
  const light={...item,id:'light',name:'Light',equipmentCode:'LIGHT'}
  m.inventory.mockResolvedValue({items:[item,mic,light],nextCursor:null})
  m.reservations.mockResolvedValue({items:[{...booking,equipmentIds:['camera','mic']}],nextCursor:null})
  const user=await open()
  await user.type(screen.getByLabelText('Notes for Live camera'),'Keep')
  m.reservations.mockResolvedValue({items:[{...booking,version:2,equipmentIds:['camera','light']}],nextCursor:null})
  window.dispatchEvent(new Event('online'))
  expect(await screen.findByLabelText('Notes for Light')).toBeInTheDocument()
  expect(screen.queryByLabelText('Notes for Mic')).toBeNull()
  expect(screen.getByLabelText('Notes for Live camera')).toHaveValue('Keep')
  expect(screen.getByText(/Still to match: Light/)).toBeInTheDocument()
})
it('keeps a matched scanner form current after a version conflict',async()=>{
  const user=userEvent.setup()
  render(<LiveFulfillment/>)
  await user.type(await screen.findByLabelText('Or enter equipment code'),'CAM-1{Enter}')
  m.checkout.mockRejectedValueOnce(new Error('conflict'))
  await user.click(await screen.findByText('Check out equipment'))
  await screen.findByRole('alert')
  m.reservations.mockResolvedValue({items:[{...booking,version:2}],nextCursor:null})
  await user.click(screen.getByText('Refresh'))
  await waitFor(()=>expect(screen.queryByRole('alert')).toBeNull())
  await user.click(screen.getByText('Check out equipment'))
  expect(m.checkout).toHaveBeenLastCalledWith('booking',expect.objectContaining({version:2}))
})
it('requires each kit component and explicit partial return consent',async()=>{
  const light={...item,id:'light',name:'Light',equipmentCode:'LIGHT',checkedOut:true}
  const out={...booking,fulfillmentStatus:'checked_out',equipmentIds:['camera','light']}
  m.reservations.mockResolvedValue({items:[out],nextCursor:null})
  m.inventory.mockResolvedValue({items:[{...item,checkedOut:true,kitComponents:['SD card']},light],nextCursor:null})
  m.return.mockResolvedValueOnce({...out,version:2,equipmentIds:['light']})
  const user=await open()
  expect(screen.getByText('Return equipment')).toBeDisabled()
  await user.click(screen.getByLabelText(/Return matched items only/))
  expect(screen.getByText('Return 1 matched item(s)')).toBeDisabled()
  await user.selectOptions(screen.getByLabelText('SD card'),'missing')
  await user.click(screen.getByText('Return 1 matched item(s)'))
  await waitFor(()=>expect(m.return).toHaveBeenCalledWith('booking',expect.objectContaining({partial:true,conditions:[expect.objectContaining({equipmentId:'camera',missing:['SD card']})]})))
})

it('ignores a slow pre-checkout refresh after the acknowledged checkout reloads',async()=>{
  const user=await open()
  let release!:(page:unknown)=>void
  m.reservations.mockReturnValueOnce(new Promise(resolve=>{release=resolve}))
  await user.click(screen.getByText('Refresh'))
  await user.click(screen.getByText('Check out equipment'))
  await screen.findByText('Return equipment')
  await act(async()=>{release({items:[booking],nextCursor:null})})
  expect(screen.getByText('Return equipment')).toBeInTheDocument()
  expect(m.checkout).toHaveBeenCalledOnce()
})

it('rechecks inventory on reconnect after a successful write and failed follow-up read',async()=>{
  const user=await open()
  m.inventory.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  await user.click(screen.getByText('Check out equipment'))
  await screen.findByText(/Inventory may be out of date/)
  expect(screen.getByText('Return equipment')).toBeInTheDocument()
  m.inventory.mockResolvedValue({items:[{...item,checkedOut:true}],nextCursor:null})
  await act(async()=>{window.dispatchEvent(new Event('online'))})
  await waitFor(()=>expect(screen.queryByText(/Inventory may be out of date/)).toBeNull())
  expect(m.checkout).toHaveBeenCalledOnce()
  expect(m.return).not.toHaveBeenCalled()
})
