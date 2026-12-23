import type { ReactNode } from 'react'

/** Stands in for DateField in form tests, so they can type a value. DateField.test.tsx covers the real one. */
export function DateField({ label, value, onChange, withTime, disabled, ...aria }: { label: ReactNode; value: string; onChange: (value: string) => void; withTime?: boolean; disabled?: boolean; 'aria-required'?: boolean; 'aria-invalid'?: boolean; 'aria-describedby'?: string }) {
  return <label>{label}<input type={withTime ? 'datetime-local' : 'date'} value={value} disabled={disabled} aria-invalid={aria['aria-invalid']} aria-describedby={aria['aria-describedby']} onChange={e => onChange(e.target.value)} /></label>
}
