'use client'
import { useEffect, useState } from 'react'

/**
 * Shows a long list a page at a time, so thousands of rows never render at once.
 * The page count resets when `resetKey` changes (for example a new search or filter).
 */
export function usePaged<T>(items: T[], pageSize = 50, resetKey: unknown = undefined) {
  const [pages, setPages] = useState(1)
  useEffect(() => { setPages(1) }, [resetKey])
  const shown = items.slice(0, pages * pageSize)
  const remaining = Math.max(0, items.length - shown.length)
  return { shown, remaining, more: () => setPages(p => p + 1), next: Math.min(pageSize, remaining) }
}
