import {describe,it,expect,vi} from 'vitest'
import {bugReportEmail,deliverBugReports} from '../../backend/bug-reports/delivery'
import {bugReportOutboxRequest} from '../../backend/bug-reports/outbox'
const job={id:'11111111-1111-4111-8111-111111111111',organizationId:'org',organizationName:'Studio',kind:'bug' as const,title:'Save fails',description:'Clicking save\ndoes nothing.',pagePath:'/inventory/',reporterEmail:'member@example.edu',reporterName:'Member',createdAt:'2026-11-04T12:00:00.000Z',leaseToken:'lease'}
describe('Bug report email delivery',()=>{
 it('LOGIC-030: omits an off-origin page reference from stored feedback',()=>{
   const email=bugReportEmail({...job,pagePath:'https://unrelated.invalid/fixture'},'https://studio.test')
   expect(email.html).not.toContain('unrelated.invalid')
   expect(email.html).not.toContain('<a href=')
   expect(email.text).not.toContain('unrelated.invalid')
   expect(email.text).toContain('Clicking save')
 })
 it.each(['feature','bug'] as const)('brands %s feedback and escapes reporter content', kind => {
   const email = bugReportEmail({...job, kind, description:'<b>Save</b>\n& return'},'https://studio.test')
   expect(email.html).toContain('alt="StudioStack"')
   expect(email.html).toContain(kind==='feature'?'Feature request':'Bug report')
   expect(email.html).toContain('Member &lt;member@example.edu&gt;')
   expect(email.html).toContain('&lt;b&gt;Save&lt;/b&gt;<br>&amp; return')
   expect(email.html).toContain('href="https://studio.test/inventory/"')
 })
 it('sends each claimed report once and acknowledges it',async()=>{const store=vi.fn().mockResolvedValueOnce({jobs:[job]}).mockResolvedValue({updated:true}),send=vi.fn().mockResolvedValue(undefined);expect(await deliverBugReports({store,send})).toEqual({claimed:1,sent:1,failed:0,skipped:0});expect(send).toHaveBeenCalledWith(job);expect(store).toHaveBeenLastCalledWith({action:'ack',organizationId:'org',id:job.id,leaseToken:'lease',outcome:'sent'})})
 it.each([['ThrottlingException','retry'],['MessageRejected','failed'],['TimeoutError','uncertain']])('records %s as %s',async(name,outcome)=>{const store=vi.fn().mockResolvedValueOnce({jobs:[job]}).mockResolvedValue({updated:true}),send=vi.fn().mockRejectedValue(Object.assign(new Error('redacted'),{name}));await deliverBugReports({store,send});expect(store).toHaveBeenLastCalledWith(expect.objectContaining({outcome}))})
 it('requires a successful lease acknowledgement',async()=>{const store=vi.fn().mockResolvedValueOnce({jobs:[job]}).mockResolvedValueOnce({updated:true}).mockResolvedValueOnce({updated:false});await expect(deliverBugReports({store,send:vi.fn().mockResolvedValue(undefined)})).rejects.toThrow('acknowledgement')})
 it('renders the report, reporter and page link as plain text',()=>{const email=bugReportEmail(job,'https://studio.test');expect(email.subject).toBe('StudioStack bug report: Save fails');expect(email.text).toContain('From: Member <member@example.edu>');expect(email.text).toContain('https://studio.test/inventory/');expect(email.text).toContain('Clicking save\ndoes nothing.')})
 it('labels feature requests in the subject and body',()=>{const email=bugReportEmail({...job,kind:'feature',title:'Bulk checkout'},'https://studio.test');expect(email.subject).toBe('StudioStack feature request: Bulk checkout');expect(email.text.startsWith('Feature request · Studio')).toBe(true)})
 it('keeps the subject on one line',()=>{expect(bugReportEmail({...job,title:'Save\nfails'},'https://studio.test').subject).toBe('StudioStack bug report: Save fails')})
 it('accepts only claim and delivery outcomes',()=>{expect(bugReportOutboxRequest({action:'claim'})).toEqual({action:'claim'});expect(()=>bugReportOutboxRequest({action:'ack',organizationId:job.id,id:job.id,leaseToken:job.id,outcome:'skipped'})).toThrow();expect(()=>bugReportOutboxRequest({action:'claim',extra:1})).toThrow()})
})
