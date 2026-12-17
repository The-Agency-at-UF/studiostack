import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {setCached,invalidateCache} from '../../api/cache'
import LiveInventory from './Inventory'
import {generatedEquipmentCode} from './equipmentCode'
const mocks=vi.hoisted(()=>({admin:true,inventory:vi.fn(),createEquipment:vi.fn(),updateEquipment:vi.fn(),photo:vi.fn()}))
vi.mock('./live',async()=>({...await vi.importActual('./live'),useLiveOrganization:()=>({api:mocks,organization:{id:'org',name:'Studio'},admin:mocks.admin})}))
vi.mock('../../components/EquipmentQrScanner',()=>({default:({onCode}:{onCode:(value:string)=>boolean})=><button type="button" onClick={()=>onCode('NEW-1')}>Scan new label</button>}))
vi.mock('../../components/QRCodeGenerator',()=>({default:()=> <p>Private equipment QR label</p>}))
const item={id:'camera',equipmentCode:'CAM-1',name:'Live camera',category:'Camera & Accessories',status:'available',photoId:null,createdAt:'2026-10-28'}
beforeEach(()=>{vi.clearAllMocks();mocks.admin=true;mocks.inventory.mockResolvedValue({items:[item],nextCursor:null});mocks.createEquipment.mockResolvedValue({...item,id:'new',equipmentCode:'NEW-1',name:'New camera'});mocks.updateEquipment.mockResolvedValue(item)})
afterEach(cleanup)
describe('Authenticated inventory',()=>{
 it('opens a read-only profile for members and returns to the filtered row',async()=>{
   invalidateCache()
   mocks.admin=false
   mocks.inventory.mockResolvedValue({items:[{...item,kitComponents:['Battery','SD card'],colorTag:'purple'}],nextCursor:null})
   const user=userEvent.setup()
   render(<LiveInventory/>)
   await user.type(screen.getByRole('searchbox'),'CAM-1')
   await user.click(await screen.findByRole('button',{name:item.name}))
   expect(screen.queryByRole('table')).not.toBeInTheDocument()
   expect(screen.getByRole('heading',{name:item.name})).toHaveFocus()
   expect(screen.getByText('Battery')).toBeVisible()
   expect(screen.getByText('Purple')).toBeVisible()
   expect(screen.queryByRole('button',{name:'Edit details'})).not.toBeInTheDocument()
   expect(screen.queryByRole('textbox',{name:'Item name'})).not.toBeInTheDocument()
   await user.click(screen.getByRole('button',{name:'QR label'}))
   expect(screen.getByRole('dialog')).toHaveAttribute('open')
   await user.click(screen.getByRole('button',{name:'Close'}))
   await user.click(screen.getByRole('button',{name:'Back to inventory'}))
   expect(screen.getByRole('searchbox')).toHaveValue('CAM-1')
   expect(screen.getByRole('button',{name:item.name})).toHaveFocus()
   expect(mocks.updateEquipment).not.toHaveBeenCalled()
   invalidateCache()
 })
 it('lets admins explicitly edit, discard or save details and returns to the updated profile',async()=>{
   invalidateCache()
   const user=userEvent.setup()
   render(<LiveInventory/>)
   await user.click(await screen.findByRole('button',{name:item.name}))
   expect(screen.queryByRole('textbox',{name:'Item name'})).not.toBeInTheDocument()
   await user.click(screen.getByRole('button',{name:'Edit details'}))
   await user.type(screen.getByRole('textbox',{name:'Item name'}),' 2')
   await user.click(screen.getByRole('button',{name:'Cancel'}))
   await user.click(screen.getByRole('button',{name:'Discard changes'}))
   expect(mocks.updateEquipment).not.toHaveBeenCalled()
   await user.click(await screen.findByRole('button',{name:'Edit details'}))
   const saved={...item,name:'Live camera 3'}
   mocks.updateEquipment.mockResolvedValue(saved)
   mocks.inventory.mockResolvedValue({items:[saved],nextCursor:null})
   await user.type(screen.getByRole('textbox',{name:'Item name'}),' 3')
   await user.click(screen.getByRole('button',{name:'Save equipment'}))
   expect(await screen.findByRole('heading',{name:saved.name})).toBeVisible()
   expect(mocks.updateEquipment).toHaveBeenCalledWith('org',item.id,expect.objectContaining({name:saved.name}))
   invalidateCache()
 })
 it('does not refetch indefinitely after storing the inventory cache',async()=>{
   invalidateCache()
   mocks.inventory.mockReset().mockResolvedValueOnce({items:[item],nextCursor:null}).mockImplementation(()=>new Promise(()=>{}))
   const view=render(<LiveInventory/>);try{await screen.findByRole('button',{name:'Live camera'});await new Promise(resolve=>setTimeout(resolve,30));expect(mocks.inventory).toHaveBeenCalledTimes(1)}finally{view.unmount();invalidateCache()}
 })

 it('filters across API pages and resets the visible page when the search changes',async()=>{
   invalidateCache()
   const cameras=Array.from({length:40},(_,index)=>({...item,id:`camera-${index}`,equipmentCode:`CAM-${index}`,name:`Camera ${index+1}`}))
   const light={...item,id:'light',equipmentCode:'LIG-1',name:'Studio light'}
   mocks.inventory.mockImplementation(async(_org,{after})=>after
     ? {items:[...cameras.slice(20),light],nextCursor:null}
     : {items:cameras.slice(0,20),nextCursor:'equipment-cursor'})
   const user=userEvent.setup(),view=render(<LiveInventory/>)
   try{
     expect(await screen.findByText('Showing 1–10 of 41')).toBeInTheDocument()
     expect(screen.queryByRole('button',{name:'Studio light'})).not.toBeInTheDocument()
     await user.click(screen.getByRole('button',{name:'Next'}))
     expect(screen.getByText('Showing 11–20 of 41')).toBeInTheDocument()
     await user.type(screen.getByRole('searchbox',{name:'Search equipment'}),'Camera')
     expect(screen.getByText('Showing 1–10 of 40')).toBeInTheDocument()
     await user.clear(screen.getByRole('searchbox',{name:'Search equipment'}))
     await user.type(screen.getByRole('searchbox',{name:'Search equipment'}),'Studio light')
     expect(screen.getByRole('button',{name:'Studio light'})).toBeInTheDocument()
     expect(screen.queryByRole('navigation',{name:'Equipment pagination'})).not.toBeInTheDocument()
   }finally{
     view.unmount()
     invalidateCache()
   }
 })

 async function fillDetails(user:ReturnType<typeof userEvent.setup>){
   await user.type(screen.getByRole('textbox',{name:'Item name'}),'New camera')
   await user.selectOptions(screen.getByRole('combobox',{name:'Equipment category'}),'Camera & Accessories')
   await user.click(screen.getByRole('button',{name:'Next: Kit'}))
   await user.click(screen.getByRole('button',{name:'Next: Label'}))
 }
 it('requires an explicit category and name, shows progress and prevents skipping incomplete steps',async()=>{
   const user=userEvent.setup()
   render(<LiveInventory/>)
   await user.click(await screen.findByRole('button',{name:'Add item'}))
   expect(screen.queryByRole('table')).not.toBeInTheDocument()
   const name=screen.getByRole('textbox',{name:'Item name'})
   const category=screen.getByRole('combobox',{name:'Equipment category'})
   for(const field of [name,category]){
     expect(field).toBeRequired()
     expect(field.closest('label')).toHaveTextContent('*')
     expect(field).toHaveValue('')
   }
   await user.click(screen.getByRole('button',{name:'Review'}))
   expect(name).toHaveAccessibleDescription('Enter an item name.')
   expect(category).toHaveAccessibleDescription('Choose an equipment category.')
   await user.type(name,'Light')
   expect(screen.getByRole('button',{name:/Details.*1 missing/}).style.getPropertyValue('--step-fill')).toBe('50%')
   await user.selectOptions(category,'Lights')
   await user.click(screen.getByRole('button',{name:'Next: Kit'}))
   expect(screen.getByRole('button',{name:/Details.*complete/})).toBeInTheDocument()
   await user.click(screen.getByRole('button',{name:'Kit',pressed:false}))
   await user.type(screen.getByLabelText('Component 1'),'Stand')
   await user.click(screen.getByRole('button',{name:'Add component'}))
   await user.type(screen.getByLabelText('Component 2'),'Cable')
   await user.click(screen.getByRole('button',{name:'Standalone item'}))
   await user.click(screen.getByRole('button',{name:'Kit',pressed:false}))
   expect(screen.getByLabelText('Component 2')).toHaveValue('Cable')
   await user.click(screen.getByRole('button',{name:'Next: Label'}))
   await user.type(screen.getByLabelText('Equipment code'),'cam-1')
   await user.click(screen.getByRole('button',{name:'Next: Review'}))
   expect(screen.getByText('That equipment code already exists.')).toBeInTheDocument()
   await user.clear(screen.getByLabelText('Equipment code'))
   await user.type(screen.getByLabelText('Equipment code'),'LIG-1')
   await user.click(screen.getByRole('button',{name:'Next: Review'}))
   expect(screen.getByText('Stand, Cable')).toBeInTheDocument()
   expect(mocks.createEquipment).not.toHaveBeenCalled()
   await user.click(screen.getByRole('button',{name:'Edit Details'}))
   expect(screen.getByRole('textbox',{name:'Item name'})).toHaveValue('Light')
   await user.click(screen.getByRole('button',{name:'Review'}))
   await user.click(screen.getByRole('button',{name:'Create equipment'}))
   expect(mocks.createEquipment).toHaveBeenCalledWith('org',{equipmentCode:'LIG-1',name:'Light',category:'Lights',kitComponents:['Stand','Cable']})
 })
 it('loads photos through short-lived authenticated download authorization',async()=>{mocks.inventory.mockResolvedValue({items:[{...item,photoId:'private'}],nextCursor:null});mocks.photo.mockResolvedValue({url:'https://private.example.test/signed',expiresIn:60});render(<LiveInventory/>);fireEvent.click(await screen.findByRole('button',{name:'Live camera'}));expect(await screen.findByAltText('Live camera')).toHaveAttribute('src','https://private.example.test/signed');expect(mocks.photo).toHaveBeenCalledWith('org','camera')})
 it('renders cached photos immediately on inspection without waiting for the network',async()=>{

   try {
     setCached('photo:org:camera', { url: 'https://private.example.test/instant-cached.jpg', expiresAt: Date.now() + 60_000 })
     mocks.inventory.mockResolvedValue({items:[{...item,photoId:'private'}],nextCursor:null})
     mocks.photo.mockResolvedValue({url:'https://private.example.test/refreshed.jpg',expiresIn:60})
     render(<LiveInventory/>)
     fireEvent.click(await screen.findByRole('button',{name:'Live camera'}))
     expect(screen.getByAltText('Live camera')).toHaveAttribute('src','https://private.example.test/instant-cached.jpg')
     expect(screen.queryByText('Loading private photo…')).not.toBeInTheDocument()
     await waitFor(()=>expect(screen.getByAltText('Live camera')).toHaveAttribute('src','https://private.example.test/refreshed.jpg'))
     expect(mocks.photo).toHaveBeenCalledWith('org','camera')
     expect(mocks.photo).toHaveBeenCalledTimes(1)
   } finally {
     invalidateCache()

   }
 })
 it('shows a real service error without sample inventory',async()=>{mocks.inventory.mockRejectedValue(new Error('private details'));render(<LiveInventory/>);expect(await screen.findByRole('alert')).toHaveTextContent(/temporarily unavailable|couldn’t load|couldn’t be saved|didn’t respond/);expect(screen.queryByRole('button',{name:'Live camera'})).not.toBeInTheDocument();expect(screen.queryByText('private details')).not.toBeInTheDocument()})
 it('generates readable label codes from the category',()=>{expect(generatedEquipmentCode('Lights',()=>0)).toBe('LIG-AAAA');expect(generatedEquipmentCode('Camera & Accessories')).toMatch(/^CAM-[A-HJ-NP-Z2-9]{4}$/)})
 it('adds equipment from an unknown scanned label',async()=>{const user=userEvent.setup();render(<LiveInventory/>);await screen.findByRole('button',{name:'Live camera'});await user.click(screen.getByRole('button',{name:'Scan equipment'}));await user.click(screen.getByRole('button',{name:'Use camera'}));await user.click(screen.getByRole('button',{name:'Scan new label'}));await user.click(screen.getByRole('button',{name:'Add NEW-1 as new equipment'}));await fillDetails(user);expect(screen.getByLabelText('Equipment code')).toHaveValue('NEW-1');await user.click(screen.getByRole('button',{name:'Next: Review'}));await user.click(screen.getByRole('button',{name:'Create equipment'}));await waitFor(()=>expect(mocks.createEquipment).toHaveBeenCalledWith('org',{equipmentCode:'NEW-1',name:'New camera',category:'Camera & Accessories'}))})
 it('opens the QR label of newly added equipment',async()=>{const user=userEvent.setup();render(<LiveInventory/>);await screen.findByRole('button',{name:'Live camera'});await user.click(screen.getByRole('button',{name:'Add item'}));await fillDetails(user);await user.click(screen.getByRole('button',{name:'Generate new code'}));expect((screen.getByLabelText('Equipment code') as HTMLInputElement).value).toMatch(/^CAM-[A-HJ-NP-Z2-9]{4}$/);await user.clear(screen.getByLabelText('Equipment code'));await user.type(screen.getByLabelText('Equipment code'),'NEW-1');await user.click(screen.getByRole('button',{name:'Next: Review'}));mocks.inventory.mockResolvedValue({items:[item,{...item,id:'new',equipmentCode:'NEW-1',name:'New camera'}],nextCursor:null});await user.click(screen.getByRole('button',{name:'Create equipment'}));await waitFor(()=>expect(mocks.createEquipment).toHaveBeenCalledWith('org',{equipmentCode:'NEW-1',name:'New camera',category:'Camera & Accessories'}));expect(await screen.findByRole('status')).toHaveTextContent('New camera added. Download its QR label');expect(screen.getByRole('dialog',{name:'Equipment QR label'})).toHaveAttribute('open')})
 it('shows a photo thumbnail at the start of rows that have a photo',async()=>{invalidateCache();vi.stubGlobal('IntersectionObserver',class{constructor(private cb:(entries:{isIntersecting:boolean}[])=>void){}observe(){this.cb([{isIntersecting:true}])}disconnect(){}});mocks.inventory.mockResolvedValue({items:[{...item,photoId:'private'},{...item,id:'light',equipmentCode:'LIG-1',name:'Light'}],nextCursor:null});mocks.photo.mockResolvedValue({url:'https://private.example.test/thumb.jpg',expiresIn:60});const view=render(<LiveInventory/>);try{const row=(await screen.findByRole('button',{name:'Live camera'})).closest('tr')!;await waitFor(()=>expect(row.querySelector('.inventory-thumb img')).toHaveAttribute('src','https://private.example.test/thumb.jpg'));expect(row.querySelector('td')!.firstElementChild!.firstElementChild).toHaveClass('inventory-thumb');expect(screen.getByRole('button',{name:'Light'}).closest('tr')!.querySelector('.inventory-thumb img')).toBeNull();expect(mocks.photo).toHaveBeenCalledTimes(1)}finally{view.unmount();invalidateCache();vi.unstubAllGlobals()}})
})

describe('Failed inventory reads (G01)',()=>{
 it('never shows a failed load as an empty inventory or a zero count, and retries in place',async()=>{
  invalidateCache()
  const {DatabaseApiClientError}=await import('../../api/database')
  mocks.inventory.mockReset().mockRejectedValueOnce(new DatabaseApiClientError(503)).mockResolvedValue({items:[item],nextCursor:null})
  const user=userEvent.setup();render(<LiveInventory/>)
  const alert=await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Equipment couldn’t load.')
  expect(screen.queryByText(/0 items/)).not.toBeInTheDocument()
  expect(screen.queryByText('No equipment yet.')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button',{name:'Retry'}))
  expect(await screen.findByRole('button',{name:'Live camera'})).toBeInTheDocument()
  expect(screen.getByText('1 item')).toBeInTheDocument()
 })
 it('labels a list kept from this device as possibly out of date when a refresh fails',async()=>{
  setCached('inventory:org',[item])
  const {DatabaseApiClientError}=await import('../../api/database')
  mocks.inventory.mockReset().mockRejectedValue(new DatabaseApiClientError(504))
  render(<LiveInventory/>)
  expect(await screen.findByText(/Showing the equipment list saved on this device/)).toBeInTheDocument()
  expect(screen.getByRole('button',{name:'Live camera'})).toBeInTheDocument()
  invalidateCache()
 })
})
