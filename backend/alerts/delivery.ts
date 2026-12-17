import { emailButton, emailHtml, emailParagraph } from '../email/html'
import {deliverLeased,prepareDelivery,rejectedSesErrors} from '../email/delivery'
import type {AlertJob,AlertOutboxRequest} from './outbox'
export function alertEmail(job: AlertJob, webUrl: string) {
  const home = new URL(webUrl)
  const target = URL.canParse(job.targetPath, home) ? new URL(job.targetPath, home) : null
  const url = target?.origin === home.origin && !target.username && !target.password ? target : new URL('/alerts/', home)
  const action = url.pathname === '/report-summary/' ? 'View report'
    : url.pathname === '/reservations/' ? 'Review reservation'
    : url.pathname === '/check-in-out/' ? 'View checkout' : 'View alerts'
  const footer = 'Manage equipment emails in Account → Notifications.'
  return {
    subject: ('StudioStack: ' + job.title).replace(/[\r\n]/g, ' ').slice(0, 200),
    text: [job.title, '', job.message, '', url.href, '', footer].join('\n'),
    html: emailHtml({
      origin: webUrl, title: job.title, preview: job.message, footer,
      body: emailParagraph(job.message) + emailButton(url, action),
    }),
  }
}
export async function deliverAppAlerts(deps:{store:(r:AlertOutboxRequest)=>Promise<{jobs?:AlertJob[];allowed?:boolean;updated?:boolean}>;prepare:(job:AlertJob)=>Promise<()=>Promise<void>>}){
 const {jobs=[]}=await deps.store({action:'claim'}),lease=(job:AlertJob)=>({organizationId:job.organizationId,id:job.id,leaseToken:job.leaseToken})
 return deliverLeased({jobs,rejected:rejectedSesErrors,ackError:'Alert acknowledgement failed; inspect delivery lease',
  deliver:async job=>{
    const send=await prepareDelivery(()=>deps.prepare(job))
    const authorization=await prepareDelivery(()=>deps.store({action:'authorize',...lease(job)}))
    if(authorization.allowed===false)return 'skipped' as const
    if(authorization.allowed!==true)throw Object.assign(new Error('Alert delivery authorization unavailable'),{name:'DeliveryPreparationError'})
    await send()
    return 'sent' as const
  },
  ack:(job,outcome)=>deps.store({action:'ack',...lease(job),outcome})})
}
