import { dateLabel, statusLabel } from '../../src/format'
import { emailButton, emailDetails, emailHtml, emailParagraph, emailTime } from '../email/html'
import {assertRecipientAllowed} from '../email/feedback'
import {alertEmail,deliverAppAlerts} from '../alerts/delivery'
import {bugReportEmail,deliverBugReports} from '../bug-reports/delivery'
import { deliverLeased, prepareDelivery, rejectedSesErrors } from '../email/delivery'
import { AdminGetUserCommand, CognitoIdentityProviderClient, ListUsersCommand } from '@aws-sdk/client-cognito-identity-provider'
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda'
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2'
import type { NotificationJob, NotificationLease, OutboxRequest, OutboxResult } from './outbox'
import { emailPattern, userPoolPattern } from '../../src/types/patterns'
export function decisionEmail(job: NotificationJob, webUrl: string) {
  const url = new URL('/production/',webUrl)
  url.searchParams.set('organization',job.organizationId); url.searchParams.set('brief',job.briefId)
  const p = job.payload, decision = p.decision.replaceAll('_',' ')
  const title = p.decision === 'scheduled' ? 'Shoot scheduled'
    : p.decision === 'changes_requested' ? statusLabel(p.decision) : `Production brief ${decision}`
  const html = emailHtml({
    origin: webUrl, title, preview: `${p.projectName} · ${decision}`,
    body: emailParagraph(p.projectName) + emailDetails([
      ['Client', p.client], ['Reviewer', p.reviewer || 'Production leadership'], ['Revision', String(p.version)],
      ['Section', p.section], ['Target delivery', dateLabel(p.deliveryDate, { utc: true, fallback: 'Not set' })],
      ['Confirmed shoot', p.shootStartsAt ? emailTime(p.shootStartsAt, p.shootEndsAt) : ''],
    ]) + (p.comment ? emailParagraph(`Comments: ${p.comment}`) : '') + emailButton(url, 'Open brief'),
    footer: 'Executive Leadership Team · Production decision',
  })
  return { html, subject: `StudioStack: ${decision} — ${p.projectName}`.replace(/[\r\n]/g,' ').slice(0,200), text: [
    'Executive Leadership Team · Production decision', '', `Project: ${p.projectName}`, `Client: ${p.client}`, `Decision: ${decision}`, `Reviewer: ${p.reviewer || 'Production leadership'}`, `Revision: ${p.version}`,
    p.section ? `Section: ${p.section}` : '', p.comment ? `Comments: ${p.comment}` : '', `Target delivery: ${p.deliveryDate || 'Not set'}`, p.shootStartsAt ? `Confirmed shoot: ${p.shootStartsAt} to ${p.shootEndsAt} (end exclusive)` : '', '', `Open brief: ${url.href}`,
  ].filter(Boolean).join('\n') }
}
export function notificationContent(email: { subject: string; text: string; html: string }) {
  const utf8 = (Data: string) => ({ Data, Charset: 'UTF-8' })
  return { Simple: { Subject: utf8(email.subject), Body: { Text: utf8(email.text), Html: utf8(email.html) } } }
}

interface NotificationDependencies {
  store(request: OutboxRequest): Promise<OutboxResult>
  resolveRecipient(job: NotificationLease): Promise<string>
  send(job: NotificationJob, recipient: string): Promise<void>
}
type Attributes = { Name?: string; Value?: string }[]
interface RecipientDirectory {
  find(subject: string): Promise<{ Username?: string; Attributes?: Attributes }[]>
  get(username: string): Promise<{ Enabled?: boolean; UserAttributes?: Attributes }>
}
export async function verifiedRecipient(job: Pick<NotificationJob,'recipientSubject'|'recipientIssuer'>, pool: string, directory: RecipientDirectory) {
  const reject = () => Object.assign(new Error('Recipient identity or email is not verified'), { name: 'UnverifiedRecipient' })
  if (job.recipientIssuer !== `https://cognito-idp.us-east-2.amazonaws.com/${pool}` || !/^[a-f0-9-]{36}$/i.test(job.recipientSubject)) throw reject()
  // Classic Cognito usernames are not necessarily their sub. Resolve the stable
  // subject, then read current attributes authoritatively before every send.
  const matches = (await directory.find(job.recipientSubject)).filter(user => user.Attributes?.some(a => a.Name === 'sub' && a.Value === job.recipientSubject))
  if (matches.length !== 1 || !matches[0].Username) throw reject()
  const user = await directory.get(matches[0].Username)
  const attributes = Object.fromEntries((user.UserAttributes ?? []).map(a => [a.Name, a.Value])), email = attributes.email
  if (!user.Enabled || attributes.sub !== job.recipientSubject || attributes.email_verified !== 'true' || !email || !emailPattern.test(email)) throw reject()
  return email
}
export async function deliverNotifications(deps: NotificationDependencies) {
  const { jobs = [], skippedBeforeClaim = 0 } = await deps.store({ action: 'claim' })
  const result = await deliverLeased({ jobs, rejected: rejectedSesErrors, ackError: 'Delivery acknowledgement failed; inspect the lease before retrying',
    async deliver(job) {
      let recipient: string
      try {
        recipient = await deps.resolveRecipient(job)
      } catch (error) {
        if (error instanceof Error && ['UnverifiedRecipient','UserNotFoundException'].includes(error.name)) return 'skipped'
        throw Object.assign(new Error('Decision email recipient lookup failed',{cause:error}),{name:'DeliveryPreparationError'})
      }

      const authorization = await prepareDelivery(()=>deps.store({ action: 'authorize', organizationId: job.organizationId, id: job.id, leaseToken: job.leaseToken }))
      if (authorization.allowed === false) return 'skipped'
      if (authorization.allowed !== true || !authorization.payload) throw Object.assign(new Error('Decision delivery authorization unavailable'),{name:'DeliveryPreparationError'})
      await deps.send({...job,payload:authorization.payload},recipient)
      return 'sent'
    },
    ack: (job, outcome) => deps.store({ action: 'ack', organizationId: job.organizationId, id: job.id, leaseToken: job.leaseToken, outcome }) })
  return {...result,skipped:result.skipped+skippedBeforeClaim}
}
/** Outside-VPC sender invokes a private IAM-only outbox store, then SES. */
export async function handler(event:{source?:string;[key:string]:unknown}={}) {
  const env = process.env.STUDIOSTACK_ENV, storeName = process.env.PRODUCTION_OUTBOX_FUNCTION, sender = process.env.PRODUCTION_EMAIL_FROM, webUrl = process.env.PRODUCTION_WEB_URL
  if (!['dev','prod'].includes(env ?? '') || storeName !== `studiostack-${env}-database` || !sender || !emailPattern.test(sender) || !webUrl || new URL(webUrl).protocol !== 'https:') throw new Error('Notification configuration is incomplete')
  const feedbackRecipient = process.env.FEEDBACK_EMAIL_TO
  if (feedbackRecipient && !emailPattern.test(feedbackRecipient)) throw new Error('Feedback recipient is invalid')
  const pool = process.env.COGNITO_USER_POOL_ID
  if (!pool || !userPoolPattern.test(pool)) throw new Error('Recipient directory is not configured')
  const cognito = new CognitoIdentityProviderClient({ region:'us-east-2', maxAttempts:1 })
  const lambda = new LambdaClient({ region: 'us-east-2', maxAttempts: 1 }), ses = new SESv2Client({ region: 'us-east-2', maxAttempts: 1 })
  const recipientAllowed=(email:string)=>assertRecipientAllowed(email,async request=>{const result=await lambda.send(new InvokeCommand({FunctionName:storeName,InvocationType:'RequestResponse',Payload:Buffer.from(JSON.stringify({task:'email-feedback',...request}))}));if(result.FunctionError||!result.Payload)throw new Error('Recipient suppression lookup failed');const value=JSON.parse(Buffer.from(result.Payload).toString());if(typeof value.allowed!=='boolean')throw new Error('Recipient suppression unavailable');return value})
  try {
    // Warming is read-only and may safely repeat while an idle dev Aurora writer
    // resumes. Never automatically replay an ambiguous claim or email send.
    let ready = false
    for (let attempt=0;attempt<2;attempt++) {
      const probe = await lambda.send(new InvokeCommand({FunctionName:storeName,InvocationType:'RequestResponse',Payload:Buffer.from('{}')}))
      const value = probe.Payload ? JSON.parse(Buffer.from(probe.Payload).toString('utf8')) : null
      if (!probe.FunctionError && value?.ok === true) {ready=true;break}
      if (attempt===0) await new Promise(resolve=>setTimeout(resolve,15000))
    }
    if (!ready) throw new Error('Development database did not become ready for notification processing')
    if(event.source==='aws.events'){
      try {
        const sweep=await lambda.send(new InvokeCommand({FunctionName:storeName,InvocationType:'RequestResponse',Payload:Buffer.from(JSON.stringify({task:'app-alert-reconciliation'}))}))
        const value=sweep.Payload?JSON.parse(Buffer.from(sweep.Payload).toString()):null
        if(sweep.FunctionError||typeof value?.created!=='number')console.error('App alert reconciliation unavailable')
      } catch (error) {
        console.error('App alert reconciliation unavailable',error instanceof Error?error.name:'UnknownError')
      }
    }
    const result = await deliverNotifications({
    async store(request) { const response = await lambda.send(new InvokeCommand({ FunctionName: storeName, InvocationType: 'RequestResponse', Payload: Buffer.from(JSON.stringify({ task: 'production-outbox', ...request })) })); if (response.FunctionError || !response.Payload) throw new Error('Outbox operation failed'); const value = JSON.parse(Buffer.from(response.Payload).toString('utf8')); if (request.action === 'claim' ? !Array.isArray(value.jobs) : request.action === 'authorize' ? typeof value.allowed !== 'boolean' : typeof value.updated !== 'boolean') throw new Error('Invalid outbox response'); return value },
    async resolveRecipient(job) {
      const recipient = await verifiedRecipient(job,pool,{
        async find(subject) { return (await cognito.send(new ListUsersCommand({UserPoolId:pool,Filter:`sub = "${subject}"`,Limit:2}))).Users ?? [] },
        get(username) { return cognito.send(new AdminGetUserCommand({UserPoolId:pool,Username:username})) },
      })
      await recipientAllowed(recipient)
      return recipient
    },
    async send(job,recipient) {
      const email = decisionEmail(job,webUrl);await ses.send(new SendEmailCommand({...(process.env.SES_CONFIGURATION_SET?{ConfigurationSetName:process.env.SES_CONFIGURATION_SET}:{}), FromEmailAddress: sender, Destination: { ToAddresses: [recipient] }, Content: notificationContent(email), EmailTags: [{ Name: 'StudioStackDelivery', Value: job.id }, { Name: 'StudioStackAttempt', Value: job.leaseToken }] })); await new Promise(resolve=>setTimeout(resolve,1100)) },
  })
    const alerts=await deliverAppAlerts({
      async store(request){const response=await lambda.send(new InvokeCommand({FunctionName:storeName,InvocationType:'RequestResponse',Payload:Buffer.from(JSON.stringify({task:'app-alert-outbox',...request}))}));if(response.FunctionError||!response.Payload)throw new Error('Alert outbox unavailable');const value=JSON.parse(Buffer.from(response.Payload).toString('utf8'));if(request.action==='claim'?!Array.isArray(value.jobs):request.action==='authorize'?typeof value.allowed!=='boolean':typeof value.updated!=='boolean')throw new Error('Invalid alert outbox response');return value},
      async prepare(job){const recipient=await verifiedRecipient(job,pool,{async find(subject){return (await cognito.send(new ListUsersCommand({UserPoolId:pool,Filter:`sub = "${subject}"`,Limit:2}))).Users??[]},get(username){return cognito.send(new AdminGetUserCommand({UserPoolId:pool,Username:username}))}});await recipientAllowed(recipient);return async()=>{const email=alertEmail(job,webUrl);await ses.send(new SendEmailCommand({...(process.env.SES_CONFIGURATION_SET?{ConfigurationSetName:process.env.SES_CONFIGURATION_SET}:{}),FromEmailAddress:sender,Destination:{ToAddresses:[recipient]},Content: notificationContent(email), EmailTags:[{Name:'StudioStackDelivery',Value:job.id},{Name:'StudioStackAttempt',Value:job.leaseToken}]}));await new Promise(resolve=>setTimeout(resolve,1100))}},
    })
    // Without a configured support address, reports stay pending until one is set.
    const bugReports=feedbackRecipient?await deliverBugReports({
      async store(request){const response=await lambda.send(new InvokeCommand({FunctionName:storeName,InvocationType:'RequestResponse',Payload:Buffer.from(JSON.stringify({task:'bug-report-outbox',...request}))}));if(response.FunctionError||!response.Payload)throw new Error('Bug report outbox unavailable');const value=JSON.parse(Buffer.from(response.Payload).toString('utf8'));if(request.action==='claim'?!Array.isArray(value.jobs):typeof value.updated!=='boolean')throw new Error('Invalid bug report outbox response');return value},
      async prepare(){await recipientAllowed(feedbackRecipient)},
      async send(job){const email=bugReportEmail(job,webUrl);await ses.send(new SendEmailCommand({...(process.env.SES_CONFIGURATION_SET?{ConfigurationSetName:process.env.SES_CONFIGURATION_SET}:{}),FromEmailAddress:sender,Destination:{ToAddresses:[feedbackRecipient]},Content: notificationContent(email), EmailTags:[{Name:'StudioStackDelivery',Value:job.id},{Name:'StudioStackAttempt',Value:job.leaseToken}]}));await new Promise(resolve=>setTimeout(resolve,1100))},
    }):undefined
    console.log(JSON.stringify({service:'app-alerts',...alerts}));if(bugReports)console.log(JSON.stringify({service:'bug-reports',...bugReports}));console.log(JSON.stringify({service:'production-notifications',...result}));return {...result,alerts,...(bugReports?{bugReports}:{})} } finally { lambda.destroy(); ses.destroy(); cognito.destroy() }
}
