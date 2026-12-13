'use client'
import {useEffect,useState} from 'react'
import type {ApiMember} from '../../types/database-api'
import type {ProductionAssignment,ProductionBrief} from '../../types/production'
export default function ProductionCrew({brief,canAssign,disabled,loadMembers,onAssign}:{brief:ProductionBrief;canAssign:boolean;disabled:boolean;loadMembers:()=>Promise<ApiMember[]>;onAssign:(crew:Pick<ProductionAssignment,'userId'|'role'>[])=>Promise<void>}){
 const [people,setPeople]=useState<ApiMember[]>([]),[crew,setCrew]=useState(brief.crew??[]),[error,setError]=useState(''),[loading,setLoading]=useState(canAssign)
 useEffect(()=>{if(!canAssign)return;let active=true;loadMembers().then(p=>{if(active)setPeople(p.filter(m=>m.status==='active'))}).catch(()=>{if(active)setError('Could not load active teammates.')}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[loadMembers,canAssign])
 // A missing role is explained under that teammate's field, not in a browser bubble.
 const [roleError,setRoleError]=useState<{userId:string;message:string}|null>(null)
 const label=(p:ApiMember)=>p.displayName||p.email||'this teammate'
 function save(){
  const blank=crew.find(a=>!a.role.trim())
  if(blank){const person=people.find(p=>p.id===blank.userId);setRoleError({userId:blank.userId,message:`Enter a role for ${person?label(person):blank.name}.`});document.getElementById(`crew-role-${blank.userId}`)?.focus();return}
  void onAssign(crew.map(({userId,role})=>({userId,role})))
 }
 const ready=brief.status==='approved'&&Boolean(brief.shootStartsAt),saved=brief.crew??[]
 return <section className="production-settings"><h2>Shoot crew & readiness</h2><p>{brief.status!=='approved'?'Awaiting approval':!brief.shootStartsAt?'Awaiting confirmed shoot dates':saved.length?'Scheduled · Crew assigned':'Scheduled · Awaiting crew'}</p>{saved.length>0&&<ul>{saved.map(a=><li key={a.userId}>{a.name} · {a.role}</li>)}</ul>}
 {canAssign&&ready&&<form noValidate onSubmit={e=>{e.preventDefault();save()}}><fieldset disabled={disabled||loading}><legend>Assign active teammates</legend>{loading&&<p className="ws-shimmer-text" role="status">Loading teammates…</p>}{error&&<p role="alert">{error}</p>}{people.map(p=>{const a=crew.find(a=>a.userId===p.id);return <div className="production-crew-person" key={p.id}><label><input type="checkbox" checked={Boolean(a)} onChange={e=>{setRoleError(null);setCrew(v=>e.target.checked?[...v,{userId:p.id,name:p.displayName||'Team member',role:'Crew'}]:v.filter(a=>a.userId!==p.id))}}/>{p.displayName||p.email||'Team member'}</label>{a&&<label>Assignment / role<input id={`crew-role-${p.id}`} aria-label={`Assignment for ${p.displayName||p.email||p.id}`} value={a.role} maxLength={80} required aria-invalid={roleError?.userId===p.id||undefined} aria-describedby={roleError?.userId===p.id?`crew-role-${p.id}-error`:undefined} onChange={e=>{setRoleError(null);setCrew(v=>v.map(a=>a.userId===p.id?{...a,role:e.target.value}:a))}}/></label>}{roleError?.userId===p.id&&<span className="production-field-error" id={`crew-role-${p.id}-error`}>{roleError.message}</span>}</div>})}<p>Assignments appear on the calendar and notify each teammate in Alerts. Overlapping crew assignments are blocked.</p><button className="production-primary" disabled={disabled||loading||Boolean(error)}>Save crew assignments</button></fieldset></form>}
 </section>
}
