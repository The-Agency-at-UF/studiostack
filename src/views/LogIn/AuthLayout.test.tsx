import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it } from 'vitest'
import AuthLayout from './AuthLayout'

beforeEach(() => localStorage.clear())
it('names the background control by what it will do next', async () => {
  const user = userEvent.setup()
  render(<AuthLayout><h1 id="login-title">Sign in</h1></AuthLayout>)
  await user.click(screen.getByRole('button', { name: 'Pause background animation' }))
  expect(screen.getByRole('main')).toHaveAttribute('data-motion-paused', 'true')
  await user.click(screen.getByRole('button', { name: 'Resume background animation' }))
  expect(screen.getByRole('button', { name: 'Pause background animation' })).toBeInTheDocument()
})
