'use client'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { HiOutlineArrowRight, HiOutlineExclamationCircle as HiExclamationCircle } from 'react-icons/hi2'
import { Select, SwapText } from '../../components/workspace/WorkspaceUI'
import { dateErrors, productionTypes, sectionId, visibleSections, type BriefData, type ClientAccount } from '../../types/production'

type Section = ReturnType<typeof visibleSections>[number]
type FieldHandlers = { form: BriefData; clients: ClientAccount[]; onChange: (key: keyof BriefData, value: string | string[]) => void; onField: (key: string, value: string) => void; onClientAccount: (id: string) => void }

const requestLabels = { projectName: 'Project name *', client: 'Client *', managers: 'Account / project managers *', supervisor: 'Production supervisor', deliveryDate: 'Target delivery date *' } as const
const requestHints: Record<keyof typeof requestLabels, string> = { projectName: 'This becomes the brief’s title.', client: 'Filled in automatically when you choose a client account.', managers: 'Who Production should contact.', supervisor: 'Optional.', deliveryDate: 'When the final files are due.' }
const requestErrors: Record<keyof typeof requestLabels, string> = { projectName: 'Add a project name.', client: 'Add the client, or choose a client account.', managers: 'Add at least one account or project manager.', supervisor: '', deliveryDate: 'Choose a target delivery date.' }
const typeHints: Record<typeof productionTypes[number], string> = { Photography: 'Stills on set or on location', Videography: 'Filming', 'Video Editing': 'Cutting existing or new footage', 'Motion Graphics': 'Animated graphics and titles' }

const describedBy = (...ids: (string | false)[]) => ids.filter(Boolean).join(' ') || undefined
/** A required field's label: the star is visual only; screen readers hear "required" from aria-required. */
const LabelText = ({ text }: { text: string }) => text.endsWith(' *') ? <span>{text.slice(0, -2)}<span aria-hidden="true" className="production-required"> *</span></span> : <>{text}</>
const FieldError = ({ id, children }: { id: string; children: ReactNode }) => <span className="production-field-error" id={id}><HiExclamationCircle aria-hidden="true" />{children}</span>

/** Request details: client, people, delivery date and production type. Required fields left empty turn red when showErrors is set. */
export function RequestFields({ form, clients, onChange, onClientAccount, hints = false, showErrors = false }: Omit<FieldHandlers, 'onField'> & { hints?: boolean; showErrors?: boolean }) {
  const dateError = dateErrors(form).find(e => e.key === 'deliveryDate')?.message
  const empty = (key: keyof typeof requestLabels) => showErrors && requestLabels[key].endsWith('*') && !form[key].trim()
  const invalid = (key: keyof typeof requestLabels) => empty(key) || (key === 'deliveryDate' && Boolean(dateError))
  const typeInvalid = showErrors && !form.productionTypes.length
  return <>
    <div className="production-fields">
      <label>Client account<Select value={form.clientAccountId ?? ''} onChange={e => onClientAccount(e.target.value)}><option value="">Choose an account or enter a client below</option>{clients.filter(c => !c.deletedAt || c.id === form.clientAccountId).map(c => <option key={c.id} value={c.id}>{c.name}{c.deletedAt ? ' · Deleted' : ''}</option>)}</Select></label>
      {(Object.keys(requestLabels) as (keyof typeof requestLabels)[]).map(key => <div className="production-hinted" key={key}><label><LabelText text={requestLabels[key]} /><input aria-required={requestLabels[key].endsWith('*') || undefined} aria-invalid={invalid(key) || undefined} aria-describedby={describedBy(invalid(key) ? `brief-error-${key}` : hints && `brief-hint-${key}`)} maxLength={key === 'managers' ? 500 : 160} type={key === 'deliveryDate' ? 'date' : 'text'} readOnly={key === 'client' && Boolean(form.clientAccountId)} value={form[key]} onChange={e => onChange(key, e.target.value)} /></label>{invalid(key) ? <FieldError id={`brief-error-${key}`}>{empty(key) ? requestErrors[key] : dateError}</FieldError> : hints && <span className="production-hint" id={`brief-hint-${key}`}>{requestHints[key]}</span>}</div>)}
    </div>
    <fieldset className={`${hints ? 'production-type-options production-type-tiles' : 'production-type-options'}${typeInvalid ? ' is-invalid' : ''}`} aria-describedby={typeInvalid ? 'brief-error-productionTypes' : undefined}><legend>Production type<span aria-hidden="true" className="production-required"> *</span><span className="sr-only"> (required, choose at least one)</span></legend>{typeInvalid && <FieldError id="brief-error-productionTypes">Choose at least one production type.</FieldError>}{productionTypes.map(t => <label key={t}><input type="checkbox" aria-invalid={typeInvalid || undefined} aria-describedby={typeInvalid ? 'brief-error-productionTypes' : undefined} checked={form.productionTypes.includes(t)} onChange={e => onChange('productionTypes', e.target.checked ? [...form.productionTypes, t] : form.productionTypes.filter(v => v !== t))} /><span>{t}{hints && <small>{typeHints[t]}</small>}</span></label>)}</fieldset>
  </>
}

/** The fields of one optional or conditional brief section. */
export function SectionFields({ section, form, onField, showErrors = false }: Pick<FieldHandlers, 'form' | 'onField'> & { section: Section; showErrors?: boolean }) {
  const dates = dateErrors(form)
  return <div className="production-fields">{section.fields.map(f => {
    const empty = showErrors && f.required && !form.fields[f.key]?.trim(), dateError = dates.find(e => e.key === f.key)?.message
    const invalid = empty || Boolean(dateError), error = `brief-error-${f.key}`
    const a11y = { 'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? error : undefined, 'aria-required': f.required || undefined }
    return <div className={f.type === 'textarea' ? 'production-hinted production-wide' : 'production-hinted'} key={f.key}><label><span>{f.label}{f.required && <span aria-hidden="true" className="production-required"> *</span>}</span>{f.type === 'textarea' ? <textarea {...a11y} rows={3} maxLength={6000} value={form.fields[f.key] ?? ''} onChange={e => onField(f.key, e.target.value)} /> : f.type === 'select' ? <Select {...a11y} value={form.fields[f.key] ?? ''} onChange={e => onField(f.key, e.target.value)}><option value="">Choose…</option>{f.options?.map(v => <option key={v}>{v}</option>)}</Select> : <input {...a11y} type={f.type ?? 'text'} maxLength={1000} value={form.fields[f.key] ?? ''} onChange={e => onField(f.key, e.target.value)} />}</label>{invalid && <FieldError id={error}>{empty ? (f.type === 'select' || f.type === 'date' ? 'Choose an option.' : 'This field is required.') : dateError}</FieldError>}</div>
  })}</div>
}

type Step = { id: string; title: string; intro: string; missing: string[]; section?: Section }
function briefSteps(form: BriefData): Step[] {
  const request = (['projectName', 'client', 'managers', 'deliveryDate'] as const).filter(k => !form[k].trim()).map(k => requestLabels[k].replace(' *', ''))
  if (!form.productionTypes.length) request.push('Production type')
  const dates = dateErrors(form)
  request.push(...dates.filter(e => e.key === 'deliveryDate').map(e => e.message))
  return [
    { id: 'request', title: 'Basics', intro: 'Name the project, say who it is for, and when it is due.', missing: request },
    ...visibleSections(form).map(section => ({ id: sectionId(section.title), title: section.title, intro: section.fields.some(f => f.required) ? 'Fields marked * are required.' : 'Everything here is optional.', section, missing: [...section.fields.filter(f => f.required && !form.fields[f.key]?.trim()).map(f => f.label), ...dates.filter(e => section.fields.some(f => f.key === e.key)).map(e => e.message)] })),
    { id: 'brief-attachments', title: 'Attachments', intro: 'Add scripts, shot lists, references or brand files.', missing: [] },
    { id: 'brief-review', title: 'Review & submit', intro: 'Check what is still needed, then send the brief to Production.', missing: [] },
  ]
}

/**
 * A draft brief as a series of steps. Moving between steps never saves: the draft
 * is saved only with Save draft, so unsaved edits carry from step to step.
 */
export default function BriefSteps({ form, clients, onChange, onField, onClientAccount, disabled, dirty, saveStatus, attachments, canSubmit, submitBlocked, onSubmit, reviewNotes, step: controlledStep, onStep, saveBlocked, saving = false }: FieldHandlers & { reviewNotes?: ReactNode; disabled: boolean; dirty: boolean; saveStatus: ReactNode; attachments: ReactNode; canSubmit: boolean; submitBlocked: boolean; onSubmit: () => void
  /** The open step, when the parent keeps it (for example in the address, so Back returns to the previous step). */
  step?: string; onStep?: (id: string) => void
  /** Set when Save draft found a mistake: the field's key, and a counter so the same key can be shown again. */
  saveBlocked?: { key: string; n: number } | null
  /** True only while the draft itself is being saved (not while other work, such as an upload, is running). */
  saving?: boolean }) {
  const steps = briefSteps(form)
  const [ownStep, setOwnStep] = useState('request')
  const stepId = controlledStep ?? ownStep
  const setStepId = (id: string) => { if (onStep) onStep(id); else setOwnStep(id) }
  const index = Math.max(0, steps.findIndex(s => s.id === stepId))
  const step = steps[index], next = steps[index + 1], previous = steps[index - 1]
  const missing = steps.flatMap(s => s.missing.map(label => ({ label, step: s })))
  // Steps the person has left (or every step, once they reach Review or try to submit) show their empty required fields in red.
  const [checked, setChecked] = useState<Set<string>>(() => new Set()), [attempted, setAttempted] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null), moved = useRef(false), summary = useRef<HTMLDivElement>(null)
  // A conditional section can disappear when production types change; fall back to the step that now holds its place.
  useEffect(() => { if (step.id !== stepId) setStepId(step.id) }, [step.id, stepId]) // eslint-disable-line react-hooks/exhaustive-deps
  // A save stopped by a field mistake opens that field's step with every step's errors showing, then focuses the message.
  useEffect(() => {
    if (!saveBlocked) return
    const target = steps.find(s => s.section?.fields.some(f => f.key === saveBlocked.key)) ?? steps[0]
    moved.current = false
    setChecked(new Set(steps.map(s => s.id)))
    setStepId(target.id)
    window.setTimeout(() => { const message = document.getElementById(`brief-error-${saveBlocked.key}`); const field = document.querySelector<HTMLElement>(`[aria-describedby~="brief-error-${saveBlocked.key}"]`); (field ?? message)?.focus() }, 0)
  }, [saveBlocked]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (attempted) summary.current?.focus() }, [attempted])
  useEffect(() => { if (moved.current) { heading.current?.focus(); heading.current?.scrollIntoView?.({ block: 'nearest' }) } }, [stepId])
  const go = (id: string) => { moved.current = true; setChecked(c => new Set([...c, step.id, ...(id === 'brief-review' ? steps.map(s => s.id) : [])])); setStepId(id) }
  const shows = (id: string) => checked.has(id)
  const blocker = missing.length ? `Fix ${missing.length === 1 ? 'the item' : `all ${missing.length} items`} still needed before submitting.` : dirty ? 'Save the draft before submitting.' : submitBlocked ? 'Wait for attachments to finish uploading before submitting.' : ''
  const submit = () => { if (blocker) { setAttempted(true); setChecked(new Set(steps.map(s => s.id))); summary.current?.focus(); return } onSubmit() }
  const stateOf = (s: Step, i: number) => shows(s.id) && s.missing.length ? 'has-error' : i === index ? 'is-current' : shows(s.id) && !s.missing.length ? 'is-complete' : undefined
  return <div className="production-steps">
    <label className="production-step-jump">Go to step<Select value={step.id} onChange={e => go(e.target.value)}>{steps.map((s, i) => <option key={s.id} value={s.id}>{`${i + 1}. ${s.title}${s.missing.length && shows(s.id) ? ` · ${s.missing.length} missing` : shows(s.id) && i !== index && !s.missing.length ? ' · done' : ''}`}</option>)}</Select><span className="production-step-progress" aria-hidden="true">{steps.map((s, i) => <span key={s.id} className={stateOf(s, i)} />)}</span></label>
    <nav aria-label="Brief steps"><ol style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>{steps.map((s, i) => <li key={s.id}><button type="button" aria-current={i === index ? 'step' : undefined} className={shows(s.id) && s.missing.length ? 'has-error' : shows(s.id) && i !== index && !s.missing.length ? 'is-complete' : undefined} onClick={() => go(s.id)}><b aria-hidden="true">{shows(s.id) && s.missing.length ? '!' : shows(s.id) && i !== index && !s.missing.length ? '✓' : i + 1}</b><span className="production-step-name">{s.title}{s.missing.length > 0 && (shows(s.id) ? <small><span className="sr-only"> · </span>{s.missing.length} missing</small> : <span className="sr-only"> · {s.missing.length} required left</span>)}{shows(s.id) && i !== index && !s.missing.length && <span className="sr-only"> · complete</span>}</span></button></li>)}</ol></nav>
    <section className="production-step" aria-labelledby="brief-step-title">
      <header><p>Step {index + 1} of {steps.length}</p><h3 id="brief-step-title" ref={heading} tabIndex={-1}>{step.title === 'Basics' ? 'Start with the basics' : step.title}</h3><p>{step.intro}</p></header>
      {shows(step.id) && step.missing.length > 0 && step.id !== 'brief-review' && <p className="production-step-notice"><HiExclamationCircle aria-hidden="true" /><span><strong>{step.missing.length === 1 ? '1 required field is empty.' : `${step.missing.length} required fields are empty.`}</strong> You can keep going and fill {step.missing.length === 1 ? 'it' : 'them'} in before you submit.</span></p>}
      {step.id === 'request' && <fieldset id="brief-request" disabled={disabled}><legend className="sr-only">Request details</legend><RequestFields form={form} clients={clients} onChange={onChange} onClientAccount={onClientAccount} hints showErrors={shows('request')} /></fieldset>}
      {step.section && <fieldset id={step.id} disabled={disabled}><legend className="sr-only">{step.title}</legend><SectionFields section={step.section} form={form} onField={onField} showErrors={shows(step.id)} /></fieldset>}
      {step.id === 'brief-attachments' && attachments}
      {step.id === 'brief-review' && <div className="production-step-review">{attempted && blocker && <div className="production-error-summary" id="brief-submit-blocker" role="alert" tabIndex={-1} ref={summary}><HiExclamationCircle aria-hidden="true" />{blocker}</div>}{missing.length ? <><p><strong>Still needed · {missing.length}</strong></p><ul>{missing.map(m => <li key={m.step.id + m.label}><span>{m.label}</span><button type="button" className="production-link-button" aria-label={`Go to ${m.label} in ${m.step.title}`} onClick={() => go(m.step.id)}>{m.step.title}<HiOutlineArrowRight aria-hidden="true" className="production-button-icon" /></button></li>)}</ul></> : <p><strong>Required details are complete.</strong></p>}{dirty && !attempted && <p>Save the draft before submitting.</p>}<p>Shoot dates are confirmed when Production approves the brief.</p>{reviewNotes}</div>}
    </section>
    <div className="production-savebar">
      {saveStatus}
      <div>
        <button type="button" disabled={!previous} onClick={() => previous && go(previous.id)}>Back</button>
        <button type="submit" disabled={disabled || !dirty}><SwapText>{saving ? 'Saving…' : 'Save draft'}</SwapText></button>
        {next ? <button type="button" className="production-primary" onClick={() => go(next.id)}>Next: {next.title}</button> : canSubmit && <button type="button" className="production-primary" disabled={disabled} aria-describedby={attempted && blocker ? 'brief-submit-blocker' : undefined} onClick={submit}>Submit for review</button>}
      </div>
    </div>
  </div>
}
