'use client'

import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { HiOutlineArrowUpRight, HiOutlinePlus, HiOutlineMagnifyingGlass, HiOutlineXMark } from 'react-icons/hi2'
import { FieldError, Notice, Select, TabPanel, WorkspaceTabs } from '../../components/workspace/WorkspaceUI'
import { firstProblem, invalidProps, isBlank, notEmail, notWholeNumber, type FieldProblem } from '../../components/workspace/fieldCheck'
import { closeWithExit } from '../../components/workspace/closeWithExit'

type Role = 'Administrator' | 'Production' | 'Client Services'
type Status = 'Active' | 'Invited' | 'Suspended'
interface Member { id: string; name: string; email: string; role: Role; status: Status }
interface OrganizationData { name: string; initials: string; members: Member[]; activity: string[]; reservationDays: number }
type DialogState = { type: 'invite' } | { type: 'role' | 'status'; member: Member } | null

// Fictional, in-memory preview data. Never used as authentication or authorization.
function initialOrganization(): OrganizationData {
  return { name: 'The Agency at UF', initials: 'UF', reservationDays: 7, activity: [], members: [
    { id: 'uf-1', name: 'Morgan Lee', email: 'morgan@example.com', role: 'Administrator', status: 'Active' },
    { id: 'uf-2', name: 'Alex Rivera', email: 'alex@example.com', role: 'Production', status: 'Active' },
    { id: 'uf-3', name: 'Jamie Park', email: 'jamie@example.com', role: 'Production', status: 'Active' },
    { id: 'uf-4', name: 'Taylor Chen', email: 'taylor@example.com', role: 'Production', status: 'Invited' },
    { id: 'uf-5', name: 'Casey Brooks', email: 'casey@example.com', role: 'Production', status: 'Suspended' },
  ] }
}

// Kept for the life of the page, so preview changes survive moving around the app and reset only on refresh.
let previewState: OrganizationData | null = null
/** Clears preview changes; used by tests that each start from the sample organization. */
export function resetOrganizationPreview() { previewState = null }
const minorWords = new Set(['the', 'of', 'at', 'and', 'for', 'a', 'an'])
const initialsOf = (name: string) => name.split(/\s+/).filter(w => w && !minorWords.has(w.toLowerCase())).map(w => w[0].toUpperCase()).slice(0, 2).join('') || name.slice(0, 2).toUpperCase()

function PreviewDialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const element = ref.current
    if (!trigger.current && document.activeElement instanceof HTMLElement) trigger.current = document.activeElement
    if (element && !element.open) {
      if (typeof element.showModal === 'function') element.showModal()
      else element.setAttribute('open', '')
    }
    element?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return () => {
      trigger.current?.focus()
    }
  }, [])
  const dismiss = () => closeWithExit(ref.current, close)
  return <dialog ref={ref} className="org-dialog" aria-labelledby="org-dialog-title" onCancel={event => { event.preventDefault(); dismiss() }} onClose={close}>
    <div className="org-dialog-heading"><h2 id="org-dialog-title">{title}</h2>
      <button type="button" onClick={dismiss} aria-label="Close dialog"><HiOutlineXMark /></button></div>
    {children}
  </dialog>
}

const sections = [{ value: 'members', label: 'Members & access' }, { value: 'activity', label: 'Activity' }, { value: 'settings', label: 'Settings' }]

export default function Organization({ isAdmin, initialTab = 'members' }: { isAdmin: boolean; initialTab?: 'members' | 'activity' | 'settings' }) {
  const [org, setOrgState] = useState(() => previewState ?? initialOrganization())
  const setOrg = (next: OrganizationData) => { previewState = next; setOrgState(next) }
  const [tab, setTabState] = useState<'members' | 'activity' | 'settings'>(initialTab)
  const setTab = (next: typeof tab) => { setTabState(next); setNotice(''); setSettingsError(null) }
  // Mistakes show under their field, not in a browser bubble.
  const [settingsError, setSettingsError] = useState<FieldProblem<'organizationName' | 'days'> | null>(null)
  const [inviteProblem, setInviteProblem] = useState<FieldProblem<'name' | 'email'> | null>(null)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('All statuses')
  const [dialog, setDialog] = useState<DialogState>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const active = org.members.filter(member => member.status === 'Active')
  const activeAdmins = active.filter(member => member.role === 'Administrator').length
  const soleAdmin = (member: Member) => member.role === 'Administrator' && member.status === 'Active' && activeAdmins <= 1
  const invited = org.members.filter(member => member.status === 'Invited')
  const visibleMembers = org.members.filter(member =>
    `${member.name} ${member.email}`.toLowerCase().includes(search.toLowerCase()) &&
    (statusFilter === 'All statuses' || member.status === statusFilter))
  const visibleAdmins = visibleMembers.filter(member => member.role === 'Administrator')
  const visibleRegular = visibleMembers.filter(member => member.role !== 'Administrator')

  function update(next: OrganizationData, activity: string) {
    setOrg({ ...next, activity: [activity, ...org.activity] })
    setNotice(activity)
  }
  function openDialog(next: DialogState) { setError(''); setInviteProblem(null); setDialog(next) }
  const avatar = (member: Member) => <span className="org-avatar" aria-hidden="true">{member.name.split(' ').map(part => part[0]).slice(0, 2).join('')}</span>
  const actions = (member: Member) => <div className="org-row-actions"><button aria-label={`Change role for ${member.name}`} onClick={() => openDialog({ type: 'role', member })}>Change role</button>
    <button aria-label={`${member.status === 'Invited' ? 'Revoke invitation for' : member.status === 'Suspended' ? 'Restore' : 'Suspend'} ${member.name}`} disabled={soleAdmin(member)} title={soleAdmin(member) ? 'Make someone else an administrator first.' : undefined} onClick={() => openDialog({ type: 'status', member })}>{member.status === 'Invited' ? 'Revoke' : member.status === 'Suspended' ? 'Restore' : 'Suspend'}</button></div>
  const status = (member: Member) => <span className={`org-status org-status-${member.status.toLowerCase()}`}>{member.status}</span>
  function submitInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') ?? '').trim().toLowerCase()
    const name = String(form.get('name') ?? '').trim()
    const role = form.get('role') as Role
    const problem = firstProblem(event.currentTarget, [
      { field: 'name', fails: isBlank, message: 'Enter their full name.' },
      { field: 'email', fails: notEmail, message: 'Enter a full email address, like name@school.edu.' },
    ])
    setInviteProblem(problem)
    if (problem) return
    if (org.members.some(member => member.email.toLowerCase() === email)) { setError('This email is already in this organization.'); return }
    update({ ...org, members: [...org.members, { id: crypto.randomUUID(), name, email, role, status: 'Invited' }] }, `Preview invitation created for ${name}. No email was sent.`)
    setDialog(null)
  }
  function changeMember(member: Member, changes: Partial<Member>, message: string) {
    if (member.role === 'Administrator' && member.status === 'Active' &&
      ((changes.role && changes.role !== 'Administrator') || changes.status === 'Suspended') &&
      active.filter(item => item.role === 'Administrator').length <= 1) {
      setError('Keep at least one active administrator in this organization.'); return
    }
    update({ ...org, members: org.members.map(item => item.id === member.id ? { ...item, ...changes } : item) }, message)
    setDialog(null)
  }

  if (!isAdmin) return <main className="organization-page"><h1>Organization administration</h1><Notice kind="warning">You must be an admin to preview this organization.</Notice></main>

  return <main className="organization-page">
    <Notice role="note"><strong>UI preview</strong> A fictional organization and users. Changes reset when you refresh the page; no emails, AWS changes, or real permissions.</Notice>
    <header className="org-heading">
      <div><h1>Your organization</h1></div>
    </header>
    <section className="org-workspace" aria-label={org.name}>
      <div className="org-identity"><span className="org-monogram" aria-hidden="true">{org.initials}</span>
        <div><h2>{org.name}</h2><p>Previewing organization administrator access</p></div>
        <div className="org-counts"><span><strong>{active.length}</strong> active {active.length === 1 ? 'member' : 'members'}</span><span><strong>{invited.length}</strong> pending {invited.length === 1 ? 'invitation' : 'invitations'}</span></div>
      </div>
      <WorkspaceTabs className="org-tabs" label="Organization sections" items={sections} active={tab} onChange={value => setTab(value as typeof tab)} />
      <TabPanel label="Organization sections" active={tab}>
      {notice && <Notice className="org-notice" kind="success">{notice}</Notice>}
      {tab === 'members' && <>
        <div className="org-section-heading"><div><h3>Members & access</h3><p>Manage membership for {org.name} only.</p></div><button className="org-primary" onClick={() => openDialog({ type: 'invite' })}><HiOutlinePlus /> Invite member</button></div>
        <div className="org-filters"><label className="org-search"><HiOutlineMagnifyingGlass /><input aria-label="Search members" placeholder="Search by name or email" value={search} onChange={event => setSearch(event.target.value)} /></label>
          <Select aria-label="Filter by status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>{['All statuses', 'Active', 'Invited', 'Suspended'].map(status => <option key={status}>{status}</option>)}</Select>
        </div>
        <section className="org-group" aria-labelledby="org-admin-heading"><h4 id="org-admin-heading">Admin</h4>
          {visibleAdmins.length ? <ul className="org-admin-cards">{visibleAdmins.map(member => <li key={member.id}>
            <div className="org-member">{avatar(member)}<div><strong>{member.name}</strong><span>{member.email}</span><span>{member.role}</span></div></div>
            <div className="org-admin-meta">{status(member)}{actions(member)}</div>
          </li>)}</ul> : <p className="org-empty">No admins match your search.</p>}
        </section>
        <section className="org-group" aria-labelledby="org-members-heading"><h4 id="org-members-heading">Members</h4>
        <div className="org-table-scroll"><table className="org-table"><thead><tr><th>Member</th><th>Status</th><th>Manage</th></tr></thead><tbody>
          {visibleRegular.map(member => <tr key={member.id}>
            <td><div className="org-member">{avatar(member)}<div><strong>{member.name}</strong><span>{member.email}</span><span>{member.role}</span></div></div></td>
            <td>{status(member)}</td><td>{actions(member)}</td>
          </tr>)}
          {!visibleRegular.length && <tr><td colSpan={3} className="org-empty">No members match your search. Try another name or status.</td></tr>}
        </tbody></table></div>
        </section>
        <p className="org-scope-note">Organization roles apply here only. Platform administration is separate.</p>
      </>}
      {tab === 'activity' && <div className="org-section"><h3>Organization activity</h3><p>Local preview actions for {org.name}; not a production audit log.</p>
        {org.activity.length ? <ol className="org-activity">{org.activity.map((item, index) => <li key={`${index}-${item}`}><span>{String(org.activity.length - index).padStart(2, '0')}</span>{item}</li>)}</ol> : <div className="org-empty">No preview changes yet. Invite a member or update a role to see activity here.</div>}
      </div>}
      {tab === 'settings' && <div className="org-section"><h3>Organization settings</h3><p>Preview preferences only. Backend enforcement and institutional SSO are not connected.</p>
        <form className="org-settings" noValidate onInput={() => setSettingsError(null)} onSubmit={event => {
          event.preventDefault(); const data = new FormData(event.currentTarget); const name = String(data.get('organizationName') ?? '').trim(); const days = Number(data.get('days'))
          const problem = firstProblem(event.currentTarget, [
            { field: 'organizationName', fails: isBlank, message: 'Enter an organization name.' },
            { field: 'days', fails: notWholeNumber(1, 30), message: 'Choose a reservation length from 1 to 30 days.' },
          ])
          setSettingsError(problem)
          if (problem) { setNotice(''); return }
          update({ ...org, name, initials: name === org.name ? org.initials : initialsOf(name), reservationDays: days }, 'Organization settings saved for this preview only.')
        }}><div className="org-field"><label>Organization name<input name="organizationName" defaultValue={org.name} maxLength={80} required {...invalidProps(settingsError, 'organizationName', 'org-settings')} /></label>{settingsError?.field === 'organizationName' && <FieldError id="org-settings-organizationName-error">{settingsError.message}</FieldError>}</div>
          <div className="org-field"><label>Default reservation length (days)<input name="days" type="number" inputMode="numeric" defaultValue={org.reservationDays} min={1} max={30} step={1} required {...invalidProps(settingsError, 'days', 'org-settings')} /></label>{settingsError?.field === 'days' && <FieldError id="org-settings-days-error">{settingsError.message}</FieldError>}</div>
          <div className="org-sso"><span>Institutional sign-in</span><strong>Not connected</strong><p>Cognito and institution approval are required before enabling SSO.</p></div>
          <button className="org-primary" type="submit">Save preview settings <HiOutlineArrowUpRight /></button>
        </form>
      </div>}
      </TabPanel>
    </section>
    <p className="org-page-note">StudioStack / Organization</p>
    {dialog && <PreviewDialog title={dialog.type === 'invite' ? 'Invite a member' : dialog.type === 'role' ? 'Change organization role' : dialog.member.status === 'Invited' ? 'Revoke invitation' : dialog.member.status === 'Suspended' ? 'Restore membership' : 'Suspend membership'} close={() => setDialog(null)}>
      {error && <Notice kind="error">{error}</Notice>}
      {dialog.type === 'invite' ? <form className="org-dialog-form" noValidate onInput={() => setInviteProblem(null)} onSubmit={submitInvite}>
        <p>Add someone to {org.name}. This preview will not send an email.</p>
        <div className="org-field"><label>Full name<input name="name" data-autofocus maxLength={80} required {...invalidProps(inviteProblem, 'name', 'org-invite')} /></label>{inviteProblem?.field === 'name' && <FieldError id="org-invite-name-error">{inviteProblem.message}</FieldError>}</div>
        <div className="org-field"><label>Email address<input name="email" type="email" maxLength={254} required {...invalidProps(inviteProblem, 'email', 'org-invite')} /></label>{inviteProblem?.field === 'email' && <FieldError id="org-invite-email-error">{inviteProblem.message}</FieldError>}</div>
        <label>Organization role<Select name="role"><option>Production</option><option>Client Services</option><option>Administrator</option></Select></label>
        <div className="org-dialog-actions"><button type="button" onClick={() => setDialog(null)}>Cancel</button><button className="org-primary" type="submit">Create preview invitation</button></div>
      </form> : dialog.type === 'role' ? <form className="org-dialog-form" onSubmit={event => {
        event.preventDefault(); const role: Role = new FormData(event.currentTarget).get('role') as Role
        changeMember(dialog.member, { role }, `${dialog.member.name}'s preview role changed to ${role.toLowerCase()}.`)
      }}><p>{dialog.member.name}&apos;s role in {org.name}.</p>
        <label>Organization role<Select name="role" defaultValue={dialog.member.role} data-autofocus><option disabled={soleAdmin(dialog.member)}>Production</option><option disabled={soleAdmin(dialog.member)}>Client Services</option><option>Administrator</option></Select></label>
        {soleAdmin(dialog.member) && <Notice compact kind="warning">{dialog.member.name} is the only active administrator. Make someone else an administrator before changing this role.</Notice>}
        <div className="org-dialog-actions"><button type="button" onClick={() => setDialog(null)}>Cancel</button><button className="org-primary" type="submit">Save role</button></div>
      </form> : <div className="org-dialog-form"><p>{dialog.member.status === 'Invited' ? 'Remove this preview invitation' : dialog.member.status === 'Suspended' ? 'Restore this preview membership' : 'Suspend this preview membership'} for {dialog.member.name} in {org.name}? This does not delete their identity or affect another organization.</p>
        <div className="org-dialog-actions"><button data-autofocus onClick={() => setDialog(null)}>Keep as is</button><button className={dialog.member.status === 'Suspended' ? 'org-primary' : 'org-primary org-danger'} onClick={() => {
          if (dialog.member.status === 'Invited') { update({ ...org, members: org.members.filter(member => member.id !== dialog.member.id) }, `Preview invitation revoked for ${dialog.member.name}.`); setDialog(null) }
          else { const status = dialog.member.status === 'Suspended' ? 'Active' : 'Suspended'; changeMember(dialog.member, { status }, `${dialog.member.name}'s preview membership ${status === 'Active' ? 'restored' : 'suspended'}.`) }
        }}>{dialog.member.status === 'Invited' ? 'Revoke invitation' : dialog.member.status === 'Suspended' ? `Restore ${dialog.member.name}` : `Suspend ${dialog.member.name}`}</button></div>
      </div>}
    </PreviewDialog>}
  </main>
}
