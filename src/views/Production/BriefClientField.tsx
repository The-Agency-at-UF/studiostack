import {useEffect,useRef,useState} from 'react'
import type {ProductionClient} from '../../api/production'
import type {ClientAccount} from '../../types/production'
import {Field,FieldError,Select} from '../../components/workspace/WorkspaceUI'
import ConfirmDialog from '../../components/workspace/ConfirmDialog'

const NEW_CLIENT='__new-client'

/** Adds a shared client from the dropdown without leaving or saving the brief being edited. */
export default function BriefClientField({clients,value,canAdd,disabled,api,onSelect,onCreated,onCreatingChange}:{onCreatingChange:(creating:boolean)=>void;clients:ClientAccount[];value:string;canAdd:boolean;disabled:boolean;api:ProductionClient;onSelect:(client:ClientAccount|undefined)=>void;onCreated:(client:ClientAccount)=>void}) {
 const [adding,setAdding]=useState(false),[name,setName]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const active=useRef(true),pending=useRef(false)
 useEffect(()=>{active.current=true;return()=>{active.current=false;onCreatingChange(false)}},[onCreatingChange])
 function close(){setAdding(false);setName('');setError('')}
 async function add(){
  if(pending.current||disabled||!canAdd)return
  const trimmed=name.trim()
  if(!trimmed){setError('Enter a client account name.');return}
  const existing=clients.find(c=>c.name.trim().toLowerCase()===trimmed.toLowerCase())
  if(existing?.deletedAt){setError('This client account was deleted. Restore it from Client accounts first.');return}
  pending.current=true;setBusy(true);onCreatingChange(true);setError('')
  try{const client=existing??await api.createClient(trimmed);if(active.current){onCreated(client);close()}}
  catch{if(active.current)setError('The client account could not be added. Your brief changes are still here. Try again.')}
  finally{pending.current=false;if(active.current){setBusy(false);onCreatingChange(false)}}
 }
 return <div className="production-brief-client">
  <label htmlFor="brief-client-account">Client account</label>
  <Select id="brief-client-account" value={value} disabled={disabled||busy} onChange={e=>{if(e.target.value===NEW_CLIENT)setAdding(true);else onSelect(clients.find(c=>c.id===e.target.value))}}>
   {canAdd&&<option value={NEW_CLIENT}>+ Add a new client account…</option>}
   <option value="">Choose an account or enter a client below</option>
   {clients.filter(c=>!c.deletedAt||c.id===value).map(c=><option key={c.id} value={c.id}>{c.name}{c.deletedAt?' (Deleted)':''}</option>)}
  </Select>
  {adding&&<ConfirmDialog title="Add a client account" description="Client accounts are shared across your organization. The new client is selected on this brief, and your other brief changes stay as they are." confirmLabel="Create & select client" busyLabel="Adding client…" tone="default" busy={busy} onCancel={close} onConfirm={()=>void add()}>
   <Field label="Client account name"><input value={name} disabled={busy} maxLength={160} autoComplete="organization" aria-invalid={Boolean(error)} aria-describedby={error?'brief-new-client-error':undefined} onChange={e=>{setName(e.target.value);setError('')}}/></Field>
   {error&&<FieldError id="brief-new-client-error"><span role="alert">{error}</span></FieldError>}
  </ConfirmDialog>}
 </div>
}
