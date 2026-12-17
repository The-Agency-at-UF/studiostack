import { emailButton, emailCode, emailHtml, paragraph, escapeText } from '../email/html'

type Invitation = { origin: string; name: string; workspace: string } & (
  { password: string; username: string } | { role: string }
)

export function invitationHtml(invite: Invitation) {
  const { origin, name, workspace } = invite
  const first = 'password' in invite
  const title = name && !name.includes('@') ? `Welcome, ${name}!` : 'Welcome to StudioStack!'
  const team = workspace ? `<strong>${escapeText(workspace)}</strong>` : 'your team'
  const intro = first
    ? `You’re invited to join ${team} on StudioStack, where you can plan shoots, reserve gear, and track projects.`
    : `You’re invited to join ${team} on StudioStack. Your role will be <strong>${escapeText(invite.role)}</strong>.`
  const next = first
    ? 'Then set a new password, verify your email, and accept the invitation.'
    : 'Verify your email if prompted, then accept the invitation in your account. Invitations expire seven days after they’re created.'
  const login = new URL('/login/', origin)
  return emailHtml({
    origin, title,
    preview: `Join ${workspace || 'your team'} on StudioStack. Sign in to accept your invitation.`,
    body: `<p style="${paragraph}">${intro}</p>
<p style="${paragraph};margin:20px 0 16px">Sign in with this email address${first ? ' and the temporary password below' : ''}.</p>
${first ? emailCode('Temporary password', invite.password) : ''}
${emailButton(login, 'Sign in to StudioStack')}
<p style="${paragraph};margin:20px 0 0">${next}</p>
<p style="${paragraph};margin:24px 0 0">See you there,<br><strong>The StudioStack team</strong></p>`,
    footer: `${first ? 'Keep your temporary password private. ' : ''}If you weren’t expecting this invitation, you can ignore this email.`,
    reference: first ? `Account reference: ${invite.username}` : undefined,
  })
}
