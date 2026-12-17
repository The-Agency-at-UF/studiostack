// Keep the already-published URL available for mail that outlives a web release.
export const emailLogoPath = '/_next/static/media/StudioStack.05m8dwmht697d.png'

// Mail clients cannot load the app stylesheet. Keep these inline colors aligned with tokens.css.
const colors = {
  canvas: '#ecebf1', surface: '#ffffff', frame: '#000000', ink: '#19171e', muted: '#625d6d',
  accent: '#5302d8', lavender: '#ab9bff', soft: '#f0ebff', purpleInk: '#3d1a8f', line: '#e2e0e7',
}
const font = "'Franklin Gothic', Arial, sans-serif"
const table = 'role="presentation" border="0" cellpadding="0" cellspacing="0"'
export const paragraph = `font:16px/24px ${font};color:${colors.ink};margin:0`

// Escape braces as well as markup so names cannot introduce Cognito placeholders.
export function escapeText(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('{', '&#123;').replaceAll('}', '&#125;')
}

export function emailParagraph(text: string) {
  return `<p style="${paragraph};margin:0 0 20px">${escapeText(text).replace(/\r?\n/g, '<br>')}</p>`
}

// Mail is rendered outside the recipient's browser. Keep the time zone explicit.
export function emailTime(start: string, end?: string | null) {
  const from = new Date(start), to = end ? new Date(end) : null
  if (!Number.isFinite(from.getTime()) || (to && !(to >= from))) return end ? `${start} to ${end}` : start
  const format = new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', timeZone: 'UTC',
  })
  return (to ? format.formatRange(from, to) : format.format(from)) + ' UTC'
}

export function emailDetails(rows: [string, string][]) {
  const lines = rows.filter(([, value]) => value).map(([label, value]) =>
    `<tr><td style="font:14px/20px ${font};color:${colors.purpleInk};padding:4px 0;overflow-wrap:anywhere"><strong>${escapeText(label)}</strong> &nbsp;${escapeText(value).replace(/\r?\n/g, '<br>')}</td></tr>`)
  return `<table ${table} width="100%" style="table-layout:fixed"><tr><td bgcolor="${colors.soft}" style="border-radius:8px;padding:12px 20px">
<table ${table} width="100%" style="table-layout:fixed">${lines.join('')}</table>
</td></tr><tr><td height="20"></td></tr></table>`
}

// Only Cognito-supplied substitution tokens belong in this block.
export function emailCode(label: string, token: string) {
  return `<table ${table} width="100%" style="table-layout:fixed"><tr><td bgcolor="${colors.soft}" style="border-radius:8px;padding:16px 20px;color:${colors.purpleInk};font:14px/20px ${font}">${escapeText(label)}<div style="margin-top:4px;font:bold 20px/28px Consolas,monospace;word-break:break-all">${token}</div></td></tr><tr><td height="16"></td></tr></table>`
}

export function emailButton(url: URL, label: string) {
  return `<table ${table} width="100%"><tr><td align="center" bgcolor="${colors.accent}" style="border-radius:6px;mso-padding-alt:14px 12px">
<a href="${escapeText(url.href)}" style="display:block;padding:14px 12px;font:bold 16px/20px ${font};color:${colors.surface};text-decoration:none;border-radius:6px">${escapeText(label)}</a>
</td></tr></table>`
}

interface EmailLayout {
  origin: string
  preview: string
  title: string
  body: string
  footer: string
  reference?: string
}

export function emailHtml({ origin, preview, title, body, footer, reference }: EmailLayout) {
  // Use the published PNG. Many inboxes block SVGs or strip embedded images.
  const logo = new URL(emailLogoPath, origin)
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>@media only screen and (max-width:480px){.ss-pad{padding-left:24px!important;padding-right:24px!important}.ss-wrap{padding:12px!important}.ss-title{font-size:28px!important;line-height:34px!important}}</style></head>
<body style="margin:0;padding:0;background:${colors.canvas}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escapeText(preview)}</div>
<table ${table} width="100%" bgcolor="${colors.canvas}"><tr><td align="center" class="ss-wrap" style="padding:32px 12px">
<!--[if mso]><table role="presentation" width="560"><tr><td><![endif]-->
<table ${table} width="100%" bgcolor="${colors.surface}" style="max-width:560px;table-layout:fixed;border-radius:12px">
<tr><td bgcolor="${colors.frame}" class="ss-pad" style="padding:28px 40px;border-radius:12px 12px 0 0">
<table ${table} width="100%"><tr><td><img src="${logo.href}" alt="StudioStack" width="174" height="24" style="display:block;border:0;color:${colors.surface};font:bold 24px/24px ${font}"></td>
<td align="right" aria-hidden="true"><table ${table} width="48"><tr><td height="8" bgcolor="${colors.lavender}" style="font-size:0;line-height:0">&nbsp;</td></tr><tr><td height="8" bgcolor="${colors.accent}" style="font-size:0;line-height:0">&nbsp;</td></tr></table></td></tr></table>
</td></tr>
<tr><td class="ss-pad" style="padding:32px 40px;overflow-wrap:anywhere;word-wrap:break-word">
<h1 class="ss-title" style="margin:0 0 12px;font:bold 32px/40px ${font};letter-spacing:-0.02em;color:${colors.ink}">${escapeText(title)}</h1>
${body}
</td></tr>
<tr><td class="ss-pad" style="border-top:1px solid ${colors.line};padding:20px 40px 24px;font:14px/20px ${font};color:${colors.muted};overflow-wrap:anywhere">
${escapeText(footer)}
${reference ? `<div style="margin-top:8px;font-size:12px;word-break:break-word">${reference}</div>` : ''}
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`
}
