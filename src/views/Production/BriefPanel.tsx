import { useEffect, useId, useRef, type ReactNode } from 'react'
import { HiXMark } from 'react-icons/hi2'
import { closeWithExit } from '../../components/workspace/closeWithExit'

/**
 * A side panel (a bottom sheet on phones) for reviewing a brief and reading its history.
 * Its contents stay mounted while it is closed, so a half-written comment survives closing it.
 */
export default function BriefPanel({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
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
  return <dialog ref={dialog} className="brief-panel" aria-labelledby={`${id}-title`}
    onCancel={event => { event.preventDefault(); dismiss() }}
    onClick={event => { if (event.target === event.currentTarget) dismiss() }}>
    <header><h2 id={`${id}-title`}>{title}</h2><button type="button" className="brief-panel-close" aria-label="Close panel" onClick={dismiss}><HiXMark aria-hidden="true" /></button></header>
    <div className="brief-panel-body">{children}</div>
  </dialog>
}
