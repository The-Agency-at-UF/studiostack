import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AppSessionProvider } from '../../context/AppSessionContext'
import Resources from './Resources'

afterEach(cleanup)

function view(selectedOrganizationId: string) {
  return <AppSessionProvider value={{
    email: '', isAdmin: false, setEmail: vi.fn(), setIsAdmin: vi.fn(), mode: 'authenticated',
    selectedOrganizationId,
    organizations: [
      { id: 'agency', slug: 'agency-uf', name: 'The Agency at UF', role: 'production' },
      { id: 'other', slug: 'other', name: 'Other', role: 'production' },
    ],
  }}><Resources /></AppSessionProvider>
}

it('lists Production leadership first and keeps guides available across workspaces', () => {
  const { rerender } = render(view('agency'))
  const contacts = screen.getByRole('region', { name: 'Department contacts' })
  expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent('Department contacts')
  expect(within(contacts).getAllByRole('heading', { level: 3 }).map(h => h.textContent))
    .toEqual(['Production', 'Client Services', 'Development'])
  const [production, clientServices, development] = within(contacts).getAllByRole('list')
  for (const [name, role] of [
    ['Allison Petruska', 'Department Manager'],
    ['Dahlia Harris', 'Production Lead'],
    ['Andrew Chung', 'Post-Production Lead'],
    ['Rafael Diniz', 'Lead Producer'],
  ]) {
    const row = within(production).getByText(name).closest('li')!
    expect(row).toHaveTextContent(role)
    expect(within(row).getByRole('link')).toHaveAccessibleName(`Open ${name} on Slack`)
  }
  expect(within(clientServices).getAllByText('Department Manager')).toHaveLength(2)
  expect(within(development).getAllByRole('paragraph').map(p => p.textContent))
    .toEqual(['Department Manager', 'Full Stack Developer', 'Developer', 'Developer', 'Developer'])
  const links = within(development).getAllByRole('link')
  expect(links).toHaveLength(5)
  for (const name of ['Hiral', 'Roger', 'Paolo', 'Andy', 'Litzy']) {
    expect(within(development).getByRole('link', { name: new RegExp(name) }).getAttribute('href'))
      .toMatch(/^https:\/\/theagencyuf\.slack\.com\/team\/U\w+$/)
  }
  rerender(view('other'))
  expect(contacts).not.toBeInTheDocument()
  expect(screen.getByText('Official forms & creative guide')).toBeInTheDocument()
})
