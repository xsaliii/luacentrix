import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { IconCircleCheck, IconClockOff, IconCpu, IconPlayerPause } from '@tabler/icons-react'

export function Container({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`container ${className}`.trim()}>{children}</div>
}

export function SectionHeader({ kicker, title, description, id, children, className = '', kickerClassName = 'section-kicker' }: { kicker: string; title: string; description?: string; id?: string; children?: ReactNode; className?: string; kickerClassName?: string }) {
  return <div className={`section-header ${className}`.trim()} id={id}><p className={kickerClassName}>{kicker}</p><h2>{title}</h2>{description ? <p>{description}</p> : null}{children}</div>
}

export function KeyStatus({ state }: { state: 'active' | 'hwid-bound' | 'paused' | 'expired' }) {
  const config = {
    active: { label: 'Active', icon: <IconCircleCheck size={16} aria-hidden="true" /> },
    'hwid-bound': { label: 'HWID bound', icon: <IconCpu size={16} aria-hidden="true" /> },
    paused: { label: 'Paused', icon: <IconPlayerPause size={16} aria-hidden="true" /> },
    expired: { label: 'Expired', icon: <IconClockOff size={16} aria-hidden="true" /> },
  }
  return <span className={`key-status key-status-${state}`}>{config[state].icon}{config[state].label}</span>
}

export function WorkflowStep({ n, title, detail, icon }: { n: string; title: string; detail: string; icon?: ReactNode }) {
  return <li className="workflow-step"><span className="workflow-node">{icon}</span><span className="workflow-n">{n}</span><div><strong>{title}</strong><p>{detail}</p></div></li>
}

export function FeatureShowcase({ title, detail, icon, to }: { title: string; detail: string; icon: ReactNode; to: string }) {
  return <Link className="feature-showcase" to={to}><span className="feature-icon" aria-hidden="true">{icon}</span><h3>{title}</h3><p>{detail}</p></Link>
}

export function CTASection({ title, detail, primary, secondary }: { title: string; detail: string; primary: ReactNode; secondary: ReactNode }) {
  return <section id="final" className="cta-section"><Container><h2>{title}</h2><p>{detail}</p><div className="btn-group">{primary}{secondary}</div></Container></section>
}
