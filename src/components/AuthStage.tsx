import type { CSSProperties, ReactNode } from 'react'
import { IconCheck, IconX } from '@tabler/icons-react'

export type BootLineState = 'pending' | 'active' | 'done' | 'error'

export function AuthStage({ kicker, children, footnote }: { kicker: string; children: ReactNode; footnote?: string }) {
  return <div className="auth-stage">
    <div className="auth-inner">
      <p className="auth-kicker">{kicker}</p>
      {children}
    </div>
    {footnote && <p className="auth-footnote">{footnote}</p>}
  </div>
}

export function AuthWordmark() {
  return <span className="auth-seal" role="img" aria-label="LuaCentrix">
    <span className="brand-mark" aria-hidden="true" />
  </span>
}

export function BootLines({ lines }: { lines: Array<{ label: string; state: BootLineState }> }) {
  const summary = lines.map(line => `${line.label}: ${line.state}`).join(', ')
  return <div className="boot-lines">
    <p className="sr-only" role="status" aria-live="polite">{summary}</p>
    <ol aria-hidden="true">
      {lines.map((line, index) => <li key={line.label} className={`boot-line is-${line.state}`} style={{ '--boot-delay': `${index * 120}ms` } as CSSProperties}>
        <span className="boot-prefix">›</span>
        <span className="boot-label">{line.label}</span>
        <span className="boot-suffix">
          {line.state === 'done' ? <IconCheck size={13} aria-hidden="true" /> : line.state === 'error' ? <IconX size={13} aria-hidden="true" /> : line.state === 'active' ? <span className="boot-caret" /> : null}
        </span>
      </li>)}
    </ol>
  </div>
}

export function SweepBeam() {
  return <span className="sweep-beam" aria-hidden="true" />
}
