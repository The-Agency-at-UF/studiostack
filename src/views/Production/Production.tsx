'use client'
import { PageHeader, WorkspaceTabs, Field, TableRegion, DetailPanel, Select, Skeleton, StatusLabel, LoadError, Notice, Button, ButtonLink, ShowMore, SwapText } from '../../components/workspace/WorkspaceUI'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { useAppSession } from '../../context/AppSessionContext'
import { createDatabaseApiClient } from '../../api/database'
import { authConfiguration } from '../../auth/cognito'
import { createPreviewProductionClient, previewPeople } from '../../production/preview'
import { briefSections, briefByteLimit, briefBytes, cleanText, dateErrors, emptyBrief, normalizedBrief, proposedWindow, sectionId, statusLabels, visibleSections, type BriefCommand, type BriefData, type BriefEvent, type Delivery, type ProductionAccess, type ProductionBrief, type ProductionSettings } from '../../types/production'
import type { ApiMember } from '../../types/database-api'
import type { ProductionClient } from '../../api/production'
import { SearchableSelect } from '../../components/workspace/SearchableSelect'
import ConfirmDialog from '../../components/workspace/ConfirmDialog'
import EmailVerification from './EmailVerification'
import ClientAccounts,{DeletedClientAccounts} from './ClientAccounts'
import {clientDeletable} from './clientPermissions'
import ProductionCrew from './ProductionCrew'
import BriefSteps,{RequestFields,SectionFields} from './BriefSteps'
import type {ClientAccount} from '../../types/production'
import {getCached,setCached,invalidateCache} from '../../api/cache'
import { errorText } from '../../api/errorText'
import { useToast } from '../../components/workspace/Toast'
import { bytesLabel, dateLabel, dateTimeLabel, statusLabel } from '../../format'
import { tabPanelProps } from '../../components/workspace/tabs'
import { HiOutlineArrowDown, HiOutlineArrowLeft } from 'react-icons/hi2'
import { usePaged } from '../../components/workspace/usePaged'
const ProductionCalendar = dynamic(() => import('./ProductionCalendar'), { ssr: false, loading: () => <Skeleton label="Loading calendar…" variant="tile" count={6} /> })
/** What each review action tells the person once the server accepts it. */
const actionDone: Record<BriefCommand['action'], string> = {
  submit: 'Brief submitted for review.',
  approve: 'Brief approved. Shoot dates are confirmed.',
  deny: 'Brief denied.',
  request_changes: 'Changes requested.',
  schedule: 'Confirmed shoot dates updated.',
  withdraw: 'Brief withdrawn.',
  reopen: 'Brief reopened as a draft.',
  comment: 'Comment added.'
}
const personKey = 'studiostack.production.preview-person'
/** The request fields a recorded revision shows, labelled as on the form (internal ids such as clientAccountId are left out). */
const snapshotFields = [['projectName', 'Project name'], ['client', 'Client'], ['managers', 'Account / project managers'], ['supervisor', 'Production supervisor'], ['deliveryDate', 'Target delivery date']] as const
const blankBrief = (d: BriefData) => !d.projectName.trim() && !d.client.trim() && !d.managers.trim() && !d.supervisor.trim() && !d.deliveryDate && !d.productionTypes.length && Object.values(d.fields).every(v => !v.trim())
/** Keeps ?brief= in the address in step with the open brief, so Back, Forward and refresh return to it. */
function briefUrl(id: string | null) { const url = new URL(window.location.href); if (url.searchParams.get('brief') === id) return; if (id) url.searchParams.set('brief', id); else url.searchParams.delete('brief'); url.searchParams.delete('step'); window.history.pushState(window.history.state, '', url) }
/** Each brief step gets its own history entry, so Back returns to the previous step instead of leaving the brief. */
function stepUrl(step: string) { const url = new URL(window.location.href); if (url.searchParams.get('step') === step) return; if (step === 'request' && !url.searchParams.has('step')) return; url.searchParams.set('step', step); window.history.pushState(window.history.state, '', url) }
const stepFromUrl = () => new URLSearchParams(window.location.search).get('step') ?? 'request'
/** Unsaved edits are mirrored here, so an expired session, crash or closed tab never loses them. */
const draftKey = (briefId: string) => `studiostack.brief-draft.${briefId}`
type StashedDraft = { version: number; savedAt: number; data: BriefData }
const readDraft = (briefId: string): StashedDraft | null => { try { const raw = sessionStorage.getItem(draftKey(briefId)) ?? localStorage.getItem(draftKey(briefId)); return raw ? JSON.parse(raw) as StashedDraft : null } catch { return null } }
const clearDraft = (briefId: string) => { try { sessionStorage.removeItem(draftKey(briefId)); localStorage.removeItem(draftKey(briefId)) } catch { /* storage unavailable */ } }
type Upload = { id: string; name: string; loaded: number; total: number; abort: () => void }
/** Sends a file to the presigned form with progress; resolves when stored, rejects with 'aborted' when cancelled. */
function postWithProgress(url: string, body: FormData, onProgress: (loaded: number, total: number) => void, signal: { abort?: () => void }) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    signal.abort = () => xhr.abort()
    xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress(event.loaded, event.total) }
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error('The file could not be stored. Try the upload again.'))
    xhr.onerror = () => reject(new Error('The upload stopped because the connection dropped. Try again.'))
    xhr.onabort = () => reject(new Error('aborted'))
    xhr.open('POST', url)
    xhr.send(body)
  })
}
/** Shoot and delivery days are stored as calendar dates, so they are shown in UTC and never shift a day. */
const calendarDate = (value: string | null) => dateLabel(value, { utc: true })
function useProductionClient(organizationId: string, person: string) {
  const session = useAppSession()
  return useMemo(() => {
    if (session.mode === 'preview') return { api: createPreviewProductionClient(person), database: null, error: '' }
    if (!session.getAccessToken || !organizationId) return { api: null, database: null, error: 'You need an active organization membership to open Production.' }
    try { const database = createDatabaseApiClient({ baseUrl: authConfiguration().apiUrl, getAccessToken: session.getAccessToken }); return { api: database.production(organizationId), database, error: '' } }
    catch { return { api: null, database: null, error: 'The authenticated production service is not configured at this address.' } }
  }, [session.mode, session.getAccessToken, organizationId, person])
}
type CachedProduction = { briefs: ProductionBrief[]; access: ProductionAccess | null; clients: ClientAccount[]; deliveries: Delivery[] }
export default function Production({ view = 'workspace' }: { view?: 'workspace' | 'calendar' } = {}) {
  const calendarPage = view === 'calendar'
  const session = useAppSession(), preview = session.mode === 'preview'
  const {organizations,selectedOrganizationId,setSelectedOrganizationId} = session
  const [organizationId, setOrganizationId] = useState(session.selectedOrganizationId??session.organizations?.[0]?.id ?? '')
  const appliedOrganizationLink=useRef(false)
  useEffect(() => { const id = appliedOrganizationLink.current?null:new URLSearchParams(window.location.search).get('organization');appliedOrganizationLink.current=true; if (id && organizations?.some(o => o.id === id)) {setOrganizationId(id);setSelectedOrganizationId?.(id)} else if(selectedOrganizationId)setOrganizationId(selectedOrganizationId) }, [organizations,selectedOrganizationId,setSelectedOrganizationId])
  const [person, setPersonState] = useState('preview-author')
  // The preview role is kept for the tab, so moving between Briefs and the calendar keeps it.
  useEffect(() => { try { const saved = sessionStorage.getItem(personKey); if (saved && previewPeople.some(p => p.id === saved)) setPersonState(saved) } catch { /* storage unavailable */ } }, [])
  const setPerson = (id: string) => { setPersonState(id); try { sessionStorage.setItem(personKey, id) } catch { /* storage unavailable */ } }
  const { api, error: configurationError } = useProductionClient(organizationId, person)
  const cacheKey = `production:${organizationId}${preview ? ':' + person : ''}`
  // Read the initial snapshot only when the workspace changes. Cache writes
  // must not recreate refresh and restart its loading effect.
  const cached = useMemo(() => getCached<CachedProduction>(cacheKey), [cacheKey])
  const [briefs, setBriefs] = useState<ProductionBrief[]>(cached?.briefs ?? []), [access, setAccess] = useState<ProductionAccess | null>(cached?.access ?? null)
  const [selected, setSelected] = useState<ProductionBrief | null>(null), [form, setForm] = useState<BriefData>(emptyBrief)
  const [tab, setTab] = useState<'briefs' | 'calendar' | 'decisions' | 'settings' | 'clients'>(calendarPage ? 'calendar' : 'briefs')
  const [clients,setClients]=useState<ClientAccount[]>(cached?.clients ?? []),[clientFilter,setClientFilter]=useState(''),[authorFilter,setAuthorFilter]=useState('')
  const [filtersOpen, setFiltersOpen] = useState(() => typeof window === 'undefined' || typeof window.matchMedia !== 'function' || !window.matchMedia('(max-width: 767px)').matches)
  const [query, setQuery] = useState(''), [filter, setFilter] = useState('all'), [loading, setLoading] = useState(!cached), [busy, setBusy] = useState(false)
  const toast = useToast()
  const [error, setError] = useState(''), [deliveries, setDeliveries] = useState<Delivery[]>(cached?.deliveries ?? [])
  // Which reads failed on the last refresh. A failed read never shows as an empty list.
  const [failed, setFailed] = useState<{ briefs: string; deliveries: boolean; clients: boolean }>({ briefs: '', deliveries: false, clients: false })
  const [step, setStep] = useState('request'), [saveBlocked, setSaveBlocked] = useState<{ key: string; n: number } | null>(null), [saving, setSaving] = useState(false)
  const [uploads, setUploads] = useState<Upload[]>([]), [restorable, setRestorable] = useState<StashedDraft | null>(null), [reviewDraft, setReviewDraft] = useState(false), [settingsDirty, setSettingsDirty] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<ProductionBrief | null>(null)
  /** Where to go once the person agrees to discard unsaved brief edits. */
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null)
  const [pendingRemoval, setPendingRemoval] = useState<{ briefId: string; id: string; name: string } | null>(null)
  const newBriefButton = useRef<HTMLButtonElement>(null), focusNewBrief = useRef(false)
  const [dirty, setDirty] = useState(false), [snapshot, setSnapshot] = useState<BriefEvent | null>(null)
  // Counts successful saves; a new count replays the one-time "saved" pulse on the save bar.
  const [savedPulse, setSavedPulse] = useState(0)
  const generation = useRef(0), mutation = useRef<{ key: string; id: string } | null>(null)
  const selection = useRef(0)
  // Refreshes can overlap now that saves no longer wait for them; only the newest one may update the page.
  const refreshes = useRef(0)
  const requestId = (key: string) => { if (mutation.current?.key !== key) mutation.current = { key, id: crypto.randomUUID() }; return mutation.current.id }
  const refresh = useCallback(async () => {
    if (!api) return
    const current = generation.current, sequence = ++refreshes.current
    const stale = () => current !== generation.current || sequence !== refreshes.current
    const a = await api.access()
    if (stale()) return
    setAccess(a)

    const [briefsRes, deliveriesRes, clientsRes] = await Promise.allSettled([
      (async () => {
        const all: ProductionBrief[] = []
        let after: string | undefined
        do { const p = await api.list(after); all.push(...p.items); after = p.nextCursor ?? undefined } while (after)
        return all
      })(),
      (async () => {
        if (!a.canAdminister && !a.canReview && !a.isExecutive) return []
        const outbox: Delivery[] = []
        let after: string | undefined
        do { const p = await api.deliveries(after); outbox.push(...p.items); after = p.nextCursor ?? undefined } while (after)
        return outbox
      })(),
      (async () => {
        const accounts: ClientAccount[] = []
        let after: string | undefined
        do { const p = await api.clients(after); accounts.push(...p.items); after = p.nextCursor ?? undefined } while (after)
        return accounts
      })()
    ])

    if (stale()) return
    if (briefsRes.status === 'fulfilled') setBriefs(briefsRes.value)
    if (deliveriesRes.status === 'fulfilled') setDeliveries(deliveriesRes.value)
    if (clientsRes.status === 'fulfilled') setClients(clientsRes.value)
    setFailed({ briefs: briefsRes.status === 'rejected' ? errorText(briefsRes.reason) : '', deliveries: deliveriesRes.status === 'rejected', clients: clientsRes.status === 'rejected' })
    if (briefsRes.status === 'fulfilled') {
      setCached(cacheKey, {
        briefs: briefsRes.value,
        access: a,
        clients: clientsRes.status === 'fulfilled' ? clientsRes.value : (cached?.clients ?? []),
        deliveries: deliveriesRes.status === 'fulfilled' ? deliveriesRes.value : (cached?.deliveries ?? [])
      })
    }
  }, [api, cacheKey, cached])
  useEffect(() => {
    const effectGeneration = ++generation.current; selection.current++; setPendingDelete(null); setSelected(null); setError(''); setDirty(false); setFailed({ briefs: '', deliveries: false, clients: false })
    setBriefs(cached?.briefs ?? []); setAccess(cached?.access ?? null); setClients(cached?.clients ?? []); setDeliveries(cached?.deliveries ?? [])
    setLoading(!cached)
    let active = true
    refresh().then(async () => { const id = new URLSearchParams(window.location.search).get('brief'); if (id && api) { const b = await api.get(id); if (active) accept(b) } }).catch(e => { if (active) setError(errorText(e)) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false; generation.current = effectGeneration + 1 }
  }, [refresh,api,cached]) // eslint-disable-line react-hooks/exhaustive-deps -- runs once per workspace; accept only applies the brief named in the address
  // Unsaved brief edits and a typed-but-unsent review comment both hold the page.
  const guarded = dirty || reviewDraft || settingsDirty || uploads.length > 0
  useEffect(() => { const unload = (event: BeforeUnloadEvent) => { if (guarded) { event.preventDefault(); event.returnValue = '' } }; window.addEventListener('beforeunload', unload); return () => window.removeEventListener('beforeunload', unload) }, [guarded])
  // Mirror unsaved edits so an expired session or closed tab can offer them back.
  useEffect(() => {
    if (!selected || !dirty) return
    const timer = window.setTimeout(() => { try { localStorage.setItem(draftKey(selected.id), JSON.stringify({ version: selected.version, savedAt: Date.now(), data: form } satisfies StashedDraft)) } catch { /* storage full or unavailable */ } }, 400)
    return () => window.clearTimeout(timer)
  }, [selected, dirty, form])
  useEffect(() => {
    if (!guarded) return
    const guardNavigation = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const target = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (!(target instanceof HTMLAnchorElement) || target.target === '_blank' || target.hasAttribute('download')) return
      const next = new URL(target.href, window.location.href)
      if (next.origin === window.location.origin && next.pathname === window.location.pathname && next.search === window.location.search) return
      event.preventDefault(); event.stopPropagation()
      // Follow the link again once the guard is gone, so client-side routing still applies.
      setPendingLeave(() => () => window.setTimeout(() => { if (target.isConnected) target.click(); else window.location.assign(next.href) }, 0))
    }
    document.addEventListener('click', guardNavigation, true)
    return () => document.removeEventListener('click', guardNavigation, true)
  }, [guarded])
  /** Runs `go` now, or after the person confirms discarding unsaved edits. */
  const leaveThen = (go: () => void) => { if (guarded) setPendingLeave(() => go); else go() }
  const discardAndLeave = () => { const go = pendingLeave; setPendingLeave(null); if (selected) clearDraft(selected.id); uploads.forEach(u => u.abort()); setDirty(false); setReviewDraft(false); setSettingsDirty(false); go?.() }
  const close = () => { setSelected(null); setDirty(false); setReviewDraft(false); setSnapshot(null); setRestorable(null); briefUrl(null) }
  const accept = (brief: ProductionBrief) => {
    const sameBrief = selected?.id === brief.id
    briefUrl(brief.id); setSelected(brief); setForm(structuredClone(brief.data)); setDirty(false); setSnapshot(null)
    if (!sameBrief) setStep(stepFromUrl())
    // Offer back edits that never reached the server (an expired session, a closed tab) for this revision.
    const stash = readDraft(brief.id)
    if (stash && stash.version === brief.version && JSON.stringify(stash.data) !== JSON.stringify(brief.data)) setRestorable(stash)
    else { setRestorable(null); if (stash) clearDraft(brief.id) }
  }
  const open = (id: string) => leaveThen(() => void load(id))
  const load = async (id: string) => {
    if (!api || busy) return
    const n = ++selection.current, g = generation.current
    setError(''); setBusy(true)
    try { const b = await api.get(id); if (n === selection.current && g === generation.current) accept(b) } catch (e) { if (g === generation.current) setError(errorText(e)) } finally { if (g === generation.current) setBusy(false) }
  }
  /**
   * Shows the server's answer as soon as it arrives and reloads the workspace in the background,
   * so the page unlocks without waiting for every brief, delivery and client to page in again.
   * Resolves true once the change is saved.
   */
  const run = async (task: (client: ProductionClient) => Promise<ProductionBrief | void>, done: string | null) => {
    if (!api || busy) return false
    const g = generation.current
    setBusy(true); setError(''); toast.dismiss('production')
    try {
      const b = await task(api); if (g !== generation.current) return false
      if (b) { accept(b); setBriefs(list => list.map(item => item.id === b.id ? b : item)) }
      mutation.current = null; invalidateCache(cacheKey)
      if (done) toast.success(done, { id: 'production' })
      refresh().catch(e => { if (g === generation.current) setError(errorText(e)) })
      return true
    }
    catch (e) { if (g === generation.current) toast.error(errorText(e), { id: 'production', action: { label: 'Reload', onClick: () => reloadRef.current() } }); return false } finally { if (g === generation.current) setBusy(false) }
  }
  const reload = () => leaveThen(() => void (selected ? load(selected.id) : run(async () => { await refresh() }, null)))
  const reloadRef = useRef(reload); reloadRef.current = reload
  const save = async () => {
    if (!selected) return
    // Mistakes the server would refuse are shown on their field, on the step that holds it.
    const invalid = dateErrors(form, true)[0]
    if (invalid) { setSaveBlocked(b => ({ key: invalid.key, n: (b?.n ?? 0) + 1 })); return }
    const data = normalizedBrief(form)
    if (briefBytes(data) > briefByteLimit) { toast.error(`This brief is over the ${bytesLabel(briefByteLimit)} limit. Shorten the longest answers, or move scripts and shot lists into attachments.`, { id: 'production' }); return }
    setSaving(true)
    const ok = await run(async client => { const brief = await client.save(selected.id, data, selected.version, requestId(JSON.stringify({ save: selected.id, version: selected.version, data }))); setSavedPulse(n => n + 1); clearDraft(selected.id); setRestorable(null); return brief }, null)
    setSaving(false)
    return ok
  }
  const action = async (command: Omit<BriefCommand, 'version' | 'requestId'>) => {
    if (!selected) return false
    const brief = selected
    // A comment has no side effects, so it joins the history at once; a failed send takes it back out.
    const pending: BriefEvent | null = command.action === 'comment' && !busy ? { id: `pending:${crypto.randomUUID()}`, actorId: access?.userId ?? '', actorName: 'You', kind: 'comment', comment: command.comment ?? '', section: command.section ?? '', version: brief.version, createdAt: new Date().toISOString(), snapshot: null } : null
    if (pending) setSelected(s => s?.id === brief.id ? { ...s, events: [...s.events, pending] } : s)
    const saved = await run(client => client.action(brief.id, { ...command, version: brief.version, requestId: requestId(JSON.stringify({ id: brief.id, version: brief.version, command })) }), actionDone[command.action])
    if (pending && !saved) setSelected(s => s?.id === brief.id ? { ...s, events: s.events.filter(e => e.id !== pending.id) } : s)
    return saved
  }
  const deletable = (brief: ProductionBrief) => (brief.ownerId === access?.userId || Boolean(access?.canAdminister)) && ['draft','denied','withdrawn'].includes(brief.status)
  const remove = (brief: ProductionBrief) => setPendingDelete(brief)
  const confirmDelete = async () => {
    if (!pendingDelete || busy) return
    await run(async client => { await client.remove(pendingDelete.id); setBriefs(list => list.filter(b => b.id !== pendingDelete.id)); close(); focusNewBrief.current = true }, 'Brief deleted.')
    setPendingDelete(null)
  }
  const update = (key: keyof BriefData, value: string | string[]) => { setForm(f => ({ ...f, [key]: typeof value === 'string' ? cleanText(value) : value })); setDirty(true) }
  const updateField = (key: string, value: string) => { setForm(f => ({ ...f, fields: { ...f.fields, [key]: cleanText(value) } })); setDirty(true) }
  /** Uploads a file without locking the page: progress and Cancel show on its row, other work carries on. */
  const upload = async (brief: ProductionBrief, file: File) => {
    if (!api) return
    const id = crypto.randomUUID(), g = generation.current, signal: { abort?: () => void } = {}
    let cancelled = false
    const cancel = () => { cancelled = true; signal.abort?.(); setUploads(list => list.filter(u => u.id !== id)); void api.discard(brief.id, id).catch(() => undefined) }
    setUploads(list => [...list, { id, name: file.name, loaded: 0, total: file.size, abort: cancel }])
    try {
      const target = await api.attach(brief.id, { id, name: file.name, contentType: file.type, size: file.size })
      if (cancelled) return
      const body = new FormData(); Object.entries(target.fields).forEach(([key, value]) => body.append(key, value)); body.append('file', file)
      await postWithProgress(target.url, body, (loaded, total) => setUploads(list => list.map(u => u.id === id ? { ...u, loaded, total } : u)), signal)
      if (cancelled) return
      const saved = await api.complete(brief.id, id)
      if (g !== generation.current) return
      setSelected(s => s?.id === saved.id ? { ...saved } : s); setBriefs(list => list.map(item => item.id === saved.id ? saved : item)); invalidateCache(cacheKey)
      toast.success(`${file.name} uploaded.`, { id: `upload-${id}` })
    } catch (e) {
      if (!cancelled && g === generation.current) toast.error(e instanceof Error && e.message !== 'aborted' && !(e as { status?: number }).status ? e.message : errorText(e), { id: `upload-${id}` })
    } finally { setUploads(list => list.filter(u => u.id !== id)) }
  }
  const editable = (selected?.ownerId === access?.userId || Boolean(access?.canAdminister)) && ['draft','changes_requested'].includes(selected?.status ?? '')
  const byClient=briefs.filter(b=>!clientFilter||(b.data.clientAccountId??b.data.client)===clientFilter)
  const authors=[...new Map(briefs.map(b=>[b.ownerId,b.ownerName||'Unknown'])).entries()].sort((a,b)=>a[1].localeCompare(b[1]))
  const clientOptions=[...new Map(briefs.filter(b=>b.data.client).map(b=>[b.data.clientAccountId??b.data.client,b.data.client])).entries()].sort((a,b)=>a[1].localeCompare(b[1]))
  const activeFilters = [clientFilter, authorFilter, filter !== 'all'].filter(Boolean).length
  const briefPage = usePaged(byClient.filter(b => (filter === 'all' || b.status === filter) && (!authorFilter || b.ownerId === authorFilter) && `${b.data.projectName} ${b.data.client} ${b.ownerName}`.toLowerCase().includes(query.toLowerCase())).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)), 50, `${query}|${filter}|${clientFilter}|${authorFilter}`)
  const filtered = byClient.filter(b => (filter === 'all' || b.status === filter) && (!authorFilter || b.ownerId === authorFilter) && `${b.data.projectName} ${b.data.client} ${b.ownerName}`.toLowerCase().includes(query.toLowerCase())).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))
  const loadMembers = useCallback(async (): Promise<ApiMember[]> => {
    if (preview) return previewPeople.map(p => ({ ...p, email: null, role: p.id === 'preview-admin' ? 'admin' : 'member', status: 'active' })) as ApiMember[]
    const people: ApiMember[] = []; let after: string | undefined
    do { const p = await api!.people(after); people.push(...p.items); after = p.nextCursor ?? undefined } while (after)
    return people.filter(p => p.status === 'active')
  }, [preview,api])
  const fieldHandlers = { form, clients, onChange: update, onField: updateField, onClientAccount: (id: string) => { const c = clients.find(c => c.id === id); setForm(f => ({ ...f, clientAccountId: c?.id ?? null, client: c?.name ?? f.client })); setDirty(true) } }
  const attachments = selected && <section id="brief-attachments" className="production-attachments"><h3 tabIndex={-1}>Attachments</h3><p>Private PDFs and images, up to 20 MB each. Asset and reference links can also be included in the brief.</p><ul>{uploads.map(u => <li key={u.id} className="production-upload-row"><span>{u.name} · Uploading {Math.round(u.loaded / Math.max(1, u.total) * 100)}%</span><progress value={u.loaded} max={u.total} aria-label={`Uploading ${u.name}`} /><Button onClick={u.abort}>Cancel upload</Button></li>)}{selected.attachments.map(a => <li key={a.id}><span>{a.name} · {bytesLabel(a.size)} · {a.status === 'ready' ? 'Ready' : 'Upload not finished'}</span>{a.status === 'ready' ? <><button disabled={busy} onClick={() => void run(async client => { const download = await client.download(selected.id,a.id); const link = document.createElement('a'); link.href = download.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.click() }, null)}>Download</button>{editable && <button disabled={busy || dirty} onClick={() => setPendingRemoval({ briefId: selected.id, id: a.id, name: a.name })}>Remove attachment</button>}</> : editable && <><button disabled={busy} onClick={() => void run(client => client.complete(selected.id,a.id), 'Attachment uploaded.')}>Finish upload</button><button disabled={busy} onClick={() => void run(async client => { await client.discard(selected.id,a.id); return client.get(selected.id) }, 'Attachment removed.')}>Remove attachment</button></>}</li>)}</ul>
              {editable && !preview && <label className="production-upload">Add attachment<input type="file" disabled={busy || dirty} accept="application/pdf,image/jpeg,image/png,image/webp" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (!file) return; if (!['application/pdf','image/jpeg','image/png','image/webp'].includes(file.type) || file.size < 1 || file.size > 20 * 1024 * 1024) { setError(`${file.name} can’t be attached. Use a PDF, JPEG, PNG or WebP up to 20 MB.`); return }
                void upload(selected, file)
              }} /></label>}{dirty && editable && <p>Save changes before uploading attachments.</p>}
            </section>
  // A never-submitted draft has no review activity yet, so its editor uses the full width; Review & submit carries what the panel said.
  const inspector = !(editable && selected?.status === 'draft')
  // Crew is assigned once Production approves the shoot; before then the card only says it is waiting.
  const crewVisible = selected?.status === 'approved' || Boolean(selected?.crew?.length)
  const selectView = (next: typeof tab) => leaveThen(() => { setTab(next); close() })
  // Back and Forward move between the list and an open brief, because opening one adds ?brief= to the address.
  const onHistory = useRef(() => {}); onHistory.current = () => { const id = new URLSearchParams(window.location.search).get('brief'); if (id === (selected?.id ?? null)) { if (selected) setStep(stepFromUrl()); return } if (!id) { if (guarded) { briefUrl(selected!.id); setPendingLeave(() => close) } else { setSelected(null); setSnapshot(null); setRestorable(null) } } else open(id) }
  useEffect(() => { const pop = () => onHistory.current(); window.addEventListener('popstate', pop); return () => window.removeEventListener('popstate', pop) }, [])
  useEffect(() => { if (!selected && focusNewBrief.current) { focusNewBrief.current = false; newBriefButton.current?.focus() } }, [selected])
  // Opening a brief moves focus to its title; going back returns it to that brief's row, so keyboard and
  // screen-reader users keep their place instead of landing at the top of the document.
  const lastOpened = useRef<string | null>(null), shownId = selected?.id ?? null
  useEffect(() => {
    if (shownId) { lastOpened.current = shownId; document.querySelector<HTMLElement>('.production-detail .production-form > h2')?.focus(); return }
    const id = lastOpened.current; lastOpened.current = null
    if (id && !focusNewBrief.current) document.querySelector<HTMLElement>(`[data-brief-row="${id}"]`)?.focus()
  }, [shownId])
  // Reopen an untouched blank draft instead of piling up another "Untitled brief".
  const newBrief = () => leaveThen(() => { const blank = briefs.find(b => b.ownerId === access?.userId && b.status === 'draft' && !b.submission && blankBrief(b.data)); if (blank) void load(blank.id); else void run(client => client.create(emptyBrief(), requestId('create')), 'Brief created.') })
  return <main className={calendarPage ? 'production-page ws-calendar-page' : 'production-page'}>
    {pendingLeave && <ConfirmDialog title="Discard unsaved changes?" subject={settingsDirty ? 'Access & notifications' : form.projectName || 'Untitled brief'} description={settingsDirty ? 'Your changes to Production Lead and Executive Leadership Team access haven’t been saved.' : uploads.length ? 'An attachment is still uploading and will be cancelled.' : reviewDraft && !dirty ? 'Your comment or decision reason hasn’t been sent.' : 'Your edits to this brief haven’t been saved. Save the draft first to keep them.'} confirmLabel="Discard changes" cancelLabel="Keep editing" onCancel={() => setPendingLeave(null)} onConfirm={discardAndLeave} />}
    {pendingRemoval && <ConfirmDialog title="Remove this attachment?" subject={pendingRemoval.name} returnFocus={() => document.querySelector<HTMLElement>('#brief-attachments h3')} description="It will be removed from the current brief. Submitted revisions keep their attachment history." confirmLabel="Remove attachment" onCancel={() => setPendingRemoval(null)} onConfirm={() => { const { briefId, id } = pendingRemoval; setPendingRemoval(null); void run(async client => { await client.discard(briefId,id); return client.get(briefId) }, 'Attachment removed.') }} />}
    {pendingDelete && <ConfirmDialog title="Delete this brief?" subject={pendingDelete.data.projectName || 'Untitled brief'} description="This brief will be removed from your workspace. This action can’t be undone." confirmLabel="Delete brief" busyLabel="Deleting brief…" busy={busy} onCancel={() => setPendingDelete(null)} onConfirm={() => void confirmDelete()} />}
    <PageHeader title={calendarPage ? 'Production calendar' : 'Briefs & production'} context={calendarPage ? 'Production schedule' : 'Production workspace'} description={calendarPage ? 'Shoots, pre-production, reviews and delivery deadlines. Select an event to open its production brief.' : 'Plan the work, review the brief, and confirm the shoot.'} actions={<>{preview && <div className="production-context">
      <label>Preview as<Select value={person} disabled={busy} onChange={e => { const value = e.target.value; leaveThen(() => setPerson(value)) }}>{previewPeople.map(p => <option value={p.id} key={p.id}>{p.displayName}</option>)}</Select></label>
    </div>}{calendarPage&&<ButtonLink href="/production/">View briefs</ButtonLink>}{!selected&&(tab==='briefs'||calendarPage)&&<button ref={newBriefButton} className="production-primary" disabled={busy||!api||!access} onClick={newBrief}>New brief</button>}</>}/>

    {preview && <p className="production-info">Local preview. Changes stay in this browser; attachments and email delivery require sign-in.</p>}
    {!preview && session.getAccessToken && <EmailVerification getAccessToken={session.getAccessToken} />}
    {configurationError && <p role="alert" className="production-error">{configurationError}</p>}
    {!calendarPage && <WorkspaceTabs label="Production views" active={tab} disabled={busy} items={(['briefs','clients', ...(access?.isExecutive || access?.canReview || access?.canAdminister ? ['decisions'] : []), ...(access?.canAdminister ? ['settings'] : [])]).map(value=>({value,label:({ clients:'Client accounts',briefs:'Briefs',decisions:'Decisions & delivery',settings:'Access & notifications' } as Record<string,string>)[value]}))} onChange={value=>selectView(value as typeof tab)}/>}
    <div className="production-feedback">{error && <p role="alert" className="production-error">{error} <button disabled={busy} onClick={reload}>Reload</button></p>}</div>
    <div {...(calendarPage ? {} : tabPanelProps('Production views', tab))}>
    {loading ? <Skeleton label="Loading production workspace…" variant="row" count={5} /> : !api ? null : !access ? (
      <div className="production-empty">
        <h2>Production workspace unavailable</h2>
        <p>The production workspace could not be loaded. Check your connection or try again.</p>
        <button className="production-primary" disabled={busy} onClick={() => void run(async () => { await refresh() }, null)}>Retry loading workspace</button>
      </div>
    ) : tab === 'clients' ? <><ClientAccounts key={organizationId+person} clients={clients} api={api} preview={preview} canManage={access.canReview&&!preview} canDelete={c=>!preview&&clientDeletable(c,access.userId,access.canAdminister)} onRefresh={refresh}/>{!access.canAdminister&&!preview&&clients.some(c=>c.deletedAt&&clientDeletable(c,access.userId,false))&&<DeletedClientAccounts key={'deleted'+organizationId+person} clients={clients} api={api} canRestore={c=>clientDeletable(c,access.userId,false)} onRefresh={refresh}/>}</> : tab === 'settings' ? <><ProductionSettingsForm key={organizationId + person} api={api} loadMembers={loadMembers} onSaved={refresh} onDirtyChange={setSettingsDirty} />{!preview&&<DeletedClientAccounts key={'deleted'+organizationId+person} clients={clients} api={api} canRestore={()=>true} onRefresh={refresh}/>}</> : tab === 'decisions' ? <DecisionFeed api={api} briefs={briefs} deliveries={deliveries} deliveriesFailed={failed.deliveries} access={access} preview={preview} onOpen={id => { setTab('briefs'); void open(id) }} onRefresh={refresh} /> : <>
      {!selected && (tab === 'calendar' ? <ProductionCalendar key={organizationId+person} viewKey={organizationId+person} briefs={byClient} onOpen={id => void open(id)} filter={<SearchableSelect className="production-client-filter" label="Client account" allLabel="All client accounts" placeholder="Search clients" value={clientFilter} onChange={setClientFilter} options={clientOptions} />} /> : <>
        <div className="production-toolbar"><Field className="production-search" label="Search briefs"><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Project, client, or author" /></Field>
          {/* On phones the three filters fold behind one Filters control so briefs show above the fold; wider screens always show them. */}
          <div className="production-filters" data-open={filtersOpen || undefined}><button type="button" className="production-filters-toggle" aria-expanded={filtersOpen} aria-controls="production-filters-body" onClick={() => setFiltersOpen(o => !o)}>Filters{activeFilters ? ` · ${activeFilters} on` : ''}</button><div className="production-filters-body" id="production-filters-body"><SearchableSelect className="production-client-filter" label="Client account" allLabel="All client accounts" placeholder="Search clients" value={clientFilter} onChange={setClientFilter} options={clientOptions} /><SearchableSelect className="production-client-filter" label="Requested by" allLabel="All people" placeholder="Search people" value={authorFilter} onChange={setAuthorFilter} options={authors} /><label>Status<Select value={filter} onChange={e => setFilter(e.target.value)}><option value="all">All statuses</option>{Object.entries(statusLabels).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</Select></label></div></div></div>
        <div className="production-filter-summary" aria-live="polite"><span>{filtered.length} {filtered.length===1?'brief':'briefs'}{query||filter!=='all'||clientFilter||authorFilter?' · Filters applied':''}</span>{(query||filter!=='all'||clientFilter||authorFilter)&&<button onClick={()=>{setQuery('');setFilter('all');setClientFilter('');setAuthorFilter('')}}>Clear filters</button>}</div>
        <TableRegion className={`production-table-wrap${filtered.length > 20 ? ' is-tall' : ''}`} label="Production briefs"><table className="production-table"><thead><tr><th scope="col">Project / client</th><th scope="col">Status</th><th scope="col">Requested by</th><th scope="col">Shoot</th><th scope="col">Delivery</th><th scope="col" aria-sort="descending">Updated <HiOutlineArrowDown aria-hidden="true" className="production-button-icon" /></th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead><tbody className="ws-stagger">{briefPage.shown.map(b => <tr key={b.id}><td><button className="production-row-title" data-brief-row={b.id} disabled={busy} onClick={() => void open(b.id)}>{b.data.projectName || 'Untitled brief'}</button><span>{b.data.client || 'Client not added'}</span></td><td><span className={`production-status status-${b.status}`}>{statusLabels[b.status]}</span></td><td>{b.ownerName}</td><td>{b.shootStartsAt ? calendarDate(b.shootStartsAt) : proposedWindow(b.data) ? `${calendarDate(proposedWindow(b.data)!.start)} · tentative` : b.data.fields.shootEstimate || 'Not proposed'}</td><td>{b.data.deliveryDate ? calendarDate(b.data.deliveryDate) : 'Not set'}</td><td>{dateTimeLabel(b.updatedAt)}</td><td><div className="production-row-actions">{deletable(b) && <button className="production-row-delete" disabled={busy} aria-label={`Delete ${b.data.projectName || 'untitled brief'}`} onClick={() => remove(b)}>Delete</button>}</div></td></tr>)}</tbody></table>{failed.briefs && !briefs.length ? <div className="production-empty"><LoadError what="Briefs" message={failed.briefs} onRetry={reload} retrying={busy} /></div> : !filtered.length && <div className="production-empty"><h2>{briefs.length ? 'No matching briefs' : 'Start with a brief'}</h2><p>{briefs.length ? 'No brief matches these filters.' : 'Create a brief to share the scope, dates and deliverables with the Production Lead.'}</p>{briefs.length ? <Button onClick={() => { setQuery(''); setFilter('all'); setClientFilter(''); setAuthorFilter('') }}>Clear filters</Button> : <Button variant="primary" disabled={busy || !api || !access} onClick={newBrief}>New brief</Button>}</div>}</TableRegion>
        <ShowMore remaining={briefPage.remaining} next={briefPage.next} onMore={briefPage.more} noun="briefs" />
        {failed.briefs && briefs.length > 0 && <Notice kind="warning" action={<Button disabled={busy} onClick={reload}>Retry</Button>}>Showing the briefs from your last visit. {failed.briefs}</Notice>}
      </>)}
      {selected && <div className="production-detail ws-enter"><div className="production-detail-header"><button disabled={busy} onClick={() => leaveThen(close)}><HiOutlineArrowLeft aria-hidden="true" className="production-button-icon" />Back to {tab === 'calendar' ? 'calendar' : 'briefs'}</button><span className={`production-status status-${selected.status}`}>{statusLabels[selected.status]}</span><span>{selected.submission ? `Submitted ${selected.submission === 1 ? 'once' : `${selected.submission} times`}` : 'Not submitted yet'}</span><button disabled={busy} onClick={() => window.print()}>Print or save as PDF</button>{deletable(selected) && <button className="production-danger" disabled={busy} onClick={() => remove(selected)}>{selected.status === 'draft' ? 'Delete draft' : 'Delete brief'}</button>}</div>
        {/* The review panel comes first in reading and Tab order; on wide screens the grid places it in the right column. */}
        <div className={inspector ? 'production-detail-grid' : 'production-detail-grid is-single'}>{inspector && <DetailPanel className="production-inspector" label="Review and activity">
          <ReviewPanel brief={selected} access={access} busy={busy} dirty={dirty} onAction={action} onDraftChange={setReviewDraft} />
          <section className="production-history"><h3>Activity & revisions</h3>{[...selected.events].reverse().map(e => { const sending = e.id.startsWith('pending:'); return <article key={e.id} className={sending ? 'is-sending' : undefined} aria-busy={sending || undefined}><div><strong>{statusLabel(e.kind)}</strong><small>{sending ? 'Sending…' : dateTimeLabel(e.createdAt)}</small></div><p>{e.actorName}{e.section ? ` · ${e.section}` : ''}</p>{e.comment && <blockquote>{e.comment}</blockquote>}{e.snapshot && <button onClick={() => setSnapshot(e)}>View revision {e.version}</button>}</article> })}</section>
        </DetailPanel>}<div className="production-detail-main">
          {editable ? <form className="production-form" onSubmit={e => { e.preventDefault(); void save() }}>
            <h2 tabIndex={-1}>{selected.data.projectName || 'New production brief'}</h2><p className="production-muted">Created by {selected.ownerName} · {dateLabel(selected.createdAt)}</p>
            {restorable && <Notice kind="warning" action={<><Button onClick={() => { setForm(structuredClone(restorable.data)); setDirty(true); setRestorable(null) }}>Restore edits</Button><Button variant="quiet" onClick={() => { clearDraft(selected.id); setRestorable(null) }}>Discard them</Button></>}>You have unsaved edits to this brief from {dateTimeLabel(restorable.savedAt)}.</Notice>}
            <BriefSteps key={selected.id} {...fieldHandlers} step={step} onStep={(next: string) => { setStep(next); stepUrl(next) }} saveBlocked={saveBlocked} saving={saving} disabled={busy} dirty={dirty} attachments={attachments} canSubmit={selected.ownerId === access.userId} submitBlocked={uploads.length > 0 || selected.attachments.some(a => a.status === 'pending')} reviewNotes={access.canAdminister && !access.notificationsConfigured && <p className="production-warning">ELT decisions appear in this workspace. An administrator must assign ELT members, and the system’s email sender must be verified for automatic delivery.</p>} onSubmit={() => void action({ action: 'submit' })} saveStatus={<SaveStatus role="status" pulse={dirty ? 0 : savedPulse} onSettled={() => setSavedPulse(0)}>{dirty ? 'Unsaved changes' : 'All changes saved'}</SaveStatus>} />
          </form> : <>
          <nav className="production-section-nav" aria-label="Brief sections"><a href="#brief-request">Request details</a>{visibleSections(form).map(section=><a key={section.title} href={`#${sectionId(section.title)}`}>{section.title}</a>)}{crewVisible && <a href="#brief-crew">Crew</a>}<a href="#brief-attachments">Attachments</a></nav>
          <form className="production-form">
            <h2 tabIndex={-1}>{selected.data.projectName || 'New production brief'}</h2><p className="production-muted">Created by {selected.ownerName} · {dateLabel(selected.createdAt)}</p>
            <fieldset id="brief-request" disabled><legend>Request details</legend><RequestFields {...fieldHandlers} /></fieldset>
            {visibleSections(form).map(s => <fieldset id={sectionId(s.title)} key={s.title} disabled><legend>{s.title}</legend><SectionFields section={s} {...fieldHandlers} /></fieldset>)}
          </form></>}
          {crewVisible && <div id="brief-crew"><ProductionCrew key={`${selected.id}:${selected.version}`} brief={selected} canAssign={access.canReview&&!preview} disabled={busy||dirty} loadMembers={loadMembers} onAssign={async assignments=>{await run(client=>client.assign(selected.id,{assignments,version:selected.version,requestId:requestId(JSON.stringify({crew:selected.id,version:selected.version,assignments}))}),'Crew assignments saved.')}}/></div>}<article className="production-print"><h2>{selected.data.projectName || 'Production brief'}</h2><p>{selected.data.client} · {statusLabels[selected.status]} · Revision {selected.version}</p><p>Requested by {selected.ownerName} · Managers: {selected.data.managers} · Production supervisor: {selected.data.supervisor || 'Not assigned'}</p><p>Delivery: {selected.data.deliveryDate ? calendarDate(selected.data.deliveryDate) : 'Not set'} · Production: {selected.data.productionTypes.join(', ')}</p>{selected.shootStartsAt && <p>Confirmed shoot: {calendarDate(selected.shootStartsAt)} – {calendarDate(new Date(Date.parse(selected.shootEndsAt!) - 1).toISOString())}</p>}{visibleSections(selected.data).map(s => <section key={s.title}><h3>{s.title}</h3><dl>{s.fields.filter(f=>selected.data.fields[f.key]).map(f=><div key={f.key}><dt>{f.label}</dt><dd>{selected.data.fields[f.key]}</dd></div>)}</dl></section>)}</article>
          {!editable && attachments}
        </div></div>
        {snapshot && <section className="production-snapshot" aria-label="Submission snapshot"><div><h3>Recorded revision {snapshot.version}</h3><button onClick={() => setSnapshot(null)}>Close snapshot</button></div><p>This preserves the brief at this point in its review history.</p><dl>{snapshotFields.filter(([k]) => snapshot.snapshot![k]).map(([k,label]) => <div key={k}><dt>{label}</dt><dd>{k === 'deliveryDate' ? calendarDate(String(snapshot.snapshot![k])) : String(snapshot.snapshot![k])}</dd></div>)}<div><dt>Production types</dt><dd>{snapshot.snapshot!.productionTypes.join(', ')}</dd></div>{briefSections.flatMap(s => s.fields).filter(f => snapshot.snapshot!.fields[f.key]).map(f => <div key={f.key}><dt>{f.label}</dt><dd>{snapshot.snapshot!.fields[f.key]}</dd></div>)}</dl>{snapshot.attachments?.map(a => <button key={a.id} disabled={busy} onClick={() => void run(async client => { const file = await client.download(selected.id,a.id); const link = document.createElement('a'); link.href = file.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.click() }, null)}>Download {a.name}</button>)}</section>}
      </div>}
    </>}
    </div>
  </main>
}
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10)
function ReviewPanel({ brief, access, busy, dirty, onAction, onDraftChange }: { brief: ProductionBrief; access: ProductionAccess; busy: boolean; dirty: boolean; onAction: (command: Omit<BriefCommand,'version'|'requestId'>) => Promise<boolean>; onDraftChange: (hasDraft: boolean) => void }) {
  const [comment,setComment] = useState(''), [section,setSection] = useState(''), [start,setStart] = useState(''), [end,setEnd] = useState('')
  useEffect(() => { setComment(''); setSection(''); setStart(''); setEnd('') }, [brief.id,brief.version])
  // A typed comment or decision reason counts as unsaved work, so leaving asks first.
  useEffect(() => { onDraftChange(Boolean(comment.trim())) }, [comment, onDraftChange])
  useEffect(() => () => onDraftChange(false), [onDraftChange])
  const own = brief.ownerId === access.userId
  const [pendingAction,setPendingAction] = useState<'deny' | 'withdraw' | 'approve' | null>(null)
  // The server accepts both dates or neither, end on or after start, at most 31 days apart.
  const dateIssue = !start !== !end ? 'Enter both a start and an end date, or leave both empty to keep the proposed dates.' : start && end && end < start ? 'The end date must be on or after the start date.' : start && end && end > addDays(start, 30) ? 'A confirmed shoot can last up to 31 days.' : ''
  const proposed = proposedWindow(brief.data)
  const confirmedWindow = start && end ? `${calendarDate(start)} – ${calendarDate(end)}` : proposed ? `${calendarDate(proposed.start)} – ${calendarDate(proposed.end)}` : 'the proposed dates'
  // A comment clears the box straight away; the text comes back if it fails to send.
  const postComment = async () => { const text = comment; setComment(''); if (!await onAction({ action: 'comment', comment: text, section })) setComment(c => c || text) }
  const send = (action: BriefCommand['action']) => action === 'comment' ? postComment() : onAction({ action, comment, section, ...(['approve','schedule'].includes(action) && (start || end) ? { shootStartsAt: start ? `${start}T00:00:00.000Z` : '', shootEndsAt: end ? new Date(Date.parse(end) + 86400_000).toISOString() : '' } : {}) })
  return <section className="production-review">{pendingAction && <ConfirmDialog {...(pendingAction === 'deny' ? { title: 'Deny this brief?', description: 'Your reason is recorded with the decision, and the author and Executive Leadership Team are emailed.', confirmLabel: 'Deny brief', cancelLabel: 'Keep reviewing' } : pendingAction === 'approve' ? { tone: 'default' as const, title: 'Approve and confirm the shoot?', description: `Confirmed shoot: ${confirmedWindow}. The author and Executive Leadership Team are emailed.`, confirmLabel: 'Approve & confirm dates', cancelLabel: 'Keep reviewing' } : { title: 'Withdraw this brief?', description: 'Any confirmed shoot is removed from the calendar. You can reopen it as a draft later.', confirmLabel: 'Withdraw brief', cancelLabel: 'Keep brief' })} subject={brief.data.projectName || 'Untitled brief'} onCancel={() => setPendingAction(null)} onConfirm={() => { const next = pendingAction; setPendingAction(null); void send(next) }} />}<h3>Review & scheduling</h3><p>{brief.shootStartsAt ? `Confirmed shoot: ${calendarDate(brief.shootStartsAt)} – ${calendarDate(new Date(Date.parse(brief.shootEndsAt!) - 1).toISOString())}` : 'Shoot dates become confirmed when Production approves the brief.'}</p>
    {access.canAdminister && !access.notificationsConfigured && <p className="production-warning">ELT decisions appear in this workspace. An administrator must assign ELT members, and the system’s email sender must be verified for automatic delivery.</p>}
    {(own || access.canReview) && !['denied','withdrawn'].includes(brief.status) && <><label>Comment / decision reason<textarea rows={4} maxLength={6000} value={comment} disabled={busy} aria-describedby="review-reason-hint" onChange={e => setComment(cleanText(e.target.value))} /></label>{access.canReview && ['submitted','approved'].includes(brief.status) && <p id="review-reason-hint" className="production-hint">Required to deny a brief or request changes.</p>}<label>Brief section<Select value={section} disabled={busy} onChange={e => setSection(e.target.value)}><option value="">Whole brief</option>{visibleSections(brief.data).map(s => <option key={s.title}>{s.title}</option>)}</Select></label><button disabled={busy || dirty || !comment.trim()} aria-describedby={dirty ? 'review-dirty-hint' : undefined} onClick={() => send('comment')}>Add comment</button>{dirty && <p id="review-dirty-hint" className="production-hint">Save the draft before commenting.</p>}</>}
    {access.canReview && ['submitted','approved'].includes(brief.status) && <><div className="production-review-dates"><p>{proposed ? `Proposed: ${calendarDate(proposed.start)} – ${calendarDate(proposed.end)}. Enter dates below to confirm a different window.` : 'No concrete shoot dates were proposed. Enter the confirmed start and end to approve.'}</p><label>Confirmed shoot starts<input type="date" disabled={busy} value={start} max={end || undefined} aria-invalid={Boolean(dateIssue) || undefined} aria-describedby={dateIssue ? 'shoot-date-error' : undefined} onChange={e => setStart(e.target.value)} /></label><label>Confirmed shoot ends<input type="date" disabled={busy} value={end} min={start || undefined} max={start ? addDays(start, 30) : undefined} aria-invalid={Boolean(dateIssue) || undefined} aria-describedby={dateIssue ? 'shoot-date-error' : undefined} onChange={e => setEnd(e.target.value)} /></label>{dateIssue && <span id="shoot-date-error" className="production-field-error">{dateIssue}</span>}</div><div className="production-review-actions">
      {brief.status === 'submitted' && <><button className="production-primary" disabled={busy || dirty || Boolean(dateIssue) || (!proposed && !start)} onClick={() => setPendingAction('approve')}>Approve & confirm dates</button><button className="production-danger" disabled={busy || dirty || !comment.trim()} aria-describedby="review-reason-hint" onClick={() => setPendingAction('deny')}>Deny brief</button></>}
      <button disabled={busy || dirty || !comment.trim()} aria-describedby="review-reason-hint" onClick={() => send('request_changes')}>Request changes</button>{brief.status === 'approved' && <button disabled={busy || dirty || !start || !end || Boolean(dateIssue)} onClick={() => send('schedule')}>Update confirmed dates</button>}
    </div></>}
    {(own || access.canReview) && ['submitted','approved','changes_requested'].includes(brief.status) && <button disabled={busy || dirty} className="production-danger" onClick={() => setPendingAction('withdraw')}>Withdraw brief</button>}
    {own && ['denied','withdrawn'].includes(brief.status) && <button disabled={busy} onClick={() => send('reopen')}>Reopen as draft</button>}
  </section>
}
/** Save-bar status text that pulses once after each successful save. The live region stays put; only its label swaps. */
function SaveStatus({ pulse, onSettled, role, children }: { pulse: number; onSettled: () => void; role?: 'status'; children: string }) {
  // SwapText is keyed by the text alone: settling the pulse keeps the node, so the label never swaps in twice.
  return <span role={role}><SwapText className={pulse ? 'production-saved-pulse' : ''} onAnimationEnd={event => { if (event.animationName === 'production-saved-pulse') onSettled() }}>{children}</SwapText></span>
}
function ProductionSettingsForm({ api, loadMembers, onSaved, onDirtyChange }: { api: ProductionClient; loadMembers: () => Promise<ApiMember[]>; onSaved: () => Promise<void>; onDirtyChange: (dirty: boolean) => void }) {
  const [settings,setSettings] = useState<ProductionSettings | null>(null), [saved,setSaved] = useState<ProductionSettings | null>(null), [members,setMembers] = useState<ApiMember[]>([]), [busy,setBusy] = useState(false), [error,setError] = useState('')
  const [loadError,setLoadError] = useState(''), [attempt,setAttempt] = useState(0), [loading,setLoading] = useState(true)
  useEffect(() => { let active = true; setLoadError(''); setLoading(true); Promise.all([api.settings(),loadMembers()]).then(([s,m]) => { if (active) { setSettings(s); setSaved(s); setMembers(m) } }).catch(e => { if (active) setLoadError(errorText(e)) }).finally(() => { if (active) setLoading(false) }); return () => { active = false } }, [api,loadMembers,attempt])
  const leadByRole = (m: ApiMember) => ['owner','admin'].includes(m.role)
  const same = (a: string[], b: string[]) => a.length === b.length && a.every(id => b.includes(id))
  const dirty = !!settings && !!saved && (!same(settings.reviewerIds, saved.reviewerIds) || !same(settings.executiveIds, saved.executiveIds))
  // Unsaved role changes hold the page like an unsaved brief: switching tabs or leaving asks first.
  useEffect(() => { onDirtyChange(dirty) }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])
  const leads = settings ? members.filter(m => leadByRole(m) || settings.reviewerIds.includes(m.id)).length : 0, executives = settings ? members.filter(m => settings.executiveIds.includes(m.id)).length : 0
  const [savedPulse, setSavedPulse] = useState(0)
  const toast = useToast()
  const roleLabel = (m: ApiMember) => m.role === 'owner' ? 'Owner' : m.role === 'admin' ? 'Admin' : null
  return <section className="production-settings production-access" aria-labelledby="production-access-title">
    <div className="production-section-head"><div><h2 id="production-access-title">Access & notifications</h2><p>Organization administrators decide who leads production and who hears about decisions.</p></div></div>
    {error && <p role="alert" className="production-error">{error}</p>}
    {loadError && !settings ? <LoadError what="Access settings" message={loadError} onRetry={() => setAttempt(n => n + 1)} retrying={loading} /> : !settings ? <Skeleton label="Loading settings…" variant="row" count={4} /> : <form className="ws-enter" onSubmit={e => { e.preventDefault(); setBusy(true); setError(''); api.saveSettings({ ...settings, approvalConfirmsDates: true }).then(s => { setSettings(s); setSaved(s); setSavedPulse(n => n + 1); toast.success('Production access and notification settings saved.', { id: 'production-settings' }); onSaved().catch(() => toast.error('Settings saved, but the workspace could not reload. Refresh the page to see the change.', { id: 'production-settings-reload' })) }).catch(e => setError(errorText(e))).finally(() => setBusy(false)) }}>
      <dl className="production-roles" aria-label="What each role can do">
        <div><dt>Production Lead</dt><dd>Reviews, approves, confirms dates, requests changes and denies briefs; assigns shoot crews and sees organization booking names and equipment. Owners and administrators always have it.</dd></div>
        <div><dt>Executive Leadership Team</dt><dd>Reads submitted briefs and decisions, and receives decision emails.</dd></div>
        <div><dt>Members</dt><dd>See shared productions and reservations.</dd></div>
      </dl>
      <p className="production-footnote">Production Lead does not grant organization administration or permission to change other members’ equipment bookings.</p>
      <fieldset disabled={busy} className="production-team">
        <legend>Team access</legend>{members.length > 0 && <p className="production-count">{leads} Production {leads === 1 ? 'Lead' : 'Leads'} · {executives} on Executive Leadership</p>}
        {members.length ? <div className="production-access-table"><table className="production-table"><thead><tr><th scope="col">Active member</th><th scope="col">Production Lead</th><th scope="col">Executive Leadership Team</th></tr></thead><tbody>{members.map(m => { const name = m.displayName || m.email || m.id, role = roleLabel(m); return <tr key={m.id}>
          <th scope="row"><span className="production-member"><span className="production-member-name">{name}{role && <StatusLabel tone="accent">{role}</StatusLabel>}</span>{m.email && m.email !== name && <span className="production-member-email">{m.email}</span>}</span></th>
          {(['reviewerIds','executiveIds'] as const).map(key => { const locked = key === 'reviewerIds' && leadByRole(m); return <td key={key}><label className="production-check"><input aria-label={`${key === 'reviewerIds' ? 'Production Lead' : 'Executive Leadership Team'}: ${name}`} type="checkbox" disabled={locked} checked={settings[key].includes(m.id) || locked} onChange={e => { setSettings(s => s ? { ...s, [key]: e.target.checked ? [...s[key],m.id] : s[key].filter(id => id !== m.id) } : s) }} />{locked && <span className="production-check-note">Included with {role}</span>}</label></td> })}
        </tr> })}</tbody></table></div> : <p className="production-clients-empty"><span>No active members are available.</span></p>}
      </fieldset>
      <fieldset className="production-emails">
        <legend>Decision emails</legend>
        <p>Each decision notifies the brief’s author and active Executive Leadership Team members at the verified email addresses on their sign-in accounts. No separate mailing list is needed. Sending starts after the system’s sender address is verified.</p>
        <p>Approval confirms the proposed shoot dates. A month-only estimate needs concrete dates before approval. Equipment bookings are managed separately.</p>
      </fieldset>
      <div className={`production-savebar production-settings-savebar${dirty ? ' is-dirty' : ''}`}><SaveStatus role="status" pulse={dirty ? 0 : savedPulse} onSettled={() => setSavedPulse(0)}>{dirty ? 'Unsaved changes' : 'All changes saved'}</SaveStatus><button type="submit" className="production-primary" disabled={busy || !dirty}><SwapText>{busy ? 'Saving…' : 'Save settings'}</SwapText></button></div>
    </form>}
  </section>
}
/** Briefs that can carry a decision (submitted at least once, and not still on their first review), newest first. */
const decisionCap = 50
function DecisionFeed({ api, briefs, deliveries, deliveriesFailed, access, preview, onOpen, onRefresh }: { api: ProductionClient; briefs: ProductionBrief[]; deliveries: Delivery[]; deliveriesFailed: boolean; access: ProductionAccess; preview: boolean; onOpen: (id: string) => void; onRefresh: () => Promise<void> }) {
  const [events,setEvents] = useState<{ brief: ProductionBrief; event: BriefEvent }[]>([]), [failures,setFailures] = useState(0), [busy,setBusy] = useState(false), [loading,setLoading] = useState(true), [attempt,setAttempt] = useState(0)
  const decided = useMemo(() => briefs.filter(b => b.submission > 0 && !(b.status === 'submitted' && b.submission === 1)).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)), [briefs])
  const shown = decided.slice(0, decisionCap)
  // Retried deliveries read as queued until the outbox reloads; a rejected retry shows its real status again.
  const [retried,setRetried] = useState<Set<string>>(() => new Set())
  const [pendingRetry,setPendingRetry] = useState<Delivery | null>(null)
  const toast = useToast()
  useEffect(() => { setRetried(new Set()) }, [deliveries])
  const retry = (id: string) => { setBusy(true); setRetried(v => new Set(v).add(id)); api.retry(id).then(() => { toast.success('Delivery queued to send again.', { id: 'production-delivery' }); return onRefresh() }).catch(e => { setRetried(v => { const next = new Set(v); next.delete(id); return next }); toast.error(errorText(e), { id: 'production-delivery' }) }).finally(() => setBusy(false)) }
  // One brief that fails to load no longer empties the feed: the rest show, with a count of what is missing.
  useEffect(() => { let active = true; setLoading(true); Promise.allSettled(shown.map(b => api.get(b.id))).then(results => { if (!active) return; const loaded = results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []); setFailures(results.length - loaded.length); setEvents(loaded.flatMap(brief => brief.events.filter(e => ['approved','denied','changes_requested','withdrawn','scheduled'].includes(e.kind)).map(event => ({ brief,event }))).sort((a,b) => b.event.createdAt.localeCompare(a.event.createdAt))) }).finally(() => { if (active) setLoading(false) }); return () => { active = false } }, [api,shown,attempt])
  return <section className="production-decisions">{pendingRetry && <ConfirmDialog tone="default" title="Retry this delivery?" description={pendingRetry.status === 'uncertain' ? 'This delivery may already have reached its recipient, so retrying could send a duplicate email.' : 'The decision email will be queued to send again.'} confirmLabel="Retry delivery" onCancel={() => setPendingRetry(null)} onConfirm={() => { const id = pendingRetry.id; setPendingRetry(null); retry(id) }} />}<h2>Executive Leadership Team decisions</h2><p>Review outcomes, reasons, and confirmed dates. {preview ? 'Preview sends no email.' : 'Email delivery is tracked separately from the saved decision.'}</p>{failures > 0 && <Notice kind="error" action={<Button disabled={loading} onClick={() => setAttempt(n => n + 1)}>{loading ? 'Retrying…' : 'Retry'}</Button>}>{failures === shown.length ? 'Decisions couldn’t load.' : `${failures} of ${shown.length} briefs couldn’t load, so their decisions are missing below.`} Check your connection and try again.</Notice>}{decided.length > decisionCap && <p className="production-muted">Showing decisions from the {decisionCap} most recently updated briefs.</p>}{loading && !events.length && <Skeleton label="Loading decisions…" variant="row" count={3} />}{!loading && !events.length && !failures && <p className="production-empty">No decisions yet. Submitted briefs appear here after a Production Lead reviews them.</p>}{events.map(({brief,event}) => { const jobs = deliveries.filter(d => d.eventId === event.id).map(d => retried.has(d.id) ? { ...d, status: 'pending' as const } : d); return <article className="production-decision ws-enter" key={event.id}><div><button className="production-row-title" onClick={() => onOpen(brief.id)}>{event.snapshot?.projectName || brief.data.projectName}</button><span className={`production-status status-${event.kind === 'scheduled' ? 'approved' : event.kind}`}>{statusLabel(event.kind)}</span></div>{event.shootStartsAt && <p>Confirmed shoot: {calendarDate(event.shootStartsAt)} – {calendarDate(new Date(Date.parse(event.shootEndsAt!) - 1).toISOString())}</p>}<p>{event.actorName} · {dateTimeLabel(event.createdAt)} · Revision {event.version}</p>{event.comment && <blockquote>{event.comment}</blockquote>}<p>{deliveriesFailed && !jobs.length ? 'Email delivery status is unavailable right now.' : jobs.length ? jobs.map(d => `Email ${statusLabel(d.status).toLowerCase()} (${d.attempts} attempt${d.attempts === 1 ? '' : 's'})`).join(' · ') : 'No email delivery was queued for this decision.'}</p>{access.canAdminister && jobs.filter(d => ['failed','uncertain'].includes(d.status)).map(d => <button key={d.id} disabled={busy} onClick={() => setPendingRetry(d)}>Retry {d.status} delivery</button>)}</article> })}</section>
}
