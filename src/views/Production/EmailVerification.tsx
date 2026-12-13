import { useEffect, useState } from 'react'
import { confirmEmailCode, emailStatus, sendEmailCode } from '../../auth/emailVerification'
import { useToast } from '../../components/workspace/Toast'
import { Button, Field, FieldError, Notice } from '../../components/workspace/WorkspaceUI'

/** Inline verification for the signed-in email, built from the workspace Notice. Renders nothing once verified; a failed status check shows a warning with a retry. */
export default function EmailVerification({ getAccessToken }: { getAccessToken: () => Promise<string> }) {
  const [email,setEmail]=useState(''),[verified,setVerified]=useState(true),[sent,setSent]=useState(false),[code,setCode]=useState(''),[busy,setBusy]=useState(false),[codeError,setCodeError]=useState('')
  const toast=useToast()
  const [checkFailed,setCheckFailed]=useState(false),[attempt,setAttempt]=useState(0)
  useEffect(()=>{let active=true;emailStatus(getAccessToken).then(status=>{if(!active)return;setCheckFailed(false);setEmail(status.email);setVerified(status.verified)}).catch(()=>{if(active)setCheckFailed(true)}).finally(()=>{if(active)setBusy(false)});return()=>{active=false}},[getAccessToken,attempt])
  if(checkFailed)return <Notice kind="warning" action={<Button disabled={busy} onClick={()=>{setBusy(true);setAttempt(n=>n+1)}}>{busy?'Checking…':'Check again'}</Button>}><strong>Email verification couldn’t be checked.</strong> Sign in again before turning on email updates.</Notice>
  if(verified||!email)return null
  const send=()=>{setBusy(true);setCodeError('');setCode('');sendEmailCode(getAccessToken).then(()=>{setSent(true);toast.success(`Verification code sent to ${email}.`,{id:'email-verification'})}).catch(()=>toast.error('The verification email could not be sent. Try again or contact your administrator.',{id:'email-verification'})).finally(()=>setBusy(false))}
  const confirm=()=>{setBusy(true);setCodeError('');confirmEmailCode(getAccessToken,code).then(()=>{setVerified(true);setSent(false);toast.success('Email verified.',{id:'email-verification'})}).catch(()=>setCodeError('The code is invalid or expired. Send a new code and try again.')).finally(()=>setBusy(false))}
  if(!sent)return <Notice kind="warning" action={<Button disabled={busy} onClick={send}>Send verification code</Button>}><strong>Verify your email.</strong> Invitations and email updates go to {email} once it’s verified.</Notice>
  return <form className="email-verification-form" noValidate onSubmit={e=>{e.preventDefault();confirm()}}>
    <Field label="Email verification code"><input value={code} onChange={e=>setCode(e.target.value)} autoComplete="one-time-code" maxLength={12} required aria-invalid={!!codeError} aria-describedby={codeError?'email-verification-error':undefined} /></Field>
    {codeError&&<FieldError id="email-verification-error">{codeError}</FieldError>}
    <div className="email-verification-actions"><Button type="submit" variant="primary" disabled={busy||!code.trim()}>Verify email</Button><Button disabled={busy} onClick={send}>Send a new code</Button></div>
  </form>
}
