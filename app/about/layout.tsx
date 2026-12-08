import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { Instrument_Serif, Libre_Franklin } from 'next/font/google'
import SiteNav from '../../src/views/About/SiteNav'
import { SiteFooter } from '../../src/views/About/Site'

// Libre Franklin stands in for Gentona (the brand book's Franklin Gothic alternate) until licensed files are added.
const franklin = Libre_Franklin({ subsets: ['latin'], variable: '--font-franklin', display: 'swap' })
const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: 'italic', variable: '--font-accent', display: 'swap' })

export const metadata: Metadata = {
  title: { default: 'Studio Stack | The shared production desk', template: '%s | Studio Stack' },
  description: 'Studio Stack is the shared production desk for agencies and studios: reserve gear, scan it in and out, report problems and see how production resources get used.',
  openGraph: { siteName: 'Studio Stack' },
}

export default function AboutLayout({ children }: { children: ReactNode }) {
  return <div className={`site ${franklin.variable} ${serif.variable}`}>
    <a className="skip-link" href="#site-main">Skip to content</a>
    <SiteNav />
    <main id="site-main">{children}</main>
    <SiteFooter />
  </div>
}
