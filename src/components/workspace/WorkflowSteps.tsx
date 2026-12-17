import type { CSSProperties } from 'react'

type WorkflowStep = {
  title: string
  fill: number
  complete: boolean
  missing: number
  checked: boolean
}

export function WorkflowSteps({ label, steps, index, disabled, onChange }: {
  label: string
  steps: WorkflowStep[]
  index: number
  disabled?: boolean
  onChange: (index: number) => void
}) {
  return (
    <nav aria-label={label}>
      <ol style={{ '--brief-step-count': steps.length } as CSSProperties}>
        {steps.map(({ title, fill, complete, missing, checked }, i) => (
          <li key={i}>
            <button
              type="button"
              disabled={disabled}
              aria-current={i === index ? 'step' : undefined}
              className={checked && missing && i <= index ? 'has-error' : complete ? 'is-complete' : undefined}
              style={{ '--step-fill': `${fill}%` } as CSSProperties}
              onClick={() => onChange(i)}
            >
              <b aria-hidden="true">{checked && missing ? '!' : complete ? '✓' : i + 1}</b>
              <span className="production-step-name">
                {title}
                {missing > 0 && (checked ? <small><span className="sr-only">, </span>{missing} missing</small> : <span className="sr-only">, {missing} missing</span>)}
                {complete && <span className="sr-only">, complete</span>}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}
