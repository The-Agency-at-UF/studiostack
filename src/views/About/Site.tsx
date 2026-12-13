import Link from 'next/link'
import type { CSSProperties, ReactNode } from 'react'

/** Grainy brand form. Sits behind its section's content (z-index -1 in an isolated section). */
export function Blob({ shape = 'a', palette = 'purple', style }: { shape?: 'a' | 'b' | 'c'; palette?: 'purple' | 'warm' | 'lilac'; style: CSSProperties }) {
  return <div aria-hidden="true" className={`blob blob-${shape} blob-${palette}`} style={style} />
}

export type PhoneScreen = 'home' | 'scan' | 'book' | 'report' | 'admin'
const phoneAlt: Record<PhoneScreen, string> = {
  home: 'Studio Stack home screen with an overdue alert, the active reservation and upcoming bookings',
  scan: 'Scanning gear out: the camera view with a checklist of items on the booking',
  book: 'Booking gear: choosing items and quantities for a reservation',
  report: 'Reporting a problem with an item, with issue type, description and photo',
  admin: 'Admin view of what is going out and coming back today',
}
export function Phone({ screen, className = '' }: { screen: PhoneScreen; className?: string }) {
  return <img className={`phone ${className}`} src={`/about/phone-${screen}.webp`} alt={phoneAlt[screen]} width={786} height={1655} loading={screen === 'home' || screen === 'scan' ? 'eager' : 'lazy'} />
}

/** A heading with one phrase set in the italic serif accent. */
export function Accent({ text, accent }: { text: string; accent: string }) {
  const i = text.indexOf(accent)
  return i < 0 ? text : <>{text.slice(0, i)}<em>{accent}</em>{text.slice(i + accent.length)}</>
}

export function ButtonLink({ href, variant = 'primary', children }: { href: string; variant?: 'primary' | 'secondary' | 'light'; children: ReactNode }) {
  return <Link href={href} className={`btn btn-${variant}`}>{children}</Link>
}

export function Bullets({ items }: { items: string[] }) {
  return <ul className="bullets">{items.map(i => <li key={i}>{i}</li>)}</ul>
}

export function Stat({ value, label }: { value: string; label: string }) {
  return <div className="stat"><strong>{value}</strong><p>{label}</p></div>
}

export function Quote({ quote, name, role }: { quote: string; name: string; role: string }) {
  return <figure className="quote card">
    <blockquote>{quote}</blockquote>
    <figcaption><span className="avatar" aria-hidden="true" /><span><b>{name}</b><small>{role}</small></span></figcaption>
  </figure>
}

const footerColumns: [string, [string, string][]][] = [
  ['Product', [['Inventory', '/inventory/'], ['Reservations', '/reservations/'], ['QR check-out', '/check-in-out/'], ['Reports', '/reports/']]],
  ['Desk', [['Calendar', '/calendar/'], ['Teams', '/organization/'], ['Statistics', '/statistics/']]],
  ['Help', [['FAQ', '/about/#faq'], ['Product tour', '/about/product-tour/'], ['Log in', '/login/']]],
]

export function SiteFooter() {
  return <footer className="site-footer">
    <div className="site-wrap">
      <div className="site-footer-top">
        <div className="site-footer-brand">
          <Link href="/about/" className="site-brand">Studio Stack</Link>
          <p>The shared production desk for agencies and studios. Reserve it, scan it, return it.</p>
        </div>
        <div className="site-footer-cols">
          {footerColumns.map(([title, items]) => <div key={title}>
            <h2>{title}</h2>
            <ul>{items.map(([label, href]) => <li key={label}><Link href={href}>{label}</Link></li>)}</ul>
          </div>)}
        </div>
      </div>
      <div className="site-footer-bottom"><span>© 2026 Studio Stack</span><span>Started at The Agency at UF.</span></div>
    </div>
  </footer>
}
