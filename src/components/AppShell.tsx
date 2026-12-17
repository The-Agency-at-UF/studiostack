'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { useOverdueReservations } from '../views/Equipment/useOverdueReservations'
import { usePathname, useRouter } from 'next/navigation'
import { Button, Notice } from './workspace/WorkspaceUI'
import Header from './Header'
import PreviewControls from './PreviewControls'
import {defaultPreviewPerson} from '../preview/people'
import {readPreview,writePreview} from '../preview/storage'
import {readWorkspace,previewIdentity,availablePreviewPerson} from '../preview/workspace'
import {previewFileUrl,previewPhotoKey} from '../preview/media'
import { AppSessionProvider } from '../context/AppSessionContext'
import { TourProvider } from './tour/TourContext'
import { ToastProvider, useToast } from './workspace/Toast'
import { accessToken, authConfiguration, clearSignIn, forgetVerifiedSession, AuthenticationUnavailable, enterPreview, finishSignIn, hasCallback, isPreview, logoutUrl, signInUrl, restoreSession, signOutSession } from '../auth/cognito'
import {allPages} from '../api/scoped'
import { createDatabaseApiClient, DatabaseApiClientError } from '../api/database'
import { invalidateCache } from '../api/cache'
import type { ApiOrganization, ApiUser } from '../types/database-api'
import type {SignedInUser} from '../auth/cognito'
import type { LoginProvider } from '../auth/providers'

import {announceAccountChange,expireIdleSharedDevice,useSharedDevice} from '../auth/sharedDevice'
import {discardHandoff,pausedHandoff} from '../equipment/pausedHandoff'

type Mode = 'signed-out' | 'authenticated' | 'preview'
type Boot = { mode: Mode; label: string; admin: boolean; organizations: ApiOrganization[]; expiresAt?: number; subject?:string; onboarded?: boolean }
async function loadAccount(user:SignedInUser):Promise<Boot>{
  const api=createDatabaseApiClient({baseUrl:authConfiguration().apiUrl,getAccessToken:()=>accessToken(user.subject)})
  let profile:ApiUser
  try{profile=await api.me()}catch(error){if(!(error instanceof DatabaseApiClientError)||error.status!==404)throw error;profile=await api.register(user.label.slice(0,120))}
  const organizations=await allPages(after=>api.organizations({limit:100,after}))
  return {mode:'authenticated',label:user.label,admin:['owner','admin'].includes(organizations[0]?.role),organizations,expiresAt:user.expiresAt,subject:user.subject,onboarded:profile.onboardedAt!==null}
}
function takeReturnPath(){const value=sessionStorage.getItem('studiostack.return');sessionStorage.removeItem('studiostack.return');if(!value||value.length>2048)return null;try{const url=new URL(value,window.location.origin);return url.origin===window.location.origin&&!url.pathname.startsWith('//')&&url.pathname!=='/login/'&&url.pathname!=='/login'?url.pathname+url.search+url.hash:null}catch{return null}}
const BugReportPopup = dynamic(() => import('./BugReportPopup'), { ssr: false })

/** Rendered inside the session provider so the sidebar can count overdue reservations. */
function WorkspaceHeader(props: Omit<ComponentProps<typeof Header>, 'overdueReservations'>) {
  const overdue = useOverdueReservations()
  return <Header {...props} overdueReservations={overdue} />
}

/** Inside the workspace, a session that can no longer refresh is reported as a toast; the sign-in page shows it inline. */
function SessionNotice({ message, active, onSignIn }: { message: string; active: boolean; onSignIn: () => void }) {
  const toast = useToast()
  useEffect(() => {
    if (active && message) toast.error(message, { id: 'session', action: { label: 'Sign in again', onClick: onSignIn } })
    else toast.dismiss('session')
  }, [active, message, onSignIn, toast])
  return null
}

export default function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter(), pathname = usePathname()
  const loginPage = pathname === '/login' || pathname === '/login/'
  // Onboarding uses the sign-in frame, so it renders without the workspace header.
  const welcomePage = pathname === '/welcome' || pathname === '/welcome/'
  const loginPageRef = useRef(loginPage), pathnameRef = useRef(pathname)
  loginPageRef.current = loginPage
  pathnameRef.current = pathname
  const [mode, setMode] = useState<Mode>('signed-out')
  const [previewPersonId,setPreviewPerson]=useState(()=>availablePreviewPerson(readPreview('studiostack.preview.person',()=>defaultPreviewPerson))),[previewRevision,setPreviewRevision]=useState(0)
  const choosePreviewPerson=useCallback((id:string)=>{const identity=previewIdentity(id);writePreview('studiostack.preview.person',id);invalidateCache();setPreviewPerson(id);if(identity.status!=='active')router.push('/welcome/');else if(pathnameRef.current==='/welcome'||pathnameRef.current==='/welcome/')router.push('/')},[router])
  const [previewLogoUrl,setPreviewLogoUrl]=useState<string>()
  useEffect(()=>{let active=true;if(mode==='preview'){const id=readWorkspace().settings.logoPhotoId;if(id)void previewFileUrl(previewPhotoKey(id)).then(file=>{if(active)setPreviewLogoUrl(file.url)}).catch(()=>{if(active)setPreviewLogoUrl(undefined)});else setPreviewLogoUrl(undefined)}return()=>{active=false}},[mode,previewRevision])
  const [email, setEmail] = useState('')
  const [isAdmin, setIsAdmin] = useState(false)
  const [bugReportOpen, setBugReportOpen] = useState(false), [featureRequestOpen, setFeatureRequestOpen] = useState(false)
  const [organizations, setOrganizations] = useState<ApiOrganization[]>([])
  const [selectedOrganizationId,setSelectedOrganizationId]=useState(''), [subject,setSubject]=useState(''), [onboarded,setOnboarded]=useState(true)
  const chooseOrganization=useCallback((id:string)=>{setSelectedOrganizationId(id);if(subject&&organizations.some(o=>o.id===id))try{localStorage.setItem('studiostack.organization.'+subject,id)}catch{/* Storage unavailable */}},[subject,organizations])
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false)
  const [authError, setAuthError] = useState(''), [configured, setConfigured] = useState(true)
  const [expiresAt, setExpiresAt] = useState<number>(),[refreshRetry,setRefreshRetry]=useState(0)
  // A throttled, offline or failing API is not a sign-out: keep the route and offer a retry.
  const [unavailable,setUnavailable]=useState(false),[bootAttempt,setBootAttempt]=useState(0)
  const boot = useRef<Promise<Boot> | null>(null)
  const bootedByUser = useRef(false)
  const membershipRefresh=useRef(0)

  useEffect(() => {
    let active = true
    try { authConfiguration() } catch { setConfigured(false) }
    if (!boot.current) {
      invalidateCache()
      const url = window.location.href
      if (hasCallback(url)) {
        window.history.replaceState(null, '', '/login/')
        setBusy(true)
      }
      boot.current = (async (): Promise<Boot> => {
        // Legacy local flags never establish an authenticated role.
        localStorage.removeItem('email'); localStorage.removeItem('isAdmin')
        if (hasCallback(url)) {
          const account=await loadAccount(await finishSignIn(authConfiguration(),url))
          announceAccountChange()
          return account
        }
        if (!isPreview()) { expireIdleSharedDevice();const user=await restoreSession();if(user)return loadAccount(user) }
        return { mode: isPreview() ? 'preview' : 'signed-out', label: isPreview() ? 'demo@studiostack.com' : '', admin: isPreview(), organizations: [] }
      })()
    }
    boot.current.then(result => {
      if (!active || bootedByUser.current) return
      if (result.mode === 'authenticated' || result.mode === 'preview') {
        try {
          localStorage.setItem('email', result.label)
          localStorage.setItem('isAdmin', String(result.admin))
        } catch { /* storage access error */ }
      }
      if (result.mode === 'authenticated' && loginPageRef.current) {
        const destination = sessionStorage.getItem('studiostack-production-return')
        sessionStorage.removeItem('studiostack-production-return')
        const draft=result.subject?pausedHandoff(result.subject):undefined
        const target=draft&&result.organizations.some(o=>o.id===draft.org)?'/check-in-out/?reservation='+encodeURIComponent(draft.id):destination&&/^\/production\/\?organization=[a-f0-9-]{36}&brief=[a-f0-9-]{36}$/.test(destination)?destination:takeReturnPath();router.replace(target||'/')
      }
      if(result.subject){setSubject(result.subject);const saved=localStorage.getItem('studiostack.organization.'+result.subject);if(saved&&result.organizations.some(o=>o.id===saved))setSelectedOrganizationId(saved)}
      setOnboarded(result.onboarded!==false); setMode(result.mode); setEmail(result.label); setIsAdmin(result.admin); setOrganizations(result.organizations); setExpiresAt(result.expiresAt)
    }).catch((error:unknown) => {
      if (!active || bootedByUser.current) return
      const transient=error instanceof AuthenticationUnavailable||error instanceof TypeError||['NetworkError','TimeoutError'].includes((error as {name?:string})?.name??'')||(error instanceof DatabaseApiClientError&&[429,500,502,503,504].includes(error.status))
      if(transient)forgetVerifiedSession();else clearSignIn();setUnavailable(transient);setMode('signed-out'); setIsAdmin(false)
      try {
        localStorage.removeItem('email'); localStorage.removeItem('isAdmin')
      } catch { /* storage access error */ }
      setAuthError(transient?'Could not connect to StudioStack. Your session is still signed in.':'Sign-in could not be completed. Try again, or ask your administrator to check your account access.')
    }).finally(() => { if (active) { setReady(true); setBusy(false) } })
    return () => { active = false }
  }, [router,bootAttempt])
  const retryBoot=useCallback(()=>{boot.current=null;bootedByUser.current=false;setAuthError('');setUnavailable(false);setReady(false);setBootAttempt(n=>n+1)},[])

  useEffect(() => {
    if (ready && mode === 'signed-out' && !loginPage && !unavailable) {
      sessionStorage.setItem('studiostack.return',window.location.pathname+window.location.search+window.location.hash)
      if (pathname.replace(/\/$/,'') === '/production') {
        const p = new URLSearchParams(window.location.search), org = p.get('organization'), brief = p.get('brief')
        if (org && brief && /^[a-f0-9-]{36}$/.test(org) && /^[a-f0-9-]{36}$/.test(brief)) sessionStorage.setItem('studiostack-production-return', `/production/?organization=${org}&brief=${brief}`)
      }
      router.replace('/login/')
    }
  }, [ready, mode, loginPage, router, pathname, unavailable])
  // New accounts, and accounts left without any organization, finish onboarding before the workspace.
  const needsWelcome = mode === 'authenticated' && (!onboarded || organizations.length === 0)||mode==='preview'&&previewIdentity(previewPersonId).status!=='active'
  useEffect(() => { if (ready && needsWelcome && !welcomePage) router.replace('/welcome/') }, [ready, needsWelcome, welcomePage, router])

  const closeWorkspace=useCallback(()=>{
    invalidateCache()
    membershipRefresh.current++
    setMode('signed-out');setEmail('');setIsAdmin(false);setOrganizations([]);setExpiresAt(undefined);setSubject('');setSelectedOrganizationId('')
    setFeatureRequestOpen(false);setBugReportOpen(false)
  },[])
  const logOut = useCallback(async () => {
    discardHandoff()
    if(mode==='authenticated'){announceAccountChange();setBusy(true)}
    closeWorkspace()
    bootedByUser.current = false
    const real = mode === 'authenticated'
    if(real)try{await signOutSession()}catch{/* Clear local session even if revocation fails. */}
    clearSignIn()
    try {
      localStorage.removeItem('email'); localStorage.removeItem('isAdmin')
    } catch { /* storage access error */ }
    setBusy(false)
    if (real) {
      try { window.location.assign(logoutUrl()); return } catch { /* Remain signed out if hosting config is unavailable. */ }
    }
    router.replace('/login/')
  }, [mode, router,closeWorkspace])

  const idleWarning=useSharedDevice(mode==='authenticated',
    process.env.NEXT_PUBLIC_SHARED_DEVICE==='true'||/^\/(inventory|check-in-out)\/?$/.test(pathname),
    ()=>{
      window.dispatchEvent(new Event('studiostack:pause'))
      announceAccountChange()
      closeWorkspace()
      setBusy(true)
      void signOutSession().catch(()=>undefined).finally(()=>{clearSignIn();setBusy(false)})
    },
    ()=>{discardHandoff();closeWorkspace()})

  useEffect(() => {
    if (mode !== 'authenticated' || !expiresAt) return
    let active=true
    const timer = window.setTimeout(() => {
      void restoreSession(authConfiguration(),true).then(user=>{
        if(!active)return
        if(user){setRefreshRetry(0);setAuthError('');setExpiresAt(user.expiresAt)}
        else {window.dispatchEvent(new Event('studiostack:pause'));clearSignIn();closeWorkspace();router.replace('/login/')}
      }).catch(()=>{if(!active)return;setAuthError('Could not refresh your session. Check your connection.');setRefreshRetry(n=>n+1)})
    }, refreshRetry?30_000:Math.max(0, expiresAt - Date.now() - 30_000))
    return () => {active=false;window.clearTimeout(timer)}
  }, [mode, expiresAt, router, refreshRetry,closeWorkspace])

  const signIn = useCallback(async (provider?: LoginProvider) => {
    setBusy(true); setAuthError('')
    try { window.location.assign(await signInUrl(authConfiguration(), provider)) }
    catch { setAuthError('Sign-in is unavailable at this address. Use localhost:5174 or ask your administrator to configure this website.'); setBusy(false) }
  }, [])
  const openPreview = useCallback(async () => {
    invalidateCache()
    bootedByUser.current = true
    membershipRefresh.current++
    const real = mode === 'authenticated'
    if(real)try{await signOutSession()}catch{/* Clear local session even if revocation fails. */}
    const restored=availablePreviewPerson(previewPersonId);setPreviewPerson(restored);writePreview('studiostack.preview.person',restored)
    enterPreview(); setMode('preview'); setEmail('demo@studiostack.com'); setIsAdmin(true); setOrganizations([]); setExpiresAt(undefined);setSubject('');setSelectedOrganizationId(''); setAuthError(''); setReady(true)
    try {
      localStorage.setItem('email', 'demo@studiostack.com')
      localStorage.setItem('isAdmin', 'true')
    } catch { /* storage access error */ }
    if (real) { try { window.location.assign(logoutUrl()); return } catch { /* Preview never receives credentials. */ } }
    router.push('/')
  }, [mode, router,previewPersonId])
  const completeSignIn=useCallback(async(user:SignedInUser)=>{
    invalidateCache()
    bootedByUser.current = true
    membershipRefresh.current++
    setBusy(true);setAuthError('')
    try{const result=await loadAccount(user);announceAccountChange();const draft=pausedHandoff(user.subject);setSubject(user.subject);const saved=localStorage.getItem('studiostack.organization.'+user.subject);setSelectedOrganizationId(saved&&result.organizations.some(o=>o.id===saved)?saved:'');setOnboarded(result.onboarded!==false);setMode(result.mode);setEmail(result.label);setIsAdmin(result.admin);setOrganizations(result.organizations);setExpiresAt(result.expiresAt);setReady(true)
      try {
        localStorage.setItem('email', result.label)
        localStorage.setItem('isAdmin', String(result.admin))
      } catch { /* storage access error */ }
      const destination=sessionStorage.getItem('studiostack-production-return');sessionStorage.removeItem('studiostack-production-return');const target=draft&&result.organizations.some(o=>o.id===draft.org)?'/check-in-out/?reservation='+encodeURIComponent(draft.id):destination&&/^\/production\/\?organization=[a-f0-9-]{36}&brief=[a-f0-9-]{36}$/.test(destination)?destination:takeReturnPath();router.replace(result.onboarded===false||!result.organizations.length?'/welcome/':target || '/')
    }catch{bootedByUser.current=false;clearSignIn();setMode('signed-out');setAuthError('Your account could not be loaded. Try signing in again.');throw new Error('Account unavailable')}finally{setBusy(false)}
  },[router])
  const operatorToken=useCallback(()=>accessToken(subject),[subject])
  const refreshOrganizations=useCallback(async()=>{
    if(mode==='preview'){invalidateCache();setPreviewRevision(v=>v+1);return}
    const request=++membershipRefresh.current
    const api=createDatabaseApiClient({baseUrl:authConfiguration().apiUrl,getAccessToken:operatorToken})
    const organizations=await allPages(after=>api.organizations({limit:100,after}))
    if(request===membershipRefresh.current)setOrganizations(organizations)
  },[mode,operatorToken])
  const displayedOrganizations=useMemo<ApiOrganization[]>(()=>{void previewRevision;if(mode!=='preview')return organizations;const workspace=readWorkspace(),member=previewIdentity(previewPersonId,workspace);return member.status==='active'?[{id:'preview',name:workspace.settings.name,slug:'preview',role:member.role,logoUrl:previewLogoUrl,checkInArea:workspace.settings.checkInArea??null}]:[]},[mode,organizations,previewPersonId,previewRevision,previewLogoUrl])
  const selectedOrganization=displayedOrganizations.find(org=>org.id===selectedOrganizationId)??displayedOrganizations[0]
  const currentAdmin=mode==='authenticated'||mode==='preview'?['owner','admin'].includes(selectedOrganization?.role):isAdmin

  const markOnboarded=useCallback(()=>setOnboarded(true),[])
  const previewEmail=mode==='preview'?previewIdentity(previewPersonId).email??'':email
  const session = useMemo(() => ({ subject,email:previewEmail, isAdmin:currentAdmin,needsWelcome,markOnboarded, setEmail, setIsAdmin, mode, signIn, openPreview, signOut: logOut, busy, authError, configured, organizations:displayedOrganizations,previewPersonId,setPreviewPersonId:choosePreviewPerson,completeSignIn,setAuthenticating:setBusy,selectedOrganizationId:selectedOrganization?.id,setSelectedOrganizationId:chooseOrganization,refreshOrganizations,
    ...(mode === 'authenticated' ? { getAccessToken: operatorToken } : {}) }), [operatorToken,subject,previewEmail, mode, signIn, openPreview, logOut, busy, authError, configured, displayedOrganizations,previewPersonId,choosePreviewPerson,currentAdmin,selectedOrganization?.id,refreshOrganizations,completeSignIn,chooseOrganization,needsWelcome,markOnboarded])

  return <AppSessionProvider value={session}><ToastProvider>
    {idleWarning&&<Notice className="desk-warning" kind="warning" role="alert" action={<Button onClick={()=>setAuthError('')}>Keep working</Button>}>This device will sign out in one minute.</Notice>}
    <SessionNotice message={authError} active={mode === 'authenticated' && !loginPage && !welcomePage} onSignIn={logOut} />
    {/* Keep the password form mounted while it owns a pending sign-in or challenge. */}
    {loginPage ? children
      : unavailable && mode === 'signed-out' ? <main className="session-loading session-unavailable" role="alert"><p>{authError||'Could not connect to StudioStack.'}</p><div className="session-unavailable-actions"><button type="button" className="ws-button ws-button-primary" onClick={retryBoot}>Retry</button><button type="button" className="ws-button" onClick={()=>{setUnavailable(false);void logOut()}}>Sign in again</button></div></main>
      : busy ? <main className="session-loading" aria-live="polite"><span className="login-spinner" aria-hidden="true" />Completing secure sign-in…</main>
      : mode === 'signed-out' ? <main className="session-loading" aria-live="polite"><span className="login-spinner" aria-hidden="true" />Opening StudioStack…</main>
      : welcomePage ? children
      : needsWelcome ? <main className="session-loading" aria-live="polite"><span className="login-spinner" aria-hidden="true" />Opening StudioStack…</main>
      : <TourProvider owner={mode === 'preview' ? 'preview' : subject} isAdmin={currentAdmin} autoStart={mode === 'preview' || (onboarded && organizations.length > 0)}>
        <WorkspaceHeader isAdmin={currentAdmin} logOut={logOut} email={previewEmail} onReportBug={() => setBugReportOpen(true)} onRequestFeature={() => setFeatureRequestOpen(true)} organizationName={selectedOrganization?.name} organizationLogoUrl={selectedOrganization?.logoUrl} />
        <div key={mode==='preview'?previewPersonId:'live'} className="app-content" id="workspace-content" tabIndex={-1}>{mode==='preview'&&<PreviewControls/>}{children}</div>
        <BugReportPopup showTrigger={false} userEmail={email} open={bugReportOpen} onOpenChange={setBugReportOpen} />
        <BugReportPopup showTrigger={false} kind="feature" userEmail={email} open={featureRequestOpen} onOpenChange={setFeatureRequestOpen} />
      </TourProvider>}
  </ToastProvider></AppSessionProvider>
}
