import type { CustomMessageTriggerEvent } from 'aws-lambda'
import { invitationHtml } from './invitation-html'
import { emailCode, emailHtml, emailParagraph } from '../email/html'

const verification = {
  title: 'Verify your email', subject: 'Verify your StudioStack email', label: 'Verification code',
  instructions: 'Enter this code in StudioStack to confirm your email address.',
}
const accountMessages = {
  CustomMessage_SignUp: verification,
  CustomMessage_ResendCode: verification,
  CustomMessage_VerifyUserAttribute: verification,
  CustomMessage_UpdateUserAttribute: verification,
  CustomMessage_ForgotPassword: {
    title: 'Reset your password', subject: 'Reset your StudioStack password', label: 'Password reset code',
    instructions: 'Enter this code in StudioStack to choose a new password.',
  },
  CustomMessage_Authentication: {
    title: 'Confirm your sign-in', subject: 'Your StudioStack sign-in code', label: 'Sign-in code',
    instructions: 'Enter this code in StudioStack to finish signing in.',
  },
}

export async function handler(event: CustomMessageTriggerEvent) {
  const { clientMetadata, usernameParameter, codeParameter } = event.request
  const origin = process.env.STUDIOSTACK_ORIGIN
  if (!origin || !codeParameter) return event
  if (event.triggerSource !== 'CustomMessage_AdminCreateUser') {
    const message = accountMessages[event.triggerSource]
    if (!message) return event
    event.response.emailSubject = message.subject
    event.response.emailMessage = emailHtml({
      origin, title: message.title, preview: message.instructions,
      body: emailParagraph(message.instructions) + emailCode(message.label, codeParameter),
      footer: 'Keep this code private. If you didn’t request it, you can ignore this email.',
    })
    return event
  }
  if (!usernameParameter) return event
  const workspace = clientMetadata?.workspace?.replace(/\s+/g, ' ').trim() ?? ''
  const name = clientMetadata?.displayName?.replace(/\s+/g, ' ').trim() ?? ''
  event.response.emailMessage = invitationHtml({ origin, name, workspace, username: usernameParameter, password: codeParameter })
  event.response.emailSubject = workspace && !/[{}<>]/.test(workspace) && workspace.length <= 110
    ? `Welcome to ${workspace} on StudioStack`
    : 'Welcome to StudioStack! Your team invited you'
  // Record which personalization was applied without logging names, tokens or email addresses.
  console.info(JSON.stringify({ service: 'welcome-email', named: !!name && !name.includes('@'), workspace: !!workspace }))
  return event
}
