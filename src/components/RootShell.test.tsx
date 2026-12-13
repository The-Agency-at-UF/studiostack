import type { ReactNode } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import RootShell from './RootShell'

const mocks = vi.hoisted(() => ({ pathname: '/about/' as string | null }))
vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }))
vi.mock('./AppShell', () => ({ default: ({ children }: { children: ReactNode }) => <div data-testid="app-shell">{children}</div> }))

const wrapped = (path: string | null) => {
  mocks.pathname = path
  render(<RootShell><p>Page</p></RootShell>)
  const shell = screen.queryByTestId('app-shell') !== null
  cleanup()
  return shell
}

describe('RootShell', () => {
  afterEach(cleanup)

  it('renders the public site without the workspace shell', () => {
    for (const path of ['/about', '/about/', '/about/product-tour/', '/about/spotlight/']) expect(wrapped(path)).toBe(false)
  })

  it('keeps every other page inside the workspace shell', () => {
    for (const path of ['/', '/aboutus/', '/login/', '/welcome/', '/inventory/', null]) expect(wrapped(path)).toBe(true)
  })
})
