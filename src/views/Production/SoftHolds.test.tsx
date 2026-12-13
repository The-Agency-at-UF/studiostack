import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SoftHolds, { localHolds } from './SoftHolds'
import { emptyBrief, type ProductionBrief } from '../../types/production'

function brief(overrides: Partial<ProductionBrief> = {}): ProductionBrief {
  const data = emptyBrief()
  data.fields.proposedStart = '2027-03-10'; data.fields.proposedEnd = '2027-03-11'
  return { id: 'b', organizationId: 'o', ownerId: 'u', ownerName: 'U', status: 'submitted', version: 1, submission: 1, data, shootStartsAt: null, shootEndsAt: null, createdAt: '', updatedAt: '', events: [], attachments: [], ...overrides }
}
const local = (iso: string) => { const d = new Date(iso); return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()] }

describe('Soft holds', () => {
  it('reads a date-only projected window as local calendar days in any timezone', () => {
    const [hold] = localHolds([{ id: 'projected', startsAt: '2027-03-10T00:00:00.000Z', endsAt: '2027-03-12T00:00:00.000Z' }])
    expect(local(hold.startsAt)).toEqual([2027, 3, 10, 0])
    expect(local(hold.endsAt)).toEqual([2027, 3, 12, 0])
  })
  it('leaves timed proposals unchanged', () => {
    const timed = { id: 'h1', startsAt: '2027-03-10T14:00:00.000Z', endsAt: '2027-03-10T18:00:00.000Z' }
    expect(localHolds([timed])).toEqual([timed])
  })
  it('does not send proposals while an unadded hold is still entered', async () => {
    const onAction = vi.fn(), user = userEvent.setup()
    render(<SoftHolds brief={brief()} canPropose disabled={false} onAction={onAction} />)
    await user.type(screen.getByLabelText('Soft hold starts'), '2027-03-12T09:00')
    await user.click(screen.getByRole('button', { name: 'Save date proposals' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Add the soft hold you entered')
    expect(onAction).not.toHaveBeenCalled()
  })
  it('labels the hold that became the confirmed shoot', () => {
    const hold = { id: 'h1', startsAt: '2027-03-10T14:00:00.000Z', endsAt: '2027-03-10T18:00:00.000Z' }
    render(<SoftHolds brief={brief({ softHolds: [hold, { id: 'h2', startsAt: '2027-03-11T14:00:00.000Z', endsAt: '2027-03-11T18:00:00.000Z' }], shootStartsAt: hold.startsAt, shootEndsAt: hold.endsAt })} canPropose={false} disabled={false} onAction={vi.fn()} />)
    const items = screen.getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('(Confirmed)')
    expect(items[1]).toHaveTextContent('(Unconfirmed)')
  })
})
