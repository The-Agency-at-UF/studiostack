import type { CustomMessageTriggerEvent } from 'aws-lambda'

// Names are plain text. Escape braces too so they cannot introduce Cognito tokens.
function escapeText(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('{', '&#123;').replaceAll('}', '&#125;')
}

function invitationTemplate(origin: string, name: string, workspace: string, username: string, password: string) {
  const greeting = name && !name.includes('@') ? `Hi ${escapeText(name)},` : 'Hi there,'
  const welcome = workspace
    ? `Welcome to StudioStack! We’re glad you’re joining <strong>${escapeText(workspace)}</strong>.`
    : 'Welcome to StudioStack! We’re glad you’re joining us.'
  return {
    EmailSubject: workspace && !/[{}<>]/.test(workspace) && workspace.length <= 110 ? `Welcome to ${workspace} on StudioStack` : 'Welcome to StudioStack! Your team invited you',
    EmailMessage: [
      greeting,
      welcome + ' This is where your team plans shoots, reserves gear, and keeps track of projects together.',
      'To get started, sign in with the email address that received this invitation and the temporary password below.',
      `Temporary password: ${password}`,
      `<a href="${origin}/login/">Sign in to StudioStack</a>`,
      'Choose a new password, verify your email, and accept your team’s invitation. Then head to Home to see what’s coming up.',
      'See you there,<br>The StudioStack team',
      'If you weren’t expecting this invitation, you can ignore this email. Please keep your temporary password private.',
      `Account reference: ${username}`,
    ].join('<br><br>'),
  }
}

export async function handler(event: CustomMessageTriggerEvent) {
  if (event.triggerSource !== 'CustomMessage_AdminCreateUser') return event
  const { clientMetadata, usernameParameter, codeParameter } = event.request
  const workspace = clientMetadata?.workspace?.replace(/\s+/g, ' ').trim() ?? ''
  const origin = process.env.STUDIOSTACK_ORIGIN
  if (!origin || !usernameParameter || !codeParameter) return event
  const name = clientMetadata?.displayName?.replace(/\s+/g, ' ').trim() ?? ''
  const template = invitationTemplate(origin, name, workspace, usernameParameter, codeParameter)
  event.response.emailMessage = template.EmailMessage
  event.response.emailSubject = template.EmailSubject
  // Record which personalization was applied without logging names, tokens or email addresses.
  console.info(JSON.stringify({ service: 'welcome-email', named: !!name && !name.includes('@'), workspace: !!workspace }))
  return event
}
