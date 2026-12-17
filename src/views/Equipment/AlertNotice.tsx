import type { ReactNode } from 'react'
import { HiOutlineBell, HiOutlineFlag } from 'react-icons/hi2'
import { Notice } from '../../components/workspace/WorkspaceUI'
import type { AppAlert } from '../../types/alerts'

/** Saved alerts are records. Reading a list should not announce every row as a live update. */
export function AlertNotice({ alert, action, children }: { alert: AppAlert; action: ReactNode; children?: ReactNode }) {
  const readiness = alert.kind === 'production_readiness'
  const warning = readiness || alert.kind === 'overdue_equipment' || alert.kind === 'reservation_conflict'
  return <Notice compact role="note" kind={warning ? 'warning' : 'info'}
    icon={readiness ? HiOutlineFlag : warning ? undefined : HiOutlineBell} action={action}>
    <h3>{alert.title}</h3>
    <p>{alert.message}</p>
    {children}
  </Notice>
}
