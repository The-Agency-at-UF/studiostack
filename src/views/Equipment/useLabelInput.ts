import {useEffect, useRef, useState, type KeyboardEvent} from 'react'

// Plain wedges type into the focused field. A configured F9 prefix lets the
// desk scanner identify its burst even while another control has focus.
export function useLabelInput(active:boolean, accept:(code:string)=>void) {
  const ref=useRef<HTMLInputElement>(null)
  const [paused,setPaused]=useState(false)
  const handler=useRef(accept)
  handler.current=accept
  useEffect(()=>{
    if(!active)return
    ref.current?.focus()
    let buffer:string|null=null
    let timer:number|undefined
    function capture(event:globalThis.KeyboardEvent){
      if(event.key==='F9')buffer=''
      if(buffer===null)return
      event.preventDefault()
      event.stopImmediatePropagation()
      window.clearTimeout(timer)
      if(event.key==='Enter'||event.key==='Tab'){
        const code=buffer
        buffer=null
        if(code)handler.current(code)
        return
      }
      if(event.key.length===1)buffer+=event.key
      timer=window.setTimeout(()=>{buffer=null},500)
    }
    window.addEventListener('keydown',capture,true)
    return ()=>{window.clearTimeout(timer);window.removeEventListener('keydown',capture,true)}
  },[active])
  return {paused,ref,props:{ref,onBlur:()=>setPaused(true),onFocus:()=>setPaused(false),
    onKeyDown:(event:KeyboardEvent<HTMLInputElement>)=>{
      if(event.key==='Enter'||(event.key==='Tab'&&!event.shiftKey&&event.currentTarget.value.trim())){
        event.preventDefault()
        handler.current(event.currentTarget.value)
      }
    }}}
}
