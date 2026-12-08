'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

const links = [
  { href: '/about/', label: 'Overview' },
  { href: '/about/product-tour/', label: 'Product tour' },
  { href: '/about/spotlight/', label: 'Spotlight' },
  { href: '/about/#faq', label: 'FAQ' },
]

export default function SiteNav() {
  const path = (usePathname() ?? '').replace(/\/?$/, '/')
  return <header className="site-nav">
    <div className="site-wrap site-nav-inner">
      <Link href="/about/" className="site-brand">Studio Stack</Link>
      <nav aria-label="Site">
        {links.map(l => <Link key={l.href} href={l.href} aria-current={l.href === path ? 'page' : undefined}>{l.label}</Link>)}
      </nav>
      <div className="site-nav-actions">
        <Link href="/login/" className="btn btn-secondary btn-small">Log in</Link>
        <Link href="/login/" className="btn btn-primary btn-small">Reserve gear</Link>
      </div>
    </div>
  </header>
}
