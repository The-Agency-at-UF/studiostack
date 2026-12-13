import { HiOutlineFlag, HiOutlineCheckCircle, HiOutlineClock } from 'react-icons/hi2'
import type { ProductionBrief } from '../../types/production'
import { productionReadiness } from '../../production/readiness'
export default function ReadinessChecklist({ brief, canAssign = false, onSelectStep }: { brief: ProductionBrief; canAssign?: boolean; onSelectStep?: (stepId: string) => void }) {
  const readiness = productionReadiness(brief)
  const onsite = brief.data.productionTypes.some(t => ['Photography', 'Videography'].includes(t))
  const crewReady = brief.status === 'approved' || Boolean(brief.crew?.length)
  return <section className="production-readiness" aria-label="Production readiness"><h3>{readiness.flagged && <HiOutlineFlag aria-label="Shoot needs attention" />}Shoot readiness</h3>
    {readiness.flagged && <p role="alert" className="production-error">Shoot is within 3 days. Resolve: {readiness.missing.join(', ')}.</p>}
    <ul>{readiness.checks.map(check => {
      const action = !onSelectStep ? null
        : check.label === 'Approved shoot date' && !check.complete && onsite ? { step: 'brief-timeline', text: 'View dates' }
        : check.label === 'Confirmed crew members' && crewReady ? { step: 'brief-crew-requests', text: !check.complete && canAssign ? 'Assign crew' : 'View crew' }
        : null
      return <li key={check.label}>{check.complete ? <HiOutlineCheckCircle aria-hidden="true"/> : <HiOutlineClock aria-hidden="true"/>}<span>{check.label}: <strong>{check.complete?'Complete':'Missing'}</strong></span>{action && <button type="button" className="production-link-button" onClick={() => onSelectStep?.(action.step)}>{action.text}</button>}</li>
    })}</ul>
  </section>
}
