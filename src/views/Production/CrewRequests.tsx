import {useLocalTime} from './LocalTimeField'
import {useState} from 'react'
import {crewRoles,type CrewRequest} from '../../types/production'
import {Select} from '../../components/workspace/WorkspaceUI'
export default function CrewRequests({requests,disabled,onChange}:{requests:CrewRequest[];disabled:boolean;onChange:(requests:CrewRequest[])=>void}) {
  const startTime=useLocalTime('Crew starts',disabled),endTime=useLocalTime('Crew ends',disabled)
  const start=startTime.instant,end=endTime.instant
 const [role,setRole]=useState<CrewRequest['role']>('Videographer'),[location,setLocation]=useState(''),[error,setError]=useState('')
 return <fieldset disabled={disabled}><legend>Requested crew positions</legend><p>Request positions now; Production fills them with confirmed teammates after approval.</p><ul>{requests.map(r=><li key={r.id}><strong>{r.role}</strong> from {new Date(r.startsAt).toLocaleString()} to {new Date(r.endsAt).toLocaleString()} at {r.location}{!disabled&&<button type="button" onClick={()=>onChange(requests.filter(v=>v.id!==r.id))}>Remove {r.role}</button>}</li>)}</ul>{!requests.length&&<p>No crew positions requested yet.</p>}{!disabled&&<><div className="production-fields"><label>Position needed<Select value={role} onChange={e=>setRole(e.target.value as CrewRequest['role'])}>{crewRoles.map(r=><option key={r}>{r}</option>)}</Select></label><label>Crew location<input maxLength={500} value={location} onChange={e=>setLocation(e.target.value)}/></label>{startTime.field}{endTime.field}</div><p className="production-muted">Times use your device’s timezone.</p>{error&&<p role="alert">{error}</p>}<button type="button" disabled={requests.length>=30} onClick={()=>{if(!start||!end||Date.parse(end)<=Date.parse(start)||!location.trim()){setError('Choose a location, start and later end.');return}onChange([...requests,{id:crypto.randomUUID(),role,startsAt:start,endsAt:end,location:location.trim()}]);setError('')}}>+ Request crew position</button></>}</fieldset>
}
