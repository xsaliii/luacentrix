import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import QRCodeStyling from 'qr-code-styling'
import { IconCheck, IconKey, IconQrcode } from '@tabler/icons-react'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { Button, errorMessage } from './ui'

type StoredSession = { sessionId: string; pollSecret: string; expiresAt: number }
type PanelState =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'waiting'; session: StoredSession }
  | { kind: 'approved' }
  | { kind: 'denied'; session: StoredSession }
  | { kind: 'expired'; session: StoredSession }
  | { kind: 'error'; message: string }

let memorySession: StoredSession | null = null

function readStoredSession(): StoredSession | null {
  if (!memorySession) return null
  if (memorySession.expiresAt <= Date.now()) { memorySession = null; return null }
  return memorySession
}

function storeSession(session: StoredSession): void {
  memorySession = session
}

function clearStoredSession(): void {
  memorySession = null
}

interface Particle { x: number; y: number; radius: number; speed: number; drift: number; phase: number; color: string; alpha: number; depth: number }

function spacePalette(): string[] {
  const theme = document.documentElement.dataset.theme ?? ''
  if (theme === 'slate') return ['148,163,184', '96,165,250', '226,232,240', '255,255,255']
  if (theme === 'graphite') return ['229,224,213', '196,190,175', '160,156,142', '255,255,255']
  if (theme === 'light') return ['17,17,19', '82,82,96', '140,140,155', '60,60,75']
  return ['245,245,245', '196,196,205', '150,150,165', '255,255,255']
}

function DustField() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const parent = canvas?.parentElement
    const context = canvas?.getContext('2d')
    if (!canvas || !parent || !context) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let width = 0
    let height = 0
    let particles: Particle[] = []

    const seed = () => {
      const colors = spacePalette()
      const count = Math.max(36, Math.min(90, Math.round((width * height) / 9000)))
      particles = Array.from({ length: count }, () => {
        const depth = Math.floor(Math.random() * 3)
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          radius: 0.7 + depth * 0.9 + Math.random() * 1.1,
          speed: (5 + depth * 6 + Math.random() * 12),
          drift: 0.4 + Math.random() * 1.4,
          phase: Math.random() * Math.PI * 2,
          color: colors[Math.floor(Math.random() * colors.length)],
          alpha: 0.2 + depth * 0.12 + Math.random() * 0.4,
          depth,
        }
      })
    }
    const recolor = () => {
      const colors = spacePalette()
      for (const particle of particles) particle.color = colors[Math.floor(Math.random() * colors.length)]
    }
    const resize = () => {
      const rect = parent.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = rect.width + 96
      height = rect.height + 96
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const draw = (time: number) => {
      context.clearRect(0, 0, width, height)
      for (const particle of particles) {
        const twinkle = 0.6 + 0.4 * Math.sin(time / 900 + particle.phase)
        if (particle.depth === 2) {
          context.beginPath()
          context.arc(particle.x, particle.y, particle.radius * 3.2, 0, Math.PI * 2)
          context.fillStyle = `rgba(${particle.color},${(particle.alpha * twinkle * 0.14).toFixed(3)})`
          context.fill()
        }
        context.beginPath()
        context.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2)
        context.fillStyle = `rgba(${particle.color},${(particle.alpha * twinkle).toFixed(3)})`
        context.fill()
      }
    }
    const step = (delta: number, time: number) => {
      for (const particle of particles) {
        particle.y -= particle.speed * delta
        particle.x += (Math.sin(time / 1400 + particle.phase) * particle.drift * 6 + particle.speed * 0.22) * delta
        if (particle.y < -6 || particle.x > width + 6) {
          particle.y = height + 6
          particle.x = Math.random() * width * 0.7
        }
      }
      draw(time)
    }

    const themeObserver = new MutationObserver(() => { recolor(); if (reduced) draw(0) })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

    resize()
    seed()
    if (reduced) {
      draw(0)
      const onResize = () => { resize(); seed(); draw(0) }
      window.addEventListener('resize', onResize)
      return () => { window.removeEventListener('resize', onResize); themeObserver.disconnect() }
    }
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (document.hidden) { last = now; return }
      const delta = Math.min((now - last) / 1000, 0.05)
      last = now
      step(delta, now)
    }
    raf = requestAnimationFrame(tick)
    const onResize = () => { resize(); seed() }
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
      themeObserver.disconnect()
    }
  }, [])

  return <canvas ref={ref} className="qr-dust" aria-hidden="true" />
}

function QrArtwork({ value, styled, approved }: { value: string; styled: boolean; approved?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = ref.current
    if (!container) return
    container.innerHTML = ''
    const qr = new QRCodeStyling(styled ? {
      width: 264,
      height: 264,
      type: 'canvas',
      margin: 2,
      data: value,
      qrOptions: { errorCorrectionLevel: 'H' },
      dotsOptions: {
        type: 'dots',
        gradient: {
          type: 'linear',
          rotation: Math.PI / 4,
          colorStops: [
            { offset: 0, color: '#120e1f' },
            { offset: 0.6, color: '#2b1b69' },
            { offset: 1, color: '#4338ca' },
          ],
        },
      },
      cornersSquareOptions: { type: 'dot', color: '#171321' },
      cornersDotOptions: { type: 'dot', color: '#171321' },
      backgroundOptions: { color: '#ffffff' },
    } : {
      width: 264,
      height: 264,
      type: 'canvas',
      margin: 2,
      data: value,
      qrOptions: { errorCorrectionLevel: 'H' },
      dotsOptions: { type: 'square', color: '#000000' },
      cornersSquareOptions: { type: 'square', color: '#000000' },
      cornersDotOptions: { type: 'square', color: '#000000' },
      backgroundOptions: { color: '#ffffff' },
    })
    void Promise.resolve(qr.append(container)).catch(() => undefined)
  }, [value, styled])

  return (
    <div className="qr-tile">
      <div ref={ref} className="qr-art" />
      {styled && <span className="qr-badge" aria-hidden="true">{approved ? <IconCheck size={20} aria-hidden="true" /> : <IconKey size={20} aria-hidden="true" />}</span>}
    </div>
  )
}

export function QrSignInPanel({ from = '/app', remember = false }: { from?: string; remember?: boolean }) {
  const navigate = useNavigate()
  const loginRemoteUser = useStore(state => state.loginRemoteUser)
  const [state, setState] = useState<PanelState>(() => {
    const stored = readStoredSession()
    return stored ? { kind: 'waiting', session: stored } : { kind: 'idle' }
  })
  const [styled, setStyled] = useState(true)
  const [now, setNow] = useState(Date.now())

  const waitingSession = state.kind === 'waiting' ? state.session : null
  const sessionId = waitingSession?.sessionId ?? ''
  const pollSecret = waitingSession?.pollSecret ?? ''
  const expiresAt = waitingSession?.expiresAt ?? 0

  const start = async () => {
    setState({ kind: 'starting' })
    try {
      const started = await api.qrStart()
      const session = { sessionId: started.sessionId, pollSecret: started.pollSecret, expiresAt: started.expiresAt }
      storeSession(session)
      setNow(Date.now())
      setState({ kind: 'waiting', session })
    } catch (cause) {
      setState({ kind: 'error', message: errorMessage(cause) })
    }
  }

  const cancel = () => {
    clearStoredSession()
    setState({ kind: 'idle' })
  }

  useEffect(() => {
    if (!waitingSession) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [waitingSession])

  useEffect(() => {
    if (!waitingSession) return
    if (now >= expiresAt) {
      clearStoredSession()
      setState({ kind: 'expired', session: waitingSession })
    }
  }, [now, expiresAt, waitingSession])

  useEffect(() => {
    if (!sessionId || !pollSecret) return
    let cancelled = false
    const poll = async () => {
      try {
        const result = await api.qrPoll(sessionId, pollSecret, remember)
        if (cancelled) return
        if (result.status === 'approved' && result.apiKey && result.user) {
          const workspace = await api.workspace(result.apiKey).catch(() => null)
          if (cancelled) return
          loginRemoteUser(result.apiKey, result.user, workspace ?? undefined)
          clearStoredSession()
          setState({ kind: 'approved' })
          navigate(from, { replace: true })
        } else if (result.status === 'denied') {
          clearStoredSession()
          setState(previous => previous.kind === 'waiting' ? { kind: 'denied', session: previous.session } : previous)
        } else if (result.status === 'expired' || result.status === 'consumed') {
          clearStoredSession()
          setState(previous => previous.kind === 'waiting' ? { kind: 'expired', session: previous.session } : previous)
        }
      } catch (cause) {
        if (cancelled) return
        const status = (cause as { status?: number }).status
        if (status === 403 || status === 404) {
          clearStoredSession()
          setState({ kind: 'error', message: errorMessage(cause) })
        }
      }
    }
    void poll()
    const timer = window.setInterval(() => { void poll() }, 2000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [sessionId, pollSecret, remember, loginRemoteUser, navigate, from])

  if (state.kind === 'idle' || state.kind === 'starting') {
    return (
      <div className="signin-method qr-signin">
        <Button type="button" variant="secondary" className="full-width" onClick={() => void start()} loading={state.kind === 'starting'} loadingText="Preparing code…">
          <IconQrcode size={18} aria-hidden="true" />Sign in with QR code
        </Button>
      </div>
    )
  }

  const session = state.kind === 'waiting' || state.kind === 'denied' || state.kind === 'expired' ? state.session : null
  const qrValue = session ? `${window.location.origin}/qr-login?session=${encodeURIComponent(session.sessionId)}` : ''
  const remaining = session ? Math.max(0, Math.ceil((session.expiresAt - now) / 1000)) : 0
  const remainingText = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`

  return (
    <div className="qr-signin">
      <div className={`qr-stage ${state.kind === 'waiting' ? 'is-waiting' : ''} ${state.kind === 'expired' || state.kind === 'denied' ? 'is-dimmed' : ''}`}>
        <DustField />
        <QrArtwork value={qrValue} styled={styled} approved={state.kind === 'approved'} />
      </div>
      {state.kind === 'waiting' && <>
        <p className="qr-status" role="status">On your signed-in phone, open Account → Security → Scan QR code. Code expires in {remainingText}.</p>
        <div className="qr-actions">
          <button type="button" className="qr-linklike" onClick={() => setStyled(value => !value)}>{styled ? 'Trouble scanning? Show simple code' : 'Show styled code'}</button>
          <button type="button" className="qr-linklike" onClick={cancel}>Cancel</button>
        </div>
      </>}
      {(state.kind === 'denied' || state.kind === 'expired' || state.kind === 'error') && <>
        <p className="qr-status" role="status">{state.kind === 'denied' ? 'That sign-in was denied on the phone.' : state.kind === 'expired' ? 'This code expired. Generate a new one and scan again.' : state.message}</p>
        <Button type="button" variant="secondary" className="full-width" onClick={() => void start()}><IconQrcode size={18} aria-hidden="true" />Generate new code</Button>
      </>}
    </div>
  )
}
