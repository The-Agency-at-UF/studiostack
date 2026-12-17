import {describe,it,expect,vi} from 'vitest'
import {alertEmail,deliverAppAlerts} from '../../backend/alerts/delivery'
const job={id:'id',organizationId:'org',recipientIssuer:'issuer',recipientSubject:'sub',title:'Return overdue',message:'Return gear.',targetPath:'/check-in-out/?reservation=id',leaseToken:'lease'}
describe('Equipment email delivery',()=>{
 it('skips sending when membership or email preference changed after claim',async()=>{const store=vi.fn().mockResolvedValueOnce({jobs:[job]}).mockResolvedValueOnce({allowed:false}).mockResolvedValueOnce({updated:true}),send=vi.fn();expect(await deliverAppAlerts({store,prepare:async()=>send})).toEqual({claimed:1,sent:0,failed:0,skipped:1});expect(send).not.toHaveBeenCalled();expect(store).toHaveBeenLastCalledWith(expect.objectContaining({outcome:'skipped'}))})
 it.each([['ThrottlingException','retry'],['MessageRejected','failed'],['TimeoutError','uncertain']])('handles %s without blindly resending',async(name,outcome)=>{const store=vi.fn().mockResolvedValueOnce({jobs:[job]}).mockResolvedValueOnce({allowed:true}).mockResolvedValueOnce({updated:true}),send=vi.fn().mockRejectedValue(Object.assign(new Error('redacted'),{name}));await deliverAppAlerts({store,prepare:async()=>send});expect(store).toHaveBeenLastCalledWith(expect.objectContaining({outcome}));expect(send).toHaveBeenCalledTimes(1)})
 it('requires a successful lease acknowledgement',async()=>{const store=vi.fn().mockResolvedValueOnce({jobs:[job]}).mockResolvedValueOnce({allowed:true}).mockResolvedValueOnce({updated:false});await expect(deliverAppAlerts({store,prepare:async()=>async()=>{}})).rejects.toThrow('acknowledgement')})
 it.each([
   ['/check-in-out/?reservation=id','View checkout'],
   ['/reservations/?reservation=id','Review reservation'],
   ['/report-summary/?report=id','View report'],
 ])('links to the correct equipment record for %s', (targetPath, label) => {
   const email = alertEmail({...job, targetPath, title: '<img> update', message:'A & B'},'https://studio.test')
   expect(email.html).toContain('alt="StudioStack"')
   expect(email.html).toContain('href="https://studio.test'+targetPath+'"')
   expect(email.html).toContain(label+'</a>')
   expect(email.html).toContain('&lt;img&gt; update')
   expect(email.html).toContain('A &amp; B')
   expect(email.html).toContain('Account → Notifications')
 })
 it('keeps both email formats on the workspace site', () => {
   const email = alertEmail({...job,targetPath:'//unrelated.invalid/example'},'https://studio.test')
   expect(email.text).toContain('https://studio.test/alerts/')
   expect(email.html).not.toContain('unrelated.invalid')
 })
 it('renders a plain-text alternative with the app link and preference destination',()=>{expect(alertEmail(job,'https://studio.test')).toMatchObject({subject:'StudioStack: Return overdue',text:expect.stringContaining('https://studio.test/check-in-out/?reservation=id')})})
})

it('LOGIC-015: retries a transient directory error without crossing the alert send boundary',async()=>{
 const store=vi.fn().mockResolvedValueOnce({jobs:[job]}).mockResolvedValue({updated:true})
 const prepare=vi.fn().mockRejectedValue(new Error('Directory temporarily unavailable'))
 await deliverAppAlerts({store,prepare})
 expect(prepare).toHaveBeenCalledOnce()
 expect(store).not.toHaveBeenCalledWith(expect.objectContaining({action:'authorize'}))
 expect(store).toHaveBeenLastCalledWith(expect.objectContaining({action:'ack',outcome:'retry'}))
})
