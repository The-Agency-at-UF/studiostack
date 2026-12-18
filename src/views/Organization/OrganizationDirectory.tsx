'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { HiOutlineMagnifyingGlass, HiOutlinePlus, HiOutlineXMark } from 'react-icons/hi2'
import {canChangeMemberAccess} from '../../accounts/member-permissions'
import {createPreviewDatabaseApi} from '../../preview/database'
import { createDatabaseApiClient, DatabaseApiClientError } from '../../api/database'
import { authConfiguration } from '../../auth/cognito'
import { useAppSession } from '../../context/AppSessionContext'
import { DetailPanel, EmptyState, Notice, Select, Skeleton, StatusLabel, TableRegion, Button, Field, FieldError } from '../../components/workspace/WorkspaceUI'
import { notEmail } from '../../components/workspace/fieldCheck'
import { Pagination } from '../../components/workspace/Pagination'
import { usePagination } from '../../components/workspace/usePagination'
import { useToast } from '../../components/workspace/Toast'
import ConfirmDialog from '../../components/workspace/ConfirmDialog'
import type { AccountClient } from '../../api/accounts'
import type { ApiPage } from '../../types/database-api'
import { roleLabel } from '../../format'
import type { InvitationRole, OrganizationSettings } from '../../types/accounts'
import OrganizationHeader from './OrganizationHeader'
import OrganizationJoinCode from './OrganizationJoinCode'

type Role = OrganizationSettings['role']
type Status = 'active' | 'suspended'
// Members only ever receive id, name and role; email, status and version are filled in for owners and admins.
interface Person { id: string; name: string; named: boolean; role: Role; email?: string; version?: number; self?: boolean }

async function all<T>(read: (after?: string) => Promise<ApiPage<T>>) {
  const items: T[] = []
  let after: string | undefined
  do { const page = await read(after); items.push(...page.items); after = page.nextCursor ?? undefined } while (after)
  return items
}
const status = (error: unknown) => error instanceof DatabaseApiClientError ? error.status : 0
const loadMessage = (error: unknown) => status(error) === 401 ? 'Your session expired. Sign in again.'
  : status(error) === 403 ? 'Your account is not an active member of this organization.'
  : 'The organization directory is unavailable. Try again shortly.'
const actionMessage = (error: unknown) => ({ 400: 'Check the details and try again.', 401: 'Your session expired. Sign in again.', 403: 'Your account cannot make this change.', 409: 'Someone else changed this person. Refresh and try again.' } as Record<number, string>)[status(error)]
  ?? 'The service is unavailable. Your change has not been confirmed.'
const initials = (name: string) => name.split(/\s+/).filter(Boolean).map(part => part[0]).slice(0, 2).join('').toUpperCase() || '?'
const rank: Record<Role, number> = { owner: 0, admin: 1, client_services: 2, production: 3 }
const inviteRoles: InvitationRole[] = ['production', 'client_services', 'admin']
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

export default function OrganizationDirectory() {
  const session = useAppSession(), org = session.selectedOrganizationId ?? session.organizations?.[0]?.id ?? (session.mode==='preview'?'preview':undefined)
  const api = useMemo(() => session.mode==='preview'?createPreviewDatabaseApi(session.previewPersonId).accounts('preview'):org && session.getAccessToken ? createDatabaseApiClient({ baseUrl: authConfiguration().apiUrl, getAccessToken: session.getAccessToken }).accounts(org) : null, [org, session.getAccessToken,session.mode,session.previewPersonId])
  const [settings, setSettings] = useState<OrganizationSettings | null>(null)
  const [people, setPeople] = useState<Person[]>([])
  const [pendingInvitations, setPendingInvitations] = useState(0)
  const [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [busy, setBusy] = useState(false), toast = useToast()
  const [inviting, setInviting] = useState(false)
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState<'all' | 'admins' | 'production' | 'client_services'>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const generation = useRef(0)
  // A retried change keeps its request ID so the server can recognize the repeat.
  const mutation = useRef<{ key: string; id: string } | null>(null)

  const load = useCallback(async () => {
    if (!api) return
    const g = generation.current, s = await api.settings()
    if (['owner', 'admin'].includes(s.role)) {
      const [members, rows] = await Promise.all([all(api.members), all(api.invitations)])
      if (g !== generation.current) return
      // Removed people keep their history on the server but are no longer part of the organization.
      setPeople(members.filter(m => m.status === 'active').map(m => ({ id: m.id, name: m.displayName ?? m.email ?? 'Team member', named: Boolean(m.displayName), role: m.role, email: m.email ?? undefined, version: m.version, self: m.self })))
      setPendingInvitations(rows.filter(i => i.status === 'pending' && Date.parse(i.expiresAt) > Date.now()).length)
    } else {
      const directory = await all(api.directory)
      if (g !== generation.current) return
      setPeople(directory.map(m => ({ id: m.id, name: m.displayName, named: true, role: m.role })))
    }
    setSettings(s)
  }, [api])

  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const g = ++generation.current
    setSettings(null); setPeople([]); setPendingInvitations(0); setError(''); setBusy(false); setInviting(false)
    setSearch(''); setRoleFilter('all'); setSelectedId(null); setLoading(true)
    load().catch(e => { if (g === generation.current) setError(loadMessage(e)) }).finally(() => { if (g === generation.current) setLoading(false) })
    return () => { generation.current++ }
  }, [load, attempt])

  // `apply` shows the change in the roster before the server answers; a rejected change restores the previous roster.
  async function run(key: string, done: string, task: (client: AccountClient, requestId: string) => Promise<unknown>, apply?: (list: Person[]) => Person[]) {
    if (!api || busy) return false
    const g = generation.current, before = people
    let saved = false
    if (mutation.current?.key !== key) mutation.current = { key, id: crypto.randomUUID() }
    setBusy(true); toast.dismiss('people')
    if (apply) setPeople(apply)
    try {
      await task(api, mutation.current.id)
      saved = true
      if (g !== generation.current) return false
      mutation.current = null
      toast.success(done, { id: 'people' })
      // The change is saved; a failed reload only means the list may be out of date.
      try { await load() } catch { if (g === generation.current) toast.error('The change was saved, but the people list could not reload. Refresh to see the latest.', { id: 'people-reload' }) }
      return true
    } catch (e) {
      if (g === generation.current) { if (apply && !saved) setPeople(before); toast.error(actionMessage(e), { id: 'people' }) }
      return false
    }
    finally { if (g === generation.current) setBusy(false) }
  }
  const inviteIds = useRef(new Map<string, string>())
  async function invitePeople(emails: string[], role: InvitationRole) {
    if (!api || busy) return emails
    const g = generation.current
    const failed: string[] = []
    let reason = 'Check the remaining addresses and try again.'
    setBusy(true)
    toast.dismiss('people')
    try {
      for (const [index, email] of emails.entries()) {
        if (g !== generation.current) return
        const key = JSON.stringify([org, role, email])
        const requestId = inviteIds.current.get(key) ?? crypto.randomUUID()
        inviteIds.current.set(key, requestId)
        try {
          await api.invite({ email, role, requestId })
          inviteIds.current.delete(key)
        } catch (error) {
          failed.push(email)
          const denied = status(error) === 401 || status(error) === 403
          if (denied || emails.length === 1) reason = actionMessage(error)
          if (denied) {
            failed.push(...emails.slice(index + 1))
            break
          }
        }
      }
      if (g !== generation.current) return
      const sent = emails.length - failed.length
      if (failed.length) {
        toast.error(emails.length === 1 ? reason : `${sent} of ${emails.length} invitations confirmed. ${reason}`, { id: 'people' })
      } else {
        setInviting(false)
        toast.success(sent === 1 ? `Invitation sent to ${emails[0]}.` : `${sent} invitations sent.`, { id: 'people' })
      }
      if (sent) {
        try { await load() } catch {
          if (g === generation.current) toast.error('Refresh to see the latest pending invitations.', { id: 'people-reload' })
        }
      }
      return failed
    } finally {
      if (g === generation.current) setBusy(false)
    }
  }

  const change = (person: Person, role: Role, next: Status, done: string) => {
    void run(JSON.stringify({ member: person.id, version: person.version, role, status: next }), done,
      (client, requestId) => client.updateMember(person.id, { role, status: next, version: person.version!, requestId }),
      // Removing someone takes them off the roster at once; the server keeps their history.
      list => next === 'suspended' ? list.filter(p => p.id !== person.id) : list.map(p => p.id === person.id ? { ...p, role } : p))
  }

  const owner = settings?.role === 'owner'
  const manager = owner || settings?.role === 'admin'
  const me = session.email?.trim().toLowerCase()
  const sorted = [...people].sort((a, b) => rank[a.role] - rank[b.role] || a.name.localeCompare(b.name))
  const query = search.trim().toLowerCase()
  const visible = sorted.filter(p => `${p.name} ${p.email ?? ''}`.toLowerCase().includes(query)
    && (roleFilter === 'all' || (roleFilter === 'admins' ? p.role === 'owner' || p.role === 'admin' : p.role === roleFilter)))
  const { pageRows, pagination } = usePagination(visible, [org, query, roleFilter])
  const paginated = pagination.hasPrevious || pagination.hasNext
  // Owners manage everyone; admins manage everyone except owners. Nobody changes their own access here.
  // The server marks the caller's own row. An email can sit on an older duplicate account, so it is
  // only a fallback for an API that does not send the mark yet.
  const serverMarksSelf = people.some(person => person.self !== undefined)
  const isYou = (person: Person) => serverMarksSelf ? person.self === true : Boolean(me && person.email?.toLowerCase() === me)
  const manageable = (person: Person) => manager && !isYou(person) && (owner || person.role !== 'owner')
  const selected = people.find(person => person.id === selectedId && manageable(person))
  const closePanel = () => {
    const id = selectedId
    setSelectedId(null)
    if (id) requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-manage="${id}"]`)?.focus())
  }
  const filtered = query !== '' || roleFilter !== 'all'

  return <main className="org-directory workspace-surface">
    <OrganizationHeader settings={settings}
      action={manager && <Button variant="primary" className="org-directory-invite" disabled={busy} aria-expanded={inviting} aria-controls="org-invite" onClick={() => setInviting(open => !open)}><HiOutlinePlus aria-hidden="true" />Invite people</Button>} />
    {error && <Notice kind="error" action={!settings && !loading && <Button onClick={() => setAttempt(n => n + 1)}>Retry</Button>}>{error}</Notice>}
    {loading && <Skeleton label="Loading organization…" variant="row" count={4} />}
    {!org && !loading && <EmptyState title="Select an organization to continue." />}
    {settings && <>
      {manager && inviting && <InviteForm busy={busy} onCancel={() => setInviting(false)} onInvite={invitePeople} />}
      {manager && api && <OrganizationJoinCode key={org} api={api} name={settings.name} />}
      <div className="org-directory-layout">
      <section className="org-directory-card org-directory-people" aria-labelledby="org-people">
        <div className="org-directory-card-heading">
          <h2 id="org-people" tabIndex={-1}>People</h2>
        </div>
        <div className="org-directory-filters">
          <label className="org-directory-search"><HiOutlineMagnifyingGlass aria-hidden="true" /><input aria-label="Search people" placeholder={manager ? 'Search by name or email' : 'Search by name'} value={search} onChange={event => setSearch(event.target.value)} /></label>
          <Select aria-label="Filter by role" value={roleFilter} onChange={event => setRoleFilter(event.target.value as typeof roleFilter)}>
            <option value="all">All roles</option><option value="admins">Owners &amp; admins</option><option value="client_services">Client Services</option><option value="production">Production</option>
          </Select>
        </div>
        {visible.length ? <TableRegion label="People in this organization" className="org-directory-table">
          <table>
            <thead><tr><th scope="col">Person</th><th scope="col">Role</th>{manager && <th scope="col"><span className="ws-sr-only">Manage</span></th>}</tr></thead>
            <tbody>{pageRows.map(person => {
              const you = isYou(person), open = selected?.id === person.id
              return <tr key={person.id} className={open ? 'is-selected' : undefined}>
                <td><div className="org-directory-person">
                  <span className={`org-directory-avatar org-directory-avatar-${person.role}`} aria-hidden="true">{person.named ? initials(person.name) : '?'}</span>
                  <div>
                    <strong>{person.name}{you && <span className="org-directory-you"> (you)</span>}</strong>
                    {person.email && <small>{person.named ? person.email : 'No display name yet'}</small>}
                  </div>
                </div></td>
                <td><StatusLabel tone={person.role === 'owner' ? 'accent' : 'neutral'}>{roleLabel(person.role)}</StatusLabel></td>
                {manager && <td className="org-directory-manage-cell">{manageable(person) && <Button className="org-directory-manage" data-manage={person.id} aria-label={`Manage ${person.name}`} aria-expanded={open} aria-controls={open ? 'org-person-panel' : undefined} onClick={() => open ? closePanel() : setSelectedId(person.id)}>Manage</Button>}</td>}
              </tr>
            })}</tbody>
          </table>
        </TableRegion> : <EmptyState title={filtered ? 'No one matches these filters.' : 'No one has joined yet.'} />}
        <Pagination label="People" pagination={pagination} />
        {(manager || filtered || !paginated) && <div className="org-directory-footer">
          {manager ? (pendingInvitations
            ? <Link href="/organization/settings#invitations">{plural(pendingInvitations, 'pending invitation')}</Link>
            : <span>No pending invitations</span>) : <span />}
          {(!paginated || filtered) && <span>{paginated ? `${visible.length} of ${people.length} people match` : `Showing ${visible.length} of ${people.length}`}</span>}
        </div>}
      </section>
      {selected && <PersonPanel key={selected.id} person={selected} owner={owner} canRemove={canChangeMemberAccess(settings.role,selected.role)} busy={busy} organization={settings.name} change={change} onClose={closePanel} />}
      </div>
    </>}
  </main>
}

function InviteForm({ busy, onCancel, onInvite }: { busy: boolean; onCancel: () => void; onInvite: (emails: string[], role: InvitationRole) => Promise<string[] | undefined> }) {
  const [email, setEmail] = useState(''), [role, setRole] = useState<InvitationRole>('production')
  const field = useRef<HTMLTextAreaElement>(null)
  const [emailError, setEmailError] = useState('')
  const emails = [...new Set(email.toLowerCase().split(/[\s,;]+/).filter(Boolean))]
  useEffect(() => { field.current?.focus() }, [])
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const invalid = emails.find(value => value.length > 254 || notEmail({ value }))
    const problem = !emails.length ? 'Enter an email address.'
      : invalid && invalid.length > 254 ? 'Each email address must be 254 characters or fewer.'
      : invalid && emails.length > 1 ? `Check the email address “${invalid}”.`
      : invalid ? 'Enter a full email address, like name@school.edu.' : ''
    setEmailError(problem)
    if (problem) { field.current?.focus(); return }
    const failed = await onInvite(emails, role)
    if (failed?.length) setEmail(failed.join('\n'))
  }
  return <section id="org-invite" className="org-directory-card org-directory-invite-card" aria-labelledby="org-invite-title">
    <h2 id="org-invite-title">Invite people</h2>
    <form className="org-directory-invite-form" noValidate onSubmit={submit}>
      <Field label="Email">
        <textarea ref={field} rows={2} inputMode="email" autoCapitalize="none" spellCheck={false} required disabled={busy}
          placeholder="name@school.edu" value={email} aria-invalid={emailError ? true : undefined}
          aria-describedby={emailError ? 'org-invite-email-error' : 'org-invite-hint'}
          onChange={event => { setEmail(event.target.value); setEmailError('') }} />
      </Field>
      <Field label="Role"><Select disabled={busy} value={role} onChange={event => setRole(event.target.value as typeof role)}>{inviteRoles.map(value => <option key={value} value={value}>{roleLabel(value)}</option>)}</Select></Field>
      <div className="org-directory-invite-actions">
        <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Sending…' : emails.length > 1 ? `Send ${emails.length} invitations` : 'Send invitation'}</Button>
        <Button disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
      {emailError && <FieldError id="org-invite-email-error">{emailError}</FieldError>}
    </form>
    <p id="org-invite-hint" className="org-directory-hint">Separate addresses with commas or line breaks. Everyone gets the selected role.</p>
    <p className="org-directory-hint">Invitations expire after seven days. Track or revoke them in Settings → Invitations &amp; requests.</p>
  </section>
}

type Change = (person: Person, role: Role, status: Status, done: string) => void
const roleDetails: Record<Role, string> = {
  production: 'Reserves equipment and joins productions. Cannot create briefs.',
  client_services: 'Can also create briefs, including from selected pitches.',
  admin: 'Also manages people, equipment and settings.',
  owner: 'Full control, including other owners and the organization’s email domains.',
}
function PersonPanel({ person, owner, canRemove, busy, organization, change, onClose }: { person: Person; owner: boolean;canRemove:boolean; busy: boolean; organization: string; change: Change; onClose: () => void }) {
  // The draft belongs to the version it was made against, so a reload after saving shows the confirmed role.
  const [draft, setDraft] = useState<{ version?: number; role: Role } | null>(null)
  const [confirm, setConfirm] = useState<'remove' | 'owner' | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [person.id])
  const role = draft && draft.version === person.version ? draft.role : person.role
  const roles: Role[] = owner ? [...inviteRoles, 'owner'] : inviteRoles
  function save(event: FormEvent) {
    event.preventDefault()
    if (busy || role === person.role) return
    if (role === 'owner') setConfirm('owner')
    else change(person, role, 'active', `${person.name}’s role is now ${roleLabel(role)}.`)
  }
  return <DetailPanel className="org-person-panel" label={`Manage ${person.name}`}>
    <div id="org-person-panel" onKeyDown={event => { if (event.key === 'Escape' && !confirm) { event.stopPropagation(); onClose() } }}>
      <div className="org-person-head">
        <span className={`org-directory-avatar org-directory-avatar-${person.role}`} aria-hidden="true">{person.named ? initials(person.name) : '?'}</span>
        <div>
          <h2 ref={heading} tabIndex={-1}>{person.name}</h2>
          {person.email && <small>{person.named ? person.email : 'No display name yet'}</small>}
        </div>
        <button type="button" className="org-person-close" aria-label="Close details" onClick={onClose}><HiOutlineXMark aria-hidden="true" /></button>
      </div>
      <form className="org-person-section" onSubmit={save}>
        <fieldset disabled={busy}>
          <legend>Role</legend>
          {roles.map(option => <label key={option} className="org-person-role">
            <input type="radio" name="org-person-role" value={option} checked={role === option} onChange={() => setDraft({ version: person.version, role: option })} />
            <span><strong>{roleLabel(option)}</strong><small>{roleDetails[option]}</small></span>
            {option === person.role && <span className="org-person-current">Current</span>}
          </label>)}
        </fieldset>
        <Button type="submit" variant="primary" disabled={busy || role === person.role}>Save role</Button>
      </form>
      {canRemove&&<section className="org-person-section" aria-labelledby="org-person-remove">
        <h3 id="org-person-remove">Remove from {organization}</h3>
        <p className="org-person-note">They lose access to this organization. Their reservations and history are kept, and you can invite them back.</p>
        <Button variant="danger" disabled={busy} onClick={() => setConfirm('remove')}>Remove from organization</Button>
      </section>}
    </div>
    {confirm === 'remove' && <ConfirmDialog title={`Remove from ${organization}?`} subject={person.name} confirmLabel={`Remove ${person.name}`} cancelLabel="Keep member" returnFocus={() => document.getElementById('org-people')}
      description="They lose access to this organization and its productions right away. Their reservations and history are kept. To bring them back, send a new invitation."
      onCancel={() => setConfirm(null)} onConfirm={() => { setConfirm(null); change(person, person.role === 'admin' ? 'production' : person.role, 'suspended', `${person.name} was removed from ${organization}.`) }} />}
    {confirm === 'owner' && <ConfirmDialog title="Make this person an owner?" subject={person.name} confirmLabel="Make owner"
      description="Owners manage roles, remove members and admins, and manage the organization’s email domains. Another owner must change an owner’s role before removal."
      onCancel={() => setConfirm(null)} onConfirm={() => { setConfirm(null); change(person, 'owner', 'active', `${person.name} is now an owner.`) }} />}
  </DetailPanel>
}
