import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, type RemoteUser } from '../lib/api'
import { useStore } from '../lib/store'
import { Button } from '../components/ui'
import { AuthStage, AuthWordmark, BootLines, SweepBeam, type BootLineState } from '../components/AuthStage'
import PublicShell from '../components/PublicShell'

function safeNext(value: string | null): string {
  if (!value || value.length > 200 || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return '/app'
  return value
}

let pendingConsume: { code: string; remember: boolean; promise: Promise<{ apiKey: string; user: RemoteUser }> } | null = null

type Phase = 'consuming' | 'workspace' | 'redirecting' | 'error'

const LINE_ORDER: Phase[] = ['consuming', 'workspace', 'redirecting']

export default function DiscordComplete() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const loginRemoteUser = useStore(state => state.loginRemoteUser)
  const [phase, setPhase] = useState<Phase>('consuming')
  const [error, setError] = useState('')
  const code = params.get('code') ?? ''
  const next = safeNext(params.get('next'))
  const remember = params.get('remember') === '1'

  useEffect(() => {
    if (!code) { setError('This sign-in link is incomplete.'); setPhase('error'); return }
    if (!pendingConsume || pendingConsume.code !== code || pendingConsume.remember !== remember) pendingConsume = { code, remember, promise: api.discordConsume(code, remember) }
    pendingConsume.promise
      .then(async result => {
        setPhase('workspace')
        const workspace = await api.workspace(result.apiKey).catch(() => null)
        loginRemoteUser(result.apiKey, result.user, workspace ?? undefined)
        setPhase('redirecting')
        window.history.replaceState(null, '', next)
        window.setTimeout(() => navigate(next, { replace: true }), 450)
      })
      .catch(() => { setError('This sign-in link has expired or was already used. Sign in again to continue.'); setPhase('error') })
  }, [code, remember, loginRemoteUser, navigate, next])

  const currentIndex = LINE_ORDER.indexOf(phase)
  const lineState = (index: number): BootLineState => {
    if (phase === 'error') return index === 0 ? 'error' : 'pending'
    if (index < currentIndex) return 'done'
    if (index === currentIndex) return phase === 'redirecting' ? 'done' : 'active'
    return 'pending'
  }
  const lines = [
    { label: 'discord.oauth', state: lineState(0) },
    { label: 'workspace.sync', state: lineState(1) },
    { label: 'session.ready', state: lineState(2) },
  ]
  const title = phase === 'error' ? 'Sign-in didn’t finish' : phase === 'redirecting' ? 'You’re in' : 'Signing you in with Discord'
  const caption = phase === 'error' ? error : phase === 'redirecting' ? 'Taking you to your workspace…' : phase === 'workspace' ? 'Loading your workspace…' : 'Hold on while we finish the secure handoff.'

  return <PublicShell footer={false}>
    <AuthStage kicker="Secure handshake" footnote="Secured by LuaCentrix · Discord OAuth">
      <AuthWordmark />
      <h1 className="auth-title" aria-live="polite">{title}</h1>
      <BootLines lines={lines} />
      {phase !== 'error' && <SweepBeam />}
      <p className="auth-caption">{caption}</p>
      {phase === 'error' && <div className="auth-actions">
        <Button variant="primary" className="full-width" onClick={() => navigate('/login', { state: { from: next } })}>Try signing in again</Button>
        <button type="button" className="auth-textlink" onClick={() => navigate('/')}>Back to home</button>
      </div>}
    </AuthStage>
  </PublicShell>
}
