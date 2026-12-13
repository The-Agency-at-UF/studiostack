import {useEffect,useRef,useState} from 'react'
import {endTabSession} from './cognito'

const changeKey='studiostack.account-change'
export function announceAccountChange(){
  try{localStorage.setItem(changeKey,crypto.randomUUID())}catch{/* Storage unavailable */}
}
export function useSharedDevice(active:boolean,monitorIdle:boolean,onExpire:()=>void,onSwitch:()=>void){
  const [warning,setWarning]=useState(false)
  const actions=useRef({onExpire,onSwitch})
  actions.current={onExpire,onSwitch}
  useEffect(()=>{
    setWarning(false)
    if(!active)return
    let last=Date.now(),expired=false
    let timer:number|undefined
    function check(){
      if(!monitorIdle||expired)return
      window.clearTimeout(timer)
      const elapsed=Date.now()-last
      if(elapsed>=180000){
        expired=true
        actions.current.onExpire()
        return
      }
      setWarning(elapsed>=120000)
      timer=window.setTimeout(check,(elapsed>=120000?180000:120000)-elapsed)
    }
    function activity(event:Event){
      if(Date.now()-last>=180000&&monitorIdle){
        event.preventDefault()
        event.stopImmediatePropagation()
        check()
        return
      }
      last=Date.now()
      check()
    }
    const changed=()=>actions.current.onSwitch()
    const storage=(event:StorageEvent)=>{if(event.key===changeKey)endTabSession()}
    const hide=()=>{document.documentElement.style.visibility='hidden'}
    const show=(event:PageTransitionEvent)=>{
      if(event.persisted){window.location.reload();return}
      document.documentElement.style.visibility=''
    }
    const events=['pointerdown','keydown','input','click']
    for(const name of events)window.addEventListener(name,activity,true)
    window.addEventListener('storage',storage)
    window.addEventListener('studiostack:account-changed',changed)
    window.addEventListener('pagehide',hide)
    window.addEventListener('pageshow',show)
    document.addEventListener('visibilitychange',check)
    check()
    return ()=>{
      window.clearTimeout(timer)
      for(const name of events)window.removeEventListener(name,activity,true)
      window.removeEventListener('storage',storage)
      window.removeEventListener('studiostack:account-changed',changed)
      window.removeEventListener('pagehide',hide)
      window.removeEventListener('pageshow',show)
      document.removeEventListener('visibilitychange',check)
    }
  },[active,monitorIdle])
  return active&&warning
}
