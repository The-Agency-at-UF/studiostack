import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// Each page has its own title, so tabs, history and screen readers can tell pages apart.
export const metadata: Metadata = { title: { default: 'Briefs & production', template: '%s · StudioStack' } }

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
