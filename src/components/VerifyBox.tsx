import { useEffect, useRef, useState } from 'react'
import { IconCheck, IconShieldCheck } from '@tabler/icons-react'
import { getVerifyToken } from '../lib/verify'
import { Spinner } from './ui'

export function useVerifyToken() {
  const [token, setToken] = useState('')
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'error'>('idle')
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const verify = async () => {
    if (state === 'working') return
    const abort = new AbortController()
    controller.current = abort
    setState('working'); setError(''); setToken('')
    try {
      const value = await getVerifyToken(abort.signal)
      if (controller.current !== abort) return
      setToken(value); setState('done')
    } catch (cause) {
      if (controller.current !== abort) return
      if (cause instanceof Error && cause.name === 'AbortError') setState('idle')
      else { setError('Verification failed. Please try again.'); setState('error') }
    } finally { if (controller.current === abort) controller.current = null }
  }
  return { token, state, error, verify }
}

export function VerifyBox({ token, state, error, onVerify }: {
  token: string
  state: 'idle' | 'working' | 'done' | 'error'
  error: string
  onVerify: () => void
}) {
  return <div className={`verify-box ${state === 'done' ? 'is-verified' : state === 'error' ? 'is-error' : ''}`} aria-live="polite">
    <button type="button" className="verify-check" onClick={onVerify} disabled={state === 'working' || state === 'done'} aria-label={state === 'error' ? 'Retry human verification' : 'Verify you are human'}>
      {state === 'done' ? <IconCheck size={19} stroke={2.5} aria-hidden="true" /> : state === 'working' ? <Spinner size={19} /> : <span />}
    </button>
    <div className="verify-copy">
      <strong>{state === 'done' ? 'Verified' : state === 'working' ? 'Verifying…' : state === 'error' ? 'Verification failed — click to retry' : 'Verify you are human'}</strong>
      <span>{error || (state === 'done' ? 'Checks passed for this session.' : 'A quick off-thread browser check keeps automated abuse out.')}</span>
    </div>
    <div className="verify-brand"><IconShieldCheck size={15} aria-hidden="true" /><span>LuaCentrix</span></div>
    <input type="hidden" name="verify-token" value={token} aria-hidden="true" />
  </div>
}
