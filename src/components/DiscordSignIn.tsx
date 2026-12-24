import { useCallback, useEffect, useState } from 'react'
import { IconBrandDiscord } from '@tabler/icons-react'
import { ENVIRONMENT } from '../lib/siteContent'
import { Button, cx } from './ui'
import { probeApi, type AvailabilityReason } from '../lib/apiAvailability'

export type DiscordAvailability = { state: 'checking' | 'ready' | 'unavailable' | 'unconfigured'; reason?: AvailabilityReason; retry: () => void }

export function useDiscordAvailability(): DiscordAvailability {
  const [state, setState] = useState<DiscordAvailability['state']>('checking')
  const [reason, setReason] = useState<AvailabilityReason | undefined>(undefined)
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt(value => value + 1), [])
  useEffect(() => {
    let active = true
    let timer: number | undefined
    const check = async (index: number) => {
      const result = await probeApi()
      if (!active) return
      setState(result.state)
      setReason(result.reason)
      if (result.state === 'unavailable' && index < 2) timer = window.setTimeout(() => void check(index + 1), 800 * (index + 1))
    }
    setState('checking')
    void check(0)
    const onOnline = () => { if (active) void check(0) }
    const onVisible = () => { if (document.visibilityState === 'visible') void check(0) }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      if (timer) window.clearTimeout(timer)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [attempt])
  return { state, reason, retry }
}

const REASON_TEXT: Record<AvailabilityReason, string> = {
  timeout: 'The API did not answer in time.',
  network: 'The API is not reachable from this network.',
  blocked: 'The network returned an unexpected response. A sign-in portal or firewall may be blocking the API.',
  http: 'The API returned an error.',
}

export function DiscordSignIn({ from = '/app', remember = false, className = '', size }: { from?: string; remember?: boolean; className?: string; size?: 'sm' | 'md' | 'lg' }) {
  const availability = useDiscordAvailability()
  const ready = availability.state === 'ready'
  const checking = availability.state === 'checking'
  return <div className="signin-method">
    {ready
      ? <a href={`/api/auth/discord?${new URLSearchParams({ from, remember: remember ? '1' : '0' })}`} className={cx('button', 'button-secondary', 'full-width', className)}><span className="button-content"><IconBrandDiscord size={18} aria-hidden="true" />Sign in with Discord</span></a>
      : <Button type="button" className={`full-width ${className}`.trim()} size={size} loading={checking} loadingText="Checking Discord…" disabled><IconBrandDiscord size={18} aria-hidden="true" />Sign in with Discord</Button>}
    {availability.state === 'unavailable' && <p className="signin-hint" role="status">{REASON_TEXT[availability.reason ?? 'network']} <button type="button" className="subtle-link" onClick={availability.retry}>Retry</button></p>}
    {availability.state === 'unconfigured' && <p className="signin-hint" role="status">Discord sign-in is not available right now. Use an API key{ENVIRONMENT.workspaceMode === 'local-preview' ? ' or local preview' : ''} instead.</p>}
  </div>
}
