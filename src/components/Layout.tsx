import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { IconBox, IconChevronRight, IconCode, IconCommand, IconCrown, IconDots, IconKey, IconLayoutDashboard, IconLayoutGrid, IconLogout, IconMessage, IconShoppingBag, IconSparkles, IconUserCircle } from '@tabler/icons-react'
import { isOwnerUser, storeCanCreate, useStore } from '../lib/store'
import { ConfirmDialog, IconButton, Modal, ThemePicker, errorMessage, useNotify, useWorkspace } from './ui'
import { AvatarDisplay } from './AvatarEditor'
import { SITE } from '../lib/siteContent'
import { api } from '../lib/api'
import { CommandPalette } from './CommandPalette'
import { NotificationCenter } from './NotificationCenter'
import { InstallPrompt } from './InstallPrompt'
import { ErrorBoundary } from './ErrorBoundary'

const navigation = [
  { to: '/app', label: 'Overview', icon: IconLayoutDashboard, end: true },
  { to: '/app/scripts', label: 'Scripts', icon: IconCode },
  { to: '/app/keys', label: 'Keys', icon: IconKey },
  { to: '/app/obfuscator', label: 'Obfuscator', icon: IconSparkles },
]
const commandShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'

export function Brand() {
  return <span className="brand"><span className="brand-mark" role="img" aria-label="LuaCentrix logo" /><span>Lua<span className="brand-light">Centrix</span><span className="brand-period">.</span></span></span>
}

function SidebarContent({ close }: { close?: () => void }) {
  const { user } = useWorkspace()
  const logout = useStore(state => state.logout)
  const notify = useNotify()
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  return <><Link to="/app" className="brand-link" aria-label="LuaCentrix overview" onClick={close}><Brand /></Link><div className="workspace-switch"><span className="workspace-avatar"><IconBox size={19} aria-hidden="true" /></span><div><strong>{user?.name}&apos;s workspace</strong><span>Personal workspace</span></div></div><div className="nav-label">WORKSPACE</div><nav aria-label="Main navigation">{navigation.map(({ to, label, icon: Icon, end }) => <NavLink key={to} to={to} end={end} onClick={close} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>{({ isActive }) => <><Icon size={20} stroke={1.75} aria-hidden="true" /><span>{label}</span>{isActive && <span className="nav-indicator" />}</>}</NavLink>)}{storeCanCreate(user) && <NavLink to="/app/store" onClick={close} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>{({ isActive }) => <><IconShoppingBag size={20} stroke={1.75} aria-hidden="true" /><span>Store</span>{isActive && <span className="nav-indicator" />}</>}</NavLink>}<div className="nav-separator" />{isOwnerUser(user) && <><NavLink to="/app/owner" onClick={close} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>{({ isActive }) => <><IconCrown size={20} stroke={1.75} aria-hidden="true" /><span>Owner</span><span className="nav-tag">Owner</span></>}</NavLink></>}<NavLink to="/app/account" onClick={close} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>{({ isActive }) => <><IconUserCircle size={20} stroke={1.75} aria-hidden="true" /><span>Account</span></>}</NavLink><NavLink to="/app/support" onClick={close} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>{({ isActive }) => <><IconMessage size={20} stroke={1.75} aria-hidden="true" /><span>Support</span></>}</NavLink><NavLink to="/app/library" onClick={close} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>{({ isActive }) => <><IconLayoutGrid size={20} stroke={1.75} aria-hidden="true" /><span>My Library</span></>}</NavLink></nav><div className="sidebar-bottom"><div className="sidebar-user"><AvatarDisplay name={user?.name ?? ''} avatar={user?.avatar ?? ''} size={35} /><Link to="/app/account" onClick={close}><strong>{user?.name}</strong><span className="capitalize">{user?.role} account</span></Link><IconButton label="Sign out" onClick={() => setConfirmSignOut(true)}><IconLogout size={18} aria-hidden="true" /></IconButton></div></div>{confirmSignOut && <ConfirmDialog title="Sign out?" description="You will be signed out of this workspace. Your projects, scripts, and keys are stored on your account and will be here when you sign in again." action="Sign out" onClose={() => setConfirmSignOut(false)} onConfirm={() => { try { void api.logout().catch(() => {}); logout(); close?.() } catch (error) { notify(errorMessage(error), true) } }} />}</>
}

function MobileTabNav({ onMore }: { onMore: () => void }) {
  const { pathname } = useLocation()
  const { user } = useWorkspace()
  const onOwner = pathname.startsWith('/app/owner')
  const moreActive = pathname.startsWith('/app/store') || pathname.startsWith('/app/account') || pathname.startsWith('/app/support') || pathname.startsWith('/app/library')
  const items = onOwner && isOwnerUser(user)
    ? [
        { to: '/app', label: 'Home', icon: IconLayoutDashboard, end: true },
        { to: '/app/keys', label: 'Keys', icon: IconKey, end: false },
        { to: '/app/owner', label: 'Owner', icon: IconCrown, end: false },
        { to: '/app/support', label: 'Support', icon: IconMessage, end: false },
      ]
    : navigation.map(item => ({ ...item, label: item.to === '/app' ? 'Home' : item.to === '/app/obfuscator' ? 'Protect' : item.label }))
  return <nav className="mobile-tab-nav" aria-label="Mobile navigation">
    {items.map(({ to, label, icon: Icon, end }) => <NavLink key={to} to={to} end={end} aria-label={label} className={({ isActive }) => `mobile-tab ${isActive ? 'active' : ''}`}>{() => <><Icon size={20} stroke={1.75} aria-hidden="true" /><span>{label}</span></>}</NavLink>)}
    <button type="button" aria-label="More options" aria-haspopup="dialog" onClick={onMore} className={`mobile-tab mobile-tab-more ${moreActive ? 'active' : ''}`}><IconDots size={20} stroke={1.75} aria-hidden="true" /><span>More</span></button>
  </nav>
}

function OfflineBadge() {
  const [offline, setOffline] = useState(!navigator.onLine)
  useEffect(() => {
    const online = () => setOffline(false)
    const offline = () => setOffline(true)
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    return () => { window.removeEventListener('online', online); window.removeEventListener('offline', offline) }
  }, [])
  if (!offline) return null
  return <span className="offline-badge" role="status">Offline</span>
}

export default function Layout() {
  const [drawer, setDrawer] = useState(false)
  const [palette, setPalette] = useState(false)
  const { pathname } = useLocation()
  const page = pathname === '/app' ? 'Overview' : pathname.split('/').pop()!
  useEffect(() => { setDrawer(false); document.getElementById('main-content')?.focus({ preventScroll: true }) }, [pathname])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setPalette(value => !value) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return <div className="app-shell"><a href="#main-content" className="skip-link">Skip to content</a><aside className="sidebar"><SidebarContent /></aside>{drawer && <Modal title="Your workspace" onClose={() => setDrawer(false)} drawer><div className="mobile-sidebar"><SidebarContent close={() => setDrawer(false)} /></div></Modal>}{palette && <CommandPalette onClose={() => setPalette(false)} />}<div className="main-shell"><header className="topbar"><div className="breadcrumb"><IconBox size={18} className="muted" aria-hidden="true" /><span className="breadcrumb-root">Workspace</span><IconChevronRight size={14} className="muted" aria-hidden="true" /><span className="capitalize">{page}</span></div><div className="topbar-actions"><button type="button" className="icon-button command-trigger" aria-label={`Open command palette (${commandShortcut})`} aria-keyshortcuts="Control+K Meta+K" onClick={() => setPalette(true)}><IconCommand size={18} aria-hidden="true" /><span>{commandShortcut}</span></button><NotificationCenter /><OfflineBadge /><span className="local-status"><span className="status-dot" aria-hidden="true" />Workspace</span><span className="topbar-divider" /><InstallPrompt /><ThemePicker /></div></header><main id="main-content" tabIndex={-1} className="page-content"><ErrorBoundary><Outlet /></ErrorBoundary></main><footer className="app-footer"><span>LuaCentrix v{SITE.version} <span className="footer-dot" aria-hidden="true">/</span> Protect and manage your scripts.</span><span><Link to="/status" className="text-link">Service status</Link> <span className="status-dot" aria-hidden="true" /></span></footer><MobileTabNav onMore={() => setDrawer(true)} /></div></div>
}