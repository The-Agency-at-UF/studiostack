import type { CustomMessageTriggerEvent } from 'aws-lambda'
import { invitationHtml } from './invitation-html'

export async function handler(event: CustomMessageTriggerEvent) {
  if (event.triggerSource !== 'CustomMessage_AdminCreateUser') return event
  const { clientMetadata, usernameParameter, codeParameter } = event.request
  const workspace = clientMetadata?.workspace?.replace(/\s+/g, ' ').trim() ?? ''
  const origin = process.env.STUDIOSTACK_ORIGIN
  if (!origin || !usernameParameter || !codeParameter) return event
  const name = clientMetadata?.displayName?.replace(/\s+/g, ' ').trim() ?? ''
  event.response.emailMessage = invitationHtml({ origin, name, workspace, username: usernameParameter, password: codeParameter })
  event.response.emailSubject = workspace && !/[{}<>]/.test(workspace) && workspace.length <= 110
    ? `Welcome to ${workspace} on StudioStack`
    : 'Welcome to StudioStack! Your team invited you'
  // Record which personalization was applied without logging names, tokens or email addresses.
  console.info(JSON.stringify({ service: 'welcome-email', named: !!name && !name.includes('@'), workspace: !!workspace }))
  return event
}
