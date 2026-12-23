import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SoftHolds from './SoftHolds'
import { emptyBrief, type ProductionBrief } from '../../types/production'
// Form tests type dates; the calendar itself is covered by DateField.test.tsx.
vi.mock('../../components/workspace/DateField',()=>import('../../test-utils/plainDateField'))

function brief(overrides: Partial<ProductionBrief> = {}): ProductionBrief {
  const data = emptyBrief()
  data.productionTypes = ['Photography']
  data.fields.proposedStart = '2027-03-10'; data.fields.proposedEnd = '2027-03-11'
  return { id: 'b', organizationId: 'o', ownerId: 'u', ownerName: 'U', status: 'submitted', version: 1, submission: 1, data, shootStartsAt: null, shootEndsAt: null, createdAt: '', updatedAt: '', events: [], attachments: [], ...overrides }
}

describe('Soft holds', () => {
  it('shows one projected day and saves both all-day boundaries at UTC midnight', async () => {
    const b = brief(), onAction = vi.fn()
    b.data.fields.proposedEnd = b.data.fields.proposedStart
    render(<SoftHolds brief={b} canPropose disabled={false} onAction={onAction} />)
    expect(screen.getByRole('listitem')).toHaveTextContent(/^Mar 10, 2027 \(Unconfirmed\)/)
    await userEvent.click(screen.getByRole('button', { name: 'Save date proposals' }))
    expect(onAction).toHaveBeenCalledWith({action:'propose_dates', softHolds:[{
      id:expect.any(String), allDay:true, startsAt:'2027-03-10T00:00:00.000Z', endsAt:'2027-03-11T00:00:00.000Z',
    }]})
  })
  it('leaves timed proposals unchanged', async () => {
    const timed = { id: 'h1', startsAt: '2027-03-10T14:00:00.000Z', endsAt: '2027-03-10T18:00:00.000Z' }
    const onAction = vi.fn()
    render(<SoftHolds brief={brief({softHolds:[timed]})} canPropose disabled={false} onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save date proposals' }))
    expect(onAction).toHaveBeenCalledWith({action:'propose_dates',softHolds:[timed]})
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
