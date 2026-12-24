import { useId, type ReactNode } from 'react'
import { IconCheck } from '@tabler/icons-react'

type Option = { value: string; label: string; icon?: ReactNode }

export function MultiSelect({ values, onChange, options, label, labelId }: { values: string[]; onChange: (values: string[]) => void; options: Option[]; label: string; labelId?: string }) {
  const id = useId()
  const toggle = (value: string) => onChange(values.includes(value) ? values.filter(item => item !== value) : [...values, value])
  return <div className="multi-select" role="group" aria-label={labelId ? undefined : label} aria-labelledby={labelId} id={id}>
    {options.map(option => <label className="multi-option" key={option.value}>
      <input type="checkbox" checked={values.includes(option.value)} onChange={() => toggle(option.value)} />
      <span className="check-box"><IconCheck size={11} stroke={2.5} aria-hidden="true" /></span>
      {option.icon}
      <span>{option.label}</span>
    </label>)}
  </div>
}
