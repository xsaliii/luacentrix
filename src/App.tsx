import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { isOwnerUser, useStore } from './lib/store'
import { Card, LinkButton, NoticeProvider, Spinner } from './components/ui'
import { ErrorBoundary } from './components/ErrorBoundary'
import { MagneticCursor } from './components/MagneticCursor'
import { AntiBypassGate } from './components/AntiBypassGate'
import { WebLoadingScreen } from './components/WebLoading'
import Layout from './components/Layout'
import { api, isApiConfigured } from './lib/api'
const Landing = lazy(() => import('./pages/Landing'))
const Login = lazy(() => import('./pages/Login'))
const QrApprove = lazy(() => import('./pages/QrApprove'))
const DiscordComplete = lazy(() => import('./pages/DiscordComplete'))
const Overview = lazy(() => import('./pages/Overview'))
const Scripts = lazy(() => import('./pages/Scripts'))
const Keys = lazy(() => import('./pages/Keys'))
const Obfuscator = lazy(() => import('./pages/Obfuscator'))
const Owner = lazy(() => import('./pages/Owner'))
const Store = lazy(() => import('./pages/Store').then(module => ({ default: module.Store })))
const StorefrontHome = lazy(() => import('./pages/Storefront').then(module => ({ default: module.StorefrontHome })))
const StorefrontProduct = lazy(() => import('./pages/Storefront').then(module => ({ default: module.StorefrontProduct })))
const StorefrontOrder = lazy(() => import('./pages/Storefront').then(module => ({ default: module.StorefrontOrder })))
const Receipt = lazy(() => import('./pages/Receipt'))
const Account = lazy(() => import('./pages/Account'))
const Support = lazy(() => import('./pages/Support'))
const Library = lazy(() => import('./pages/Library'))
const Status = lazy(() => import('./pages/Status'))
const DocsHome = lazy(() => import('./pages/Docs').then(module => ({ default: module.DocsHome })))
const DocsPage = lazy(() => import('./pages/Docs').then(module => ({ default: module.DocsPage })))
const GetKey = lazy(() => import('./pages/GetKey'))
const Changelog = lazy(() => import('./pages/Changelog'))
const Compare = lazy(() => import('./pages/Compare'))
const Privacy = lazy(() => import('./pages/Privacy'))
const Terms = lazy(() => import('./pages/Terms'))
const NotFound = lazy(() => import('./pages/NotFound'))

function Protected({ owner = false }: { owner?: boolean }) {
  const user = useStore(state => state.users.find(item => item.id === state.currentUserId))
  const location = useLocation()
  if (!user) return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
  if (owner && !isOwnerUser(user)) return <Navigate to="/app" replace />
  return <Outlet />
}

function AppNotFound() {
  return <div className="route-loading"><Card className="error-boundary-card"><h2>Page not found</h2><p className="muted">This workspace page does not exist.</p><div className="modal-actions"><LinkButton to="/app" variant="primary">Go to overview</LinkButton></div></Card></div>
}

const DOC_PAGE_TITLES: Record<string, string> = {
  overview: 'Overview', quickstart: 'Quickstart', scripts: 'Scripts & projects', plans: 'Plans & limits',
  auth: 'Signing in & keys', keys: 'Key system', external: 'External key check', loader: 'Loader (Roblox)',
  obfuscator: 'Obfuscator', api: 'Endpoints you’ll use', bots: 'Custom bots', monetization: 'Monetization', faq: 'Troubleshooting',
}

function WorkspaceRefresh() {
  const loginRemoteUser = useStore(state => state.loginRemoteUser)
  const startedRef = useRef(false)
  useEffect(() => {
    if (startedRef.current || !isApiConfigured()) return
    startedRef.current = true
    const boot = async () => {
      try {
        const me = await api.me()
        const key = (me.user as { api_key?: string }).api_key ?? ''
        if (!key) return
        const workspace = await api.workspace(key)
        loginRemoteUser(key, workspace.user, workspace, false)
        await useStore.getState().refreshUsage().catch(() => {})
        try {
          const mine = await api.myStore(key)
          if (mine.store) {
            const orders = await api.storeOrders(key).catch(() => null)
            useStore.getState().hydrateStoreFromServer({ store: mine.store, products: mine.products ?? [], orders: orders?.orders as unknown as Array<Record<string, unknown>> | undefined })
          }
        } catch {}
      } catch {}
    }
    void boot()
  }, [loginRemoteUser])
  return null
}

function MaintenanceBanner() {
  const [message, setMessage] = useState<string | null>(null)
  useEffect(() => {
    if (!isApiConfigured()) return
    let cancelled = false
    api.flags().then(data => {
      if (cancelled) return
      const on = data.flags.some(flag => flag.key === 'maintenance' && flag.enabled === 1)
      if (on) setMessage(data.maintenanceMessage || 'Scheduled maintenance in progress. Some actions may be unavailable.')
    }).catch(() => {})
    return () => { cancelled = true }
  }, [])
  if (!message) return null
  return <div className="maintenance-banner" role="status"><strong>Maintenance</strong><span>{message}</span></div>
}

function RouteEffects() {
  const { pathname } = useLocation()
  useEffect(() => {
    const robots = document.querySelector('meta[name="robots"]')
    const publicPages = ['/', '/login', '/status', '/docs', '/getkey', '/changelog', '/compare', '/privacy', '/terms']
    if (publicPages.includes(pathname) || pathname.startsWith('/docs/') || pathname.startsWith('/store/')) {
      robots?.setAttribute('content', 'index, follow')
      if (pathname.startsWith('/docs/')) {
        const slug = pathname.slice('/docs/'.length)
        document.title = `${DOC_PAGE_TITLES[slug] ?? 'Documentation'} · Docs · LuaCentrix`
      }
      window.scrollTo(0, 0)
      return
    }
    if (!pathname.startsWith('/app')) {
      robots?.setAttribute('content', 'noindex, nofollow')
      const authTitles: Record<string, string> = {
        '/login': 'Sign in · LuaCentrix',
        '/qr-login': 'Approve sign-in · LuaCentrix',
        '/auth/discord/complete': 'Discord sign-in · LuaCentrix',
      }
      document.title = authTitles[pathname] ?? 'Page not found · LuaCentrix'
      window.scrollTo(0, 0)
      return
    }
    robots?.setAttribute('content', 'noindex, nofollow')
    const titles: Record<string, string> = {
      '/app': 'Overview · LuaCentrix',
      '/app/scripts': 'Scripts · LuaCentrix',
      '/app/keys': 'Keys · LuaCentrix',
      '/app/obfuscator': 'Obfuscator · LuaCentrix',
      '/app/store': 'Store · LuaCentrix',
      '/app/account': 'Account · LuaCentrix',
      '/app/team': 'Owner · LuaCentrix',
      '/app/owner': 'Owner · LuaCentrix',
      '/app/support': 'Support · LuaCentrix',
      '/app/library': 'My Library · LuaCentrix',
    }
    const docSlug = pathname.startsWith('/docs/') ? pathname.slice('/docs/'.length) : ''
    document.title = docSlug ? `${DOC_PAGE_TITLES[docSlug] ?? 'Documentation'} · Docs · LuaCentrix` : titles[pathname] ?? 'Page not found · LuaCentrix'
    window.scrollTo(0, 0)
  }, [pathname])
  return null
}

export default function App() {
  const theme = useStore(state => state.theme)
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const sync = () => {
      const link = document.getElementById('app-favicon') as HTMLLinkElement | null
      if (link) link.href = media.matches ? '/favicon-dark.png?v=3' : '/favicon-light.png?v=3'
    }
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const apply = () => {
      const resolved = theme === 'system' ? (media.matches ? 'light' : 'dark') : theme
      document.documentElement.dataset.theme = resolved
      document.documentElement.style.colorScheme = resolved === 'light' ? 'light' : 'dark'
      try { document.cookie = `lc_theme=${theme}; Path=/; Max-Age=${60 * 60 * 24 * 365}; SameSite=Lax` } catch {}
    }
    apply()
    if (theme !== 'system') return
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
  return <BrowserRouter><MagneticCursor /><AntiBypassGate /><NoticeProvider><RouteEffects /><WorkspaceRefresh /><MaintenanceBanner /><ErrorBoundary><Suspense fallback={<WebLoadingScreen />}><Routes><Route path="/" element={<Landing />} /><Route path="/login" element={<Login />} /><Route path="/qr-login" element={<QrApprove />} /><Route path="/auth/discord/complete" element={<DiscordComplete />} /><Route path="/status" element={<Status />} /><Route path="/docs" element={<DocsHome />} /><Route path="/docs/:page" element={<DocsPage />} /><Route path="/store/:slug" element={<StorefrontHome />} /><Route path="/store/:slug/product/:id" element={<StorefrontProduct />} /><Route path="/store/:slug/order/:id" element={<StorefrontOrder />} /><Route path="/store/:slug/order/:id/receipt" element={<Receipt />} /><Route path="/getkey" element={<GetKey />} /><Route path="/changelog" element={<Changelog />} /><Route path="/compare" element={<Compare />} />
<Route path="/privacy" element={<Privacy />} />
<Route path="/terms" element={<Terms />} /><Route element={<Protected />}><Route path="/app" element={<Layout />}><Route index element={<Overview />} /><Route path="scripts" element={<Scripts />} /><Route path="keys" element={<Keys />} /><Route path="obfuscator" element={<Obfuscator />} /><Route path="store" element={<Store />} /><Route path="account" element={<Account />} /><Route path="support" element={<Support />} /><Route path="library" element={<Library />} /><Route element={<Protected owner />}><Route path="team" element={<Navigate to="/app/owner" replace />} /><Route path="owner" element={<Owner />} /></Route><Route path="*" element={<AppNotFound />} /></Route></Route><Route path="*" element={<NotFound />} /></Routes></Suspense></ErrorBoundary></NoticeProvider></BrowserRouter>
}
