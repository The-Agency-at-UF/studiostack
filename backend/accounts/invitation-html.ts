// Keep the already-published URL available for mail that outlives a web release.
export const invitationLogoPath = '/_next/static/media/StudioStack.05m8dwmht697d.png'

// Mail clients cannot load the app stylesheet. Keep these inline colors aligned with tokens.css.
const colors = {
  canvas: '#ecebf1', surface: '#ffffff', frame: '#000000', ink: '#19171e', muted: '#625d6d',
  accent: '#5302d8', lavender: '#ab9bff', soft: '#f0ebff', purpleInk: '#3d1a8f', line: '#e2e0e7',
}
const font = "'Franklin Gothic', Arial, sans-serif"
const table = 'role="presentation" border="0" cellpadding="0" cellspacing="0"'
const paragraph = `font:16px/24px ${font};color:${colors.ink};margin:0`

// Escape braces as well as markup so names cannot introduce Cognito placeholders.
function escapeText(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('{', '&#123;').replaceAll('}', '&#125;')
}

type Invitation = { origin: string; name: string; workspace: string } & (
  { password: string; username: string } | { role: string }
)

export function invitationHtml(invite: Invitation) {
  const { origin, name, workspace } = invite
  const first = 'password' in invite
  const title = name && !name.includes('@') ? `Welcome, ${escapeText(name)}!` : 'Welcome to StudioStack!'
  const team = workspace ? `<strong>${escapeText(workspace)}</strong>` : 'your team'
  const intro = first
    ? `You’re invited to join ${team} on StudioStack, where you can plan shoots, reserve gear, and track projects.`
    : `You’re invited to join ${team} on StudioStack. Your role will be <strong>${escapeText(invite.role)}</strong>.`
  const next = first
    ? 'Then set a new password, verify your email, and accept the invitation.'
    : 'Verify your email if prompted, then accept the invitation in your account. Invitations expire seven days after they’re created.'
  const login = new URL('/login/', origin)
  // Use the published PNG. Many inboxes block SVGs or strip embedded images.
  const logo = new URL(invitationLogoPath, origin)
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>@media only screen and (max-width:480px){.ss-pad{padding-left:24px!important;padding-right:24px!important}.ss-wrap{padding:12px!important}.ss-title{font-size:28px!important;line-height:34px!important}}</style></head>
<body style="margin:0;padding:0;background:${colors.canvas}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">Join ${team} on StudioStack. Sign in to accept your invitation.</div>
<table ${table} width="100%" bgcolor="${colors.canvas}"><tr><td align="center" class="ss-wrap" style="padding:32px 12px">
<!--[if mso]><table role="presentation" width="560"><tr><td><![endif]-->
<table ${table} width="100%" bgcolor="${colors.surface}" style="max-width:560px;table-layout:fixed;border-radius:12px">
<tr><td bgcolor="${colors.frame}" class="ss-pad" style="padding:28px 40px;border-radius:12px 12px 0 0">
<table ${table} width="100%"><tr><td><img src="${logo.href}" alt="StudioStack" width="174" height="24" style="display:block;border:0;color:${colors.surface};font:bold 24px/24px ${font}"></td>
<td align="right" aria-hidden="true"><table ${table} width="48"><tr><td height="8" bgcolor="${colors.lavender}" style="font-size:0;line-height:0">&nbsp;</td></tr><tr><td height="8" bgcolor="${colors.accent}" style="font-size:0;line-height:0">&nbsp;</td></tr></table></td></tr></table>
</td></tr>
<tr><td class="ss-pad" style="padding:32px 40px;overflow-wrap:anywhere;word-wrap:break-word">
<h1 class="ss-title" style="margin:0 0 12px;font:bold 32px/40px ${font};letter-spacing:-0.02em;color:${colors.ink}">${title}</h1>
<p style="${paragraph}">${intro}</p>
<p style="${paragraph};margin:20px 0 16px">Sign in with this email address${first ? ' and the temporary password below' : ''}.</p>
${first ? `<table ${table} width="100%" style="table-layout:fixed"><tr><td bgcolor="${colors.soft}" style="border-radius:8px;padding:16px 20px;color:${colors.purpleInk};font:14px/20px ${font}">Temporary password<div style="margin-top:4px;font:bold 20px/28px Consolas,monospace;word-break:break-all">${invite.password}</div></td></tr><tr><td height="16"></td></tr></table>` : ''}
<table ${table} width="100%"><tr><td align="center" bgcolor="${colors.accent}" style="border-radius:6px;mso-padding-alt:14px 12px">
<a href="${login.href}" style="display:block;padding:14px 12px;font:bold 16px/20px ${font};color:${colors.surface};text-decoration:none;border-radius:6px">Sign in to StudioStack</a>
</td></tr></table>
<p style="${paragraph};margin:20px 0 0">${next}</p>
<p style="${paragraph};margin:24px 0 0">See you there,<br><strong>The StudioStack team</strong></p>
</td></tr>
<tr><td class="ss-pad" style="border-top:1px solid ${colors.line};padding:20px 40px 24px;font:14px/20px ${font};color:${colors.muted};overflow-wrap:anywhere">
${first ? 'Keep your temporary password private. ' : ''}If you weren’t expecting this invitation, you can ignore this email.
${first ? `<div style="margin-top:8px;font-size:12px;word-break:break-word">Account reference: ${invite.username}</div>` : ''}
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`
}
