'use client'
import { WorkflowSteps } from '../../components/workspace/WorkflowSteps'
import {applyReceipt} from './handoffResult'
import { Select, Skeleton, StatusLabel, LoadError, Notice, Button, WorkspaceTabs, FieldError } from '../../components/workspace/WorkspaceUI'
import { Pagination } from '../../components/workspace/Pagination'
import { usePagination } from '../../components/workspace/usePagination'
import {useToast} from '../../components/workspace/Toast'
import {HiOutlineArrowLeft,HiOutlineArchiveBox,HiOutlinePencilSquare,HiOutlineQrCode,HiOutlineCamera,HiOutlineCheck,HiOutlineMagnifyingGlass,HiOutlineXMark,HiOutlinePlus} from 'react-icons/hi2'
import type {EquipmentRecord} from '../../types/equipment'
import {useCallback,useEffect,useMemo,useState,useRef} from 'react'
import type {FormEvent} from 'react'
import {allPages,equipmentError,useLiveOrganization,type DatabaseApi} from './live'
import type {CheckInArea} from '../../types/campus'
import {equipmentCategories,equipmentColors,type EquipmentCategory,type EquipmentStatus} from '../../types/database-api'
import {uploadOrganizationPhoto} from '../../api/privatePhotos'
import QRCodeGenerator from '../../components/QRCodeGenerator'
import EquipmentQrScanner from '../../components/EquipmentQrScanner'
import ScanHandoff from './ScanHandoff'
import {PhotoThumbnail,PrivatePhoto} from './EquipmentPhoto'
import {generatedEquipmentCode,sameEquipmentCode} from './equipmentCode'
import {getCached,setCached,invalidateCache} from '../../api/cache'
import ConfirmDialog from '../../components/workspace/ConfirmDialog'
import {useUnsavedGuard} from '../../components/workspace/useUnsavedGuard'
import { tabPanelProps } from '../../components/workspace/tabs'
export default function LiveInventory(){const context=useLiveOrganization();return context?<InventoryWorkspace subject={context.subject} operator={context.operator} key={context.organization.id} api={context.api} organizationId={context.organization.id} checkInArea={context.organization.checkInArea??null} admin={context.admin}/>:<main className="administration"><h1>Equipment</h1><p>Select an active organization in your account to view equipment.</p></main>}
function InventoryWorkspace({subject,operator,api,organizationId,checkInArea,admin }:{subject?:string;operator?:string;api:DatabaseApi;organizationId:string;checkInArea:CheckInArea|null;admin:boolean}) {
  const toast=useToast()
  const cacheKey = `inventory:${organizationId}`
  const cached = useMemo(() => getCached<EquipmentRecord[]>(cacheKey), [cacheKey])
  const [items,setItems]=useState<EquipmentRecord[]>(cached ?? [])
  const [selected,setSelected]=useState<string|null>(null)
  const [editing,setEditing]=useState(false)
  const qrDialog=useRef<HTMLDialogElement>(null)
  const [adding,setAdding]=useState(false)
  const [addCode,setAddCode]=useState('')
  const [added,setAdded]=useState('')
  const [scanning,setScanning]=useState(false)
  const [loading,setLoading]=useState(!cached)
  const [error,setError]=useState('')
  // The last load failed. With nothing cached the counts read "–", never "0 items".
  const [loadFailed,setLoadFailed]=useState('')
  const [query,setQuery]=useState('')
  const [category,setCategory]=useState('')
  const [reported,setReported]=useState<Set<string>>(new Set())
  useEffect(()=>{
    let active=true
    allPages(after=>api.reports(organizationId).list(after))
      .then(rows=>{if(active)setReported(new Set(rows.filter(r=>r.status!=='resolved').map(r=>r.equipmentId)))})
      .catch(()=>{/* The badge is a hint; the list still works without it. */})
    return()=>{active=false}
  },[api,organizationId])
  const [refreshing,setRefreshing]=useState(false)
  const generation=useRef(0)
  const [verified,setVerified]=useState(false)
  const load=useCallback(async()=>{
    const request=++generation.current
    setVerified(false);setRefreshing(true)
    try{
      const rows=await allPages(after=>api.inventory(organizationId,{limit:100,after}))
      if(request!==generation.current)return
      setItems(rows);setCached(cacheKey,rows);setLoadFailed('');setVerified(true)
    }catch(e){
      if(request===generation.current)setLoadFailed(equipmentError(e,'load'))
    }finally{
      if(request===generation.current){setLoading(false);setRefreshing(false)}
    }
  },[api,organizationId,cacheKey])
  useEffect(()=>{
    void load()
    const online=()=>void load()
    const requests=generation
    window.addEventListener('online',online)
    return ()=>{requests.current++;window.removeEventListener('online',online)}
  },[load])
  // /inventory/?add=CODE opens the add form for a label scanned elsewhere (Pickup & return).
  useEffect(()=>{const code=new URLSearchParams(window.location.search).get('add');if(code&&admin){setAddCode(code);setAdding(true)}},[admin])
  const [view,setView]=useState<InventoryView>('all')

  const current=items.find(i=>i.id===selected)
  const counts=useMemo(()=>Object.fromEntries(inventoryViews.map(([id])=>[id,items.filter(i=>matchesView(i,id)).length])) as Record<InventoryView,number>,[items])
  const needle=query.trim().toLowerCase()
  // Sorted by name so a long list is scannable; the Item header says so (aria-sort).
  const filtered=items.filter(i=>matchesView(i,view)&&(!category||i.category===category)&&`${i.name} ${i.equipmentCode}`.toLowerCase().includes(needle)).sort((a,b)=>a.name.localeCompare(b.name))
  const {pageRows,pagination}=usePagination(filtered,[organizationId,view,category,needle])
  const filtering=Boolean(needle||category)
  // Guard Cancel and Back as well as workspace navigation.
  const [editorDirty,setEditorDirty]=useState(false),[pendingLeave,setPendingLeave]=useState<(()=>void)|null>(null)
  const guard=(go:()=>void)=>{if(editorDirty)setPendingLeave(()=>go);else go()}
  useUnsavedGuard(editorDirty,proceed=>setPendingLeave(()=>proceed))
  const panelHeading=useRef<HTMLHeadingElement>(null),returnTo=useRef<string|null>(null)
  useEffect(()=>{
    if(!selected&&!adding){
      const id=returnTo.current
      returnTo.current=null
      if(id)(document.querySelector<HTMLElement>(`[data-item="${id}"]`)??panelHeading.current)?.focus()
      return
    }
    panelHeading.current?.focus({preventScroll:true})
    panelHeading.current?.closest('main')?.scrollIntoView?.({block:'start'})
  },[selected,adding,editing])
  useEffect(()=>{if(added)qrDialog.current?.showModal()},[added])
  const closeDetails=()=>guard(()=>{
    returnTo.current=selected
    setEditorDirty(false);setEditing(false);setSelected(null);setAdding(false);setAdded('')
  })
  const refresh=()=>{setError('');return load()}
  const unknown=Boolean(loadFailed)&&!items.length
  const onDeleted=(item:EquipmentRecord)=>{
    returnTo.current=item.id
    setEditorDirty(false);setEditing(false);setSelected(null);setAdded('')
    setItems(previous=>previous.filter(existing=>existing.id!==item.id))
    invalidateCache(`photo:${organizationId}:${item.id}`)
    invalidateCache(cacheKey)
    invalidateCache('dashboard:')
    toast.success(`${item.name} deleted.`,{id:'equipment'})
    void load()
  }
  const onSaved=async (item:EquipmentRecord)=>{
    if(adding)setAdded(item.id)
    else toast.success(`${item.name} saved.`,{id:'equipment'})
    setAdding(false)
    setEditing(false)
    setItems(previous=>[item,...previous.filter(existing=>existing.id!==item.id)])
    setSelected(item.id)
    invalidateCache(`photo:${organizationId}:${item.id}`)
    invalidateCache(`inventory:${organizationId}`)
    invalidateCache('dashboard:')
    try{await load()}catch{toast.error('Equipment saved, but the list could not reload. Refresh to see the latest.',{id:'equipment-reload'})}
  }
  return <main className="administration workspace-surface inventory-workspace">
    {pendingLeave&&<ConfirmDialog title="Discard unsaved equipment changes?" description="Your edits to this equipment haven’t been saved." confirmLabel="Discard changes" cancelLabel="Keep editing" onCancel={()=>setPendingLeave(null)} onConfirm={()=>{const go=pendingLeave;setPendingLeave(null);setEditorDirty(false);go()}}/>}
    {loadFailed&&items.length>0&&<Notice kind="warning" action={<Button onClick={()=>void refresh()} disabled={refreshing}>{refreshing?'Retrying…':'Retry'}</Button>}>Showing the equipment list saved on this device; it may be out of date. {loadFailed}</Notice>}
    {adding&&admin?<div className="equipment-create">
      <header><h1 ref={panelHeading} tabIndex={-1}>Add equipment</h1></header>
      <ItemEditor onDirtyChange={setEditorDirty} api={api} organizationId={organizationId} items={items}
        initialCode={addCode} onSaved={onSaved} onCancel={closeDetails}/>
    </div>:current?<div className="inventory-profile ws-enter">
      <div className="inventory-profile-bar">
        <Button variant="link" onClick={closeDetails}><HiOutlineArrowLeft aria-hidden="true"/>Back to inventory</Button>
        <Button onClick={()=>qrDialog.current?.showModal()}><HiOutlineQrCode aria-hidden="true"/>QR label</Button>
      </div>
      <dialog ref={qrDialog} className="inventory-qr" aria-labelledby="inventory-qr-title" onClose={()=>setAdded('')}>
        <h2 id="inventory-qr-title">Equipment QR label</h2>
        {added===current.id&&<Notice kind="success">{current.name} added. Download its QR label and attach it so it can be scanned at pickup and return.</Notice>}
        <QRCodeGenerator equipmentID={current.equipmentCode}/>
        <Button onClick={()=>qrDialog.current?.close()}>Close</Button>
      </dialog>
      {editing&&admin?<section className="inventory-edit">
        <h1 ref={panelHeading} tabIndex={-1}>Edit details</h1>
        <ItemEditor key={current.id} onDirtyChange={setEditorDirty} api={api} organizationId={organizationId} items={items} item={current} onSaved={onSaved} onDeleted={onDeleted}
          onCancel={()=>guard(()=>{setEditorDirty(false);setEditing(false)})}/>
      </section>:<>
        <section className="inventory-overview">
          <div className="inventory-picture">
            {current.photoId?<PrivatePhoto key={current.photoId} api={api} organizationId={organizationId} item={current}/>
              :<><HiOutlineCamera aria-hidden="true"/>No photo</>}
          </div>
          <div className="inventory-description">
            <div className="inventory-title">
              <h1 ref={panelHeading} tabIndex={-1}>{current.name}</h1>
              <StatusLabel tone={serviceStatus(current).tone}>{serviceStatus(current).label}</StatusLabel>
            </div>
            <p>{current.equipmentCode} · {current.category}</p>
            <dl className="inventory-facts">
              <div><dt>Equipment code</dt><dd>{current.equipmentCode}</dd></div>
              <div><dt>Category</dt><dd>{current.category}</dd></div>
              <div><dt>Condition</dt><dd className={`inventory-condition-${current.condition}`}>{capitalize(current.condition)}
                {reported.has(current.id)&&<a className="inventory-open-report" href="/reports/">Open report</a>}</dd></div>
              <div><dt>Color tag</dt><dd>{current.colorTag?<><span className={`equipment-color equipment-color-${current.colorTag}`} aria-hidden="true"/> {capitalize(current.colorTag)}</>:'None'}</dd></div>
            </dl>
            {admin&&<Button variant="primary" onClick={()=>setEditing(true)}><HiOutlinePencilSquare aria-hidden="true"/>Edit details</Button>}
          </div>
        </section>
        <section className="inventory-kit">
          <div className="inventory-profile-bar"><h2>Required kit components</h2><span>{plural(current.kitComponents?.length??0,'item')}</span></div>
          {current.kitComponents?.length?<ul>{current.kitComponents.map(name=><li key={name}><HiOutlineArchiveBox aria-hidden="true"/>{name}</li>)}</ul>
            :<p>No required components.</p>}
        </section>
      </>}
    </div>:<>
    <header>
      <div><h1 ref={panelHeading} tabIndex={-1}>Equipment</h1></div>
      <div className="administration-actions">
        <button type="button" onClick={()=>void refresh()} disabled={refreshing} aria-busy={refreshing}>{refreshing?'Refreshing…':'Refresh'}</button>
        <button type="button" onClick={()=>setScanning(true)}>Scan equipment</button>
        {admin&&<Button variant="primary" onClick={()=>guard(()=>{setEditorDirty(false);setAdding(true);setAddCode('');setAdded('');setSelected(null)})}><HiOutlinePlus aria-hidden="true"/>Add item</Button>}
      </div>
    </header>
    {error&&<Notice compact kind="error">{error}</Notice>}
    {scanning&&<ScanHandoff subject={subject} operator={operator} ready={verified} api={api} organizationId={organizationId} checkInArea={checkInArea} items={items} admin={admin} onClose={()=>setScanning(false)} onAdd={code=>guard(()=>{setEditorDirty(false);setScanning(false);setAddCode(code);setAdded('');setAdding(true);setSelected(null)})} onSaved={async (_,receipt)=>{setItems(items=>applyReceipt(items,receipt));for(const key of ['fulfillment','reservations','inventory','dashboard','reports','calendar'])invalidateCache(`${key}:${organizationId}`);await load().catch(e=>setError(equipmentError(e)))}}/>}
    <WorkspaceTabs className="inventory-tabs" label="Equipment views" active={view} onChange={value=>setView(value as InventoryView)} items={inventoryViews.map(([value,label])=>({value,label}))} counts={!loading&&!unknown?counts:undefined}/>
    <div className="inventory-toolbar">
      <label className="inventory-search"><span className="ws-sr-only">Search equipment</span><HiOutlineMagnifyingGlass aria-hidden="true"/><input type="search" placeholder="Search by name or code" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <label className="inventory-category"><span className="ws-sr-only">Category</span><Select value={category} onChange={e=>setCategory(e.target.value)}><option value="">All categories</option>{equipmentCategories.map(c=><option key={c}>{c}</option>)}</Select></label>
      {!loading&&!unknown&&<p className="inventory-result-count" aria-live="polite">{filtering?`${filtered.length} of ${plural(counts[view],'item')}`:plural(filtered.length,'item')}</p>}
      {filtering&&<button type="button" className="inventory-clear" onClick={()=>{setQuery('');setCategory('')}}>Clear filters</button>}
    </div>
    <div className="equipment-layout">
      <section className="administration-table inventory-table" {...tabPanelProps('Equipment views',view)}>
        {loading?<Skeleton label="Loading equipment…" variant="row" count={5}/>:filtered.length?<table>
          <thead><tr><th scope="col" aria-sort="ascending">Item <span className="ws-sr-only">(A to Z)</span></th><th scope="col">Category</th><th scope="col">Condition</th><th scope="col">Status</th></tr></thead>
          <tbody className="ws-stagger">{pageRows.map(i=>{const status=serviceStatus(i);return <tr key={i.id} onClick={()=>setSelected(i.id)}>
            <td><div className="inventory-item"><PhotoThumbnail api={api} organizationId={organizationId} item={i}/><div><button type="button" className="equipment-item-link" data-item={i.id} onClick={e=>{e.stopPropagation();setSelected(i.id)}}>{i.name}</button><small className="inventory-code">{i.equipmentCode}</small></div></div></td>
            <td>{i.category}{i.colorTag&&<small className="equipment-color-tag"><span className={`equipment-color equipment-color-${i.colorTag}`} aria-hidden="true"/>{i.colorTag}</small>}</td>
            <td><span className={`inventory-condition inventory-condition-${i.condition}`}>{capitalize(i.condition)}</span>{reported.has(i.id)&&<a className="inventory-open-report" href="/reports/" onClick={e=>e.stopPropagation()}>Open report</a>}</td>
            <td><StatusLabel tone={status.tone}>{status.label}</StatusLabel></td>
          </tr>})}</tbody>
        </table>:unknown?<LoadError what="Equipment" message={loadFailed} onRetry={()=>void refresh()} retrying={refreshing}/>:<div className="inventory-empty">
          {items.length?<><p>No equipment matches these filters.</p>{filtering?<button type="button" onClick={()=>{setQuery('');setCategory('')}}>Clear filters</button>:<button type="button" onClick={()=>setView('all')}>Show all equipment</button>}</>
          :<><p>No equipment yet.</p><span>{admin?'Add an item or scan an existing label to start tracking equipment.':'An organization admin can add equipment for this organization.'}</span></>}
        </div>}
        {!loading&&<Pagination label="Equipment" pagination={pagination}/>}
      </section>

    </div>
    </>}
  </main>
}
type InventoryView='all'|'ready'|'out'|'service'
const inventoryViews:[InventoryView,string][]=[['all','All equipment'],['ready','Available'],['out','Checked out'],['service','Maintenance']]
function matchesView(item:EquipmentRecord,view:InventoryView){return view==='all'||view==='out'&&item.checkedOut||view==='ready'&&!item.checkedOut&&item.status==='available'||view==='service'&&item.status==='maintenance'}
function serviceStatus(item:EquipmentRecord):{label:string;tone:'neutral'|'accent'|'success'|'warning'}{if(item.checkedOut)return {label:'Checked out',tone:'accent'};if(item.status==='maintenance')return {label:'Maintenance',tone:'warning'};if(item.status==='retired')return {label:'Archive',tone:'neutral'};return {label:'Available',tone:'success'}}
const capitalize=(value?:string|null)=>value?value.charAt(0).toUpperCase()+value.slice(1):"Not recorded"
const plural=(count:number,noun:string)=>`${count} ${noun}${count===1?'':'s'}`
const titles = ['Details', 'Kit', 'Label', 'Review']
const requiredMark = <span className="production-required" aria-hidden="true"> *</span>
function ItemEditor({api,organizationId,items,item:loadedItem,initialCode='',onSaved,onDeleted,onDirtyChange,onCancel}:{onDeleted?:(item:EquipmentRecord)=>void;onCancel?:()=>void;api:DatabaseApi;organizationId:string;items:EquipmentRecord[];item?:EquipmentRecord;initialCode?:string;onSaved:(item:EquipmentRecord)=>Promise<void>;onDirtyChange?:(dirty:boolean)=>void}) {
  const [confirmDelete,setConfirmDelete]=useState(false)
  async function deleteItem(){
    if(!item||!onDeleted||busy)return
    setBusy(true);setError('')
    try{
      await api.deleteEquipment(organizationId,item.id,item.version)
      onDeleted(item)
    }catch(e){
      setError(equipmentError(e))
      setConfirmDelete(false)
      setBusy(false)
    }
  }
  const [item]=useState(loadedItem)
  const original=(item?.kitComponents??[]).join('\n')
  const [manifest,setManifest]=useState(original)
  const [kit,setKit]=useState(false)
  const rows=manifest.split('\n')
  const kitComponents=item||kit?rows.map(name=>name.trim()).filter(Boolean):[]
  const kitChanged=original!==manifest
  const [code,setCode]=useState(initialCode),[name,setName]=useState(item?.name??''),[category,setCategory]=useState<EquipmentCategory|''>(item?.category??''),[status,setStatus]=useState<EquipmentStatus>(item?.status??'available'),[colorTag,setColorTag]=useState(item?.colorTag??''),[photo,setPhoto]=useState<File|null>(null),[removePhoto,setRemovePhoto]=useState(false),[scan,setScan]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const uploaded=useRef<{file:File;photoId:string}|null>(null)
  const dirty=kitChanged||Boolean(photo)||removePhoto||(item?name!==item.name||category!==item.category||status!==item.status||colorTag!==(item.colorTag??''):Boolean(name.trim()||category||colorTag||kit||code!==initialCode))
  useEffect(()=>{onDirtyChange?.(dirty)},[dirty,onDirtyChange])
  const [step,setStep]=useState(0)
  const [checked,setChecked]=useState<number[]>([])
  const heading=useRef<HTMLHeadingElement>(null)
  const form=useRef<HTMLFormElement>(null)
  const cleanName=name.trim(),cleanCode=code.trim().toUpperCase()
  const codeRule=/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
  const codeError=item?'':!cleanCode?'Enter an equipment code, scan a label or generate a code.'
    :!codeRule.test(cleanCode)?'Use letters, numbers, dot, dash or underscore, starting with a letter or number. No spaces.'
    :items.some(existing=>sameEquipmentCode(existing.equipmentCode,cleanCode))?'That equipment code already exists.':''
  const kitError=item&&!kitChanged?'':kit&&rows.length!==kitComponents.length?'Name each component or remove the empty row.'
    :kitComponents.length>30||kitComponents.some(c=>c.length>60)?'Enter up to 30 components with at most 60 characters each.'
    :new Set(kitComponents.map(c=>c.toLowerCase())).size!==kitComponents.length?'Give each component a unique name.':''
  const missing=[Number(!cleanName)+Number(!category),Number(Boolean(kitError)),Number(Boolean(codeError)),0]
  const go=(target:number,showProblem=false)=>{
    setChecked(previous=>Array.from(new Set([...previous,step,...(showProblem?[target]:[])])))
    setScan(false)
    setError('')
    setStep(target)
  }
  useEffect(()=>{
    heading.current?.focus({preventScroll:true})
    heading.current?.scrollIntoView?.({block:'nearest'})
  },[step])
  function advance(target:number){
    const problem=missing.findIndex((count,i)=>i<target&&count>0)
    if(problem<0){go(target);return}
    go(problem,true)
    window.setTimeout(()=>form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus(),0)
  }
  async function submit(e:FormEvent){
    e.preventDefault()
    if(busy||scan||unchanged)return
    if(!item&&step<3){advance(step+1);return}
    if(!category||missing.some(Boolean)){advance(3);return}
    setBusy(true);setError('');try{let photoId=item?.photoId??undefined;if(photo){if(uploaded.current?.file!==photo){const result=await uploadOrganizationPhoto(photo,organizationId,api);uploaded.current={file:photo,photoId:result.photoId}}photoId=uploaded.current!.photoId}const saved=item?await api.updateEquipment(organizationId,item.id,{version:item.version,...(kitChanged?{kitComponents}:{}),
    ...(name.trim()!==item.name?{name:cleanName}:{}),...(category!==item.category?{category}:{}),...(status!==item.status?{status}:{}),
    ...(colorTag!==(item.colorTag??'')?{colorTag:colorTag?colorTag as typeof equipmentColors[number]:null}:{}),
    ...(photo?{photoId}:removePhoto?{photoId:null}:{})}):await api.createEquipment(organizationId,{...(kitComponents.length?{kitComponents}:{}),equipmentCode:cleanCode,name:cleanName,category,...(colorTag?{colorTag:colorTag as typeof equipmentColors[number]}:{}),...(photoId?{photoId}:{})});onDirtyChange?.(false);await onSaved(saved)}catch(e){setError(equipmentError(e))}finally{setBusy(false)}}
  const unchanged = !kitChanged && item && name.trim()===item.name && category===item.category && status===item.status && colorTag===(item.colorTag??'') && !photo && !removePhoto
  const invalid=(field:string)=>({'aria-invalid':true,'aria-describedby':'item-'+field+'-error'} as const)
  const nameInvalid=checked.includes(0)&&!cleanName
  const categoryInvalid=checked.includes(0)&&!category
  const photoInput=useRef<HTMLInputElement>(null)
  const [preview,setPreview]=useState('')
  useEffect(()=>{
    if(!photo||item)return
    const url=URL.createObjectURL(photo)
    setPreview(url)
    return ()=>URL.revokeObjectURL(url)
  },[photo,item])
  const details=<>
    <label><span>Item name{requiredMark}</span>
      <input value={name} maxLength={120} onChange={e=>setName(e.target.value)} required {...(nameInvalid&&invalid('name'))}/>
    </label>
    {nameInvalid&&<FieldError id="item-name-error">Enter an item name.</FieldError>}
    <label><span>Equipment category{requiredMark}</span>
      <Select required value={category} onChange={e=>setCategory(e.target.value as EquipmentCategory|'')} {...(categoryInvalid&&invalid('category'))}>
        {!item&&<option value="">Select a category</option>}
        {equipmentCategories.map(c=><option key={c}>{c}</option>)}
      </Select>
    </label>
    {categoryInvalid&&<FieldError id="item-category-error">Choose an equipment category.</FieldError>}
    {item?<label>Color tag<Select value={colorTag} onChange={e=>setColorTag(e.target.value)}><option value="">No color tag</option>{equipmentColors.map(c=><option key={c} value={c}>{c}</option>)}</Select></label>:
      <div role="group" aria-label="Color tag" className="equipment-colors">
        <strong>Color tag</strong> · {colorTag?capitalize(colorTag):'None'}
        <div>{['',...equipmentColors].map(color=><Button key={color} aria-label={color||'No color tag'}
          title={color||'No color tag'} aria-pressed={colorTag===color} onClick={()=>setColorTag(color)}>
          <span style={{backgroundColor:color?`var(--gear-${color})`:undefined}}>
            {!color?'∕':colorTag===color?<HiOutlineCheck aria-hidden="true"/>:null}
          </span>
        </Button>)}</div>
      </div>}
    {item&&<label>Service status<Select value={status} onChange={e=>setStatus(e.target.value as EquipmentStatus)}><option value="available">Available</option><option value="maintenance">Maintenance</option><option value="retired">Archive</option></Select></label>}
    <div className="equipment-photo-field">
      <label>Equipment photo<input ref={photoInput} hidden={!item} type="file" accept="image/*,.heic,.heif,.avif"
        onChange={e=>{setPhoto(e.target.files?.[0]??null);uploaded.current=null;setRemovePhoto(false)}}/></label>
      {!item&&<>
        <Button className="equipment-upload" onClick={()=>photoInput.current?.click()}>
          {photo&&preview?<span style={{backgroundImage:`url("${preview}")`}}/>:<HiOutlineCamera aria-hidden="true"/>}
          {photo?'Change photo':'Add photo'}
        </Button>
        {photo&&<Button variant="link" onClick={()=>{setPhoto(null);if(photoInput.current)photoInput.current.value=''}}>Remove photo</Button>}
      </>}
    </div>
    {item?.photoId&&!photo&&<label className="administration-checkbox"><input type="checkbox" checked={removePhoto} onChange={e=>setRemovePhoto(e.target.checked)}/>Remove current photo</label>}
    <p className="administration-hint">Photos stay private to the organization.{item&&' Archive equipment to preserve its history. Record breakage in Equipment reports or during return.'}</p>
  </>
  const components=<>
    <label>Required kit components<textarea disabled={item?.checkedOut} value={manifest}
      {...(checked.includes(1)&&kitError?invalid('kit'):{})}
      onChange={event=>setManifest(event.target.value)} placeholder="Battery 1&#10;Battery 2&#10;SD card"/></label>
    {checked.includes(1)&&kitError&&<FieldError id="item-kit-error">{kitError}</FieldError>}
    <small>{item&&'Optional. '}Enter one unique name per unit, up to 30 units and 60 characters each.{item&&' Return the kit before changing this list.'}</small>
  </>
  if(item)return <form ref={form} className="equipment-editor" noValidate onSubmit={submit}>
    <fieldset disabled={busy}>
      <div>
        <strong>Equipment code</strong>
        <p>{item.equipmentCode}</p>
        <small>Codes are permanent. If this item has no history, delete it and add it again with the correct code.</small>
      </div>
      {details}{components}
      <div className="inventory-edit-actions">
        <Button variant="danger" onClick={()=>setConfirmDelete(true)}>Delete item</Button>
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy||unchanged}>{busy?'Saving equipment…':'Save equipment'}</Button>
      </div>
    </fieldset>
    {confirmDelete&&<ConfirmDialog title="Permanently delete this item?" subject={`${item.name} · ${item.equipmentCode}`}
      description="Only items with no history can be deleted. This cannot be undone."
      confirmLabel="Delete permanently" cancelLabel="Keep item" busy={busy} busyLabel="Deleting…"
      onCancel={()=>setConfirmDelete(false)} onConfirm={deleteItem}/>}
    {error&&<Notice compact kind="error">{error}</Notice>}
  </form>
  const kitFill=kit?Math.round(100*new Set(kitComponents.map(c=>c.toLowerCase())).size/rows.length):step>1?100:0
  const fills=[100-50*missing[0],kitFill,codeError?0:100,0]
  const summaries=[cleanName,kitComponents.join(', ')||'Standalone item',cleanCode]
  return <form ref={form} className="equipment-editor equipment-flow" noValidate onSubmit={submit}>
    <div className="production-page equipment-progress">
      <div className="production-steps">
        <WorkflowSteps label="Equipment steps" index={step} disabled={busy} onChange={i=>i>step?advance(i):go(i)}
          steps={titles.map((title,i)=>({
            title,fill:i>step?0:fills[i],missing:missing[i],checked:checked.includes(i),
            complete:i!==step&&i<3&&checked.includes(i)&&!missing[i],
          }))}/>
      </div>
    </div>
    <section aria-labelledby="equipment-step-title">
      <p>Step {step+1} of 4</p>
      <h2 id="equipment-step-title" ref={heading} tabIndex={-1}>{['Equipment details','Kit components','Equipment label','Review equipment'][step]}</h2>
      <fieldset className="equipment-basics" disabled={busy} hidden={step!==0}>{details}</fieldset>
      {step===1&&<fieldset disabled={busy}>
        <legend>What needs to come back at return?</legend>
        <div className="administration-actions">
          <Button aria-pressed={!kit} onClick={()=>setKit(false)}>Standalone item</Button>
          <Button aria-pressed={kit} onClick={()=>setKit(true)}>Kit</Button>
        </div>
        {kit?<>
          {rows.map((value,index)=><div className="equipment-component" key={index}>
            <label>Component {index+1}
              <input value={value} maxLength={60} required
                {...(checked.includes(1)&&kitError?invalid('kit'):{})}
                onChange={e=>setManifest(rows.map((row,i)=>i===index?e.target.value:row).join('\n'))}/>
            </label>
            <Button aria-label={`Remove component ${index+1}`} onClick={()=>{
              setManifest(rows.filter((_,i)=>i!==index).join('\n'))
              if(rows.length===1)setKit(false)
            }}><HiOutlineXMark aria-hidden="true"/></Button>
          </div>)}
          {checked.includes(1)&&kitError&&<FieldError id="item-kit-error">{kitError}</FieldError>}
          <Button disabled={rows.length>=30} onClick={()=>setManifest(manifest+'\n')}><HiOutlinePlus aria-hidden="true"/>Add component</Button>
        </>:<p>Only this item will be tracked at return.</p>}
      </fieldset>}
      {step===2&&<fieldset disabled={busy}>
        <label>Equipment code<input value={code} onChange={e=>setCode(e.target.value)} maxLength={128} autoCapitalize="characters"
          spellCheck={false} required {...(checked.includes(2)&&codeError?invalid('code'):{})}/></label>
        {checked.includes(2)&&codeError&&<FieldError id="item-code-error">{codeError}</FieldError>}
        <div className="administration-actions">
          <Button onClick={()=>setScan(true)}>Scan existing label</Button>
          <Button onClick={()=>category&&setCode(generatedEquipmentCode(category))}>Generate new code</Button>
        </div>
        <p>Enter a code, scan an existing label or generate a code. Saving locks the code and makes the QR label available to download.</p>
        {scan&&<EquipmentQrScanner onCancel={()=>setScan(false)} rejectedMessage="That QR code isn’t an equipment label. Labels use letters, numbers, dot, dash or underscore." onCode={value=>{if(!codeRule.test(value))return false;setCode(value);setScan(false);return true}}/>}
      </fieldset>}
      {step===3&&summaries.map((value,i)=><div className="equipment-review-row" key={titles[i]}>
        <div><strong>{titles[i]}</strong><p>{value}</p>{i===0&&<p>{[category,colorTag,photo?.name].filter(Boolean).join(' · ')}</p>}</div>
        <Button disabled={busy} onClick={()=>go(i)}>Edit {titles[i]}</Button>
      </div>)}
      {error&&<Notice compact kind="error">{error}</Notice>}
      <footer>
        <Button disabled={busy} onClick={onCancel}>Cancel</Button>
        {step>0&&<Button disabled={busy} onClick={()=>go(step-1)}>Back</Button>}
        <Button type="submit" variant="primary" disabled={busy||scan}>{busy?'Saving equipment…':step===3?'Create equipment':'Next: '+titles[step+1]}</Button>
      </footer>
    </section>
  </form>
}
