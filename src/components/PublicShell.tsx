import { createContext, useCallback, useContext, lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { IconArrowRight, IconBook, IconCreditCard, IconMenu2, IconPackage, IconSparkles, IconX } from '@tabler/icons-react'
import { Brand } from './Layout'
import { Button, IconButton, LinkButton, ThemePicker } from './ui'
import { InstallPrompt } from './InstallPrompt'
import { usePresence } from '../lib/motion'
import { ENVIRONMENT, SITE, WORKSPACE_LABEL } from '../lib/siteContent'
const SignInDialog = lazy(() => import('./SignInDialog').then(module => ({ default: module.SignInDialog })))

export type PublicNavItem = { to?: string; href?: string; label: string }

const SignInContext = createContext<{ openSignIn: (from?: string) => void }>({ openSignIn: () => {} })

export function useSignIn(): { openSignIn: (from?: string) => void } {
  return useContext(SignInContext)
}

export function SignInButton({ children, className, from = '/app', variant = 'primary', size = 'md' }: { children: ReactNode; className?: string; from?: string; variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md' | 'lg' }) {
  const { openSignIn } = useSignIn()
  return <Button variant={variant} size={size} className={className} onClick={() => openSignIn(from)}>{children}</Button>
}

const links: PublicNavItem[] = [
  { href: '/#product', label: 'Product' },
  { href: '/#workflow', label: 'How it works' },
  { href: '/#pricing', label: 'Pricing' },
  { to: '/docs', label: 'Documentation' },
]

const titles: Record<string, string> = {
  '/': 'LuaCentrix - Your Luau code. Protected by design.',
  '/login': 'Sign in · LuaCentrix',
  '/docs': 'Docs · LuaCentrix',
  '/getkey': 'Get a key · LuaCentrix',
  '/status': 'Service status · LuaCentrix',
  '/changelog': 'Changelog · LuaCentrix',
  '/compare': 'Compare protection · LuaCentrix',
  '/privacy': 'Privacy · LuaCentrix',
  '/terms': 'Terms · LuaCentrix',
  '/qr-login': 'Approve sign-in · LuaCentrix',
  '/auth/discord/complete': 'Discord sign-in · LuaCentrix',
}

function setMetaAttr(selector: string, attr: string, value: string) {
  const tag = document.querySelector(selector)
  if (tag) tag.setAttribute(attr, value)
}

export function PageMeta({ title, description }: { title: string; description?: string }) {
  const { pathname } = useLocation()
  useEffect(() => {
    const canonical = `https://${SITE.domain}${pathname === '/' ? '' : pathname}`
    const existing = document.querySelector('meta[name="description"]')?.getAttribute('content') ?? ''
    const desc = description ?? (existing || `${SITE.name} — protect and monetize your Roblox Luau scripts.`)
    document.title = title
    if (description) setMetaAttr('meta[name="description"]', 'content', description)
    setMetaAttr('link[rel="canonical"]', 'href', canonical)
    setMetaAttr('meta[property="og:title"]', 'content', title)
    setMetaAttr('meta[property="og:description"]', 'content', desc)
    setMetaAttr('meta[property="og:url"]', 'content', canonical)
    setMetaAttr('meta[property="og:type"]', 'content', 'website')
    setMetaAttr('meta[property="og:image"]', 'content', `https://${SITE.domain}/logo.png`)
    setMetaAttr('meta[name="twitter:card"]', 'content', 'summary_large_image')
    setMetaAttr('meta[name="twitter:image"]', 'content', `https://${SITE.domain}/logo.png`)
    setMetaAttr('meta[name="twitter:title"]', 'content', title)
    setMetaAttr('meta[name="twitter:description"]', 'content', desc)
  }, [title, description, pathname])
  return null
}

function NavItems({ items, onNavigate, mobile = false, activeAnchor = '' }: { items: PublicNavItem[]; onNavigate?: () => void; mobile?: boolean; activeAnchor?: string }) {
  return <>{items.map(item => {
    const anchorActive = !!item.href && !!activeAnchor && item.href.endsWith(`#${activeAnchor}`)
    const base = mobile ? 'public-mobile-link' : ''
    const navClassName = ({ isActive }: { isActive: boolean }) => `${base} ${isActive || anchorActive ? 'active' : ''}`.trim()
    const anchorClassName = `${base} ${anchorActive ? 'active' : ''}`.trim()
    const icon = item.label === 'Product' ? <IconPackage size={15} stroke={1.75} aria-hidden="true" /> : item.label === 'How it works' ? <IconSparkles size={15} stroke={1.75} aria-hidden="true" /> : item.label === 'Pricing' ? <IconCreditCard size={15} stroke={1.75} aria-hidden="true" /> : item.label === 'Documentation' ? <IconBook size={15} stroke={1.75} aria-hidden="true" /> : null
    const content = <>{icon}<span>{item.label}</span>{mobile && <IconArrowRight size={16} aria-hidden="true" />}</>
    return item.to
      ? <NavLink key={item.label} to={item.to} className={navClassName} onClick={onNavigate}>{content}</NavLink>
      : <Link key={item.label} to={item.href ?? '/'} className={anchorClassName} onClick={onNavigate}>{content}</Link>
  })}</>
}

export default function PublicShell({ children, footer = true, nav }: { children: ReactNode; footer?: boolean; nav?: PublicNavItem[] }) {
  const [menu, setMenu] = useState(false)
  const menuPresence = usePresence(menu, 180)
  const [headerHeight, setHeaderHeight] = useState(61)
  const [signInOpen, setSignInOpen] = useState(false)
  const [signInFrom, setSignInFrom] = useState('/app')
  const [activeAnchor, setActiveAnchor] = useState('')
  const { pathname, hash } = useLocation()
  const openSignIn = useCallback((from = '/app') => { setSignInFrom(from); setSignInOpen(true); setMenu(false) }, [])
  useEffect(() => {
    if (pathname !== '/') { setActiveAnchor(''); return }
    const ids = (nav ?? links).filter(item => item.href?.startsWith('/#')).map(item => item.href?.slice(2) ?? '')
    if (!ids.length) return
    const observer = new IntersectionObserver(entries => {
      const visible = entries.filter(entry => entry.isIntersecting)
      if (visible.length) setActiveAnchor(visible[0].target.id)
    }, { rootMargin: '-20% 0px -70% 0px', threshold: 0 })
    ids.forEach(id => { const element = document.getElementById(id); if (element) observer.observe(element) })
    return () => observer.disconnect()
  }, [pathname, nav])
  const header = useRef<HTMLElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const mobileNav = useRef<HTMLElement>(null)
  const main = useRef<HTMLElement>(null)
  const previousPath = useRef(pathname)
  const items = nav ?? links
  useEffect(() => {
    if (previousPath.current === pathname) return
    previousPath.current = pathname
    setMenu(false)
    const timer = window.setTimeout(() => main.current?.focus({ preventScroll: true }), 0)
    return () => window.clearTimeout(timer)
  }, [pathname])
  useEffect(() => {
    const element = header.current
    if (!element) return
    const observer = new ResizeObserver(entries => {
      const height = entries[0]?.contentRect.height
      if (height) setHeaderHeight(Math.round(height))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    document.documentElement.style.scrollPaddingTop = `${headerHeight + 16}px`
    return () => { document.documentElement.style.scrollPaddingTop = '' }
  }, [headerHeight])
  useEffect(() => {
    if (!hash) return
    const timer = window.setTimeout(() => {
      const target = document.getElementById(hash.slice(1))
      if (!target) return
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [pathname, hash])
  useEffect(() => {
    if (!menu) return
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    mobileNav.current?.querySelector<HTMLAnchorElement>('a')?.focus()
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setMenu(false); trigger.current?.focus() }
    }
    const outside = (event: MouseEvent) => {
      const target = event.target as Node
      if (!header.current?.contains(target) && !mobileNav.current?.contains(target)) setMenu(false)
    }
    document.addEventListener('keydown', key)
    document.addEventListener('mousedown', outside)
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', key); document.removeEventListener('mousedown', outside) }
  }, [menu])
  const descriptions: Record<string, string> = {
    '/login': ENVIRONMENT.workspaceMode === 'local-preview' ? 'Open your workspace. Projects, scripts, keys, and preferences stay in this browser. No account, nothing synced.' : 'Open your LuaCentrix workspace. Sign in with your workspace key or Discord to manage projects, scripts, and keys.',
    '/docs': 'LuaCentrix documentation: local Luau obfuscation, access keys, HWID binding, checkpoint monetization, API, and changelog.',
    '/getkey': 'Complete checkpoint verification to receive a signed, HWID-bound key. Provider rewards are verified before a key is issued.',
    '/status': 'LuaCentrix service status and uptime for the API, key verification, checkpoint, and loader endpoints.',
    '/changelog': 'LuaCentrix release notes and updates.',
    '/compare': 'Compare LuaCentrix protection: identifier renaming, reversible string encoding, evaluation-preserving constants, source-layout variation, external integrity checks.',
    '/privacy': 'LuaCentrix privacy: workspace data, API keys, external services, and security boundaries.',
    '/terms': 'LuaCentrix terms: workspace use, acceptable use, protection limits, and pricing.',
  }
  const title = titles[pathname] ?? 'LuaCentrix'
  return <SignInContext.Provider value={{ openSignIn }}><div className="public-shell" style={{ '--public-header-h': `${headerHeight}px` } as CSSProperties}>
    <a href="#main-content" className="skip-link">Skip to content</a>
    <PageMeta title={title} description={descriptions[pathname]} />
    <header className="public-header" ref={header}>
      <Link to="/" className="brand-link" aria-label="LuaCentrix home"><Brand /></Link>
      <nav className="public-nav" aria-label="Primary"><NavItems items={items} activeAnchor={activeAnchor} /></nav>
      <div className="public-actions">
        <ThemePicker />
        <InstallPrompt />
        <Link to="/login" className="public-signin">Sign in</Link>
        <SignInButton className="public-cta">Open workspace<IconArrowRight size={16} aria-hidden="true" /></SignInButton>
        <span className="public-menu"><IconButton ref={trigger} label={menu ? 'Close menu' : 'Open menu'} aria-expanded={menu} aria-controls="public-mobile-navigation" onClick={() => setMenu(value => !value)}>{menu ? <IconX size={20} aria-hidden="true" /> : <IconMenu2 size={20} aria-hidden="true" />}</IconButton></span>
      </div>
    </header>
    {menuPresence.mounted && <nav id="public-mobile-navigation" ref={mobileNav} data-state={menuPresence.state} aria-hidden={menuPresence.state === 'closed' || undefined} className="public-mobile-nav" aria-label="Mobile">
      <NavItems items={items} mobile activeAnchor={activeAnchor} onNavigate={() => setMenu(false)} />
      <LinkButton to="/login" variant="secondary" className="public-mobile-cta">Sign in</LinkButton>
      <SignInButton className="public-mobile-cta" from="/app">Get started<IconArrowRight size={16} aria-hidden="true" /></SignInButton>
    </nav>}
    <main id="main-content" ref={main} tabIndex={-1} className="public-main">{children}</main>
    {footer && <footer className="public-footer">
      <div className="public-footer-brand"><Link to="/" className="brand-link" aria-label="LuaCentrix home"><Brand /></Link><p>Obfuscate locally. Issue hardware-bound keys. Inspect the receipt.</p></div>
      <nav className="public-footer-cols" aria-label="Footer navigation">
        <div><strong>Product</strong><Link to="/#product">Product</Link><Link to="/app/obfuscator">Obfuscator</Link><Link to="/app/keys">Access</Link></div>
        <div><strong>Documentation</strong><Link to="/docs">Documentation</Link><Link to="/changelog">Changelog</Link></div>
        <div><strong>Account</strong><Link to="/#pricing">Pricing</Link><Link to="/login">Sign in</Link><Link to="/app/account">Account</Link></div>
        <div><strong>Service</strong><Link to="/status">Status</Link><Link to="/compare">Compare</Link><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link></div>
      </nav>
      <div className="public-footer-copy">© 2026 LuaCentrix</div>
    </footer>}
    {signInOpen && <Suspense fallback={null}><SignInDialog from={signInFrom} onClose={() => setSignInOpen(false)} /></Suspense>}
  </div></SignInContext.Provider>
}

