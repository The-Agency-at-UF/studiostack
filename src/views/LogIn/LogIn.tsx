'use client'
import {Notice} from '../../components/workspace/WorkspaceUI'
import { roleLabel } from '../../format'

import type {ReactNode} from 'react'
import Link from 'next/link'
import { HiOutlineArrowRight, HiOutlineLockClosed, HiOutlineCheckCircle, HiOutlineBuildingOffice2 } from 'react-icons/hi2'
import { FcGoogle } from 'react-icons/fc'
import { SiApple } from 'react-icons/si'
import type { ApiOrganization } from '../../types/database-api'
import type { LoginProvider, LoginProviderOption } from '../../auth/providers'
import AuthLayout from './AuthLayout'

const providerButtons = [
  { id: 'google', label: 'Continue with Google', Icon: FcGoogle },
  { id: 'apple', label: 'Continue with Apple', Icon: SiApple },
  { id: 'saml', label: 'Institutional SSO', Icon: HiOutlineBuildingOffice2 },
] as const

interface LoginProps {
  onSignIn: (provider?: LoginProvider) => void | Promise<void>
  providers?: LoginProviderOption[]
  onSignOut?: () => void | Promise<void>
  busy?: boolean
  error?: string
  configured?: boolean
  authenticated?: boolean
  label?: string
  organizations?: ApiOrganization[]
  selectedOrganizationId?: string
  accountActions?:ReactNode
  accountSignIn?:ReactNode
  hideUnavailableProviders?:boolean
  accessSection?:string
  accessHeading?:string
  accessDescription?:string
  /** Opens the local preview workspace. Passed only in development builds. */
  onPreview?:()=>void
}
export default function LogIn({ onSignIn, onSignOut, providers = [], busy = false, error, configured = true, authenticated = false, label, organizations = [],selectedOrganizationId,accountActions,accountSignIn,hideUnavailableProviders=false,accessSection,accessHeading,accessDescription,onPreview }: LoginProps) {
  return <AuthLayout>
        <span className="login-section-number">{authenticated ? 'Your account' : accessSection??'Sign in'}</span>
        <h1 id="login-title">{authenticated ? 'You’re signed in.' : accessHeading??'Welcome back.'}</h1>
        <p className="login-description">{authenticated ? label : accessDescription??'Sign in to access your organization’s workspace.'}</p>
        {authenticated ? <>
          <div className="login-connected"><HiOutlineCheckCircle aria-hidden="true" /><span>Account connected securely</span></div>
          {organizations.length>0&&<div className="login-memberships">
            <h2>Your organizations</h2>
            {(()=>{const current=organizations.find(org=>org.id===selectedOrganizationId)??organizations[0];return <p className="login-workspace-current">{current.name} ({roleLabel(current.role)})</p>})()}
            {organizations.length>1&&<Link className="login-text-action" href="/account/">Switch workspace</Link>}
          </div>}
          {accountActions}
          {organizations.length > 0 && <Link className="login-primary" href="/production/">Open production <HiOutlineArrowRight aria-hidden="true" /></Link>}
          <p className="login-security-note">Your organization’s account, production and inventory records are live.</p>
          <button className="login-text-action" onClick={() => void onSignOut?.()}>Sign out of this account</button>
        </> : <>
          {(!hideUnavailableProviders||providers.some(p=>p.identityProvider))&&<>
          <div className="login-providers" role="group" aria-label="Sign-in options">
            {providerButtons.filter(p=>!hideUnavailableProviders||providers.some(option=>option.id===p.id&&option.identityProvider)).map(({ id, label: buttonLabel, Icon }) => {
              const connected = Boolean(providers.find(provider => provider.id === id)?.identityProvider)
              return <button key={id} type="button" className="login-provider" aria-label={buttonLabel}
                aria-describedby={!connected ? 'login-provider-status' : id === 'saml' ? 'login-saml-note' : undefined}
                disabled={busy || !configured || !connected} onClick={() => void onSignIn(id)}>
                <Icon className="login-provider-icon" aria-hidden="true" /><span>{buttonLabel}{id === 'saml' && <small>SAML (University or company)</small>}</span>
                {connected ? <HiOutlineArrowRight className="login-provider-arrow" aria-hidden="true" /> : <small className="login-provider-pending">Coming soon</small>}
              </button>
            })}
          </div>
          {!hideUnavailableProviders&&<p id="login-provider-status" className="login-provider-status">Options marked “Coming soon” are awaiting their provider connection.</p>}
          <p id="login-saml-note" className="login-sr-only">Sign in through your configured institution’s SAML provider. UF access requires UFIT approval.</p>
          <div className="login-divider"><span>or use your StudioStack account</span></div>
          </>}
          {accountSignIn&&error&&<Notice kind="error">{error}</Notice>}
          {accountSignIn??<><button type="button" className="login-primary" onClick={() => void onSignIn()} disabled={busy || !configured}>
            {busy ? <><span className="login-spinner" aria-hidden="true" />Connecting securely…</> : <>Continue to sign in <HiOutlineArrowRight aria-hidden="true" /></>}
          </button>
          {!configured && <p className="login-inline-note">Sign-in is not configured for this website address yet.</p>}
          {error && <Notice kind="error">{error}</Notice>}
          {busy && <p className="login-security-note" role="status">Connecting to secure sign-in. Please wait.</p>}
          <p className="login-password-note"><HiOutlineLockClosed aria-hidden="true" />Your password stays with the sign-in provider.</p></>}
          {onPreview&&<button type="button" className="login-text-action" onClick={onPreview}>Open local preview (development only)</button>}
        </>}
  </AuthLayout>
}
