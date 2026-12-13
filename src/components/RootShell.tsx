'use client'

import type { ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import AppShell from './AppShell'

// The public site under /about/ renders without the workspace session, sign-in redirects or app header.
const isPublicSite = (pathname: string | null) => /^\/about(\/|$)/.test(pathname ?? '')

export default function RootShell({ children }: { children: ReactNode }) {
  return isPublicSite(usePathname()) ? children : <AppShell>{children}</AppShell>
}
