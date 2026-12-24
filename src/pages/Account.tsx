import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { IconArrowRight, IconBrandDiscord, IconCheck, IconCopy, IconDeviceDesktop, IconEye, IconEyeOff, IconGift, IconInfoCircle, IconKey, IconLock, IconLogout, IconPalette, IconPlus, IconPrinter, IconRefresh, IconScan, IconSearch, IconShieldCheck, IconSparkles, IconTrash, IconUserCircle, IconUserPlus, IconUsers } from '@tabler/icons-react'
import { AvatarDisplay, AvatarEditor } from '../components/AvatarEditor'
import { BILLING, PLANS, PURCHASE_MONTHS, effectivePlan, isOwnerUser, useStore, type Plan, type User } from '../lib/store'
import { ModalCancel, Badge, Button, Card, CardHeader, Checkbox, ConfirmDialog, EmptyState, ErrorText, Field, IconButton, Modal, PageHeader, Select, Tabs, TextArea, TextInput, ThemePicker, errorMessage, formatDate, formatLimit, useNotify, useWorkspace } from '../components/ui'
import { api, isApiConfigured, type RemoteApiKey } from '../lib/api'
import { QrScanner } from '../components/QrScanner'
import { createPasskey, passkeysSupported } from '../lib/passkeys'
import { deviceLabel } from '../lib/device'
import { OwnerControls, OwnerMessages, RequestAccess } from '../components/RemotePanel'

const planOptions = Object.keys(PLANS).map(value => ({ value, label: value }))
const roleOptions = [{ value: 'member', label: 'Member' }, { value: 'owner', label: 'Owner' }]

function AccessKeyCard() {
  const { store, user } = useWorkspace()
  const [revealed, setRevealed] = useState(false)
  const [rotate, setRotate] = useState(false)
  const notify = useNotify()
  useEffect(() => { setRevealed(false) }, [user?.id])
  if (!user) return null
  const copy = async () => { try { await navigator.clipboard.writeText(user.apiKey); notify('Access key copied.') } catch { notify('Clipboard access failed. Reveal the key and copy it manually.', true) } }
  return <Card className="api-card">
    <CardHeader><div className="title-with-icon"><IconKey size={19} aria-hidden="true" /><h2>Access key</h2></div><Badge tone="warning">Private</Badge></CardHeader>
    <p className="muted">Use this key to sign in to your workspace on any device.</p>
    <div className="field"><label className="field-label" htmlFor="account-access-key">Your access key</label>
      <div className="api-key-input text-control">
        <input id="account-access-key" className="text-input" type={revealed ? 'text' : 'password'} readOnly value={user.apiKey} autoComplete="off" spellCheck={false} />
        <IconButton label={revealed ? 'Hide access key' : 'Reveal access key'} aria-pressed={revealed} onClick={() => setRevealed(value => !value)}>{revealed ? <IconEyeOff size={19} aria-hidden="true" /> : <IconEye size={19} aria-hidden="true" />}</IconButton>
        <IconButton label="Copy access key" onClick={() => void copy()}><IconCopy size={18} aria-hidden="true" /></IconButton>
      </div>
    </div>
    <div className="api-card-footer"><span><IconInfoCircle size={16} aria-hidden="true" />Keep this key private.</span><Button onClick={() => setRotate(true)}><IconRefresh size={16} aria-hidden="true" />Rotate key</Button></div>
    {rotate && <ConfirmDialog title="Rotate your access key?" action="Rotate key" description="Your old access key will stop working for sign-in immediately. Your current session and workspace data will remain unchanged." onClose={() => setRotate(false)} onConfirm={() => { store.rotateApiKey(); setRevealed(false); notify('Access key rotated. Copy the new key before signing out.') }} />}
  </Card>
}

function QrScanCard() {
  const { user } = useWorkspace()
  const sessionMode = useStore(state => state.sessionMode)
  const [open, setOpen] = useState(false)
  if (!user) return null
  const ready = sessionMode === 'api' && Boolean(user.apiKey)
  return <Card className="api-card">
    <CardHeader><div className="title-with-icon"><IconScan size={19} aria-hidden="true" /><h2>Scan QR code</h2></div><Badge tone="indigo">Private</Badge></CardHeader>
    <p className="muted">Approve a sign-in on another device without leaving LuaCentrix. The scanner runs only on this phone — your camera video never leaves it, and only a sign-in you confirm is approved.</p>
    {ready ? <div className="modal-actions"><Button type="button" variant="primary" onClick={() => setOpen(true)}><IconScan size={17} aria-hidden="true" />Scan QR code</Button></div> : <p className="muted small" role="status">QR approval needs a server-backed sign-in on this phone. Sign in with your workspace key, then return here.</p>}
    {open && ready && <QrScanner apiKey={user.apiKey} accountLabel={user.email ? `${user.name} · ${user.email}` : user.name} onClose={() => setOpen(false)} />}
  </Card>
}

function MyApiKeysCard() {
  const { user } = useWorkspace()
  const sessionMode = useStore(state => state.sessionMode)
  const notify = useNotify()
  const [keys, setKeys] = useState<RemoteApiKey[]>([])
  const [label, setLabel] = useState('')
  const [preset, setPreset] = useState('720')
  const [busy, setBusy] = useState(false)
  const [revealed, setRevealed] = useState<string | null>(null)
  const connected = isApiConfigured() && sessionMode === 'api' && !!user?.apiKey
  const load = async () => { if (!connected || !user) return; try { setKeys((await api.myApiKeys(user.apiKey)).keys ?? []) } catch {} }
  useEffect(() => { void load() }, [connected, user?.id])
  if (!user) return null
  const create = async () => {
    setBusy(true)
    try {
      const result = await api.createMyApiKey(user.apiKey, label.trim(), Number(preset) === 0 ? null : Number(preset))
      setRevealed(result.key)
      setLabel('')
      notify('API key created. Copy it now — shown only once.')
      await load()
    } catch (cause) { notify(errorMessage(cause), true) } finally { setBusy(false) }
  }
  return <Card className="api-card">
    <CardHeader><div className="title-with-icon"><IconKey size={19} aria-hidden="true" /><h2>Your API keys</h2><Badge tone="neutral">{keys.filter(item => !item.revoked_at).length} active</Badge></div></CardHeader>
    <p className="muted">Extra keys for your own scripts and devices. They sign in as you, expire on the schedule you pick, and can be revoked here. Your primary access key stays separate.</p>
    {!connected ? <p className="muted small">Connect the server API to manage personal API keys.</p> : <>
      <div className="form-stack">
        <TextInput label="Label" maxLength={120} value={label} onChange={event => setLabel(event.target.value)} placeholder="e.g. Second PC" />
        <Field label="Duration"><Select value={preset} onChange={setPreset} options={[{ value: '24', label: '24 hours' }, { value: '168', label: '7 days' }, { value: '720', label: '30 days' }, { value: '2160', label: '90 days' }, { value: '8760', label: '1 year' }, { value: '0', label: 'Never expires' }]} label="Key duration" /></Field>
        <div className="modal-actions"><Button type="button" variant="primary" loading={busy} onClick={() => void create()}><IconPlus size={16} aria-hidden="true" />Create key</Button></div>
      </div>
      {revealed && <div className="info-callout" role="alert"><IconKey size={18} aria-hidden="true" /><span><strong>Copy this key now — shown only once.</strong><br /><code className="owner-key-value">{revealed}</code> <Button size="sm" type="button" onClick={async () => { try { await navigator.clipboard.writeText(revealed); notify('API key copied.') } catch { notify('Copy failed — select and copy manually.', true) } }}>Copy</Button> <Button size="sm" type="button" onClick={() => setRevealed(null)}>Done</Button></span></div>}
      {keys.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Your API keys"><table className="data-table"><thead><tr><th scope="col">Key</th><th scope="col">Expires</th><th scope="col">Last used</th><th scope="col">Status</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
        {keys.map(item => <tr key={item.id}><td><code className="owner-key-value">{item.key_prefix || '••••'}…</code><span className="cell-subtext">{item.label || 'No label'}</span></td><td data-label="Expires">{item.expires_at ? formatDate(item.expires_at) : 'Never'}</td><td data-label="Last used">{item.last_used_at ? formatDate(item.last_used_at) : 'Never'}</td><td data-label="Status"><Badge tone={!item.revoked_at ? 'success' : 'danger'}>{item.revoked_at ? 'Revoked' : item.expires_at && item.expires_at <= Date.now() ? 'Expired' : 'Active'}</Badge></td><td><div className="row-actions">{!item.revoked_at && <Button size="sm" onClick={async () => { try { await api.revokeMyApiKey(user.apiKey, item.id); notify('API key revoked.'); await load() } catch (cause) { notify(errorMessage(cause), true) } }}>Revoke</Button>}</div></td></tr>)}
      </tbody></table></div>}
    </>}
  </Card>
}

function LoginHistoryCard() {
  const { user } = useWorkspace()
  const sessionMode = useStore(state => state.sessionMode)
  const [events, setEvents] = useState<Array<{ id: string; method: string; ip: string; user_agent: string; created_at: number }>>([])
  const connected = isApiConfigured() && sessionMode === 'api' && !!user?.apiKey
  useEffect(() => { if (!connected || !user) return; let cancelled = false; api.myLoginEvents(user.apiKey).then(data => { if (!cancelled) setEvents(data.events ?? []) }).catch(() => {}); return () => { cancelled = true } }, [connected, user?.id])
  if (!user) return null
  return <Card className="api-card">
    <CardHeader><div className="title-with-icon"><IconDeviceDesktop size={19} aria-hidden="true" /><h2>Recent sign-ins</h2></div></CardHeader>
    {!connected ? <p className="muted small">Sign-in history is recorded when you connect the server API.</p> : events.length ? <ol className="activity-list">{events.map(event => <li key={event.id}><span className="activity-node" /><div><p><strong>{event.method}</strong>{event.ip ? ` · ${event.ip}` : ''}</p><time dateTime={new Date(event.created_at).toISOString()}>{formatDate(event.created_at)}{event.user_agent ? ` · ${event.user_agent}` : ''}</time></div></li>)}</ol> : <p className="muted small">No sign-ins recorded yet. Password, Discord, and QR sign-ins will appear here.</p>}
  </Card>
}

function DevicesCard() {
  const { user } = useWorkspace()
  const notify = useNotify()
  const [sessions, setSessions] = useState<Array<{ id: string; ip: string; userAgent: string; createdAt: number; lastSeenAt: number; current: boolean }>>([])
  const [loading, setLoading] = useState(true)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [confirmAll, setConfirmAll] = useState(false)
  const connected = isApiConfigured() && Boolean(user?.apiKey)
  const load = async () => {
    if (!connected) { setLoading(false); return }
    try { setSessions((await api.mySessions()).sessions) } catch (cause) { notify(errorMessage(cause), true) } finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [connected, user?.id])
  if (!user) return null
  return <Card className="api-card">
    <CardHeader><div className="title-with-icon"><IconDeviceDesktop size={19} aria-hidden="true" /><h2>Devices &amp; sessions</h2></div><Badge tone="neutral">{sessions.length} device{sessions.length === 1 ? '' : 's'}</Badge></CardHeader>
    <p className="muted">Every browser signed in to your account. Revoke anything you do not recognise — it is signed out immediately on that device.</p>
    {!connected ? <p className="muted small" role="status">Connect the server API to manage your devices.</p> : loading ? <p className="muted small" role="status">Loading devices…</p> : <>
      {sessions.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Signed-in devices"><table className="data-table"><thead><tr><th scope="col">Device</th><th scope="col">IP</th><th scope="col">Last active</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
        {sessions.map(item => <tr key={item.id}><td><strong>{deviceLabel(item.userAgent)}</strong>{item.current && <span className="cell-subtext"><Badge tone="success">This device</Badge></span>}</td><td data-label="IP"><span className="mono">{item.ip || '—'}</span></td><td data-label="Last active">{formatDate(item.lastSeenAt)}<span className="cell-subtext">signed in {formatDate(item.createdAt)}</span></td><td><div className="row-actions"><Button size="sm" onClick={() => setConfirmId(item.id)}>{item.current ? 'Sign out this device' : 'Revoke'}</Button></div></td></tr>)}
      </tbody></table></div>}
      <div className="modal-actions"><Button onClick={() => setConfirmAll(true)}>Sign out everywhere</Button></div>
    </>}
    {confirmId && <ConfirmDialog title="Sign out this device?" action="Sign out" description="That browser is signed out immediately. You will need to sign in again there." onClose={() => setConfirmId(null)} onConfirm={() => { const id = confirmId; setConfirmId(null); void api.revokeSession(id).then(() => { notify('Device signed out.'); void load() }).catch((cause: unknown) => notify(errorMessage(cause), true)) }} />}
    {confirmAll && <ConfirmDialog title="Sign out everywhere?" action="Sign out all devices" description="All browser sessions including this one are revoked. You will be asked to sign in again." onClose={() => setConfirmAll(false)} onConfirm={() => { setConfirmAll(false); void api.revokeAllSessions().then(() => { notify('All devices signed out.'); window.location.href = '/login' }).catch((cause: unknown) => notify(errorMessage(cause), true)) }} />}
  </Card>
}

function DiscordLinkCard() {
  const { user } = useWorkspace()
  const notify = useNotify()
  const [params] = useSearchParams()
  const [confirmUnlink, setConfirmUnlink] = useState(false)
  useEffect(() => {
    const state = params.get('discord')
    if (state === 'linked') notify('Discord connected to your account.')
    if (state === 'conflict') notify('That Discord account is already linked to another account. Ask the owner to unlink it first.', true)
  }, [params, notify])
  if (!user) return null
  const unlink = async () => {
    try {
      if (isApiConfigured()) await api.discordUnlink(user.apiKey)
      notify('Discord unlinked.')
      window.location.reload()
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  return <Card className="api-card">
    <CardHeader><div className="title-with-icon"><IconBrandDiscord size={19} aria-hidden="true" /><h2>Discord</h2></div><Badge tone={user.discordId ? 'success' : 'neutral'}>{user.discordId ? 'Connected' : 'Not connected'}</Badge></CardHeader>
    <p className="muted">{user.discordId ? <>Linked to <span className="mono">{user.discordId}</span>. You can sign in with Discord and the owner can identify your account instantly.</> : 'Connect your Discord so you can sign in with it and the owner can reach you. This links the Discord account you approve in the Discord prompt — no one has to link it for you.'}</p>
    <div className="modal-actions">
      {user.discordId ? <Button onClick={() => setConfirmUnlink(true)}><IconBrandDiscord size={16} aria-hidden="true" />Unlink Discord</Button> : <a className="button button-primary button-md" href={api.discordLinkUrl()}><span className="button-content"><IconBrandDiscord size={16} aria-hidden="true" />Connect Discord</span></a>}
    </div>
    {confirmUnlink && <ConfirmDialog title="Unlink Discord?" description="Discord sign-in will stop working for this account. You can reconnect any time, but a Discord linked to another account cannot be taken over." action="Unlink" onClose={() => setConfirmUnlink(false)} onConfirm={() => { setConfirmUnlink(false); void unlink() }} />}
  </Card>
}

function PasswordCard() {
  const { user } = useWorkspace()
  const changePassword = useStore(state => state.changePassword)
  const connected = isApiConfigured() && Boolean(user?.apiKey)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const notify = useNotify()
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError('')
    if (next !== confirm) { setError('New passwords do not match.'); return }
    setBusy(true)
    try {
      if (connected && user?.apiKey) await api.changePassword(user.apiKey, current, next)
      else await changePassword(current, next)
      setCurrent(''); setNext(''); setConfirm(''); notify('Password changed.')
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  return <Card className="api-card">
    <CardHeader><div className="title-with-icon"><IconLock size={19} aria-hidden="true" /><h2>Password</h2></div><Badge tone="indigo">Security</Badge></CardHeader>
    <p className="muted">Change the password used to sign in with your email. Use at least 8 characters.</p>
    <form onSubmit={submit} aria-busy={busy}><div className="form-stack">
      <TextInput label="Current password" type="password" required autoComplete="current-password" value={current} onChange={event => setCurrent(event.target.value)} />
      <TextInput label="New password" type="password" required minLength={8} autoComplete="new-password" value={next} onChange={event => setNext(event.target.value)} />
      <TextInput label="Confirm new password" type="password" required minLength={8} autoComplete="new-password" value={confirm} onChange={event => setConfirm(event.target.value)} />
    </div><ErrorText message={error} /><div className="modal-actions"><Button type="submit" variant="primary" loading={busy}><IconShieldCheck size={16} aria-hidden="true" />Update password</Button></div></form>
  </Card>
}

function TwoFactorCard() {
  const { user } = useWorkspace()
  const notify = useNotify()
  const [enabled, setEnabled] = useState(false)
  const [setup, setSetup] = useState<{ secret: string; otpauth: string } | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const connected = isApiConfigured() && Boolean(user?.apiKey)
  useEffect(() => {
    if (!connected || !user?.apiKey) return
    let cancelled = false
    api.twoFactorStatus(user.apiKey).then(result => { if (!cancelled) setEnabled(result.enabled) }).catch(() => {})
    return () => { cancelled = true }
  }, [connected, user?.apiKey])
  const start = async () => {
    if (!user?.apiKey) return
    setBusy(true)
    setError('')
    try { setSetup(await api.twoFactorSetup(user.apiKey)); setCode('') } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  const enable = async () => {
    if (!user?.apiKey) return
    setBusy(true)
    setError('')
    try {
      await api.twoFactorEnable(user.apiKey, code.trim())
      setEnabled(true)
      setSetup(null)
      setCode('')
      notify('Two-factor authentication enabled.')
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  const disable = async () => {
    if (!user?.apiKey) return
    setBusy(true)
    setError('')
    try {
      await api.twoFactorDisable(user.apiKey, code.trim())
      setEnabled(false)
      setCode('')
      notify('Two-factor authentication disabled.')
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  return <Card className="api-card">
    <CardHeader><div className="title-with-icon"><IconShieldCheck size={19} aria-hidden="true" /><h2>Two-factor authentication</h2></div><Badge tone={enabled ? 'success' : 'neutral'}>{enabled ? 'Enabled' : 'Off'}</Badge></CardHeader>
    <p className="muted">Require a 6-digit code from your authenticator app when signing in with email and password.</p>
    {!connected ? <p className="muted small">Connect the server API to manage two-factor authentication.</p> : enabled ? <div className="form-stack">
      <TextInput label="Authenticator code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={event => { setCode(event.target.value); if (error) setError('') }} placeholder="123456" />
      <ErrorText message={error} />
      <div className="modal-actions"><Button variant="danger" loading={busy} onClick={() => void disable()}>Disable two-factor</Button></div>
    </div> : setup ? <div className="form-stack">
      <div className="info-callout"><IconShieldCheck size={18} aria-hidden="true" /><span><strong>Add this secret to your authenticator app.</strong><br /><code className="owner-key-value">{setup.secret}</code><br />Then enter the 6-digit code it shows.</span></div>
      <TextInput label="Authenticator code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={event => { setCode(event.target.value); if (error) setError('') }} placeholder="123456" />
      <ErrorText message={error} />
      <div className="modal-actions"><Button onClick={() => setSetup(null)}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void enable()}>Enable two-factor</Button></div>
    </div> : <div className="modal-actions"><Button variant="primary" loading={busy} onClick={() => void start()}>Set up two-factor</Button></div>}
  </Card>
}

function PasskeyCard() {
  const { user } = useWorkspace()
  const notify = useNotify()
  const [items, setItems] = useState<Array<{ id: string; name: string; created_at: number; last_used_at: number | null }>>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const connected = isApiConfigured() && Boolean(user?.apiKey)
  const supported = passkeysSupported()
  const load = async () => {
    if (!connected || !user?.apiKey) return
    try { setItems((await api.passkeys(user.apiKey)).passkeys) } catch (cause) { setError(errorMessage(cause)) }
  }
  useEffect(() => { void load() }, [connected, user?.apiKey])
  const add = async () => {
    if (!user?.apiKey) return
    setBusy(true)
    setError('')
    try {
      const options = await api.passkeyRegisterOptions(user.apiKey)
      const registration = await createPasskey(options)
      await api.passkeyRegister(user.apiKey, { token: options.token, name: 'Passkey', response: { ...registration } })
      notify('Passkey added.')
      await load()
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  const remove = async (id: string) => {
    if (!user?.apiKey) return
    setError('')
    try { await api.deletePasskey(user.apiKey, id); notify('Passkey removed.'); await load() } catch (cause) { setError(errorMessage(cause)) }
  }
  return <Card className="api-card">
    <CardHeader><div className="title-with-icon"><IconScan size={19} aria-hidden="true" /><h2>Passkeys</h2></div><Badge tone={items.length ? 'success' : 'neutral'}>{items.length}</Badge></CardHeader>
    <p className="muted">Sign in without a password using a passkey on this device. Passkeys are stored on the server and can be removed here at any time.</p>
    {!supported ? <p className="muted small">This browser does not support passkeys.</p> : !connected ? <p className="muted small">Connect the server API to manage passkeys.</p> : <>
      {items.length > 0 && <div className="passkey-list">{items.map(item => <div className="passkey-row" key={item.id}><div><strong>{item.name}</strong><span className="cell-subtext">Added {formatDate(item.created_at)}{item.last_used_at ? ` · last used ${formatDate(item.last_used_at)}` : ''}</span></div><Button size="sm" onClick={() => void remove(item.id)}>Remove</Button></div>)}</div>}
      <ErrorText message={error} />
      <div className="modal-actions"><Button variant="primary" loading={busy} onClick={() => void add()}><IconPlus size={16} aria-hidden="true" />Add passkey</Button></div>
    </>}
  </Card>
}

function ProfileCard({ onAvatar }: { onAvatar: () => void }) {
  const { user } = useWorkspace()
  const [editing, setEditing] = useState(false)
  if (!user) return null
  return <Card className="account-profile">
    <CardHeader><div className="title-with-icon"><IconUserCircle size={19} aria-hidden="true" /><h2>Profile</h2></div><Button onClick={() => setEditing(true)}>Edit</Button></CardHeader>
    <div className="profile-identity"><AvatarDisplay name={user.name} avatar={user.avatar} editable onEdit={onAvatar} /><div><h3>{user.name}</h3><p className="capitalize">{user.role} account</p></div></div>
    <dl className="profile-details">
      <div><dt>Display name</dt><dd>{user.name}</dd></div>
      <div><dt>Email</dt><dd>{user.email || 'Not set'}</dd></div>
      <div><dt>Workspace role</dt><dd className="capitalize">{user.role}</dd></div>
      <div><dt><IconBrandDiscord size={17} aria-hidden="true" />Discord</dt><dd>{user.discordId ? <span className="mono">{user.discordId}</span> : <Badge tone="neutral">Not connected</Badge>}</dd></div>
    </dl>
    {editing && <EditProfile onClose={() => setEditing(false)} />}
  </Card>
}

function EditProfile({ onClose }: { onClose: () => void }) {
  const { user } = useWorkspace()
  const updateProfile = useStore(state => state.updateProfile)
  const [name, setName] = useState(user?.name ?? '')
  const [email, setEmail] = useState(user?.email ?? '')
  const [error, setError] = useState('')
  const notify = useNotify()
  const submit = (event: FormEvent) => { event.preventDefault(); try { updateProfile(name.trim(), email.trim()); notify('Profile updated.'); onClose() } catch (cause) { setError(errorMessage(cause)) } }
  return <Modal title="Edit profile" description="Update your display name and email." onClose={onClose}>
    <form onSubmit={submit}><div className="form-stack">
      <TextInput label="Display name" required maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      <TextInput label="Email" type="email" maxLength={200} value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" />
    </div><ErrorText message={error} /><div className="modal-actions"><ModalCancel /><Button type="submit" variant="primary">Save profile</Button></div></form>
  </Modal>
}

function CreateAccount({ onClose }: { onClose: () => void }) {
  const createUser = useStore(state => state.createUser)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<User['role']>('member')
  const [plan, setPlan] = useState<Plan>('Starter')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const notify = useNotify()
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setBusy(true)
    try { await createUser(name.trim(), email.trim(), password, role, plan); notify('Account created.'); onClose() } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  return <Modal title="Create account" description="Add a new user to this workspace." onClose={onClose}>
    <form onSubmit={submit} aria-busy={busy}><div className="form-stack">
      <TextInput label="Display name" autoFocus required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Alex Morgan" />
      <TextInput label="Email" type="email" maxLength={200} value={email} onChange={event => setEmail(event.target.value)} placeholder="Optional sign-in email" />
      <TextInput label="Password" type="password" required minLength={8} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} hint="At least 8 characters." />
      <div className="form-two-columns">
        <Field label="Role"><Select value={role} onChange={value => setRole(value as User['role'])} options={roleOptions} label="Role" /></Field>
        <Field label="Plan"><Select value={plan} onChange={value => setPlan(value as Plan)} options={planOptions} label="Plan" /></Field>
      </div>
      <div className="plan-summary"><span>{formatLimit(PLANS[plan].projects)} projects</span><span>{formatLimit(PLANS[plan].scripts)} scripts / project</span></div>
    </div><ErrorText message={error} /><div className="modal-actions"><ModalCancel /><Button type="submit" variant="primary" loading={busy}><IconUserPlus size={16} aria-hidden="true" />Create account</Button></div></form>
  </Modal>
}

function ResetPassword({ member, onClose }: { member: User; onClose: () => void }) {
  const resetUserPassword = useStore(state => state.resetUserPassword)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const notify = useNotify()
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setBusy(true)
    try { await resetUserPassword(member.id, password); notify(`Password reset for ${member.name}.`); onClose() } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  return <Modal title={`Reset password — ${member.name}`} description="Set a new password for this account." onClose={onClose}>
    <form onSubmit={submit} aria-busy={busy}><div className="form-stack">
      <TextInput label="New password" type="password" autoFocus required minLength={8} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} hint="At least 8 characters." />
    </div><ErrorText message={error} /><div className="modal-actions"><ModalCancel /><Button type="submit" variant="primary" loading={busy}>Reset password</Button></div></form>
  </Modal>
}

function EditUser({ member, onClose }: { member: User; onClose: () => void }) {
  const updateUser = useStore(state => state.updateUser)
  const [name, setName] = useState(member.name)
  const [email, setEmail] = useState(member.email)
  const [role, setRole] = useState<User['role']>(member.role)
  const [plan, setPlan] = useState<Plan>(member.plan)
  const [error, setError] = useState('')
  const notify = useNotify()
  const submit = (event: FormEvent) => { event.preventDefault(); try { updateUser(member.id, { name: name.trim(), email: email.trim(), role, plan }); notify('User updated.'); onClose() } catch (cause) { setError(errorMessage(cause)) } }
  return <Modal title={`Edit user — ${member.name}`} description="Change name, email, role, or plan." onClose={onClose}>
    <form onSubmit={submit}><div className="form-stack">
      <TextInput label="Display name" required maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      <TextInput label="Email" type="email" maxLength={200} value={email} onChange={event => setEmail(event.target.value)} />
      <div className="form-two-columns">
        <Field label="Role"><Select value={role} onChange={value => setRole(value as User['role'])} options={roleOptions} label="Role" /></Field>
        <Field label="Plan"><Select value={plan} onChange={value => setPlan(value as Plan)} options={planOptions} label="Plan" /></Field>
      </div>
    </div><ErrorText message={error} /><div className="modal-actions"><ModalCancel /><Button type="submit" variant="primary">Save changes</Button></div></form>
  </Modal>
}

function MembersTab() {
  const { store, user } = useWorkspace()
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<User | null>(null)
  const [resetting, setResetting] = useState<User | null>(null)
  const [deleting, setDeleting] = useState<User | null>(null)
  const [search, setSearch] = useState('')
  const notify = useNotify()
  if (!user || user.role !== 'owner') return null
  const visible = store.users.filter(item => item.name.toLowerCase().includes(search.toLowerCase()) || item.email.toLowerCase().includes(search.toLowerCase()))
  return <>
    <Card>
      <CardHeader><div className="title-with-icon"><IconUsers size={19} aria-hidden="true" /><h2>Workspace accounts</h2><span className="count-pill">{store.users.length}</span></div><Button variant="primary" onClick={() => setCreating(true)}><IconUserPlus size={16} aria-hidden="true" />Create account</Button></CardHeader>
      <div className="keys-search-row"><div className="search-box"><IconSearch size={18} aria-hidden="true" /><input className="text-input" aria-label="Search accounts" placeholder="Search by name or email…" value={search} onChange={event => setSearch(event.target.value)} /></div></div>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="User accounts"><table className="data-table team-table"><caption className="sr-only">Workspace user accounts</caption><thead><tr><th scope="col">Account</th><th scope="col">Role</th><th scope="col">Plan</th><th scope="col">Password</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
        {visible.map(member => <tr key={member.id}>
          <td><div className="table-name"><AvatarDisplay name={member.name} avatar={member.avatar} size={35} /><div><strong>{member.name}{member.id === user.id && <span className="you-label">You</span>}</strong><span>{member.email || 'No email'}</span></div></div></td>
          <td data-label="Role"><Badge tone={member.role === 'owner' ? 'indigo' : 'neutral'}><span className="capitalize">{member.role}</span></Badge></td>
          <td data-label="Plan">{member.plan}</td>
          <td data-label="Password">{member.passwordHash ? <Badge tone="success">Set</Badge> : <Badge>None</Badge>}</td>
          <td><div className="row-actions">
            <IconButton label={`Edit ${member.name}`} onClick={() => setEditing(member)}><IconUserCircle size={17} aria-hidden="true" /></IconButton>
            <IconButton label={`Reset password for ${member.name}`} onClick={() => setResetting(member)}><IconLock size={17} aria-hidden="true" /></IconButton>
            {member.id !== user.id && member.role !== 'owner' && <IconButton label={`Delete ${member.name}`} onClick={() => setDeleting(member)}><IconTrash size={17} aria-hidden="true" /></IconButton>}
          </div></td>
        </tr>)}
      </tbody></table></div>
    </Card>
    {creating && <CreateAccount onClose={() => setCreating(false)} />}
    {editing && <EditUser member={editing} onClose={() => setEditing(null)} />}
    {resetting && <ResetPassword member={resetting} onClose={() => setResetting(null)} />}
    {deleting && <ConfirmDialog title={`Delete ${deleting.name}?`} action="Delete account" description="This removes the account and its projects, scripts, and keys. This cannot be undone." onClose={() => setDeleting(null)} onConfirm={() => { try { store.deleteUser(deleting.id); notify('Account deleted.'); setDeleting(null) } catch (cause) { notify(errorMessage(cause), true) } }} />}
  </>
}

function PlanCard() {
  const { user, projects, scripts } = useWorkspace()
  if (!user) return null
  const plan = effectivePlan(user)
  const expired = !isOwnerUser(user) && user.planExpiresAt !== null && user.planExpiresAt <= Date.now()
  const maxScriptsPerProject = Math.max(0, ...projects.map(project => scripts.filter(script => script.projectId === project.id).length))
  return <Card className="account-plan">
    <div className="plan-card-top"><span className="plan-icon"><IconSparkles size={21} aria-hidden="true" /></span><span className="eyebrow">YOUR PLAN</span></div>
    <h2>{plan}</h2>
    <p>{isOwnerUser(user) ? 'Owner account — your plan never expires.' : expired ? `Your ${user.plan} plan expired on ${formatDate(user.planExpiresAt!)} and was downgraded to Free. Renew below.` : user.planExpiresAt ? `Active until ${formatDate(user.planExpiresAt)}.` : 'Room for what you are building. No expiry on this plan.'}</p>
    <div className="account-plan-usage">
      <div><span>Projects</span><strong>{projects.length}<span> / {formatLimit(PLANS[plan].projects)}</span></strong></div>
      <progress value={projects.length} max={PLANS[plan].projects} aria-label="Project allowance used" />
      <div><span>Scripts per project</span><strong>{maxScriptsPerProject}<span> / {formatLimit(PLANS[plan].scripts)}</span></strong></div>
      <progress value={maxScriptsPerProject} max={PLANS[plan].scripts} aria-label="Scripts per project allowance used" />
      <div><span>Obfuscations</span><strong>{user.obfuscationsUsed}<span> / {formatLimit(PLANS[plan].obfuscations)}</span></strong></div>
      <progress value={user.obfuscationsUsed} max={Math.max(PLANS[plan].obfuscations, 1)} aria-label="Obfuscation allowance used" />
    </div>
    {user.role === 'owner' ? <Link to="/app/owner" className="text-link">Manage plan assignments<IconArrowRight size={16} aria-hidden="true" /></Link> : <p className="small muted">Plans are assigned by the workspace owner after manual payment.</p>}
  </Card>
}

function BillingCard() {
  const { user } = useWorkspace()
  const sessionMode = useStore(state => state.sessionMode)
  const notify = useNotify()
  const [params] = useSearchParams()
  const [data, setData] = useState<Awaited<ReturnType<typeof api.billingSubscription>> | null>(null)
  const [busy, setBusy] = useState('')
  const apiReady = isApiConfigured() && sessionMode === 'api' && !!user?.apiKey
  useEffect(() => {
    if (!apiReady || !user?.apiKey) return
    let live = true
    void api.billingSubscription(user.apiKey).then(result => { if (live) setData(result) }).catch(() => {})
    return () => { live = false }
  }, [apiReady, user?.apiKey])
  if (!user) return null
  const subscribe = async (plan: string) => {
    if (!user.apiKey) return
    setBusy(plan)
    try {
      const result = await api.billingCheckout(user.apiKey, plan)
      window.location.assign(result.url)
    } catch (cause) {
      notify(errorMessage(cause), true)
      setBusy('')
    }
  }
  const money = (amount: number, currency: string) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount / 100)
  const subscription = data?.subscription ?? null
  return <Card className="api-card">
    <CardHeader><div className="title-with-icon"><IconSparkles size={19} aria-hidden="true" /><h2>Subscription billing</h2></div><Badge tone={subscription?.status === 'active' ? 'success' : 'neutral'}>{subscription?.status ?? 'None'}</Badge></CardHeader>
    {params.get('billing') === 'success' && <p className="small muted" role="status">Payment received. Your plan updates as soon as Stripe confirms the subscription.</p>}
    {!apiReady ? <p className="muted small">Connect the server API to manage card billing.</p> : !data ? <p className="muted small">Loading billing…</p> : <>
      <p className="muted">{subscription ? <>Current subscription: <strong>{subscription.plan}</strong>{subscription.current_period_end ? ` · ${subscription.cancel_at_period_end ? 'ends' : 'renews'} ${formatDate(subscription.current_period_end)}` : ''}.</> : 'No card subscription yet. A subscription keeps your plan active and renews automatically.'}</p>
      {data.configured ? <div className="row-actions">{data.available.filter(plan => plan !== subscription?.plan).map(plan => <Button key={plan} size="sm" variant="primary" loading={busy === plan} onClick={() => void subscribe(plan)}>Subscribe {plan}</Button>)}</div> : <p className="muted small">Card billing is not configured yet. Use the manual purchase request below.</p>}
      {data.invoices.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Invoice history"><table className="data-table"><thead><tr><th scope="col">Date</th><th scope="col">Plan</th><th scope="col">Amount</th><th scope="col">Status</th><th scope="col" className="align-right">Invoice</th></tr></thead><tbody>
        {data.invoices.map(invoice => <tr key={invoice.id}><td data-label="Date">{formatDate(invoice.created_at)}</td><td data-label="Plan">{invoice.plan || '—'}</td><td data-label="Amount">{money(invoice.amount_minor, invoice.currency)}</td><td data-label="Status"><Badge tone={invoice.status === 'paid' ? 'success' : 'danger'}>{invoice.status}</Badge></td><td><div className="row-actions">{invoice.hosted_invoice_url ? <a className="text-link" href={invoice.hosted_invoice_url} target="_blank" rel="noreferrer">View<IconArrowRight size={14} aria-hidden="true" /></a> : '—'}</div></td></tr>)}
      </tbody></table></div>}
    </>}
  </Card>
}

function AgencyCard() {
  const { user } = useWorkspace()
  const sessionMode = useStore(state => state.sessionMode)
  const notify = useNotify()
  const [data, setData] = useState<Awaited<ReturnType<typeof api.agency>> | null>(null)
  const [agencyName, setAgencyName] = useState('')
  const [clientUserId, setClientUserId] = useState('')
  const [clientLabel, setClientLabel] = useState('')
  const [invoicePlan, setInvoicePlan] = useState<Plan>('Starter')
  const [invoiceMonths, setInvoiceMonths] = useState('1')
  const [selectedClients, setSelectedClients] = useState<Record<string, boolean>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const apiReady = isApiConfigured() && sessionMode === 'api' && !!user?.apiKey
  useEffect(() => {
    if (!apiReady || !user?.apiKey) return
    let live = true
    void api.agency(user.apiKey).then(result => { if (live) setData(result) }).catch(() => {})
    return () => { live = false }
  }, [apiReady, user?.apiKey, reload])
  if (!user) return null
  const run = async (action: () => Promise<unknown>, message: string) => {
    if (!user.apiKey) return
    setBusy(true)
    setError('')
    try { await action(); notify(message); setReload(value => value + 1) } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  const pendingInvoice = data?.invoices.find(invoice => invoice.status === 'pending')
  return <Card><CardHeader><div className="title-with-icon"><IconUsers size={19} aria-hidden="true" /><h2>Agency</h2></div><Badge tone="neutral">Multi-client</Badge></CardHeader>
    <div className="form-stack">
      <p className="muted small">Manage several client accounts and pay for their plans with one consolidated manual invoice. The owner approves each invoice after your slip — clients are upgraded together.</p>
      {!apiReady && <p className="small muted" role="status">Connect the server API to use agency management.</p>}
      {apiReady && !data && <form onSubmit={event => { event.preventDefault(); void run(() => api.createAgency(user.apiKey!, agencyName.trim()), 'Agency created.') }}><div className="form-stack"><TextInput label="Agency name" required maxLength={80} value={agencyName} onChange={event => setAgencyName(event.target.value)} /><ErrorText message={error} /><div className="modal-actions"><Button type="submit" variant="primary" loading={busy} disabled={busy}><IconPlus size={17} aria-hidden="true" />Create agency</Button></div></div></form>}
      {apiReady && data && <>
        <p className="small" role="status"><strong>{data.agency.name}</strong> · {data.clients.length} clients</p>
        <form onSubmit={event => { event.preventDefault(); void run(() => api.agencyAddClient(user.apiKey!, data.agency.id, clientUserId.trim(), clientLabel.trim()).then(() => { setClientUserId(''); setClientLabel('') }), 'Client added.') }}><div className="form-two-columns"><TextInput label="Client user ID" required maxLength={120} value={clientUserId} onChange={event => setClientUserId(event.target.value)} placeholder="User or Discord ID" /><TextInput label="Label (optional)" maxLength={80} value={clientLabel} onChange={event => setClientLabel(event.target.value)} /></div><ErrorText message={error} /><div className="modal-actions"><Button type="submit" variant="primary" loading={busy} disabled={busy}><IconPlus size={17} aria-hidden="true" />Add client</Button></div></form>
        {data.clients.length > 0 && <div className="form-stack"><span className="field-label">Clients on the next invoice</span>{data.clients.map(client => <div className="row-actions" key={client.id}><Checkbox checked={!!selectedClients[client.user_id]} onChange={value => setSelectedClients(current => ({ ...current, [client.user_id]: value }))} label={`${client.label || client.user_name || client.user_id} — ${client.user_plan ?? 'Free'} · ${client.projectCount} projects · ${client.activeKeys} active keys`} /><IconButton label="Remove client" onClick={() => void run(() => api.agencyRemoveClient(user.apiKey!, data.agency.id, client.id), 'Client removed.')}><IconTrash size={16} aria-hidden="true" /></IconButton></div>)}</div>}
        <div className="form-two-columns"><Field label="Plan"><Select value={invoicePlan} onChange={value => setInvoicePlan(value as Plan)} options={(['Starter', 'Intermediate', 'Advance'] as Plan[]).map(value => ({ value, label: `${value} — $${BILLING[value].monthly.toFixed(2)}/mo` }))} label="Invoice plan" /></Field><Field label="Period"><Select value={invoiceMonths} onChange={setInvoiceMonths} options={PURCHASE_MONTHS.map(value => ({ value: String(value), label: `${value} month${value === 1 ? '' : 's'}` }))} label="Invoice period" /></Field></div>
        {pendingInvoice && <p className="small" role="status"><Badge tone="warning">Pending</Badge> Invoice {pendingInvoice.payment_ref} ({pendingInvoice.plan} × {pendingInvoice.months}mo) is waiting for owner approval. Upload its slip in Buy a plan above.</p>}
        <div className="modal-actions"><Button type="button" variant="primary" loading={busy} disabled={busy || !!pendingInvoice || !Object.values(selectedClients).some(Boolean)} onClick={() => void run(() => api.agencyInvoice(user.apiKey!, data.agency.id, invoicePlan, Number(invoiceMonths), Object.keys(selectedClients).filter(id => selectedClients[id])), 'Agency invoice created. Upload the slip to complete it.')}>Create consolidated invoice</Button></div>
        {data.invoices.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Agency invoices"><table className="data-table"><thead><tr><th scope="col">Reference</th><th scope="col">Plan</th><th scope="col">Status</th><th scope="col">Date</th></tr></thead><tbody>{data.invoices.map(invoice => <tr key={invoice.id}><td><code className="owner-key-value">{invoice.payment_ref}</code></td><td data-label="Plan">{invoice.plan} · {invoice.months}mo</td><td data-label="Status"><Badge tone={invoice.status === 'approved' ? 'success' : invoice.status === 'rejected' ? 'danger' : 'warning'}>{invoice.status}</Badge></td><td data-label="Date">{formatDate(invoice.created_at)}</td></tr>)}</tbody></table></div>}
      </>}
    </div>
  </Card>
}

function KeyWalletCard() {
  const { user } = useWorkspace()
  const sessionMode = useStore(state => state.sessionMode)
  const notify = useNotify()
  const [entries, setEntries] = useState<import('../lib/api').WalletEntry[]>([])
  const [keyValue, setKeyValue] = useState('')
  const [label, setLabel] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const apiReady = isApiConfigured() && sessionMode === 'api' && !!user?.apiKey
  useEffect(() => {
    if (!apiReady || !user?.apiKey) return
    let live = true
    void api.walletList(user.apiKey).then(result => { if (live) setEntries(result.entries) }).catch(() => {})
    return () => { live = false }
  }, [apiReady, user?.apiKey, reload])
  if (!user) return null
  const add = async (event: FormEvent) => {
    event.preventDefault()
    if (!apiReady || !user.apiKey) return
    setBusy(true)
    setError('')
    try {
      await api.walletAdd(user.apiKey, keyValue.trim(), label.trim())
      setKeyValue('')
      setLabel('')
      setReload(value => value + 1)
      notify('Key added to your wallet.')
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  const copyKey = async (value: string) => { try { await navigator.clipboard.writeText(value); notify('Key copied.') } catch { notify('Clipboard access failed. Copy it manually.', true) } }
  const remove = async (id: string) => {
    if (!user.apiKey) return
    try { await api.walletRemove(user.apiKey, id); setReload(value => value + 1); notify('Removed from wallet.') } catch (cause) { notify(errorMessage(cause), true) }
  }
  const toneFor = (status: string) => status === 'ACTIVE' ? 'success' as const : status === 'FROZEN' ? 'warning' as const : status === 'EXPIRED' || status === 'UNKNOWN' ? 'neutral' as const : 'danger' as const
  return <Card><CardHeader><div className="title-with-icon"><IconKey size={19} aria-hidden="true" /><h2>Key wallet</h2></div><Badge tone="neutral">All your keys</Badge></CardHeader>
    <div className="form-stack">
      <p className="muted small">Save keys from any seller here to see their status and expiry in one place. Adding a key never changes it — sellers still control activation and bans.</p>
      {!apiReady && <p className="small muted" role="status">Connect the server API to use the wallet.</p>}
      {apiReady && <form onSubmit={event => void add(event)}><div className="form-stack">
        <TextInput label="Key" required maxLength={256} value={keyValue} onChange={event => setKeyValue(event.target.value)} placeholder="lc_key_..." autoComplete="off" spellCheck={false} />
        <TextInput label="Label (optional)" maxLength={80} value={label} onChange={event => setLabel(event.target.value)} placeholder="My premium key" />
        <ErrorText message={error} />
        <div className="modal-actions"><Button type="submit" variant="primary" loading={busy} disabled={busy}><IconPlus size={17} aria-hidden="true" />Add key</Button></div>
      </div></form>}
      {entries.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Your wallet keys"><table className="data-table"><thead><tr><th scope="col">Project</th><th scope="col">Status</th><th scope="col">Expires</th><th scope="col">Executions</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
        {entries.map(entry => <tr key={entry.id}><td><strong>{entry.projectName}</strong><span className="cell-subtext">{entry.label || entry.keyValue.slice(0, 12)}…</span></td><td data-label="Status"><Badge tone={toneFor(entry.status)}>{entry.status}</Badge></td><td data-label="Expires">{entry.expiresAt ? formatDate(entry.expiresAt) : 'Never'}</td><td data-label="Executions" className="mono">{entry.executions}</td><td data-label="Actions"><div className="row-actions"><Button className="row-action-btn" onClick={() => void copyKey(entry.keyValue)}><IconCopy size={16} aria-hidden="true" />Copy</Button><IconButton label="Remove from wallet" onClick={() => void remove(entry.id)}><IconTrash size={16} aria-hidden="true" /></IconButton></div></td></tr>)}
      </tbody></table></div>}
      {apiReady && entries.length === 0 && <EmptyState icon={<IconKey size={28} aria-hidden="true" />} title="No keys yet" description="Paste a key from any seller above to track it here." />}
    </div>
  </Card>
}

function PurchaseRequestCard() {
  const { user } = useWorkspace()
  const requests = useStore(state => state.purchaseRequests)
  const requestPurchase = useStore(state => state.requestPurchase)
  const sessionMode = useStore(state => state.sessionMode)
  const [plan, setPlan] = useState<Plan>('Starter')
  const [months, setMonths] = useState('1')
  const [paymentRef, setPaymentRef] = useState('')
  const [discordId, setDiscordId] = useState(user?.discordId ?? '')
  const [error, setError] = useState('')
  const [slipState, setSlipState] = useState('')
  const [serverPendingId, setServerPendingId] = useState('')
  const [receipt, setReceipt] = useState<import('../lib/store').PurchaseRequest | null>(null)
  const [serverSlipStatus, setServerSlipStatus] = useState('')
  const notify = useNotify()
  const apiMode = isApiConfigured() && sessionMode === 'api'
  useEffect(() => {
    if (!apiMode || !user?.apiKey) return
    let live = true
    void api.myPurchaseRequests(user.apiKey).then(({ requests: rows }) => {
      if (!live) return
      const row = rows.find(item => item.status === 'pending')
      setServerPendingId(row?.id ?? '')
      setServerSlipStatus(row?.slip_status ?? '')
    }).catch(() => {})
    return () => { live = false }
  }, [apiMode, user?.apiKey, requests.length])
  if (!user) return null
  const mine = requests.filter(item => item.userId === user.id)
  const pending = mine.find(item => item.status === 'pending')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    try {
      const period = Number(months)
      requestPurchase({ plan, months: period, paymentRef: paymentRef.trim(), discordId: discordId.trim() })
      if (isApiConfigured() && sessionMode === 'api' && user.apiKey) {
        void api.createPurchaseRequest(user.apiKey, { plan, months: period, paymentRef: paymentRef.trim(), discordId: discordId.trim() }).catch(() => {})
      }
      setPaymentRef('')
      notify('Purchase request submitted. The owner will confirm your payment and assign the plan.')
    } catch (cause) { setError(errorMessage(cause)) }
  }
  return <Card><CardHeader><div className="title-with-icon"><IconSparkles size={19} aria-hidden="true" /><h2>Buy a plan</h2></div><Badge tone="neutral">Manual payment</Badge></CardHeader>
    <form onSubmit={submit}><div className="form-stack">
      <p className="muted small">Pay the owner by your agreed method (for example Discord), then submit the reference here. The owner confirms and your plan updates — if you extend a plan you already have, the new time is added on top.</p>
      {pending && <p className="small" role="status"><Badge tone="warning">Pending</Badge> Your {pending.plan} request ({pending.months} month{pending.months === 1 ? '' : 's'}) from {formatDate(pending.createdAt)} is waiting for the owner to confirm your payment.</p>}
      {apiMode && serverPendingId && <div className="form-stack"><Field label="Payment slip (PNG, JPEG or WebP)" hint={serverSlipStatus === 'verified' ? 'Slip verified. The owner still confirms every plan purchase manually.' : 'Upload your bank slip so the owner can verify it. Each slip can be used only once.'}><input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload payment slip" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (!file || !user.apiKey) return; setSlipState('uploading'); void api.uploadPurchaseSlip(user.apiKey, serverPendingId, file).then(result => { if (result.verified) { setServerSlipStatus('verified'); setSlipState('verified'); notify('Slip verified. The owner will confirm your plan purchase manually.') } else { setServerSlipStatus('failed'); setSlipState(result.reason ?? 'Slip check failed.'); notify(result.reason ?? 'Slip check failed.', true) } }).catch((cause: unknown) => { setSlipState(errorMessage(cause)); notify(errorMessage(cause), true) }) }} /></Field>{slipState === 'uploading' && <span className="small muted" role="status">Checking slip…</span>}{slipState && slipState !== 'uploading' && slipState !== 'verified' && <span className="small" role="alert">{slipState}</span>}{serverSlipStatus === 'verified' && <Badge tone="success">Slip verified</Badge>}</div>}
      <Field label="Plan"><Select value={plan} onChange={value => setPlan(value as Plan)} options={(['Starter', 'Intermediate', 'Advance'] as Plan[]).map(value => ({ value, label: `${value} — $${BILLING[value].monthly.toFixed(2)}/mo` }))} label="Plan to buy" /></Field>
      <Field label="Period"><Select value={months} onChange={setMonths} options={PURCHASE_MONTHS.map(value => ({ value: String(value), label: `${value} month${value === 1 ? '' : 's'} — $${(BILLING[plan].monthly * value).toFixed(2)}` }))} label="Period" /></Field>
      <TextInput label="Payment reference" required maxLength={120} value={paymentRef} onChange={event => setPaymentRef(event.target.value)} placeholder="Transaction ID, or Discord username + note" hint="The owner uses this to match your payment." />
      <TextInput label="Discord ID (optional)" maxLength={120} value={discordId} onChange={event => setDiscordId(event.target.value)} placeholder="So the owner can reach you" />
      <ErrorText message={error} />
      <div className="modal-actions"><Button type="submit" variant="primary" disabled={!!pending}><IconPlus size={17} aria-hidden="true" />Submit purchase request</Button></div>
    </div></form>
    {mine.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Your purchase requests"><table className="data-table"><thead><tr><th scope="col">Plan</th><th scope="col">Period</th><th scope="col">Reference</th><th scope="col">Status</th><th scope="col">Date</th><th scope="col" className="align-right">Receipt</th></tr></thead><tbody>
      {mine.map(item => <tr key={item.id}><td><strong>{item.plan}</strong></td><td data-label="Period">{item.months} month{item.months === 1 ? '' : 's'}</td><td data-label="Reference"><code className="owner-key-value">{item.paymentRef}</code></td><td data-label="Status"><Badge tone={item.status === 'approved' ? 'success' : item.status === 'rejected' ? 'danger' : 'warning'}>{item.status}</Badge></td><td data-label="Date">{formatDate(item.createdAt)}</td><td><div className="row-actions">{item.status === 'approved' ? <Button size="sm" onClick={() => setReceipt(item)}>Receipt</Button> : <span className="muted small">—</span>}</div></td></tr>)}
    </tbody></table></div>}
    {receipt && <PlanReceiptModal request={receipt} onClose={() => setReceipt(null)} />}
  </Card>
}

function PlanReceiptModal({ request, onClose }: { request: import('../lib/store').PurchaseRequest; onClose: () => void }) {
  const users = useStore(state => state.users)
  const buyer = users.find(item => item.id === request.userId)
  const planKey = (['Free', 'Starter', 'Intermediate', 'Advance'] as Plan[]).find(value => value === request.plan) ?? 'Free'
  const monthly = BILLING[planKey]?.monthly ?? 0
  const total = monthly * request.months
  const issued = request.decidedAt ?? request.createdAt
  const receiptNo = request.id.slice(0, 8).toUpperCase()
  return <Modal title="Plan purchase receipt" onClose={onClose} wide className="receipt-modal">
    <article className="receipt-sheet receipt-sheet-modal" aria-label={`Plan receipt ${receiptNo}`}>
      <header className="receipt-head">
        <div className="receipt-brand"><span className="receipt-brand-name">LuaCentrix<span aria-hidden="true">.</span></span><span className="receipt-brand-sub">Plan purchase receipt</span></div>
        <div className="receipt-meta"><h1>Receipt</h1><dl><div><dt>Receipt no.</dt><dd>#{receiptNo}</dd></div><div><dt>Issued</dt><dd>{formatDate(issued)}</dd></div><div><dt>Status</dt><dd><Badge tone="success">Paid</Badge></dd></div></dl></div>
      </header>
      <section className="receipt-parties" aria-label="Buyer and reference">
        <div><span className="receipt-label">Buyer</span><strong>{buyer?.name ?? 'Account'}</strong><span>{buyer?.email || buyer?.discordId || 'No contact on file'}</span></div>
        <div><span className="receipt-label">Payment reference</span><span className="receipt-mono">{request.paymentRef}</span><span>Approved by the site owner after manual payment.</span></div>
      </section>
      <table className="receipt-table">
        <caption className="sr-only">Plan purchased</caption>
        <thead><tr><th scope="col">Description</th><th scope="col" className="receipt-num">Qty</th><th scope="col" className="receipt-num">Amount</th></tr></thead>
        <tbody><tr><td><strong>LuaCentrix {planKey} plan</strong><span className="receipt-muted">{request.months} month{request.months === 1 ? '' : 's'} · renewed manually</span></td><td className="receipt-num">{request.months}</td><td className="receipt-num">{monthly ? `$${monthly.toFixed(2)} / mo` : 'Included'}</td></tr></tbody>
        <tfoot><tr><td colSpan={2}>Total paid</td><td className="receipt-num receipt-total">${total.toFixed(2)}</td></tr></tfoot>
      </table>
      <footer className="receipt-footer"><p>Thank you for your support.</p><p className="receipt-fine">This receipt was generated by LuaCentrix on {formatDate(Date.now())}. Payment was verified manually by the owner. Need help? Open a support ticket from your workspace.</p></footer>
    </article>
    <div className="modal-actions no-print"><ModalCancel /><Button variant="primary" onClick={() => window.print()}><IconPrinter size={17} aria-hidden="true" />Print / Save as PDF</Button></div>
  </Modal>
}

function RedeemPromoCard() {
  const { user } = useWorkspace()
  const sessionMode = useStore(state => state.sessionMode)
  const loginRemoteUser = useStore(state => state.loginRemoteUser)
  const notify = useNotify()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!user) return null
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    const trimmed = code.trim().toUpperCase()
    if (!trimmed) { setError('Enter a promo code.'); return }
    if (!isApiConfigured() || sessionMode !== 'api' || !user.apiKey) {
      setError('Connect to the live API workspace to redeem promo codes.')
      return
    }
    setBusy(true)
    try {
      const result = await api.redeemPromo(user.apiKey, trimmed)
      const workspace = await api.workspace(user.apiKey)
      loginRemoteUser(user.apiKey, workspace.user, workspace)
      setCode('')
      notify(`Redeemed ${result.code} — upgraded to ${result.plan}!`)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }
  return <Card><CardHeader><div className="title-with-icon"><IconGift size={19} aria-hidden="true" /><h2>Redeem promo code</h2></div><Badge tone="neutral">Giveaway</Badge></CardHeader>
    <form onSubmit={submit}><div className="form-stack">
      <p className="muted small">Have a giveaway or promo code from the owner? Redeem it here to unlock a LuaCentrix plan.</p>
      <TextInput label="Promo code" required maxLength={40} value={code} onChange={event => setCode(event.target.value.toUpperCase())} placeholder="e.g. CENTRIX-VIP" />
      <ErrorText message={error} />
      <div className="modal-actions"><Button type="submit" variant="primary" disabled={busy}><IconGift size={17} aria-hidden="true" />{busy ? 'Redeeming...' : 'Redeem code'}</Button></div>
    </div></form>
  </Card>
}

export default function Account() {
  const { store, user } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab') ?? 'overview'
  const tab = ['overview', 'security', 'plans', 'preferences', 'owner'].includes(requested) ? requested : 'overview'
  const setTab = (value: string) => setParams({ tab: value })
  const [avatarOpen, setAvatarOpen] = useState(false)
  const [signOutConfirm, setSignOutConfirm] = useState(false)
  const [visited, setVisited] = useState<Set<string>>(() => new Set([tab]))
  useEffect(() => { setVisited(current => current.has(tab) ? current : new Set(current).add(tab)) }, [tab])
  const notify = useNotify()
  if (!user) return null
  const isOwner = user.role === 'owner'
  const show = (name: string) => visited.has(name) && (name !== 'owner' || isOwner)
  const options = [
    { value: 'overview', label: 'Overview', icon: <IconUserCircle size={16} aria-hidden="true" /> },
    { value: 'security', label: 'Security', icon: <IconShieldCheck size={16} aria-hidden="true" /> },
    { value: 'plans', label: 'Plans', icon: <IconSparkles size={16} aria-hidden="true" /> },
    { value: 'preferences', label: 'Preferences', icon: <IconPalette size={16} aria-hidden="true" /> },
    ...(isOwner ? [{ value: 'owner', label: 'Owner', icon: <IconKey size={16} aria-hidden="true" /> }] : []),
  ]
  return <>
    <PageHeader eyebrow="ACCOUNT & PREFERENCES" title="Your account" description="Profile, security, plan, and appearance settings." />
    <Tabs value={tab} onChange={setTab} options={options} label="Account sections" panelId="account" />
    {show('overview') && <div id="account-panel-overview" role="tabpanel" aria-labelledby="account-tab-overview" tabIndex={0} hidden={tab !== 'overview'} className="account-grid"><div className="account-main"><ProfileCard onAvatar={() => setAvatarOpen(true)} /><AccessKeyCard /></div><aside className="account-aside"><PlanCard /></aside></div>}
    {show('security') && <div id="account-panel-security" role="tabpanel" aria-labelledby="account-tab-security" tabIndex={0} hidden={tab !== 'security'} className="account-grid"><div className="account-main"><DiscordLinkCard /><DevicesCard /><QrScanCard /><PasswordCard /><TwoFactorCard /><PasskeyCard /><AccessKeyCard /><MyApiKeysCard /><LoginHistoryCard /></div><aside className="account-aside"><Card className="local-data-card"><div className="title-with-icon"><IconShieldCheck size={20} aria-hidden="true" /><h2>Session security</h2></div><p>Your access key signs you into this browser. Rotate it if you think it was exposed. Password sign-in uses your email when configured.</p></Card></aside></div>}
    {show('plans') && <div id="account-panel-plans" role="tabpanel" aria-labelledby="account-tab-plans" tabIndex={0} hidden={tab !== 'plans'} className="account-grid"><div className="account-main"><RedeemPromoCard /><Card className="plan-options"><h3>Plan limits</h3>{(Object.keys(PLANS) as Plan[]).map(plan => <div className={`plan-option ${user.plan === plan ? 'current' : ''}`} key={plan}><div><strong>{plan}</strong><span>{formatLimit(PLANS[plan].projects)} projects · {formatLimit(PLANS[plan].scripts)} scripts / project / project</span></div>{user.plan === plan && <IconCheck size={17} aria-hidden="true" />}</div>)}</Card><BillingCard /><PurchaseRequestCard /><KeyWalletCard /><AgencyCard /></div><aside className="account-aside"><PlanCard />{isOwner && <Card className="local-data-card"><h2>Workspace members</h2><p>Member roles and plan assignments are managed in the Owner panel.</p><Link to="/app/owner" className="text-link">Open Owner panel<IconArrowRight size={15} aria-hidden="true" /></Link></Card>}</aside></div>}
    {show('preferences') && <div id="account-panel-preferences" role="tabpanel" aria-labelledby="account-tab-preferences" tabIndex={0} hidden={tab !== 'preferences'} className="account-grid"><div className="account-main"><Card className="appearance-card"><span className="feature-icon"><IconPalette size={22} aria-hidden="true" /></span><div><h2>Appearance</h2><p>Theme and surface effect for this browser.</p></div><ThemePicker /></Card><Card className="local-data-card"><div className="title-with-icon"><IconDeviceDesktop size={20} aria-hidden="true" /><h2>Workspace data</h2></div><p>Projects, scripts, keys, and preferences are stored on your LuaCentrix account and available on any signed-in device.</p></Card><RequestAccess /></div><aside className="account-aside"><Card className="local-data-card"><div className="title-with-icon"><IconBrandDiscord size={20} aria-hidden="true" /><h2>Discord</h2></div><p>{user.discordId ? `Linked to ${user.discordId}.` : 'Not connected yet.'}</p><Link to="/app/account?tab=security" className="text-link">Manage Discord connection<IconArrowRight size={15} aria-hidden="true" /></Link></Card></aside></div>}
    {show('owner') && <div id="account-panel-owner" role="tabpanel" aria-labelledby="account-tab-owner" tabIndex={0} hidden={tab !== 'owner'} className="account-grid"><div className="account-main"><OwnerMessages /><OwnerControls /></div><aside className="account-aside"><PlanCard /></aside></div>}
    <div className="account-signout"><Button className="full-width" onClick={() => setSignOutConfirm(true)}><IconLogout size={18} aria-hidden="true" />Sign out of workspace</Button></div>
    {signOutConfirm && <ConfirmDialog title="Sign out?" description="You will be signed out of this workspace. Your projects, scripts, and keys are stored on your account and will be here when you sign in again." action="Sign out" onClose={() => setSignOutConfirm(false)} onConfirm={() => { try { void api.logout().catch(() => {}); store.logout() } catch (cause) { notify(errorMessage(cause), true) } }} />}
    {avatarOpen && <AvatarEditor onClose={() => setAvatarOpen(false)} />}
  </>
}
