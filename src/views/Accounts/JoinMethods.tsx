'use client'
import {useState} from 'react'
import {HiOutlineClipboardDocument,HiOutlineGlobeAlt,HiOutlineKey,HiOutlinePlus,HiOutlineTrash} from 'react-icons/hi2'
import './JoinMethods.css'
import ConfirmDialog from '../../components/workspace/ConfirmDialog'
import type {AccountClient} from '../../api/accounts'
import type {JoinCode,PendingAccessRequest,WorkspaceDomain} from '../../types/accounts'
import {Button,FieldError,Notice,Select} from '../../components/workspace/WorkspaceUI'
import {firstProblem,invalidProps,isBlank,notWholeNumber,type FieldProblem,type FieldRule} from '../../components/workspace/fieldCheck'
import { Pagination } from '../../components/workspace/Pagination'
import { usePagination } from '../../components/workspace/usePagination'
import {useToast} from '../../components/workspace/Toast'
import type {OrganizationInvitation} from '../../types/accounts'
import { dateLabel, roleLabel } from '../../format'
/** The lists an administration action can change before the server confirms it. */
export type AdminLists={invitations:OrganizationInvitation[];requests:PendingAccessRequest[];codes:JoinCode[];domains:WorkspaceDomain[]}
/** `apply` shows the change at once; `settle` folds the server's saved record in so its new version is used next. */
export type Optimistic={apply:(lists:AdminLists)=>AdminLists;settle?:(lists:AdminLists,saved:unknown)=>AdminLists}
export type Run=(key:string,task:(client:AccountClient,requestId:string)=>Promise<unknown>,optimistic?:Optimistic)=>Promise<unknown>
/** Swaps in the saved record when the server returned one with the matching key. */
export function settled<T>(list:T[],key:keyof T,saved:unknown):T[]{const record=saved as T|null;return record&&typeof record==='object'&&record[key]!==undefined?list.map(item=>item[key]===record[key]?record:item):list}

/** A destructive change waiting for the person to confirm it. */
export type PendingConfirm={title:string;subject:string;description:string;confirmLabel:string;go:()=>void;returnFocus?:()=>HTMLElement|null}
export function ConfirmChange({pending,onDone}:{pending:PendingConfirm|null;onDone:()=>void}){return pending&&<ConfirmDialog title={pending.title} subject={pending.subject} description={pending.description} confirmLabel={pending.confirmLabel} cancelLabel="Keep it" returnFocus={pending.returnFocus} onCancel={onDone} onConfirm={()=>{onDone();pending.go()}}/>}
/** People waiting for an admin to let them in. */
const decided=(id:string):Optimistic=>({apply:l=>({...l,requests:l.requests.filter(r=>r.id!==id)})})
export function AccessRequests({busy,run,requests}:{busy:boolean;run:Run;requests:PendingAccessRequest[]}) {
  const {pageRows,pagination}=usePagination(requests)
  const [pending,setPending]=useState<PendingConfirm|null>(null)
  if(!requests.length)return <ConfirmChange pending={pending} onDone={()=>setPending(null)}/>
  return <div className="administration-group"><ConfirmChange pending={pending} onDone={()=>setPending(null)}/><h3>Access requests</h3>
    <ul className="administration-list">{pageRows.map(r=><li key={r.id}><div><strong>{r.displayName??r.email}</strong><span>{r.email} · {roleLabel(r.role)} · requested {dateLabel(r.createdAt)}</span>{r.message&&<small>“{r.message}”</small>}</div>
      <div className="administration-actions"><Button variant="primary" disabled={busy} onClick={()=>void run(`approve:${r.id}:${r.version}`,(c,requestId)=>c.decideAccessRequest(r.id,'approve',{version:r.version,requestId}),decided(r.id))}>Approve {r.displayName??r.email}</Button><Button disabled={busy} onClick={()=>setPending({title:'Deny this access request?',subject:r.displayName??r.email,description:'They won’t join the organization. They can request access again later.',confirmLabel:'Deny request',returnFocus:()=>document.getElementById('invitations-title'),go:()=>void run(`deny:${r.id}:${r.version}`,(c,requestId)=>c.decideAccessRequest(r.id,'deny',{version:r.version,requestId}),decided(r.id))})}>Deny<span className="ws-sr-only"> {r.displayName??r.email}</span></Button></div></li>)}</ul>
    <Pagination label="Access requests" pagination={pagination}/>
    <p className="administration-hint">Approved people join with their requested role. Change their role from People afterward.</p>
  </div>
}

/** Self-service ways into the workspace: verified email domains and limited join codes. */
export default function JoinMethods({owner,busy,run,codes,domains}:{owner:boolean;busy:boolean;run:Run;codes:JoinCode[];domains:WorkspaceDomain[]}) {
  const toast=useToast()
  const [replayed,setReplayed]=useState<JoinCode|null>(null)
  const [shown,setShown]=useState<{label:string;code:string}|null>(null)
  const [adding,setAdding]=useState<'code'|'domain'|null>(null)
  const [copied,setCopied]=useState('')
  const [pending,setPending]=useState<PendingConfirm|null>(null)
  // Mistakes show under the form and are named on their field (aria-invalid / aria-describedby), not in a browser bubble.
  type Field='label'|'uses'|'days'|'domain'
  const [fieldError,setFieldError]=useState<FieldProblem<Field>|null>(null)
  const invalid=(field:Field)=>invalidProps(fieldError,field,'join')
  const open=(form:'code'|'domain'|null)=>{setFieldError(null);setAdding(form)}
  const check=(form:HTMLFormElement,rules:FieldRule<Field>[])=>{const problem=firstProblem(form,rules);setFieldError(problem);return !problem}
  // Only reusable codes can be read again. Keep them first in the same list.
  const active=codes.filter(c=>!c.revokedAt&&(!c.expiresAt||Date.parse(c.expiresAt)>Date.now()))
    .sort((a,b)=>Number(Boolean(b.code))-Number(Boolean(a.code)))
  const copyFailed=()=>toast.error('Copy failed. Select the code and copy it manually.',{id:'join-code-copy'})
  const copy=(code:string)=>{if(!navigator.clipboard)return copyFailed();void navigator.clipboard.writeText(code).then(()=>{setCopied(code);toast.success('Join code copied.',{id:'join-code-copy'})},copyFailed)}
  const revokeCode=(c:JoinCode)=>run(`revoke-code:${c.id}:${c.version}`,(cl,requestId)=>cl.revokeJoinCode(c.id,{version:c.version,requestId}),{
    apply:l=>({...l,codes:l.codes.map(v=>v.id===c.id?{...v,revokedAt:new Date().toISOString()}:v)}),
    settle:(l,saved)=>({...l,codes:settled(l.codes,'id',saved)})
  })
  async function replaceCode(c:JoinCode){
    if(!c.revokedAt&&(!c.expiresAt||Date.parse(c.expiresAt)>Date.now())&&await revokeCode(c)===undefined)return
    setReplayed(null)
    open('code')
  }
  async function createCode(form:HTMLFormElement){
    if(!check(form,[
      {field:'label',fails:isBlank,message:'Enter a label so you can tell this code apart.'},
      {field:'uses',fails:notWholeNumber(1,10000,{optional:true}),message:'Maximum uses must be a whole number from 1 to 10,000. Leave it blank for unlimited uses.'},
      {field:'days',fails:notWholeNumber(1,365,{optional:true}),message:'Expiry must be a whole number of days from 1 to 365. Leave it blank so the code never expires.'},
    ]))return
    const f=new FormData(form),uses=String(f.get('uses')),days=String(f.get('days')),input={label:String(f.get('label')),maxUses:uses?Number(uses):null,expiresInDays:days?Number(days):null}
    const created=await run(JSON.stringify({code:input}),(c,requestId)=>c.createJoinCode({...input,requestId})) as JoinCode|undefined
    if(!created)return
    if(created.code)setShown({label:created.label,code:created.code})
    else setReplayed(created)
    setAdding(null)
  }
  async function addDomain(form:HTMLFormElement){
    if(!check(form,[{field:'domain',fails:isBlank,message:'Enter an email domain, like studio.example.edu.'}]))return
    const f=new FormData(form),input={domain:String(f.get('domain')),autoJoin:f.get('mode')==='auto'}
    if(await run(JSON.stringify({domain:input}),(c,requestId)=>c.addDomain({...input,requestId}))!==undefined)setAdding(null)
  }
  return <div className="join-methods">
    <ConfirmChange pending={pending} onDone={()=>setPending(null)}/>
    {owner&&<div className="join-card">
      <div className="join-heading">
        <h3><HiOutlineGlobeAlt aria-hidden/>Email domains</h3>
        {adding!=='domain'&&<Button variant="quiet" className="administration-quiet" disabled={busy} onClick={()=>open('domain')}><HiOutlinePlus aria-hidden/>Add domain</Button>}
      </div>
      <p>People can find this workspace with a verified email address from a listed domain.</p>
      {adding==='domain'&&<>
        <p>Use the domain of your verified email. Public email providers aren’t eligible.</p>
        <form className="administration-form administration-inline-form" noValidate onInput={()=>setFieldError(null)} onSubmit={e=>{e.preventDefault();void addDomain(e.currentTarget)}}><label>Email domain<input name="domain" maxLength={253} placeholder="studio.example.edu" required autoFocus {...invalid('domain')}/></label><label>People with this email<Select name="mode"><option value="auto">Join directly</option><option value="request">Request access</option></Select></label><div className="administration-actions"><Button type="submit" disabled={busy}>Add domain</Button><Button type="button" variant="quiet" className="administration-quiet" onClick={()=>open(null)}>Cancel</Button></div>{fieldError&&<FieldError id={`join-${fieldError.field}-error`}>{fieldError.message}</FieldError>}</form>
      </>}
      {domains.length===0&&adding!=='domain'&&<p className="administration-empty">No domains yet.</p>}
      <ul className="join-list">{domains.map(d=><li key={d.domain}>
        <div className="join-row join-domain">
          <div><span>Allowed domain</span><strong>{d.domain}</strong><p>Verified email required</p></div>
          <Button variant="quiet" className="join-remove" disabled={busy} aria-label={`Remove ${d.domain}`} title="Remove domain" onClick={()=>setPending({
            title:'Remove this email domain?',subject:d.domain,
            description:`People with @${d.domain} addresses can no longer find or join this organization on their own. Members who already joined keep access.`,
            confirmLabel:'Remove domain',returnFocus:()=>document.getElementById('joining-title'),
            go:()=>void run(`remove-domain:${d.domain}:${d.version}`,(c,requestId)=>c.removeDomain(d.domain,{version:d.version,requestId}),{apply:l=>({...l,domains:l.domains.filter(v=>v.domain!==d.domain)})})
          })}><HiOutlineTrash aria-hidden/></Button>
        </div>
        <div className="join-row">
          <div><strong>Require approval</strong><p id={`join-rule-${d.domain}`}>{d.autoJoin?'Members choose a role and join directly.':'An admin must approve each request.'}</p></div>
          <Button variant="quiet" className="join-toggle" disabled={busy} aria-pressed={!d.autoJoin}
            aria-label={d.autoJoin?'Require requests':'Allow direct join'} aria-describedby={`join-rule-${d.domain}`}
            onClick={()=>void run(`domain:${d.domain}:${d.version}`,(c,requestId)=>c.updateDomain(d.domain,{autoJoin:!d.autoJoin,version:d.version,requestId}),{
              apply:l=>({...l,domains:l.domains.map(v=>v.domain===d.domain?{...v,autoJoin:!d.autoJoin}:v)}),
              settle:(l,saved)=>({...l,domains:settled(l.domains,'domain',saved)})
            })}><span aria-hidden/></Button>
        </div>
      </li>)}</ul>
    </div>}
    <div className="join-card">
      <div className="join-heading">
        <h3><HiOutlineKey aria-hidden/>Join codes</h3>
        {adding!=='code'&&<Button variant="quiet" className="administration-quiet" disabled={busy} onClick={()=>{setShown(null);setReplayed(null);open('code')}}><HiOutlinePlus aria-hidden/>New join code</Button>}
      </div>
      <p>Anyone with a code and a verified email can join as Production or Client Services.</p>
      {adding==='code'&&<>
        <p>Copy the new code when it appears. It’s only shown once.</p>
        <form className="administration-form administration-inline-form" noValidate onInput={()=>setFieldError(null)} onSubmit={e=>{e.preventDefault();void createCode(e.currentTarget)}}><label>Code label<input name="label" maxLength={80} placeholder="Spring crew" required autoFocus {...invalid('label')}/></label><label>Maximum uses<input name="uses" type="number" inputMode="numeric" min={1} max={10000} step={1} placeholder="Unlimited" {...invalid('uses')}/></label><label>Expires after (days)<input name="days" type="number" inputMode="numeric" min={1} max={365} step={1} placeholder="Never" {...invalid('days')}/></label><div className="administration-actions"><Button type="submit" disabled={busy}>Create join code</Button><Button type="button" variant="quiet" className="administration-quiet" onClick={()=>open(null)}>Cancel</Button></div>{fieldError&&<FieldError id={`join-${fieldError.field}-error`}>{fieldError.message}</FieldError>}</form>
      </>}
      {replayed&&<Notice kind="warning" action={<Button variant="danger" disabled={busy} onClick={()=>void replaceCode(codes.find(c=>c.id===replayed.id)??replayed)}>Revoke and replace {replayed.label}</Button>}>The code for {replayed.label} was created earlier. Its value can only be shown once.</Notice>}
      {shown&&<Notice kind="success" action={<Button onClick={()=>copy(shown.code)}>{copied===shown.code?'Copied':'Copy code'}</Button>}><strong>New code: {shown.label}</strong><code>{shown.code}</code>Copy it now. This code is not shown again.</Notice>}
      {active.length===0&&adding!=='code'&&<p className="administration-empty">No active join codes.</p>}
      <ul className="join-list">{active.map(c=><li key={c.id} className="join-row">
        <div>
          <strong>{c.code?'General access':c.label}</strong>
          {c.code&&<code>{c.code}</code>}
          <p>{c.uses}{c.maxUses?` of ${c.maxUses}`:''} used. {!c.maxUses&&!c.expiresAt?'No use limit or expiry.':c.expiresAt?`Expires ${dateLabel(c.expiresAt)}.`:'Never expires.'}</p>
        </div>
        {c.code
          ?<Button variant="primary" className="join-copy" onClick={()=>copy(c.code!)}><HiOutlineClipboardDocument aria-hidden/><span>{copied===c.code?'Copied':'Copy code'}</span></Button>
          :<Button variant="quiet" className="join-remove" disabled={busy} aria-label={`Revoke ${c.label}`} title="Revoke join code" onClick={()=>setPending({
            title:'Revoke this join code?',subject:c.label,description:`${c.uses} ${c.uses===1?'person has':'people have'} used it. It stops working now; anyone who already joined keeps access.`,
            confirmLabel:'Revoke join code',returnFocus:()=>document.getElementById('joining-title'),go:()=>void revokeCode(c)
          })}><HiOutlineTrash aria-hidden/></Button>}
      </li>)}</ul>
    </div>
  </div>
}
