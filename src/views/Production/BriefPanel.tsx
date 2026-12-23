import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react'
import { HiXMark } from 'react-icons/hi2'
import { closeWithExit } from '../../components/workspace/closeWithExit'

/**
 * A side panel (a bottom sheet on phones) for reviewing a brief and reading its history.
 * Pass `at` to open it as a small popover beside that spot on wider screens.
 * Its contents stay mounted while it is closed, so a half-written comment survives closing it.
 */
export default function BriefPanel({ open, title, at, onClose, children }: { at?: { left: number; right: number; top: number }; open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null), trigger = useRef<HTMLElement | null>(null)
  const id = useId()
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) {
      trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      element.removeAttribute('data-closing')
      element.showModal()
    } else if (!open && element.open) {
      element.close()
      if (trigger.current?.isConnected) trigger.current.focus()
    }
  }, [open])
  useEffect(() => () => { dialog.current?.close() }, [])
  const dismiss = () => closeWithExit(dialog.current, onClose)
  // 360px popover plus an 8px gap; it flips to the left when the right side has no room.
  const left = at && (at.right + 384 <= window.innerWidth ? at.right + 8 : Math.max(16, at.left - 368))
  return <dialog ref={dialog} className={at ? 'brief-panel is-beside' : 'brief-panel'} style={at && { '--at-left': `${left}px`, '--at-top': `${at.top}px` } as CSSProperties} aria-labelledby={`${id}-title`}
    onCancel={event => { event.preventDefault(); dismiss() }}
    onClick={event => { if (event.target === event.currentTarget) dismiss() }}>
    <header><h2 id={`${id}-title`}>{title}</h2><button type="button" className="brief-panel-close" aria-label="Close panel" onClick={dismiss}><HiXMark aria-hidden="true" /></button></header>
    <div className="brief-panel-body">{children}</div>
  </dialog>
}
