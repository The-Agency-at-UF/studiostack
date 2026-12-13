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
    let burst=''
    let last=0
    let target:EventTarget|null=null
    function capture(event:globalThis.KeyboardEvent){
      if(event.isComposing||event.ctrlKey||event.metaKey||event.altKey)return
      if(event.key==='F9')buffer=''
      if(buffer===null){
        // A plain scanner can land on a button after a click. Printable keys
        // do not edit these controls. Consume only a rapid burst's terminator.
        const node=event.target
        if(!(node instanceof HTMLElement)||!(node===document.body||node.closest('button,a[href],h3')))return
        const now=performance.now()
        if(target!==node||now-last>45)burst=''
        target=node
        last=now
        if(event.key.length===1&&/^[a-zA-Z0-9._-]$/.test(event.key)){
          burst=(burst+event.key).slice(-129)
          return
        }
        if((event.key==='Enter'||event.key==='Tab')&&burst.length>=3){
          event.preventDefault()
          event.stopImmediatePropagation()
          const code=burst
          burst=''
          handler.current(code)
        }else if(event.key!=='Shift')burst=''
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      window.clearTimeout(timer)
      if(event.key==='Enter'||event.key==='Tab'){
        const code=buffer
        buffer=null
        if(code)handler.current(code)
        return
      }
      if(event.key.length===1&&buffer.length<129)buffer+=event.key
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
