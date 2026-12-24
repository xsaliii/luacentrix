import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { IconArrowRight, IconKey, IconQrcode } from '@tabler/icons-react'
import { useStore } from '../lib/store'
import { Button, Checkbox, Modal, TextInput, errorMessage } from './ui'
import { DiscordSignIn } from './DiscordSignIn'
import { ENVIRONMENT, WORKSPACE_LABEL } from '../lib/siteContent'
import { api, isApiConfigured } from '../lib/api'

export function SignInDialog({ onClose, from = '/app' }: { onClose: () => void; from?: string }) {
  const store = useStore()
  const navigate = useNavigate()
  const [accessKey, setAccessKey] = useState('')
  const [remember, setRemember] = useState(false)
  const [error, setError] = useState('')

  const go = (path: string) => { navigate(path); onClose() }

  const loginWithKey = async (event: FormEvent) => {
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
        go(from)
        return
      }
      if (store.loginApiKey(key)) {
        go(from)
        return
      }
      throw new Error('Access key not recognized. Check the key.')
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  const continueLocal = () => {
    setError('')
    try {
      store.enterWorkspace()
      go(from)
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  return <Modal title="Sign in" description="Choose how you want to open this workspace." onClose={onClose}>
    <form className="signin-form" onSubmit={loginWithKey}>
      <div className="signin-divider" role="separator"><span>API key</span></div>
      <TextInput label="Workspace API key" hint="Use the access key from your Account page." type="password" value={accessKey} onChange={event => { setAccessKey(event.target.value); if (error) setError('') }} placeholder="Enter your API key" autoComplete="off" error={error || undefined} required />
      <Checkbox checked={remember} onChange={setRemember} label="Remember me on this browser" />
      <Button type="submit" variant="primary" className="full-width"><IconKey size={17} aria-hidden="true" />Sign in with API key<IconArrowRight size={17} aria-hidden="true" /></Button>
      <div className="signin-divider" role="separator"><span>or</span></div>
      <DiscordSignIn from={from} remember={remember} />
      <div className="signin-divider" role="separator"><span>or</span></div>
      <Button type="button" variant="secondary" className="full-width" onClick={() => { navigate('/login', { state: { from } }); onClose() }}><IconQrcode size={17} aria-hidden="true" />Sign in with QR code<IconArrowRight size={17} aria-hidden="true" /></Button>
      {ENVIRONMENT.workspaceMode === 'local-preview' && <>
        <Button type="button" className="full-width" onClick={continueLocal}>Use {WORKSPACE_LABEL.toLowerCase()}</Button>
        <p className="login-disclaimer">{WORKSPACE_LABEL} stores projects, scripts, keys, and preferences in this browser. Nothing is synced to a server.</p>
      </>}
    </form>
  </Modal>
}
