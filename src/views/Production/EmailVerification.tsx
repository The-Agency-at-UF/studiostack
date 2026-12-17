import { Button, Notice } from '../../components/workspace/WorkspaceUI'
import { useEffect, useState } from 'react'
import { confirmEmailCode, emailStatus, sendEmailCode } from '../../auth/emailVerification'
import { useToast } from '../../components/workspace/Toast'
export default function EmailVerification({ getAccessToken }: { getAccessToken: () => Promise<string> }) {
  const [email,setEmail]=useState(''),[verified,setVerified]=useState(true),[sent,setSent]=useState(false),[code,setCode]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const toast=useToast()
  useEffect(()=>{let active=true;emailStatus(getAccessToken).then(status=>{if(!active)return;setEmail(status.email);setVerified(status.verified)}).catch(()=>{if(active)setError('Email verification could not be checked. Sign in again before enabling email updates.')});return()=>{active=false}},[getAccessToken])
  if(verified && !error)return null
  const send = email && !verified && !sent && <Button disabled={busy} onClick={()=>{setBusy(true);setError('');sendEmailCode(getAccessToken).then(()=>{setSent(true);toast.success(`Verification code sent to ${email}.`,{id:'email-verification'})}).catch(()=>setError('The verification email could not be sent. Try again or contact your administrator.')).finally(()=>setBusy(false))}}>Send verification code</Button>
  return <section className="production-email-verification">
    <Notice kind="warning" action={send}>
      <h2>Verify your sign-in email</h2>
      Organization invitations and email updates use your verified sign-in address{email?` (${email})`:''}.
    </Notice>
    {error&&<Notice compact kind="error">{error}</Notice>}
    {email&&!verified&&sent&&<form noValidate onSubmit={e=>{e.preventDefault();setBusy(true);setError('');confirmEmailCode(getAccessToken,code).then(()=>{setVerified(true);setSent(false);toast.success('Email verified.',{id:'email-verification'})}).catch(()=>setError('The code is invalid or expired. Send a new code and try again.')).finally(()=>setBusy(false))}}><label>Email verification code<input value={code} onChange={e=>setCode(e.target.value)} autoComplete="one-time-code" maxLength={12} required /></label><Button type="submit" variant="primary" disabled={busy||!code.trim()}>Verify email</Button><Button disabled={busy} onClick={()=>{setCode('');setBusy(true);setError('');sendEmailCode(getAccessToken).then(()=>{setSent(true);toast.success(`Verification code sent to ${email}.`,{id:'email-verification'})}).catch(()=>setError('The verification email could not be sent. Try again or contact your administrator.')).finally(()=>setBusy(false))}}>Send a new code</Button></form>}
  </section>
}
