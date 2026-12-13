import type {ItemCondition} from '../types/equipment'

// Lives only across client-side navigation to login. Never persist notes or labels to disk.
type Draft={subject:string;org:string;id:string;version:number;scanned:Record<string,string>;conditions:ItemCondition[];expires:number}
let draft:Draft|undefined
export function discardHandoff(){draft=undefined}
export function pauseHandoff(value:Omit<Draft,'expires'>){
  const paused={...value,expires:Date.now()+600000}
  draft=paused
  window.setTimeout(()=>{if(draft===paused)discardHandoff()},600000)
}
export function pausedHandoff(subject:string,org?:string){
  if(draft&&(draft.subject!==subject||Date.now()>=draft.expires))discardHandoff()
  return draft&&(!org||org===draft.org)?draft:undefined
}
