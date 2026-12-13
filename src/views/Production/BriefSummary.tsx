import { HiOutlineArrowRight, HiOutlineCheckCircle, HiOutlineClock } from 'react-icons/hi2'
import { dateLabel, dateTimeLabel, statusLabel } from '../../format'
import { shootWindow, windowLabel } from '../../production/calendarWindow'
import { productionReadiness, softHoldsFor } from '../../production/readiness'
import { productionIsOnSite, sectionAttachmentCategories, sectionId, statusLabels, visibleSections, type BriefData, type ProductionBrief } from '../../types/production'

const decisionKinds = new Set(['approved', 'denied', 'changes_requested', 'withdrawn'])

/** Read-only overview step for submitted and decided briefs, separating status, schedule, sections and decision history. */
export default function BriefSummary({ brief, form, onSelectStep }: { brief: ProductionBrief; form: BriefData; onSelectStep: (stepId: string) => void }) {
  const readiness = productionReadiness(brief)
  const holds = softHoldsFor(brief)
  const crew = brief.crew ?? []
  const requests = form.crewRequests ?? []
  const sections = visibleSections(form)
  const latestDecision = [...brief.events].reverse().find(e => decisionKinds.has(e.kind))
  const submissionText = brief.submission
    ? `Submitted ${brief.submission === 1 ? 'once' : `${brief.submission} times`}`
    : 'Not submitted yet'
  const shootSummary = brief.shootStartsAt && brief.shootEndsAt
    ? `Confirmed shoot: ${windowLabel(shootWindow(brief))}`
    : holds.length === 1
      ? `Tentative shoot: ${windowLabel(holds[0])}`
      : holds.length > 1
        ? `${holds.length} unconfirmed soft holds`
        : productionIsOnSite(form) && form.fields.shootEstimate
          ? `Estimated shoot: ${form.fields.shootEstimate}`
          : 'No shoot dates proposed'

  return (
    <div className="production-brief-summary">
      <section className="production-summary-card" aria-labelledby="brief-summary-request">
        <div className="production-summary-head">
          <h4 id="brief-summary-request">Request overview</h4>
          <button type="button" className="production-link-button" onClick={() => onSelectStep('request')}>
            View Basics
            <HiOutlineArrowRight aria-hidden="true" className="production-button-icon" />
          </button>
        </div>
        <dl className="production-summary-grid">
          <div>
            <dt>Status</dt>
            <dd>{statusLabels[brief.status]} · {submissionText}</dd>
          </div>
          <div>
            <dt>Client</dt>
            <dd>{form.client || 'Not added'}</dd>
          </div>
          <div>
            <dt>Account / project managers</dt>
            <dd>{form.managers || 'Not added'}</dd>
          </div>
          <div>
            <dt>Production supervisor</dt>
            <dd>{form.supervisor || 'Not assigned'}</dd>
          </div>
          <div>
            <dt>Target delivery date</dt>
            <dd>{form.deliveryDate ? dateLabel(form.deliveryDate, { utc: true }) : 'Not set'}</dd>
          </div>
          <div>
            <dt>Production types</dt>
            <dd>{form.productionTypes.length ? form.productionTypes.join(', ') : 'None selected'}</dd>
          </div>
        </dl>
      </section>

      <section className="production-summary-card" aria-labelledby="brief-summary-schedule">
        <div className="production-summary-head">
          <h4 id="brief-summary-schedule">Schedule & readiness</h4>
          <div className="production-summary-actions">
            <button type="button" className="production-link-button" onClick={() => onSelectStep('brief-timeline')}>
              Timeline
              <HiOutlineArrowRight aria-hidden="true" className="production-button-icon" />
            </button>
            <button type="button" className="production-link-button" onClick={() => onSelectStep('brief-crew-requests')}>
              Crew
              <HiOutlineArrowRight aria-hidden="true" className="production-button-icon" />
            </button>
          </div>
        </div>
        <p className="production-summary-lead">{shootSummary}</p>
        <ul className="production-summary-checks">
          {readiness.checks.map(check => (
            <li key={check.label}>
              {check.complete ? <HiOutlineCheckCircle aria-hidden="true" /> : <HiOutlineClock aria-hidden="true" />}
              <span>{check.label}: <strong>{check.complete ? 'Complete' : 'Missing'}</strong></span>
            </li>
          ))}
        </ul>
        <p className="production-summary-meta">
          {crew.length > 0
            ? `Confirmed crew: ${crew.map(member => `${member.name} (${member.role})`).join(', ')}`
            : requests.length > 0
              ? `${requests.length} crew ${requests.length === 1 ? 'position' : 'positions'} requested; awaiting assignments.`
              : 'No crew assigned yet.'}
        </p>
      </section>

      <section className="production-summary-card" aria-labelledby="brief-summary-sections">
        <div className="production-summary-head">
          <h4 id="brief-summary-sections">Sections & attachments</h4>
          <span className="production-summary-meta">
            {brief.attachments.length} {brief.attachments.length === 1 ? 'file' : 'files'} attached
          </span>
        </div>
        <ul className="production-summary-list">
          {sections.map(section => {
            const id = sectionId(section.title)
            const filled = section.fields.filter(field => form.fields[field.key]?.trim()).length
            const categories = sectionAttachmentCategories(section.title)
            const fileCount = brief.attachments.filter(a => categories.includes(a.category ?? 'reference')).length
            return (
              <li key={id}>
                <div>
                  <strong>{section.title}</strong>
                  <span>
                    {filled} of {section.fields.length} answered
                    {fileCount > 0 ? ` · ${fileCount} ${fileCount === 1 ? 'file' : 'files'}` : ''}
                  </span>
                </div>
                <button type="button" className="production-link-button" aria-label={`Open ${section.title}`} onClick={() => onSelectStep(id)}>
                  Open
                  <HiOutlineArrowRight aria-hidden="true" className="production-button-icon" />
                </button>
              </li>
            )
          })}
          <li>
            <div>
              <strong>Crew</strong>
              <span>
                {requests.length} requested
                {crew.length > 0 ? ` · ${crew.length} assigned` : ''}
              </span>
            </div>
            <button type="button" className="production-link-button" aria-label="Open Crew" onClick={() => onSelectStep('brief-crew-requests')}>
              Open
              <HiOutlineArrowRight aria-hidden="true" className="production-button-icon" />
            </button>
          </li>
        </ul>
      </section>

      {latestDecision && (
        <section className="production-summary-card" aria-labelledby="brief-summary-decision">
          <div className="production-summary-head">
            <h4 id="brief-summary-decision">Latest decision</h4>
            <span className="production-summary-meta">{dateTimeLabel(latestDecision.createdAt)}</span>
          </div>
          <p className="production-summary-lead">
            <strong>{statusLabel(latestDecision.kind)}</strong> by {latestDecision.actorName}
            {latestDecision.section ? ` in ${latestDecision.section}` : ''}
          </p>
          {latestDecision.comment && <blockquote>{latestDecision.comment}</blockquote>}
        </section>
      )}
    </div>
  )
}
