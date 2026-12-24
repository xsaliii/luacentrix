import { useEffect, useState, type CSSProperties } from 'react'
import { IconCheck, IconClock, IconDeviceDesktop, IconDeviceMobile, IconDeviceTablet, IconScan, IconShieldExclamation, IconX } from '@tabler/icons-react'
import { api } from '../lib/api'
import { getVerifyToken } from '../lib/verify'
import { deviceKind, deviceLabel } from '../lib/device'
import { Button, formatTime } from './ui'
import { BootLines } from './AuthStage'

type SessionDetails = Awaited<ReturnType<typeof api.qrSession>>

function countdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function QrApprovalPanel({ sessionId, apiKey, accountLabel, onBack }: { sessionId: string; apiKey: string; accountLabel: string; onBack?: () => void }) {
  const [details, setDetails] = useState<SessionDetails | null>(null)
  const [error, setError] = useState('')
  const [busyAction, setBusyAction] = useState<'approve' | 'deny' | null>(null)
  const [done, setDone] = useState<'approved' | 'denied' | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!apiKey || !sessionId) return
    let cancelled = false
    setDetails(null)
    setError('')
    setDone(null)
    api.qrSession(apiKey, sessionId)
      .then(result => { if (!cancelled) setDetails(result) })
      .catch(cause => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not load this sign-in request.') })
    return () => { cancelled = true }
  }, [apiKey, sessionId])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const approve = async () => {
    setBusyAction('approve')
    setError('')
    try {
      const verifyToken = await getVerifyToken()
      await api.qrApprove(apiKey, sessionId, verifyToken)
      setDone('approved')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Approval failed. Please try again.')
    } finally {
      setBusyAction(null)
    }
  }

  const deny = async () => {
    setBusyAction('deny')
    setError('')
    try {
      await api.qrDeny(apiKey, sessionId)
      setDone('denied')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Deny failed. Please try again.')
    } finally {
      setBusyAction(null)
    }
  }

  const status = done ?? details?.status ?? null
  const busy = busyAction !== null
  const remaining = details ? Math.max(0, details.expiresAt - now) : 0
  const lifetime = details ? Math.max(1, details.expiresAt - details.createdAt) : 1
  const kind = deviceKind(details?.userAgent ?? '')
  const DeviceIcon = kind === 'phone' ? IconDeviceMobile : kind === 'tablet' ? IconDeviceTablet : IconDeviceDesktop

  return <div className="qr-approval">
    {!sessionId && <p className="qr-error" role="alert">This page needs a sign-in code. Scan the QR code shown on the sign-in screen.</p>}
    {sessionId && !details && !error && <BootLines lines={[{ label: 'reading sign-in request', state: 'active' }]} />}
    {error && <BootLines lines={[{ label: 'sign-in request', state: 'error' }]} />}
    {error && <p className="qr-error" role="alert">{error}</p>}

    {details && <div className="qr-device">
      <span className="qr-device-icon" aria-hidden="true"><DeviceIcon size={22} /></span>
      <div className="qr-device-copy">
        <strong className="qr-device-name">{deviceLabel(details.userAgent)}</strong>
        <span className="small muted">Signed in as {accountLabel}</span>
      </div>
    </div>}

    {details && <p className="qr-meta-line">
      <span>{details.ip || 'Unknown IP'}</span>
      <span aria-hidden="true">·</span>
      <span>started {formatTime(details.createdAt)}</span>
    </p>}

    {details && status === 'pending' && <div className="qr-timer">
      <span className="qr-timer-label">Expires in</span>
      <span className={`qr-timer-value${remaining < 30000 ? ' is-urgent' : ''}`}>{countdown(remaining)}</span>
      <span className="qr-timer-track" style={{ '--remaining': String(remaining / lifetime) } as CSSProperties} aria-hidden="true" />
    </div>}

    {details && status === 'pending' && <>
      <p className="qr-warning" role="note"><IconShieldExclamation size={16} aria-hidden="true" /><span>Only approve if you just started this sign-in on your own device. If you did not, deny it now.</span></p>
      <div className="qr-actions">
        <Button type="button" variant="primary" onClick={() => void approve()} disabled={busy} loading={busyAction === 'approve'} loadingText="Approving…"><IconCheck size={16} aria-hidden="true" />Approve sign-in</Button>
        <Button type="button" variant="secondary" onClick={() => void deny()} disabled={busy} loading={busyAction === 'deny'} loadingText="Denying…"><IconX size={16} aria-hidden="true" />Deny</Button>
      </div>
    </>}

    {status === 'approved' && <div className="qr-status" role="status">
      <span className="qr-status-icon ok" aria-hidden="true"><IconCheck size={26} /></span>
      <strong>Approved</strong>
      <p className="small muted">The other device is now signed in. You can close this page.</p>
    </div>}
    {status === 'denied' && <div className="qr-status" role="status">
      <span className="qr-status-icon bad" aria-hidden="true"><IconX size={26} /></span>
      <strong>Denied</strong>
      <p className="small muted">The other device was not signed in.</p>
    </div>}
    {status === 'expired' && <div className="qr-status" role="alert">
      <span className="qr-status-icon warn" aria-hidden="true"><IconClock size={26} /></span>
      <strong>Code expired</strong>
      <p className="small muted">Generate a new code on the sign-in screen and scan again.</p>
    </div>}
    {status === 'consumed' && <div className="qr-status" role="status">
      <span className="qr-status-icon ok" aria-hidden="true"><IconCheck size={26} /></span>
      <strong>Already used</strong>
      <p className="small muted">This code was already used to sign in another device.</p>
    </div>}

    {onBack && <div className="qr-actions">
      <Button type="button" variant="secondary" onClick={onBack} disabled={busy}><IconScan size={16} aria-hidden="true" />Scan again</Button>
    </div>}
  </div>
}
