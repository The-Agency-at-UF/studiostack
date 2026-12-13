import { act, render, renderHook, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { usePaged } from './usePaged'
import { ShowMore } from './WorkspaceUI'

it('shows a long list a page at a time and starts over when the filter changes', () => {
  const items = Array.from({ length: 120 }, (_, i) => i)
  const { result, rerender } = renderHook(({ key }) => usePaged(items, 50, key), { initialProps: { key: 'a' } })
  expect(result.current.shown).toHaveLength(50)
  expect(result.current.remaining).toBe(70)
  act(() => result.current.more())
  expect(result.current.shown).toHaveLength(100)
  expect(result.current.next).toBe(20)
  rerender({ key: 'b' })
  expect(result.current.shown).toHaveLength(50)
})

it('labels the next page and what is left', () => {
  const more = vi.fn()
  render(<ShowMore remaining={1234} next={50} onMore={more} noun="items" />)
  screen.getByRole('button', { name: 'Show 50 more items · 1,234 left' }).click()
  expect(more).toHaveBeenCalledOnce()
  render(<ShowMore remaining={0} next={0} onMore={more} noun="items" />)
})
