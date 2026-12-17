import { TabPill } from './TabPill'
import { tabId, tabKeys, tabsPanelId } from './tabs'
import { HiOutlineCheckCircle, HiOutlineExclamationCircle, HiOutlineExclamationTriangle, HiOutlineInformationCircle } from 'react-icons/hi2'
import type { IconType } from 'react-icons'
import Link from 'next/link'
import { forwardRef } from 'react'
import { SwapText } from './SwapText'
import type { ButtonHTMLAttributes, ComponentProps, HTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react'

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return <header className="ws-page-header"><div><h1>{title}</h1></div>{actions && <div className="ws-actions">{actions}</div>}</header>
}
export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'danger-solid' | 'quiet' | 'link'
const buttonClass = (variant: ButtonVariant, className: string) => `ws-button ws-button-${variant} ${className}`.trim()
/** The one button primitive. Use variant="primary" for the single main action of a view. */
export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }>(function Button({ variant = 'secondary', className = '', type = 'button', children, ...props }, ref) {
  return <button ref={ref} type={type} className={buttonClass(variant, className)} {...props}>{typeof children === 'string' ? <SwapText>{children}</SwapText> : children}</button>
})
export { SwapText }
/** A "see everything" link beside a section heading; its chevron opens into an arrow on hover and focus. */
export function MoreLink({ children, ...props }: ComponentProps<typeof Link>) {
  return <Link className="ws-more-link" {...props}>{children}<svg className="ws-more-arrow" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path className="ws-more-arrow-stem" d="M3 8h9" /><path className="ws-more-arrow-head" d="M8 4l4 4-4 4" /></svg></Link>
}
/** A link that navigates but looks like a Button, e.g. "New reservation" in a page header. */
export function ButtonLink({ variant = 'secondary', className = '', ...props }: ComponentProps<typeof Link> & { variant?: ButtonVariant }) {
  return <Link className={buttonClass(variant, className)} {...props} />
}
const noticeIcons = {
  info: HiOutlineInformationCircle,
  success: HiOutlineCheckCircle,
  warning: HiOutlineExclamationTriangle,
  error: HiOutlineExclamationCircle,
}
/** Inline feedback. `action` sits at the end of the notice, e.g. a Retry button. */
export const Notice = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement> & {
  kind?: keyof typeof noticeIcons
  icon?: IconType
  compact?: boolean
  action?: ReactNode
}>(function Notice({ children, kind = 'info', icon: Icon = noticeIcons[kind], compact, action, className = '', ...props }, ref) {
  return <div ref={ref} className={`ws-notice ws-notice-${kind} ${compact ? 'ws-notice-compact ' : ''}${className}`.trim()} role={kind === 'error' ? 'alert' : 'status'} {...props}>
    <div className="ws-notice-content">
      <span className="ws-notice-icon" aria-hidden="true"><Icon /></span>
      <div className="ws-notice-body">{children}</div>
    </div>
    {action && <div className="ws-notice-action">{action}</div>}
  </div>
})
/** A read that failed. Never shown as an empty list or a zero count. */
export function LoadError({ what, message, onRetry, retrying = false }: { what: string; message: string; onRetry?: () => void; retrying?: boolean }) {
  return <Notice kind="error" action={onRetry && <Button onClick={onRetry} disabled={retrying}>{retrying ? 'Retrying…' : 'Retry'}</Button>}><strong>{what} couldn’t load.</strong> {message}</Notice>
}
/** Empty states say what is missing and what to do next; `action` holds the next step (a link or button). */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="ws-empty"><p className="ws-empty-title">{title}</p>{children && <div className="ws-empty-body">{children}</div>}{action && <div className="ws-empty-action">{action}</div>}</div>
}
/** Placeholder shaped like the content it stands in for; the label is announced to screen readers. */
export function Skeleton({ label, variant = 'text', count = 3 }: { label: string; variant?: 'text' | 'row' | 'tile'; count?: number }) {
  return <div className={`ws-skeleton ws-skeleton-${variant} ws-loading-delayed`} role="status"><span className="ws-sr-only">{label}</span>{Array.from({ length: count }, (_, i) => <span key={i} className="ws-skeleton-block" aria-hidden="true" />)}</div>
}
export function StatusLabel({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }) {
  return <span className={`ws-status ws-status-${tone}`}>{children}</span>
}
export function QueueSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="ws-queue"><div className="ws-section-heading"><h2>{title}</h2>{action}</div>{children}</section>
}

export function Field({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return <label className={`ws-field ${className}`}>{label}{children}</label>
}
/** The message under a field that failed validation. Point the input's aria-describedby at the same `id`. */
export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return <span className="ws-field-error" id={id}>{children}</span>
}
export function Select({ className = '', ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`ws-select ${className}`} {...props} />
}
/**
 * Views of one page (not separate pages: those are links with aria-current). Only the selected tab is a Tab
 * stop; arrows move between tabs. Wrap the switched content in <TabPanel label={label} active={active}>.
 */
export function WorkspaceTabs({ label, items, active, disabled, onChange, counts, className = '' }: { label: string; items: { value: string; label: string }[]; active: string; disabled?: boolean; onChange: (value: string) => void; counts?: Record<string, ReactNode>; className?: string }) {
  return <div className={`production-tabs ws-pill-tabs ${className}`.trim()} role="tablist" aria-label={label} onKeyDown={tabKeys}><TabPill id={label} />{items.map(item => <button key={item.value} type="button" role="tab" id={tabId(label, item.value)} aria-selected={active === item.value} aria-controls={tabsPanelId(label)} tabIndex={active === item.value ? 0 : -1} disabled={disabled} onClick={() => onChange(item.value)}>{item.label}{counts?.[item.value] !== undefined && <span className="inventory-tab-count"><span className="ws-sr-only">, </span>{counts[item.value]}</span>}</button>)}</div>
}
export function TabPanel({ label, active, children, className = '' }: { label: string; active: string; children: ReactNode; className?: string }) {
  return <div role="tabpanel" id={tabsPanelId(label)} aria-labelledby={tabId(label, active)} className={className || undefined}>{children}</div>
}
export function TableRegion({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return <div className={`ws-table-region ${className}`} role="region" aria-label={label} tabIndex={0}>{children}</div>
}
export function DetailPanel({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return <aside className={`ws-detail-panel ${className}`} aria-label={label}>{children}</aside>
}
