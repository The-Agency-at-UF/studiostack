import {useState} from 'react'
import {DateField} from '../../components/workspace/DateField'
import {reservationInstants} from '../../equipment/wallTime'

/** Keep the wall time visible while the user resolves a DST gap or fold. */
export function useLocalTime(label:string,disabled:boolean,initial='') {
  const [value,setValue]=useState(initial)
  const [choice,setChoice]=useState('')
  const candidates=reservationInstants(value)
  const instant=candidates.length===1?candidates[0]:choice
  function change(next:string){setValue(next);setChoice('')}
  const field=<div>
    <DateField withTime label={label} value={value} disabled={disabled} onChange={change}/>
    {value&&!candidates.length&&<p role="alert">That local time does not exist. Choose a different time.</p>}
    {candidates.length>1&&<label>{label} occurrence
      <select disabled={disabled} value={choice} onChange={e=>setChoice(e.target.value)}>
        <option value="">Choose an occurrence</option>
        {candidates.map((iso,index)=><option key={iso} value={iso}>
          {index===0?'First':'Second'} · {new Date(iso).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',timeZoneName:'shortOffset'})}
        </option>)}
      </select>
    </label>}
  </div>
  return {field,instant,clear:()=>change(''),set:change}
}
