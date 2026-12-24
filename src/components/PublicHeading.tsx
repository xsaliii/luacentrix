import { IconArrowRight } from '@tabler/icons-react'
import type { ReactNode } from 'react'
import { LinkButton } from './ui'

export function PublicHeading({ kicker, title, description, children }: { kicker: string; title: string; description: string; children?: ReactNode }) {
  return <header className="public-heading">
    <p className="public-heading-kicker">{kicker}</p>
    <h1>{title}</h1>
    <p className="public-heading-desc">{description}</p>
    {children && <div className="public-heading-actions">{children}</div>}
  </header>
}

export function PublicCta({ to = '/login', label = 'Sign in' }: { to?: string; label?: string }) {
  return <LinkButton to={to} variant="primary">{label}<IconArrowRight size={16} aria-hidden="true" /></LinkButton>
}
