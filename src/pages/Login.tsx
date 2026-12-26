import { useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { IconArrowRight, IconCode, IconFingerprint, IconKey, IconLock } from '@tabler/icons-react'
import { useStore } from '../lib/store'
import { Badge, Button, Card, Checkbox, TextInput, errorMessage } from '../components/ui'
import { DiscordSignIn } from '../components/DiscordSignIn'
import { QrSignInPanel } from '../components/QrSignIn'
import PublicShell from '../components/PublicShell'
import { ENVIRONMENT, WORKSPACE_LABEL } from '../lib/siteContent'
import { api, isApiConfigured } from '../lib/api'
import { getPasskey, passkeysSupported } from '../lib/passkeys'

export default function Login() {
  const store = useStore()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/app'
  const [accessKey, setAccessKey] = useState('')
  const [remember, setRemember] = useState(false)
  const [passkeyBusy, setPasskeyBusy] = useState(false)
  const [error, setError] = useState('')
  const loggedIn = store.users.some(user => user.id === store.currentUserId)
  const apiReady = isApiConfigured()
  if (loggedIn) return <Navigate to={from} replace />

  const login = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    const key = accessKey.trim()
    try {
      if (isApiConfigured()) {
        const workspace = await api.workspace(key).catch(() => null)
        if (!workspace) throw new Error('Access key not recognized. Check the key.')
        await api.sessionExchange(key, remember)
        store.loginRemoteUser(key, workspace.user, workspace)
        await store.refreshUsage().catch(() => {})
        navigate(from)
        return
      }
      if (store.loginApiKey(key)) {
        navigate(from)
        return
      }
      throw new Error(ENVIRONMENT.workspaceMode === 'local-preview' ? `Access key not recognized. Check the key or use ${WORKSPACE_LABEL.toLowerCase()}.` : 'Access key not recognized. Check the key.')
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  const signInWithPasskey = async () => {
    setError('')
    setPasskeyBusy(true)
    try {
      const options = await api.passkeyLoginOptions()
      const assertion = await getPasskey(options)
      const result = await api.passkeyLogin({ token: options.token, remember, response: { ...assertion } })
      const workspace = await api.workspace(result.apiKey).catch(() => null)
      store.loginRemoteUser(result.apiKey, result.user, workspace ?? undefined)
      await store.refreshUsage().catch(() => {})
      navigate(from)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setPasskeyBusy(false)
    }
  }

  const continueLocal = () => {
    setError('')
    try {
      store.enterWorkspace()
      navigate(from)
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  return <PublicShell footer={false}>
    <div className="login-page">
      <div className="login-main">
      <section className="login-story">
        <h1>Sign in to your workspace</h1>
        <p>{apiReady ? 'Sign in with your workspace key, Discord, or a QR code.' : 'Open the local preview, or sign in with its workspace access key.'}</p>
        <div className="login-features">
          <div><span><IconCode size={21} aria-hidden="true" /></span><div><strong>Obfuscation built in</strong><p>Drop in a .lua file, pick a protection profile, and download the protected output.</p></div></div>
          <div><span><IconKey size={21} aria-hidden="true" /></span><div><strong>Keys with HWID binding</strong><p>Pause, extend, ban, or reset a device from the Keys page.</p></div></div>
          <div><span><IconLock size={21} aria-hidden="true" /></span><div><strong>Checkpoint monetization</strong><p>Linkvertise, LootLabs, or custom steps that issue timed keys for your project.</p></div></div>
        </div>
      </section>
      <Card className="login-card">
        <div className="login-card-icon"><span className="brand-mark" role="img" aria-label="LuaCentrix" /></div>
        <h2 className="login-card-title">Sign in</h2>
        <p>{apiReady ? 'Sign in to manage your projects, scripts, and keys.' : 'Use the in-memory workspace, or enter its workspace access key.'}</p>
        <form onSubmit={login} className="login-form">
          {apiReady && <div className="signin-divider" role="separator"><span>API key</span></div>}
          <TextInput label="Workspace access key" hint="Use the access key from your Account page." type="password" value={accessKey} onChange={event => { setAccessKey(event.target.value); if (error) setError('') }} placeholder="Enter your access key" autoComplete="off" error={error || undefined} required />
          {apiReady && <Checkbox checked={remember} onChange={setRemember} label="Remember me on this browser" />}
          <Button type="submit" variant="primary" className="full-width"><IconKey size={18} aria-hidden="true" />Sign in with API key<IconArrowRight size={18} aria-hidden="true" /></Button>
        </form>
        {apiReady && <>
          <div className="signin-divider" role="separator"><span>or</span></div>
          <DiscordSignIn from={from} remember={remember} />
          <div className="signin-divider" role="separator"><span>or</span></div>
          <QrSignInPanel from={from} remember={remember} />
          {passkeysSupported() && <>
            <div className="signin-divider" role="separator"><span>or</span></div>
            <Button type="button" className="full-width" loading={passkeyBusy} onClick={() => void signInWithPasskey()}><IconFingerprint size={18} aria-hidden="true" />Sign in with a passkey</Button>
          </>}
        </>}
        {ENVIRONMENT.workspaceMode === 'local-preview' && <>
          <Button onClick={continueLocal} className="full-width"><IconArrowRight size={17} aria-hidden="true" />Use {WORKSPACE_LABEL.toLowerCase()}</Button>
          <p className="login-disclaimer">{WORKSPACE_LABEL} keeps this workspace in memory for this tab only. Nothing is saved in this browser.</p>
        </>}
      </Card>
      </div>
    </div>
  </PublicShell>
}
