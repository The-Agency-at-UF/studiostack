import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import Organization, { resetOrganizationPreview } from './Organization'
beforeEach(resetOrganizationPreview)

describe('Organization preview', () => {
  it('opens settings directly from the account settings route', () => {
    render(<Organization isAdmin initialTab="settings" />)
    expect(screen.getByLabelText('Organization name')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true')
  })

  it('keeps dialogs open in strict mode and restores keyboard focus', async () => {
    const user = userEvent.setup()
    render(<StrictMode><Organization isAdmin /></StrictMode>)
    const trigger = screen.getByRole('button', { name: 'Invite member' })
    await user.click(trigger)
    expect(screen.getByRole('dialog', { name: 'Invite a member' })).toBeInTheDocument()
    expect(screen.getByLabelText('Full name')).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('labels the prototype and restricts the admin preview', () => {
    const { rerender } = render(<Organization isAdmin={true} />)
    expect(screen.getByText('UI preview')).toBeInTheDocument()
    expect(screen.getByText(/Changes reset when you refresh the page/)).toBeInTheDocument()
    rerender(<Organization isAdmin={false} />)
    expect(screen.getByText(/must be an admin/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Invite member' })).not.toBeInTheDocument()
  })

  it('searches and filters members', async () => {
    const user = userEvent.setup()
    render(<Organization isAdmin />)
    await user.type(screen.getByRole('textbox', { name: 'Search members' }), 'jamie')
    expect(screen.getByText('Jamie Park')).toBeInTheDocument()
    expect(screen.queryByText('Morgan Lee')).not.toBeInTheDocument()
    await user.clear(screen.getByRole('textbox', { name: 'Search members' }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by status' }), 'Invited')
    expect(screen.getByText('Taylor Chen')).toBeInTheDocument()
    expect(screen.queryByText('Jamie Park')).not.toBeInTheDocument()
  })

  it('creates a preview invitation and records it in activity', async () => {
    const user = userEvent.setup()
    render(<Organization isAdmin />)
    await user.click(screen.getByRole('button', { name: 'Invite member' }))
    const dialog = screen.getByRole('dialog', { name: 'Invite a member' })
    await user.type(within(dialog).getByLabelText('Full name'), 'Avery Test')
    await user.type(within(dialog).getByLabelText('Email address'), 'avery@example.com')
    await user.click(within(dialog).getByRole('button', { name: 'Create preview invitation' }))
    expect(screen.getByText('Avery Test')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('No email was sent')
    await user.click(screen.getByRole('tab', { name: 'Activity' }))
    expect(screen.getAllByText(/Preview invitation created for Avery Test/).length).toBeGreaterThan(0)
  })

  it('rejects duplicate organization invitations', async () => {
    const user = userEvent.setup()
    render(<Organization isAdmin />)
    await user.click(screen.getByRole('button', { name: 'Invite member' }))
    await user.type(screen.getByLabelText('Full name'), 'Duplicate')
    await user.type(screen.getByLabelText('Email address'), 'MORGAN@example.com')
    await user.click(screen.getByRole('button', { name: 'Create preview invitation' }))
    expect(screen.getByRole('alert')).toHaveTextContent('already in this organization')
  })

  it('protects the last active administrator from demotion and suspension', async () => {
    const user = userEvent.setup()
    render(<Organization isAdmin />)
    await user.click(screen.getByRole('button', { name: 'Change role for Morgan Lee' }))
    expect(screen.getByRole('option', { name: 'Production' })).toBeDisabled()
    expect(screen.getByText(/only active administrator/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close dialog' }))
    expect(screen.getByRole('button', { name: 'Suspend Morgan Lee' })).toBeDisabled()
  })

  it('groups administrators above members', () => {
    render(<Organization isAdmin />)
    expect(within(screen.getByRole('region', { name: 'Admin' })).getByText('Morgan Lee')).toBeInTheDocument()
    const members = within(screen.getByRole('region', { name: 'Members' }))
    expect(members.getByText('Alex Rivera')).toBeInTheDocument()
    expect(members.queryByText('Morgan Lee')).not.toBeInTheDocument()
  })

  it('moves a promoted member into the Admin section, then suspends or restores them', async () => {
    const user = userEvent.setup()
    render(<Organization isAdmin />)
    await user.click(screen.getByRole('button', { name: 'Change role for Alex Rivera' }))
    await user.selectOptions(screen.getByLabelText('Organization role'), 'Administrator')
    await user.click(screen.getByRole('button', { name: 'Save role' }))
    expect(within(screen.getByRole('region', { name: 'Members' })).queryByText('Alex Rivera')).not.toBeInTheDocument()
    const row = within(screen.getByRole('region', { name: 'Admin' })).getByText('Alex Rivera').closest('li')!
    await user.click(screen.getByRole('button', { name: 'Suspend Alex Rivera' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^(Suspend|Restore) Alex Rivera$|^Revoke invitation$/ }))
    expect(within(row).getByText('Suspended')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Restore Alex Rivera' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^(Suspend|Restore) Alex Rivera$|^Revoke invitation$/ }))
    expect(within(row).getByText('Active')).toBeInTheDocument()
  })

  it('revokes an invitation after confirmation', async () => {
    const user = userEvent.setup()
    render(<Organization isAdmin />)
    await user.click(screen.getByRole('button', { name: 'Revoke invitation for Taylor Chen' }))
    await user.click(screen.getByRole('button', { name: 'Keep as is' }))
    expect(screen.getByText('Taylor Chen')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Revoke invitation for Taylor Chen' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^(Suspend|Restore) Alex Rivera$|^Revoke invitation$/ }))
    expect(screen.queryByText('Taylor Chen')).not.toBeInTheDocument()
  })

  it('saves preview settings', async () => {
    const user = userEvent.setup()
    render(<Organization isAdmin />)
    await user.click(screen.getByRole('tab', { name: 'Settings' }))
    await user.clear(screen.getByLabelText('Organization name'))
    await user.type(screen.getByLabelText('Organization name'), 'UF Preview Studio')
    await user.click(screen.getByRole('button', { name: 'Save preview settings' }))
    expect(screen.getByRole('heading', { name: 'UF Preview Studio' })).toBeInTheDocument()
    expect(screen.getByText('Not connected')).toBeInTheDocument()
  })
})

describe('Organization preview changes', () => {
  it('keeps changes when the page is opened again and follows a rename', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<Organization isAdmin />)
    await user.click(screen.getByRole('tab', { name: 'Settings' }))
    const name = screen.getByLabelText('Organization name')
    await user.clear(name); await user.type(name, 'Renamed Org')
    await user.click(screen.getByRole('button', { name: /Save preview settings/ }))
    unmount()
    render(<Organization isAdmin />)
    expect(screen.getByRole('heading', { name: 'Renamed Org' })).toBeInTheDocument()
    expect(screen.getByText('RO')).toBeInTheDocument()
  })
  it('explains why a blank name is not saved', async () => {
    const user = userEvent.setup()
    render(<Organization isAdmin />)
    await user.click(screen.getByRole('tab', { name: 'Settings' }))
    const name = screen.getByLabelText('Organization name')
    await user.clear(name); await user.type(name, '   ')
    await user.click(screen.getByRole('button', { name: /Save preview settings/ }))
    expect(name).toHaveAccessibleDescription('Enter an organization name.')
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(name).toHaveFocus()
  })
  it('explains a reservation length outside 1 to 30 days under its field', async () => {
    const user = userEvent.setup()
    render(<Organization isAdmin />)
    await user.click(screen.getByRole('tab', { name: 'Settings' }))
    const days = screen.getByLabelText('Default reservation length (days)')
    await user.clear(days); await user.type(days, '-2')
    await user.click(screen.getByRole('button', { name: /Save preview settings/ }))
    expect(days).toHaveAccessibleDescription('Choose a reservation length from 1 to 30 days.')
  })
  it('explains a malformed invitation email under its field', async () => {
    const user = userEvent.setup()
    render(<Organization isAdmin />)
    await user.click(screen.getByRole('button', { name: 'Invite member' }))
    await user.type(screen.getByLabelText('Full name'), 'New Person')
    await user.type(screen.getByLabelText('Email address'), 'new@example')
    await user.click(screen.getByRole('button', { name: 'Create preview invitation' }))
    expect(screen.getByLabelText('Email address')).toHaveAccessibleDescription('Enter a full email address, like name@school.edu.')
    expect(screen.getByLabelText('Email address')).toHaveFocus()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
