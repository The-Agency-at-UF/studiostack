import { HiOutlineCheckCircle, HiOutlineClock, HiOutlineFlag, HiOutlineChatBubbleLeftRight } from 'react-icons/hi2'
import type { ReactNode } from 'react'
import type { ProductionBrief } from '../../types/production'
import { productionReadiness } from '../../production/readiness'
import { dateLabel } from '../../format'

const calendarDate = (value: string) => dateLabel(value)

type Stage = { key: string; title: string; detail: string; state: 'done' | 'current' | 'stopped' | 'upcoming'; body?: ReactNode }

/** The latest decision with a written reason, shown where the brief stopped. */
const lastReason = (brief: ProductionBrief) => [...brief.events].reverse().find(e => e.comment && ['denied', 'changes_requested', 'withdrawn'].includes(e.kind))

/**
 * Where a brief is in review, with the readiness checks placed under the stage they belong to and
 * the one action the viewer can take next. Review, comments and history open in the side panel.
 */
export default function BriefLifecycle({ brief, own, canReview, canAssign, busy, emailsOff, activityCount, onOpenPanel, onReview, onReopen, onSelectStep, onEmailSetup }: {
  brief: ProductionBrief; own: boolean; canReview: boolean; canAssign: boolean; busy: boolean; emailsOff: boolean; activityCount: number
  onOpenPanel: () => void; onReview: () => void; onReopen: () => void; onSelectStep: (stepId: string) => void; onEmailSetup?: () => void
}) {
  const readiness = productionReadiness(brief)
  const check = (label: string) => readiness.checks.find(c => c.label === label)!
  const onsite = brief.data.productionTypes.some(t => ['Photography', 'Videography'].includes(t))
  const crewReady = brief.status === 'approved' || Boolean(brief.crew?.length)
  const status = brief.status
  const submittedAt = [...brief.events].reverse().find(e => e.kind === 'submitted')?.createdAt
  const reason = lastReason(brief)
  const stoppedAt = [...brief.events].reverse().find(e => e.kind === status)
  const item = (label: string, text: string, action?: ReactNode) => {
    const done = check(label).complete
    return <li className={done ? 'is-done' : undefined}>{done ? <HiOutlineCheckCircle aria-hidden="true" /> : <HiOutlineClock aria-hidden="true" />}<span>{text}: <strong>{done ? 'Complete' : 'Missing'}</strong></span>{action}</li>
  }
  const dateAction = !check('Approved shoot date').complete && onsite ? <button type="button" className="production-link-button" onClick={() => onSelectStep('brief-timeline')}>View dates</button> : null
  const crewAction = crewReady ? <button type="button" className="production-link-button" onClick={() => onSelectStep('brief-crew-requests')}>{!check('Confirmed crew members').complete && canAssign ? 'Assign crew' : 'View crew'}</button> : null

  const review: Stage = status === 'submitted'
    ? { key: 'review', title: 'In review', state: 'current', detail: submittedAt ? `Submitted ${calendarDate(submittedAt)}` : 'Submitted', body: canReview
      ? <div className="brief-track-note"><strong>Waiting on your decision.</strong><button type="button" className="production-primary" disabled={busy} onClick={onReview}>Review & decide</button></div>
      : <div className="brief-track-note">Production is reviewing this brief. You’ll be emailed when they decide.</div> }
    : ['denied', 'withdrawn', 'changes_requested'].includes(status)
      ? { key: 'review', title: status === 'denied' ? 'Denied' : status === 'withdrawn' ? 'Withdrawn' : 'Changes requested', state: 'stopped', detail: stoppedAt ? `${calendarDate(stoppedAt.createdAt)} by ${stoppedAt.actorName}` : `Submitted ${brief.submission} ${brief.submission === 1 ? 'time' : 'times'}`, body: <div className="brief-track-note">
          {reason && reason.kind === status && <blockquote>{reason.comment}</blockquote>}
          {status === 'changes_requested' ? <span>{own ? 'Update the brief and submit it again.' : 'Waiting on the author to update and resubmit.'}</span>
            : own ? <><span>Reopen it to edit and send it back for review.</span><button type="button" className="production-primary" disabled={busy} onClick={onReopen}>Reopen as draft</button></> : null}
        </div> }
      : status === 'draft' ? { key: 'review', title: 'In review', state: 'upcoming', detail: 'Production reviews the brief' }
      : { key: 'review', title: 'Reviewed', state: 'done', detail: submittedAt ? `Submitted ${calendarDate(submittedAt)}` : 'Submitted' }

  const approved = status === 'approved'
  const ready = approved && readiness.checks.every(c => c.complete)
  const stages: Stage[] = [
    { key: 'draft', title: 'Draft', state: status === 'draft' ? 'current' : 'done', detail: `Created ${calendarDate(brief.createdAt)}` },
    review,
    { key: 'approved', title: 'Approved', state: approved ? 'done' : 'upcoming', detail: approved ? 'Brief and dates approved' : 'Production approves and confirms dates', body: <ul>{item('Approved brief', 'Brief')}{item('Approved shoot date', 'Shoot date', dateAction)}</ul> },
    { key: 'ready', title: 'Ready to shoot', state: ready ? 'done' : approved ? 'current' : 'upcoming', detail: 'Crew and dates locked', body: <ul>{item('Confirmed crew members', 'Crew', crewAction)}</ul> },
  ]
  const position = stages.findIndex(s => s.state === 'current' || s.state === 'stopped')

  return <section className="brief-track" aria-label="Brief progress">
    <div className="brief-track-head">
      <h3>{readiness.flagged && <HiOutlineFlag aria-label="Shoot needs attention" />}{review.state === 'stopped' ? review.title : 'Brief progress'}</h3>
      {review.state !== 'stopped' && <span className="brief-track-step">Step {(position < 0 ? stages.length - 1 : position) + 1} of {stages.length}</span>}
      {emailsOff && <span className="brief-track-flag">Decision emails off{onEmailSetup && <> · <button type="button" className="production-link-button" onClick={onEmailSetup}>Set up</button></>}</span>}
      <button type="button" className="brief-track-panel" disabled={busy} onClick={onOpenPanel}><HiOutlineChatBubbleLeftRight aria-hidden="true" />{canReview ? 'Activity' : 'Review & activity'}{activityCount > 0 && <span className="brief-track-count">{activityCount}</span>}</button>
    </div>
    {readiness.flagged && <p role="alert" className="production-error">Shoot is within 3 days. Resolve: {readiness.missing.join(', ')}.</p>}
    {review.state === 'stopped' ? <div className="brief-stopped">
      <small>{review.detail}</small>
      {review.body}
    </div> : <ol className="brief-track-stages">{stages.map(s => <li key={s.key} className={`is-${s.state}`} aria-current={s.state === 'current' || s.state === 'stopped' ? 'step' : undefined}>
      <span className="brief-track-node" aria-hidden="true" />
      <strong>{s.title}</strong><small>{s.detail}</small>
      {s.body}
    </li>)}</ol>}
  </section>
}
