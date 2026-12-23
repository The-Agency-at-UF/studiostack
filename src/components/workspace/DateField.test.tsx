import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { DateField } from './DateField'

function Example({ initial, withTime, min }: { initial: string; withTime?: boolean; min?: string }) {
  const [value, setValue] = useState(initial)
  return <><DateField label="Due" value={value} onChange={setValue} withTime={withTime} min={min} /><output>{value}</output></>
}
const day = (name: string) => screen.findByRole('button', { name })

it('picks a day, closes and returns focus to the field', async () => {
  const user = userEvent.setup()
  render(<Example initial="2027-03-30" />)
  const field = screen.getByLabelText('Due')
  expect(field).toHaveTextContent('Mar 30, 2027')
  await user.click(field)
  await user.click(await day('Mar 12, 2027'))
  expect(screen.getByRole('status')).toHaveTextContent('2027-03-12')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(field).toHaveFocus()
})

it('moves by arrow key into another month, stops at the earliest day and closes on Escape', async () => {
  const user = userEvent.setup()
  render(<Example initial="2027-03-30" min="2027-03-29" />)
  const field = screen.getByLabelText('Due')
  await user.click(field)
  expect(await day('Mar 30, 2027')).toHaveFocus()
  expect(await day('Mar 28, 2027')).toBeDisabled()
  await user.keyboard('{ArrowUp}')
  expect(await day('Mar 30, 2027')).toHaveFocus()
  await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
  expect(await day('Apr 20, 2027')).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(field).toHaveFocus()
  expect(screen.getByRole('status')).toHaveTextContent('2027-03-30')
})

it('keeps the time when the day changes, offers odd saved times and clears', async () => {
  const user = userEvent.setup()
  render(<Example initial="2027-03-30T10:07" withTime />)
  await user.click(screen.getByLabelText('Due'))
  await user.click(await day('Mar 31, 2027'))
  expect(screen.getByRole('status')).toHaveTextContent('2027-03-31T10:07')
  await user.selectOptions(screen.getByLabelText('Time'), '14:30')
  expect(screen.getByRole('status')).toHaveTextContent('2027-03-31T14:30')
  await user.click(screen.getByRole('button', { name: 'Clear' }))
  expect(screen.getByRole('status')).toBeEmptyDOMElement()
  expect(screen.getByLabelText('Due')).toHaveTextContent('Choose a date and time')
})
