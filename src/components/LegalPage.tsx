import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { IconArrowLeft, IconArrowRight } from '@tabler/icons-react'
import { Select } from './ui'
import PublicShell from './PublicShell'
import { PublicHeading } from './PublicHeading'

export type LegalSection = { id: string; label: string; content: ReactNode }

export default function LegalPage({ kind, title, description, sections }: { kind: 'privacy' | 'terms'; title: string; description: string; sections: LegalSection[] }) {
  const [active, setActive] = useState(sections[0]?.id ?? '')
  const nav = useRef<HTMLElement>(null)
  const other = kind === 'privacy' ? { to: '/terms', label: 'Terms of service' } : { to: '/privacy', label: 'Privacy policy' }

  useEffect(() => {
    const observer = new IntersectionObserver(entries => {
      const hit = entries.filter(entry => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
      if (hit) setActive(hit.target.id)
    }, { rootMargin: '-80px 0px -60% 0px', threshold: [0, 0.2] })
    sections.forEach(({ id }) => { const node = document.getElementById(id); if (node) observer.observe(node) })
    return () => observer.disconnect()
  }, [sections])

  useEffect(() => {
    nav.current?.querySelector<HTMLElement>('a.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  return <PublicShell>
    <div className="legal-shell">
      <aside className="legal-side">
        <div className="legal-side-title">ON THIS PAGE</div>
        <div className="legal-mobile-switcher"><Select label={`${title} section`} value={active} onChange={value => { setActive(value); document.getElementById(value)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }} options={sections.map(item => ({ value: item.id, label: item.label }))} /></div>
        <nav className="legal-nav" ref={nav} aria-label={`${title} sections`}>
          {sections.map((item, index) => <a key={item.id} href={`#${item.id}`} className={active === item.id ? 'active' : ''} aria-current={active === item.id ? 'location' : undefined} onClick={() => setActive(item.id)}><span className="legal-nav-n">{String(index + 1).padStart(2, '0')}</span><span>{item.label}</span></a>)}
        </nav>
        <div className="legal-side-card">
          <strong>Related</strong>
          <Link className="text-link" to={other.to}>{other.label}<IconArrowRight size={16} aria-hidden="true" /></Link>
          <Link className="text-link" to="/docs">Documentation<IconArrowRight size={16} aria-hidden="true" /></Link>
          <Link className="text-link" to="/status">Service status<IconArrowRight size={16} aria-hidden="true" /></Link>
        </div>
      </aside>
      <article className="legal-main">
        <PublicHeading kicker={`v1.1 · Effective December 2026 · Last updated December 2026`} title={title} description={description}>
          <Link className="button button-secondary" to={other.to}>{other.label}<IconArrowRight size={16} aria-hidden="true" /></Link>
          <Link className="button button-secondary" to="/docs">Documentation<IconArrowRight size={16} aria-hidden="true" /></Link>
        </PublicHeading>
        {sections.map((item, index) => <section id={item.id} key={item.id} className="docs-section legal-section" aria-labelledby={`${item.id}-heading`}>
          <h2 id={`${item.id}-heading`}><span className="legal-section-n">{String(index + 1).padStart(2, '0')}</span>{item.label}</h2>
          {item.content}
        </section>)}
        <div className="docs-footer"><Link to="/" className="text-link"><IconArrowLeft size={16} aria-hidden="true" />Back to home</Link><Link to={other.to} className="text-link">{other.label}<IconArrowRight size={16} aria-hidden="true" /></Link></div>
      </article>
    </div>
  </PublicShell>
}
