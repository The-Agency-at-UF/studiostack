'use client'
import {useState} from 'react'
import {Select} from '../../components/workspace/WorkspaceUI'
import {equipmentCategories} from '../../types/database-api'

const other='__other__'

/** The built-in categories plus any the organization has already named, in a stable order. */
export function categoryOptions(items:{category:string}[]=[]){const builtIn=new Set<string>(equipmentCategories);return [...equipmentCategories,...[...new Set(items.map(i=>i.category))].filter(c=>!builtIn.has(c)).sort((a,b)=>a.localeCompare(b))]}

/** Picks a known category, or "Other…" to type a new one such as "Drones" or "Grip". */
export default function CategoryField({label,value,options,disabled,onChange}:{label:string;value:string;options:string[];disabled?:boolean;onChange:(value:string)=>void}){
  const [custom,setCustom]=useState(()=>!options.includes(value))
  return <>
    <label>{label}<Select value={custom?other:value} disabled={disabled} onChange={e=>{if(e.target.value===other){setCustom(true);onChange('')}else{setCustom(false);onChange(e.target.value)}}}>{options.map(c=><option key={c} value={c}>{c}</option>)}<option value={other}>+ Add a new category…</option></Select></label>
    {custom&&<label>New category<input value={value} maxLength={60} disabled={disabled} placeholder="e.g. Drones, Grip, Props" onChange={e=>onChange(e.target.value)} autoFocus/></label>}
  </>
}
