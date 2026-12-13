'use client'
import { useState, type AnimationEventHandler } from 'react'

/**
 * A label that changes in place ("Save" → "Saving…" → "Save"). Keyed by its text, so each new label settles in from
 * a soft blur instead of snapping. The first label renders still; only later changes animate. Place it inside a stable
 * element (the button, the live region), so those keep their node and screen readers keep announcing.
 */
export function SwapText({ children, className = '', onAnimationEnd }: { children: string; className?: string; onAnimationEnd?: AnimationEventHandler<HTMLSpanElement> }) {
  const [initial] = useState(children), [changed, setChanged] = useState(false)
  if (!changed && children !== initial) setChanged(true)
  return <span key={children} className={`${changed ? 'ws-swap ' : ''}${className}`.trim() || undefined} onAnimationEnd={onAnimationEnd}>{children}</span>
}
