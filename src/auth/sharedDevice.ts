import {useEffect,useRef,useState} from 'react'
import {clearSignIn,endTabSession} from './cognito'

const changeKey='studiostack.account-change'
const activityKey='studiostack.shared-device.last-activity'
const WARN_MS=30*60_000
const IDLE_MS=WARN_MS+60_000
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
  const [staySignedIn,setStaySignedIn]=useState<(()=>void)|null>(null)
  const actions=useRef({onExpire,onSwitch})
  actions.current={onExpire,onSwitch}
  useEffect(()=>{
    setStaySignedIn(null)
    if(!active)return
    let last=Date.now(),expired=false,warning=false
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
      warning=elapsed>=WARN_MS
      setStaySignedIn(warning?()=>resume:null)
      timer=window.setTimeout(check,(warning?IDLE_MS:WARN_MS)-elapsed)
    }
    function resume(){
      const now=Date.now()
      if(expired)return
      if(now-last<IDLE_MS){
        last=now
        markActivity(last)
      }
      check()
    }
    function activity(event:Event){
      const elapsed=Date.now()-last
      if(expired||elapsed>=IDLE_MS){
        event.preventDefault()
        event.stopImmediatePropagation()
        check()
        return
      }
      // Let the button receive its click before dismissing the notice.
      if(warning&&event.target instanceof Element&&event.target.closest('.desk-warning'))return
      // Avoid writing to storage on every frame or hiding the button on approach.
      if(event.type==='pointermove'&&(warning||elapsed<1000))return
      resume()
    }
    const changed=()=>actions.current.onSwitch()
    const storage=(event:StorageEvent)=>{if(event.key===changeKey)endTabSession()}
    const hide=()=>{document.documentElement.style.visibility='hidden'}
    const show=(event:PageTransitionEvent)=>{
      if(event.persisted){window.location.reload();return}
      document.documentElement.style.visibility=''
    }
    const events=monitorIdle?['pointerdown','pointermove','wheel','keydown','input','click']:[]
    for(const name of events)window.addEventListener(name,activity,true)
    window.addEventListener('storage',storage)
    window.addEventListener('studiostack:account-changed',changed)
    window.addEventListener('pagehide',hide)
    window.addEventListener('pageshow',show)
    document.addEventListener('visibilitychange',check)
    check()
    return ()=>{
      // Leaving shared-device monitoring (sign-out, expiry or a normal page) drops the marker; closing the tab keeps it.
      expired=true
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
  return active&&monitorIdle?staySignedIn:null
}
