import {useEffect,useRef,useState} from 'react'
import {clearSignIn,endTabSession} from './cognito'

const changeKey='studiostack.account-change'
const activityKey='studiostack.shared-device.last-activity'
const IDLE_MS=180000
const markActivity=(at:number)=>{try{localStorage.setItem(activityKey,String(at))}catch{/* Storage unavailable */}}
const forgetActivity=()=>{try{localStorage.removeItem(activityKey)}catch{/* Storage unavailable */}}
/** Run before restoring a session: a shared device left idle past the lock time must not reopen the last operator's session. */
export function expireIdleSharedDevice(now=Date.now()){
  let last:number
  try{last=Number(localStorage.getItem(activityKey))}catch{return false}
  if(!last||now-last<IDLE_MS)return false
  forgetActivity()
  clearSignIn()
  return true
}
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
    if(monitorIdle)markActivity(last)
    let timer:number|undefined
    function check(){
      if(!monitorIdle||expired)return
      window.clearTimeout(timer)
      const elapsed=Date.now()-last
      if(elapsed>=IDLE_MS){
        expired=true
        actions.current.onExpire()
        return
      }
      setWarning(elapsed>=120000)
      timer=window.setTimeout(check,(elapsed>=120000?180000:120000)-elapsed)
    }
    function activity(event:Event){
      if(Date.now()-last>=IDLE_MS&&monitorIdle){
        event.preventDefault()
        event.stopImmediatePropagation()
        check()
        return
      }
      last=Date.now()
      if(monitorIdle)markActivity(last)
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
      // Leaving shared-device monitoring (sign-out, expiry or a normal page) drops the marker; closing the tab keeps it.
      forgetActivity()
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
