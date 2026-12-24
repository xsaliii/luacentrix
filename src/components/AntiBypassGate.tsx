import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Button } from './ui'
import { checkTimerAcceleration, detectTampering, isTampered } from '../lib/antiBypass'

const REWARD_ROUTES = [/^\/getkey/, /^\/get\//, /^\/reward\//, /^\/go\//]

export function AntiBypassGate() {
  const location = useLocation()
  const [blocked, setBlocked] = useState(false)
  const onRewardRoute = REWARD_ROUTES.some(pattern => pattern.test(location.pathname))

  useEffect(() => {
    if (!onRewardRoute) { setBlocked(false); return }
    let cancelled = false
    const run = async () => {
      const findings = detectTampering()
      if (isTampered(findings)) { if (!cancelled) setBlocked(true); return }
      const accelerated = await checkTimerAcceleration()
      if (!cancelled && accelerated) setBlocked(true)
    }
    void run()
    const onFocus = () => { void run() }
    window.addEventListener('focus', onFocus)
    return () => { cancelled = true; window.removeEventListener('focus', onFocus) }
  }, [onRewardRoute, location.pathname])

  if (!blocked || !onRewardRoute) return null
  return <div className="antibypass-overlay" role="alertdialog" aria-modal="true" aria-labelledby="antibypass-title">
    <div className="antibypass-card">
      <h2 id="antibypass-title">Userscript detected</h2>
      <p>We detected a userscript or extension modifying this page’s network or timers. Reward steps cannot be verified while it is active.</p>
      <p>Please disable Tampermonkey, Violentmonkey, Greasemonkey, or similar extensions, then reload this page.</p>
      <Button variant="primary" className="full-width" onClick={() => window.location.reload()}>Reload page</Button>
    </div>
  </div>
}
