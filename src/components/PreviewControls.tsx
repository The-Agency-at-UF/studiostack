'use client'
import {roleLabel} from '../format'
import {useState} from 'react'
import {useAppSession} from '../context/AppSessionContext'
import {readWorkspace} from '../preview/workspace'
import {readPreview,writePreview} from '../preview/storage'
import {Notice,Select} from './workspace/WorkspaceUI'
export default function PreviewControls(){
 const session=useAppSession(),[delivery,setDelivery]=useState(()=>readPreview<'sent'|'failed'|'uncertain'>('studiostack.preview.delivery',()=> 'sent'))
 if(session.mode!=='preview')return null
 const {members,invitations}=readWorkspace()
 return <aside className="ws-preview-controls" aria-label="Local preview controls">
  <Notice role="group" action={<>
   <label>Preview account<Select value={session.previewPersonId??'preview-admin'} onChange={e=>{const value=e.target.value,switchAccount=()=>session.setPreviewPersonId?.(value),event=new CustomEvent<{proceed:()=>void}>('preview-account-change',{cancelable:true,detail:{proceed:switchAccount}});if(window.dispatchEvent(event))switchAccount()}}>{members.filter(m=>m.status!=='suspended'||invitations.some(i=>i.email===m.email&&i.status==='pending'&&Date.parse(i.expiresAt)>Date.now())).map(m=><option key={m.id} value={m.id}>{m.displayName} ({m.status!=='active'?'Join workspace':roleLabel(m.role)})</option>)}</Select></label>
   <label>Email simulation<Select value={delivery} onChange={e=>{const value=e.target.value as typeof delivery;writePreview('studiostack.preview.delivery',value);setDelivery(value)}}><option value="sent">Successful delivery</option><option value="failed">Failed delivery</option><option value="uncertain">Uncertain delivery</option></Select></label>
  </>}>
   <strong>Local preview</strong> Demo data and files stay in this browser. Invitations and email delivery are simulated.
  </Notice>
 </aside>
}
