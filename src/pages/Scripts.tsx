import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { IconArrowRight, IconBolt, IconCheck, IconCode, IconDownload, IconFileCode, IconFolder, IconHistory, IconInfoCircle, IconKey, IconPlayerStop, IconPlus, IconSettings, IconShieldCheck, IconTrash, IconUpload } from '@tabler/icons-react'
import { PLANS, effectivePlan, isOwnerUser, projectRoleOf, useStore, type Checkpoint, type CheckpointProvider, type Project, type ProjectRole, type Script } from '../lib/store'
import { obfuscateSourceWithManifest } from '../lib/engine'
import { hashToken, parsePlaceIds } from '../lib/api-core'
import { api, getApiBase, isApiConfigured } from '../lib/api'
import { WORKSPACE_LABEL } from '../lib/siteContent'
import { projectLogoUrl } from '../lib/projectLogo'
import { LoaderPanel } from '../components/RemotePanel'
import { MultiSelect } from '../components/MultiSelect'
import { ProviderIcon } from '../components/ProviderIcon'
import { ModalCancel, Badge, Button, Card, CardHeader, Checkbox, ConfirmDialog, EmptyState, ErrorText, Field, FileUpload, IconButton, LinkButton, Modal, NumberInput, PageHeader, SegmentedControl, Select, Spinner, TextArea, TextInput, Toggle, downloadFile, errorMessage, formatCount, formatDate, formatTime, readLuaFile, useNotify, useWorkspace } from '../components/ui'

function blankCheckpoint(index: number): Checkpoint {
  return { label: `Checkpoint ${index + 1}`, providers: ['Linkvertise'], adLinks: {} }
}

function requireHttps(value: string, message: string) {
  let url: URL
  try { url = new URL(value) } catch { throw new Error(message) }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error(message)
}

function CreateProject({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const createProject = useStore(state => state.createProject)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const notify = useNotify()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    try {
      const id = createProject(name.trim())
      notify('Project created. Make it yours in project settings.')
      onCreated(id)
    } catch (cause) { setError(errorMessage(cause)) }
  }
  return <Modal title="Start something new" description="Give your scripts a place to call home." onClose={onClose}>
    <form onSubmit={submit}>
      <div className="form-stack">
        <TextInput label="Project name" hint="You can change this any time in project settings." autoFocus value={name} onChange={event => setName(event.target.value)} required maxLength={50} placeholder="e.g. Midnight Hub" />
      </div>
      <ErrorText message={error} />
      <div className="modal-actions"><ModalCancel /><Button variant="primary" type="submit"><IconPlus size={17} aria-hidden="true" />Create project</Button></div>
    </form>
  </Modal>
}

function TeamSection({ project }: { project: Project }) {
  const members = useStore(state => state.projectMembers)
  const users = useStore(state => state.users)
  const currentUser = useStore(state => state.users.find(u => u.id === state.currentUserId) ?? null)
  const inviteProjectMember = useStore(state => state.inviteProjectMember)
  const setProjectMemberRole = useStore(state => state.setProjectMemberRole)
  const removeProjectMember = useStore(state => state.removeProjectMember)
  const [identifier, setIdentifier] = useState('')
  const [role, setRole] = useState<'admin' | 'developer'>('developer')
  const [error, setError] = useState('')
  const notify = useNotify()
  const myRole = projectRoleOf(members, [project], currentUser, project.id)
  const isProjectOwner = myRole === 'owner'
  const ownerUser = users.find(u => u.id === project.ownerId)
  const projectMembers = members.filter(item => item.projectId === project.id)
  const act = (action: () => void, message: string) => { try { action(); notify(message) } catch (cause) { setError(errorMessage(cause)) } }
  const invite = () => {
    setError('')
    act(() => { inviteProjectMember(project.id, identifier.trim(), role); setIdentifier('') }, 'Team member invited.')
  }
  return <div className="form-stack">
    <p className="muted">The project owner has full control. Admins can change settings, manage keys, and reset HWIDs. Developers can upload and protect scripts and generate keys. Plan usage (obfuscations, script limits) always counts against the project owner.</p>
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Project team"><table className="data-table"><thead><tr><th scope="col">Member</th><th scope="col">Role</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
      <tr><td><strong>{ownerUser?.name ?? 'Project owner'}</strong><span className="cell-subtext">{ownerUser?.email || ownerUser?.discordId || ''}</span></td><td data-label="Role"><Badge tone="indigo">owner</Badge></td><td /></tr>
      {projectMembers.map(member => {
        const memberUser = users.find(u => u.id === member.userId)
        return <tr key={member.userId}>
          <td><strong>{memberUser?.name ?? 'Unknown user'}</strong><span className="cell-subtext">{memberUser?.email || memberUser?.discordId || ''}</span></td>
          <td data-label="Role"><Select className="table-select" label={`Role for ${memberUser?.name ?? 'member'}`} value={member.role} disabled={!isProjectOwner} onChange={value => act(() => setProjectMemberRole(project.id, member.userId, value as 'admin' | 'developer'), 'Role updated.')} options={[{ value: 'admin', label: 'admin' }, { value: 'developer', label: 'developer' }]} /></td>
          <td><div className="row-actions">{isProjectOwner && <Button size="sm" onClick={() => act(() => removeProjectMember(project.id, member.userId), 'Team member removed.')}>Remove</Button>}</div></td>
        </tr>
      })}
    </tbody></table></div>
    {isProjectOwner ? <div className="form-stack">
      <div className="form-two-columns">
        <TextInput label="Email or Discord ID" required maxLength={200} value={identifier} onChange={event => setIdentifier(event.target.value)} placeholder="teammate@example.com" hint="Must match an existing LuaCentrix account." />
        <Field label="Role"><Select value={role} onChange={value => setRole(value as 'admin' | 'developer')} options={[{ value: 'admin', label: 'admin' }, { value: 'developer', label: 'developer' }]} label="Team role" /></Field>
      </div>
      <ErrorText message={error} />
      <div className="modal-actions"><Button type="button" variant="primary" onClick={invite}><IconPlus size={16} aria-hidden="true" />Invite member</Button></div>
    </div> : <p className="small muted">Only the project owner can invite members or change roles. Your role here: {myRole ?? 'none'}.</p>}
  </div>
}

function WebhookTestButton({ projectId }: { projectId: string }) {
  const sessionMode = useStore(state => state.sessionMode)
  const apiKey = useStore(state => state.users.find(u => u.id === state.currentUserId)?.apiKey ?? '')
  const notify = useNotify()
  const test = async () => {
    if (!isApiConfigured() || sessionMode !== 'api' || !apiKey) { notify('Connect the server API to test the webhook.', true); return }
    try {
      const result = await api.testWebhook(apiKey, projectId)
      notify(result.status === 'delivered' ? 'Test webhook delivered.' : `Test webhook finished with status: ${result.status}`)
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  return <div className="modal-actions"><Button type="button" onClick={() => void test()}><IconBolt size={16} aria-hidden="true" />Send test event</Button></div>
}

function WebhookDeliveries({ projectId }: { projectId: string }) {
  const sessionMode = useStore(state => state.sessionMode)
  const apiKey = useStore(state => state.users.find(u => u.id === state.currentUserId)?.apiKey ?? '')
  const [deliveries, setDeliveries] = useState<Array<{ id: string; event: string; status: string; created_at: number }>>([])
  const [loading, setLoading] = useState(false)
  const connected = isApiConfigured() && sessionMode === 'api' && Boolean(apiKey)
  const load = async () => {
    if (!connected) return
    setLoading(true)
    try { setDeliveries((await api.webhooks(apiKey, projectId)).deliveries) } catch {} finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [connected, apiKey, projectId])
  if (!connected) return null
  return <div className="form-stack webhook-deliveries">
    <div className="title-with-icon"><h3>Recent deliveries</h3><span className="count-pill">{deliveries.length}</span><Button type="button" size="sm" onClick={() => void load()} loading={loading}>Refresh</Button></div>
    {deliveries.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Recent webhook deliveries"><table className="data-table"><thead><tr><th scope="col">Event</th><th scope="col">Status</th><th scope="col">Sent</th></tr></thead><tbody>
      {deliveries.map(item => <tr key={item.id}><td><strong>{item.event}</strong></td><td data-label="Status"><Badge tone={item.status === 'delivered' || item.status === 'ok' ? 'success' : item.status === 'failed' ? 'danger' : 'warning'}>{item.status}</Badge></td><td data-label="Sent">{formatDate(item.created_at)}</td></tr>)}
    </tbody></table></div> : <p className="muted small">No deliveries yet. Events are recorded here once the webhook fires.</p>}
  </div>
}

function ExternalKeySystemSection({ projectId }: { projectId: string }) {
  const sessionMode = useStore(state => state.sessionMode)
  const apiKey = useStore(state => state.users.find(u => u.id === state.currentUserId)?.apiKey ?? '')
  const notify = useNotify()
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (settings: Record<string, unknown>) => {
    if (!isApiConfigured() || sessionMode !== 'api' || !apiKey) { notify('Connect the server API with an API-key or Discord session to save external key settings.', true); return }
    setBusy(true)
    try {
      await api.saveProjectSettings(apiKey, projectId, { externalKeySystem: settings })
      notify(settings.enabled === false ? 'External key system disabled on the server.' : 'External key system saved on the server.')
      setSecret('')
    } catch (cause) { notify(errorMessage(cause), true) } finally { setBusy(false) }
  }
  const submit = () => {
    const trimmed = url.trim()
    if (!trimmed) { notify('Enter your key system check URL first.', true); return }
    try { requireHttps(trimmed, 'External key system URL must be HTTPS without embedded credentials.') } catch (cause) { notify(errorMessage(cause), true); return }
    void save({ url: trimmed, secret })
  }
  return <div className="form-stack">
    <div className="field-label">External key system (bring your own keys)</div>
    <p className="field-hint">Already selling keys in another system? Point LuaCentrix at your check endpoint and your existing keys work in the loader. We POST the key and HWID to your URL and mirror valid keys locally; your system stays the source of truth for expiry and revocation.</p>
    <TextInput label="Key check URL" hint="Your server receives a POST with key, hwid, scriptId, placeId and ip, and replies whether the key is valid." type="url" value={url} onChange={event => setUrl(event.target.value)} placeholder="https://your-server.example/api/check-key" autoComplete="off" />
    <TextInput label="Shared secret (optional)" hint="If set, requests carry an x-luacentrix-signature HMAC header over the JSON body. Leave blank to keep the saved secret." type="password" value={secret} onChange={event => setSecret(event.target.value)} autoComplete="new-password" />
    <div className="modal-actions"><Button type="button" onClick={() => void save({ enabled: false })} disabled={busy}>Disable external keys</Button><Button type="button" variant="primary" onClick={submit} disabled={busy}>Save external key system</Button></div>
  </div>
}

function JourneysSection({ project }: { project: Project }) {
  const notify = useNotify()
  const sessionMode = useStore(state => state.sessionMode)
  const currentUser = useStore(state => state.users.find(u => u.id === state.currentUserId) ?? null)
  const [journeys, setJourneys] = useState<Awaited<ReturnType<typeof api.journeys>>['journeys']>([])
  const [name, setName] = useState('')
  const [trigger, setTrigger] = useState('first_login')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const apiReady = isApiConfigured() && sessionMode === 'api' && !!currentUser?.apiKey
  useEffect(() => {
    if (!apiReady || !currentUser?.apiKey) return
    let live = true
    void api.journeys(currentUser.apiKey, project.id).then(result => { if (live) setJourneys(result.journeys) }).catch((cause: unknown) => { if (live) setError(errorMessage(cause)) })
    return () => { live = false }
  }, [apiReady, currentUser?.apiKey, project.id, reload])
  const run = async (action: () => Promise<unknown>, done: string) => { try { await action(); notify(done); setReload(value => value + 1) } catch (cause) { notify(errorMessage(cause), true) } }
  const triggerLabel = (value: string) => value === 'expiry_soon' ? 'Expires within 3 days' : value === 'inactive_7d' ? 'Inactive for 7 days' : 'First login'
  return <div className="form-stack">
    <p className="field-hint">Journeys send one message per key when a trigger matches. Messages reach scripts via the key-check response (`announcements`) and `LC._announcements`, and each send fires the `journey.sent` webhook.</p>
    {!apiReady && <p className="small muted" role="status">Connect the server API to manage journeys.</p>}
    {apiReady && <>
      <TextInput label="Journey name" required maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      <Field label="Trigger"><Select value={trigger} onChange={setTrigger} options={[{ value: 'first_login', label: 'First login' }, { value: 'expiry_soon', label: 'Expires within 3 days' }, { value: 'inactive_7d', label: 'Inactive for 7 days' }]} label="Journey trigger" /></Field>
      <TextArea label="Message" required rows={3} maxLength={500} value={message} onChange={event => setMessage(event.target.value)} placeholder="Welcome! Press F9..." />
      <ErrorText message={error} />
      <div><Button type="button" variant="primary" disabled={!name.trim() || !message.trim()} onClick={() => void run(() => api.createJourney(currentUser!.apiKey, project.id, { name: name.trim(), trigger, message: message.trim() }).then(() => { setName(''); setMessage('') }), 'Journey created.')}>Create journey</Button></div>
      {journeys.length > 0 && <div className="form-stack">{journeys.map(journey => <div className="row-actions" key={journey.id}><span className="small"><strong>{journey.name}</strong> · {triggerLabel(journey.trigger_type)} · {journey.enabled ? 'Enabled' : 'Disabled'}<span className="cell-subtext">{journey.message}</span></span><Toggle checked={journey.enabled === 1} onChange={() => void run(() => api.toggleJourney(currentUser!.apiKey, journey.id, journey.enabled !== 1), journey.enabled === 1 ? 'Journey paused.' : 'Journey resumed.')} label={`Toggle ${journey.name}`} /><Button type="button" size="sm" onClick={() => void run(() => api.deleteJourney(currentUser!.apiKey, journey.id), 'Journey deleted.')}>Delete</Button></div>)}</div>}
      {journeys.length === 0 && <EmptyState icon={<IconBolt size={28} aria-hidden="true" />} title="No journeys yet" description="Create one above — for example a welcome message on first login." />}
    </>}
  </div>
}

function ProjectSettings({ project, onClose }: { project: Project; onClose: () => void }) {
  const updateProject = useStore(state => state.updateProject)
  const [tab, setTab] = useState<'general' | 'access' | 'monetization' | 'team' | 'webhooks' | 'journeys'>('general')
  const [name, setName] = useState(project.name)
  const [webhookUrl, setWebhookUrl] = useState(project.webhookUrl)
  const [cooldown, setCooldown] = useState(String(project.hwidCooldown))
  const [reward, setReward] = useState(String(project.rewardHours))
  const [placeIds, setPlaceIds] = useState(project.placeIds ?? '')
  const [tier, setTier] = useState(String(project.lootlabsTier ?? 1))
  const [tasks, setTasks] = useState(String(project.lootlabsTasks ?? 3))
  const [lootlabsToken, setLootlabsToken] = useState('')
  const [linkvertiseToken, setLinkvertiseToken] = useState('')
  const [keySystemEnabled, setKeySystemEnabled] = useState(project.keySystemEnabled ?? true)
  const [maxSessions, setMaxSessions] = useState(String(project.maxSessions ?? 1))
  const initialEntitlementsText = (project.entitlements ?? []).map(item => item.premiumOnly ? `${item.name}:premium` : item.name).join('\n')
  const initialConfigText = JSON.stringify(project.remoteConfig ?? {}, null, 2)
  const [entitlementsText, setEntitlementsText] = useState(initialEntitlementsText)
  const [configText, setConfigText] = useState(initialConfigText)
  const [customKeyUiSource, setCustomKeyUiSource] = useState('')
  const [customKeyUiName, setCustomKeyUiName] = useState('')
  const [customKeyUiRemove, setCustomKeyUiRemove] = useState(false)
  const [keyPrefix, setKeyPrefix] = useState(project.keyPrefix ?? 'lc')
  const [keyUiEnabled, setKeyUiEnabled] = useState(project.keyUiEnabled ?? true)
  const [keyUiTitle, setKeyUiTitle] = useState(project.keyUiTitle ?? '')
  const [keyUiDescription, setKeyUiDescription] = useState(project.keyUiDescription ?? '')
  const [keyUiPlaceholder, setKeyUiPlaceholder] = useState(project.keyUiPlaceholder ?? '')
  const [keyUiGetButtonText, setKeyUiGetButtonText] = useState(project.keyUiGetButtonText ?? '')
  const [keyUiRedeemButtonText, setKeyUiRedeemButtonText] = useState(project.keyUiRedeemButtonText ?? '')
  const [keyUiIcon, setKeyUiIcon] = useState('')
  const [keyUiIconName, setKeyUiIconName] = useState('')
  const [keyUiIconError, setKeyUiIconError] = useState('')
  const [keyUiIconRemove, setKeyUiIconRemove] = useState(false)
  const keyUiIconInputRef = useRef<HTMLInputElement | null>(null)
  const [webhook, setWebhook] = useState({ url: project.webhook?.url ?? '', events: project.webhook?.events ?? 'key.verified', secret: '', enabled: project.webhook?.enabled ?? true, template: project.webhook?.template ?? 'generic' })
  const [initialCheckpoints] = useState(() => structuredClone(project.checkpoints))
  const [checkpoints, setCheckpoints] = useState<Project['checkpoints']>(() => structuredClone(initialCheckpoints))
  const [error, setError] = useState('')
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const notify = useNotify()
  const checkpointsDirty = JSON.stringify(checkpoints) !== JSON.stringify(initialCheckpoints)
  const webhookDirty = webhook.url !== (project.webhook?.url ?? '') || webhook.events !== (project.webhook?.events ?? 'key.verified') || webhook.secret.trim() !== '' || webhook.enabled !== (project.webhook?.enabled ?? true) || webhook.template !== (project.webhook?.template ?? 'generic')
  const dirty = name !== project.name || webhookUrl !== (project.webhookUrl ?? '') || cooldown !== String(project.hwidCooldown) || reward !== String(project.rewardHours) || placeIds !== (project.placeIds ?? '') || tier !== String(project.lootlabsTier ?? 1) || tasks !== String(project.lootlabsTasks ?? 3) || webhookDirty || checkpointsDirty || lootlabsToken.trim() !== '' || linkvertiseToken.trim() !== '' || keySystemEnabled !== (project.keySystemEnabled ?? true) || maxSessions !== String(project.maxSessions ?? 1) || entitlementsText !== initialEntitlementsText || configText.trim() !== initialConfigText || customKeyUiSource !== '' || customKeyUiRemove || keyPrefix.trim() !== (project.keyPrefix ?? 'lc') || keyUiEnabled !== (project.keyUiEnabled ?? true) || keyUiTitle !== (project.keyUiTitle ?? '') || keyUiDescription !== (project.keyUiDescription ?? '') || keyUiPlaceholder !== (project.keyUiPlaceholder ?? '') || keyUiGetButtonText !== (project.keyUiGetButtonText ?? '') || keyUiRedeemButtonText !== (project.keyUiRedeemButtonText ?? '') || keyUiIcon !== '' || keyUiIconRemove
  const requestClose = () => { if (dirty) setConfirmDiscard(true); else onClose() }
  const resize = (count: number) => setCheckpoints(current => Array.from({ length: count }, (_, index) => current[index] ?? blankCheckpoint(index)))
  const toggleProvider = (index: number, provider: CheckpointProvider) => setCheckpoints(current => current.map((item, position) => {
    if (position !== index) return item
    return { ...item, providers: item.providers.includes(provider) ? item.providers.filter(value => value !== provider) : [...item.providers, provider] }
  }))
  const setAdLink = (index: number, provider: CheckpointProvider, value: string) => setCheckpoints(current => current.map((item, position) => position === index ? { ...item, adLinks: { ...item.adLinks, [provider]: value } } : item))
  const patchCheckpoint = (index: number, patch: Partial<Checkpoint>) => setCheckpoints(current => current.map((item, position) => position === index ? { ...item, ...patch } : item))
  const pickKeyUi = async (file: File) => {
    try {
      const source = await readLuaFile(file)
      setCustomKeyUiSource(source)
      setCustomKeyUiName(file.name)
      setCustomKeyUiRemove(false)
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  const pickKeyUiIcon = async (file: File | undefined) => {
    if (!file) return
    try {
      const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']
      if (!allowed.includes(file.type)) throw new Error('Logo must be a PNG, JPEG, WebP, GIF or SVG image.')
      if (file.size > 1048576) throw new Error('Logo must be under 1 MB.')
      const data = await new Promise<string>((resolvePromise, rejectPromise) => {
        const reader = new FileReader()
        reader.onload = () => resolvePromise(String(reader.result))
        reader.onerror = () => rejectPromise(new Error('Could not read that file.'))
        reader.readAsDataURL(file)
      })
      setKeyUiIcon(data)
      setKeyUiIconName(file.name)
      setKeyUiIconRemove(false)
      setKeyUiIconError('')
    } catch (cause) {
      const message = errorMessage(cause)
      setKeyUiIconError(message)
      notify(message, true)
    }
  }
  const downloadKeyUiTemplate = async () => {
    try {
      const base = getApiBase() || window.location.origin
      const response = await fetch(`${base}/keyui-template?download=1`)
      if (!response.ok) throw new Error('Could not download the key UI template.')
      downloadFile(await response.text(), 'CentrixUI_KeyUI.luau')
      notify('Template downloaded. Edit it, then upload it as your custom key UI above.')
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    try {
      if (!name.trim()) throw new Error('Give your project a name.')
      if (!Number.isFinite(Number(cooldown)) || Number(cooldown) < 0 || Number(cooldown) > 87600) throw new Error('HWID cooldown must be between 0 and 87,600 hours.')
      if (!Number.isFinite(Number(reward)) || Number(reward) <= 0 || Number(reward) > 87600) throw new Error('Key duration must be between 0.01 and 87,600 hours.')
      if (!Number.isInteger(Number(tier)) || Number(tier) < 1 || Number(tier) > 4) throw new Error('LootLabs tier must be between 1 and 4.')
      if (!Number.isInteger(Number(tasks)) || Number(tasks) < 1 || Number(tasks) > 5) throw new Error('LootLabs tasks must be between 1 and 5.')
      if (!Number.isInteger(Number(maxSessions)) || Number(maxSessions) < 1 || Number(maxSessions) > 10) throw new Error('Max concurrent sessions must be between 1 and 10.')
      const parsedEntitlements = entitlementsText.split('\n').map(line => line.trim()).filter(Boolean).map(line => {
        const [rawName, suffix] = line.split(':')
        const featureName = (rawName ?? '').trim()
        if (!/^[a-z0-9_-]{1,40}$/i.test(featureName) || (suffix !== undefined && suffix.trim() !== 'premium')) throw new Error(`Invalid entitlement line "${line}". Use name or name:premium.`)
        return suffix?.trim() === 'premium' ? { name: featureName, premiumOnly: true } : { name: featureName }
      })
      let parsedConfig: Record<string, string | number | boolean> = {}
      try { parsedConfig = JSON.parse(configText) as Record<string, string | number | boolean> } catch { throw new Error('Remote config must be valid JSON.') }
      if (!parsedConfig || typeof parsedConfig !== 'object' || Array.isArray(parsedConfig)) throw new Error('Remote config must be a JSON object.')
      for (const [configKey, configValue] of Object.entries(parsedConfig)) {
        if (!/^[a-z0-9_.-]{1,64}$/i.test(configKey)) throw new Error(`Invalid remote config key "${configKey}".`)
        if (!(typeof configValue === 'string' || typeof configValue === 'number' || typeof configValue === 'boolean')) throw new Error(`Remote config "${configKey}" must be a string, number, or boolean.`)
      }
      if (!/^[A-Za-z0-9_-]{2,20}$/.test(keyPrefix.trim())) throw new Error('Key prefix must be 2-20 characters: letters, numbers, _ or -.')
      if (webhookUrl.trim()) requireHttps(webhookUrl.trim(), 'Use an HTTPS webhook URL without embedded credentials.')
      if (webhook.url.trim()) requireHttps(webhook.url.trim(), 'Webhook endpoint must use HTTPS without embedded credentials.')
      const placeIdParts = placeIds.split(',').map(value => value.trim()).filter(Boolean)
      if (placeIdParts.length > 20) throw new Error('Use no more than 20 PlaceIds.')
      if (placeIds.trim() && parsePlaceIds(placeIds).length === 0) throw new Error('Enter comma-separated numeric PlaceIds, or leave empty to allow every game.')
      let checkpointsPayload: Project['checkpoints'] | undefined
      if (checkpointsDirty) {
        const labels = checkpoints.map(item => item.label.trim().toLowerCase())
        if (labels.some(label => !label) || new Set(labels).size !== labels.length) throw new Error('Each checkpoint needs a distinct, non-empty label.')
        const normalizedLinks = new Set<string>()
        for (const [index, item] of checkpoints.entries()) {
          if (!item.providers.length) throw new Error(`Select at least one provider for checkpoint ${index + 1}.`)
          for (const provider of item.providers) {
            const link = item.adLinks[provider]?.trim() ?? ''
            if (!link && provider !== 'LootLabs') throw new Error(`Add a ${provider} ad link for checkpoint ${index + 1}.`)
            if (!link) continue
            requireHttps(link, `Checkpoint ${index + 1} needs an HTTPS ${provider} ad link without credentials.`)
            const normalized = link.toLowerCase().replace(/\/+$/, '')
            if (normalizedLinks.has(normalized)) throw new Error('Each checkpoint must use a distinct ad link.')
            normalizedLinks.add(normalized)
          }
          const targetLink = item.targetLink?.trim() ?? ''
          if (targetLink) requireHttps(targetLink, `Checkpoint ${index + 1} needs an HTTPS reward target link without credentials.`)
        }
        checkpointsPayload = checkpoints.map(item => ({
          ...item,
          label: item.label.trim(),
          targetLink: item.targetLink?.trim() || undefined,
          puid: undefined,
          bypassToken: undefined,
          adLinks: Object.fromEntries(Object.entries(item.adLinks).filter(([, value]) => value?.trim()).map(([key, value]) => [key, value!.trim()]))
        }))
      }
      const apiConfigured = isApiConfigured()
      const effectiveKeyUiSource = customKeyUiRemove ? '' : customKeyUiSource || (project.customKeyUiSourceLocal ?? '')
      const effectiveKeyUiIcon = keyUiIconRemove ? '' : keyUiIcon || (project.keyUiIconLocal ?? '')
      let savedSettings: Awaited<ReturnType<typeof api.saveProjectSettings>> | null = null
      if (apiConfigured) {
        const tierDirty = tier !== String(project.lootlabsTier ?? 1)
        const tasksDirty = tasks !== String(project.lootlabsTasks ?? 3)
        const keyPrefixDirty = keyPrefix.trim() !== (project.keyPrefix ?? 'lc')
        const keySystemDirty = keySystemEnabled !== (project.keySystemEnabled ?? true)
        const maxSessionsDirty = maxSessions !== String(project.maxSessions ?? 1)
        const entitlementsDirty = entitlementsText !== initialEntitlementsText
        const configDirty = configText.trim() !== initialConfigText
        const keyUiEnabledDirty = keyUiEnabled !== (project.keyUiEnabled ?? true)
        const keyUiTitleDirty = keyUiTitle !== (project.keyUiTitle ?? '')
        const keyUiDescriptionDirty = keyUiDescription !== (project.keyUiDescription ?? '')
        const keyUiPlaceholderDirty = keyUiPlaceholder !== (project.keyUiPlaceholder ?? '')
        const keyUiGetButtonTextDirty = keyUiGetButtonText !== (project.keyUiGetButtonText ?? '')
        const keyUiRedeemButtonTextDirty = keyUiRedeemButtonText !== (project.keyUiRedeemButtonText ?? '')
        const keyUiIconDirty = keyUiIcon !== '' || keyUiIconRemove
        if (checkpointsDirty || tierDirty || tasksDirty || lootlabsToken.trim() !== '' || linkvertiseToken.trim() !== '' || webhookDirty || keySystemDirty || maxSessionsDirty || entitlementsDirty || configDirty || effectiveKeyUiSource !== '' || customKeyUiRemove || keyPrefixDirty || keyUiEnabledDirty || keyUiTitleDirty || keyUiDescriptionDirty || keyUiPlaceholderDirty || keyUiGetButtonTextDirty || keyUiRedeemButtonTextDirty || keyUiIconDirty) {
          const state = useStore.getState()
          const apiKey = state.users.find(u => u.id === state.currentUserId)?.apiKey
          if (!apiKey) throw new Error('Sign in with your workspace API key to save server settings.')
          savedSettings = await api.saveProjectSettings(apiKey, project.id, {
            ...(lootlabsToken.trim() ? { lootlabsToken: lootlabsToken.trim() } : {}),
            ...(linkvertiseToken.trim() ? { linkvertiseToken: linkvertiseToken.trim() } : {}),
            ...(keySystemDirty ? { keySystemEnabled } : {}),
            ...(maxSessionsDirty ? { maxSessions: Number(maxSessions) } : {}),
            ...(entitlementsDirty ? { entitlements: parsedEntitlements } : {}),
            ...(configDirty ? { remoteConfig: parsedConfig } : {}),
            ...(keyPrefixDirty ? { keyPrefix: keyPrefix.trim() } : {}),
            ...(effectiveKeyUiSource ? { customKeyUiSource: effectiveKeyUiSource } : {}),
            ...(customKeyUiRemove ? { customKeyUiRemove: true } : {}),
            ...(keyUiEnabledDirty ? { keyUiEnabled } : {}),
            ...(keyUiTitleDirty ? { keyUiTitle: keyUiTitle.trim() } : {}),
            ...(keyUiDescriptionDirty ? { keyUiDescription: keyUiDescription.trim() } : {}),
            ...(keyUiPlaceholderDirty ? { keyUiPlaceholder: keyUiPlaceholder.trim() } : {}),
            ...(keyUiGetButtonTextDirty ? { keyUiGetButtonText: keyUiGetButtonText.trim() } : {}),
            ...(keyUiRedeemButtonTextDirty ? { keyUiRedeemButtonText: keyUiRedeemButtonText.trim() } : {}),
            ...(keyUiIconRemove ? { keyUiIcon: '' } : keyUiIcon ? { keyUiIcon } : {}),
            lootlabsTier: Number(tier),
            lootlabsTasks: Number(tasks),
            checkpoints: checkpointsDirty ? checkpointsPayload! : project.checkpoints,
            ...(webhookDirty && webhook.url.trim() ? { webhook: { url: webhook.url.trim(), events: webhook.events.trim(), secret: webhook.secret, enabled: webhook.enabled, template: webhook.template } } : {}),
          })
        }
      }
      updateProject(project.id, {
        name: name.trim(),
        webhookUrl: webhookUrl.trim(),
        hwidCooldown: Number(cooldown),
        rewardHours: Number(reward),
        placeIds: placeIds.trim(),
        lootlabsTier: Number(tier),
        lootlabsTasks: Number(tasks),
        keySystemEnabled,
        maxSessions: Number(maxSessions),
        entitlements: parsedEntitlements,
        remoteConfig: parsedConfig,
        remoteConfigVersion: configText.trim() !== initialConfigText ? (project.remoteConfigVersion ?? 1) + 1 : (project.remoteConfigVersion ?? 1),
        hasCustomKeyUi: savedSettings ? savedSettings.hasCustomKeyUi ?? (customKeyUiRemove ? false : effectiveKeyUiSource ? true : project.hasCustomKeyUi ?? false) : (customKeyUiRemove ? false : effectiveKeyUiSource ? true : project.hasCustomKeyUi ?? false),
        customKeyUiUpdatedAt: savedSettings ? savedSettings.customKeyUiUpdatedAt ?? null : (customKeyUiRemove ? null : effectiveKeyUiSource ? Date.now() : project.customKeyUiUpdatedAt ?? null),
        customKeyUiSourceLocal: savedSettings ? '' : customKeyUiRemove ? '' : effectiveKeyUiSource,
        customKeyUiNameLocal: savedSettings ? '' : customKeyUiRemove ? '' : customKeyUiSource ? customKeyUiName : (project.customKeyUiNameLocal ?? ''),
        keyPrefix: savedSettings ? savedSettings.keyPrefix ?? keyPrefix.trim() : keyPrefix.trim(),
        keyUiEnabled: savedSettings ? savedSettings.keyUiEnabled ?? keyUiEnabled : keyUiEnabled,
        keyUiTitle: savedSettings ? savedSettings.keyUiTitle ?? keyUiTitle.trim() : keyUiTitle.trim(),
        keyUiDescription: savedSettings ? savedSettings.keyUiDescription ?? keyUiDescription.trim() : keyUiDescription.trim(),
        keyUiPlaceholder: savedSettings ? savedSettings.keyUiPlaceholder ?? keyUiPlaceholder.trim() : keyUiPlaceholder.trim(),
        keyUiGetButtonText: savedSettings ? savedSettings.keyUiGetButtonText ?? keyUiGetButtonText.trim() : keyUiGetButtonText.trim(),
        keyUiRedeemButtonText: savedSettings ? savedSettings.keyUiRedeemButtonText ?? keyUiRedeemButtonText.trim() : keyUiRedeemButtonText.trim(),
        hasKeyUiIcon: savedSettings ? savedSettings.hasKeyUiIcon ?? (keyUiIconRemove ? false : effectiveKeyUiIcon ? true : project.hasKeyUiIcon ?? false) : (keyUiIconRemove ? false : effectiveKeyUiIcon ? true : project.hasKeyUiIcon ?? false),
        keyUiIconUpdatedAt: savedSettings ? savedSettings.keyUiIconUpdatedAt ?? (keyUiIconRemove ? null : keyUiIcon ? Date.now() : project.keyUiIconUpdatedAt ?? null) : (keyUiIconRemove ? null : effectiveKeyUiIcon ? Date.now() : project.keyUiIconUpdatedAt ?? null),
        keyUiIconLocal: savedSettings ? '' : effectiveKeyUiIcon,
        ...(checkpointsDirty ? { checkpoints: checkpointsPayload! } : {}),
        ...(webhookDirty ? { webhook: webhook.url.trim() ? { url: webhook.url.trim(), events: webhook.events.trim(), secret: webhook.secret || project.webhook?.secret || '', enabled: webhook.enabled, template: webhook.template } : undefined } : {})
      })
      notify('Project settings saved.')
      onClose()
    } catch (cause) { setError(errorMessage(cause)) }
  }
  const hasLocalKeyUi = !!(project.customKeyUiSourceLocal)
  const hasSavedKeyUi = (project.hasCustomKeyUi ?? false) || hasLocalKeyUi
  const keyUiIconPreview = keyUiIcon || (!keyUiIconRemove ? (project.keyUiIconLocal ?? '') : '')
  const hasKeyUiIconNow = keyUiIcon !== '' || (!keyUiIconRemove && ((project.hasKeyUiIcon ?? false) || !!(project.keyUiIconLocal)))
  return <Modal title="Project settings" description={`Fine-tune ${project.name}.`} onClose={requestClose} wide>
    {!isApiConfigured() && <div className="info-callout settings-scope"><IconInfoCircle size={18} aria-hidden="true" /><span><strong>{WORKSPACE_LABEL}.</strong> Settings are stored in this browser. Provider tokens, webhook delivery, and loader publishing require a server connection.</span></div>}
    <SegmentedControl className="settings-tabs" label="Project settings section" value={tab} onChange={value => setTab(value as typeof tab)} options={[{ value: 'general', label: 'General' }, { value: 'access', label: 'Access' }, { value: 'team', label: 'Team' }, { value: 'monetization', label: 'Monetization' }, { value: 'webhooks', label: 'Webhooks' }, { value: 'journeys', label: 'Journeys' }]} />
    <form onSubmit={event => void submit(event)} noValidate>
      {tab === 'general' ? <div className="form-stack">
        <TextInput label="Project name" value={name} onChange={event => setName(event.target.value)} maxLength={50} required />
        <TextInput label="Webhook URL (optional)" hint="Simple webhook URL. Use the Webhooks tab for events and formatting." type="url" value={webhookUrl} onChange={event => setWebhookUrl(event.target.value)} placeholder="https://example.com/webhook" autoComplete="off" />
      </div> : tab === 'access' ? <div className="form-stack">
        <NumberInput label="HWID reset cooldown" unit="hours" hint="Hours a key holder must wait between hardware ID resets." min="0" max="87600" step="1" required value={cooldown} onChange={event => setCooldown(event.target.value)} />
        <NumberInput label="Key duration" unit="hours" hint="Applied once every checkpoint is complete." min="0.01" max="87600" step="0.01" required value={reward} onChange={event => setReward(event.target.value)} />
        <NumberInput label="Max concurrent sessions" unit="sessions" hint="How many live executions one key may run at the same time. Extra logins are denied." min="1" max="10" step="1" required value={maxSessions} onChange={event => setMaxSessions(event.target.value)} />
        <TextArea label="Feature entitlements" hint="One per line: name, or name:premium for premium keys only. Scripts check them with LC.hasFeature(name)." rows={3} spellCheck={false} value={entitlementsText} onChange={event => setEntitlementsText(event.target.value)} placeholder={'aimbot\npremium_hub:premium'} />
        <TextArea label="Remote config (JSON)" hint="Flat JSON object with string, number, or boolean values. Scripts read it with LC.config(key, fallback). Version bumps on every save." rows={4} spellCheck={false} value={configText} onChange={event => setConfigText(event.target.value)} />
        <TextInput label="Allowed Placeids (optional)" hint="Comma-separated, up to 20. Leave empty to run in any game." placeholder="123456,7891011" value={placeIds} onChange={event => setPlaceIds(event.target.value)} />
        <div className="field">
          <span className="field-label">LuaCentrix key system</span>
          <span className="field-hint">When enabled, the loader verifies the key with LuaCentrix (or your external key system) before downloading the script.</span>
          <Toggle checked={keySystemEnabled} onChange={() => setKeySystemEnabled(value => !value)} label="Enable LuaCentrix key system" />
          {!keySystemEnabled && <p className="field-hint" role="alert">Key checks are off. Anyone with a script link can fetch the payload directly unless an external key system is enabled in the Monetization tab.</p>}
          {!isApiConfigured() && <p className="field-hint">Saved in this browser in local preview. Connect the server API and save again to publish this change to the loader.</p>}
        </div>
        <div className="field">
          <span className="field-label">Default key UI</span>
          <span className="field-hint">Built-in redeem window shown when the user has no key preset in config and no custom key UI is uploaded. Free and premium keys redeem the same way; if getgenv().LuaCentrixKey is already set (for example a premium key in config), no window appears.</span>
          <Toggle checked={keyUiEnabled} onChange={() => setKeyUiEnabled(value => !value)} label="Show default key UI" />
          <TextInput label="Key system UI title" hint="Window heading. Leave empty for the default." value={keyUiTitle} onChange={event => setKeyUiTitle(event.target.value)} maxLength={80} placeholder="Enter your key" autoComplete="off" />
          <TextArea label="Key system UI description" hint="Shown above the redeem textbox. Leave empty for the default." rows={2} value={keyUiDescription} onChange={event => setKeyUiDescription(event.target.value)} maxLength={300} placeholder="Paste your key below and press Redeem to continue." />
          <TextInput label="Redeem key textbox placeholder" hint="Placeholder inside the key textbox. Leave empty to use your key prefix." value={keyUiPlaceholder} onChange={event => setKeyUiPlaceholder(event.target.value)} maxLength={80} placeholder={`${keyPrefix.trim() || 'lc'}_key_...`} autoComplete="off" />
          <TextInput label="Get Key button text" hint="Button that copies your get-key link. It only appears when checkpoints are configured." value={keyUiGetButtonText} onChange={event => setKeyUiGetButtonText(event.target.value)} maxLength={40} placeholder="Get Key" autoComplete="off" />
          <TextInput label="Redeem button text" value={keyUiRedeemButtonText} onChange={event => setKeyUiRedeemButtonText(event.target.value)} maxLength={40} placeholder="Redeem" autoComplete="off" />
          <div className="field">
            <span className="field-label">Project logo (optional)</span>
            <span className="field-hint">Shown on project cards, the key page, and the in-game key window. PNG, JPEG, WebP or GIF up to 1 MB; SVG previews on the website only.</span>
            {keyUiIconPreview ? <img src={keyUiIconPreview} alt="Project logo preview" style={{ width: 40, height: 40, objectFit: 'contain', borderRadius: 8, display: 'block', marginBottom: 8 }} /> : hasKeyUiIconNow ? <span className="field-hint">Saved on the server{project.keyUiIconUpdatedAt ? ` · updated ${formatDate(project.keyUiIconUpdatedAt)}` : ''}</span> : null}
            <input ref={keyUiIconInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" aria-label="Upload project logo" className="sr-only" onChange={event => { void pickKeyUiIcon(event.target.files?.[0]); event.target.value = '' }} />
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Button type="button" onClick={() => keyUiIconInputRef.current?.click()}>{keyUiIcon || hasKeyUiIconNow ? 'Choose a different logo' : 'Upload logo'}</Button>
              {keyUiIconName && <span className="field-hint">{keyUiIconName}</span>}
              {hasKeyUiIconNow && <Button type="button" size="sm" onClick={() => { setKeyUiIcon(''); setKeyUiIconName(''); setKeyUiIconError(''); setKeyUiIconRemove((project.hasKeyUiIcon ?? false) || !!project.keyUiIconLocal) }}>Remove logo</Button>}
            </div>
            {keyUiIconError && <span className="field-hint" role="alert" style={{ color: '#E88E8E' }}>{keyUiIconError}</span>}
            {keyUiIconRemove && <span className="field-hint">Project logo will be removed on save.</span>}
          </div>
          <div><Button type="button" size="sm" onClick={() => void downloadKeyUiTemplate()} disabled={!isApiConfigured()}><IconDownload size={16} aria-hidden="true" /> Download default key UI template (.luau)</Button></div>
          {!isApiConfigured() && <p className="field-hint">Template download needs a server connection. Connect the API to download CentrixUI_KeyUI.luau, edit it, and upload it below as your custom key UI.</p>}
        </div>
        <div className="field">
          <span className="field-label">Custom key UI (optional)</span>
          <span className="field-hint">A Lua file that runs before the key check and collects the key. It must set getgenv().LuaCentrixKey and getgenv().LuaCentrixKeyReady when the user finishes.</span>
          <FileUpload compact label={customKeyUiName ? `Selected: ${customKeyUiName}` : project.customKeyUiNameLocal && hasLocalKeyUi && !customKeyUiRemove ? `Saved in this browser: ${project.customKeyUiNameLocal}` : 'Upload custom key UI (.lua)'} onFile={file => void pickKeyUi(file)} />
          {(customKeyUiSource || (hasSavedKeyUi && !customKeyUiRemove)) && <span className="field-hint">{customKeyUiSource ? (isApiConfigured() ? `Ready to save: ${customKeyUiName}` : `Ready to save in this browser: ${customKeyUiName} · connect the server API and save again to publish it to the loader`) : hasLocalKeyUi && !project.hasCustomKeyUi ? `Saved in this browser only (local preview)${project.customKeyUiUpdatedAt ? ` · updated ${formatDate(project.customKeyUiUpdatedAt)}` : ''} · connect the server API and save again to publish it to the loader` : `Saved on the server${project.customKeyUiUpdatedAt ? ` · updated ${formatDate(project.customKeyUiUpdatedAt)}` : ''}`}</span>}
          {(customKeyUiSource || (hasSavedKeyUi && !customKeyUiRemove)) && <div><Button type="button" size="sm" onClick={() => { setCustomKeyUiSource(''); setCustomKeyUiName(''); setCustomKeyUiRemove(hasSavedKeyUi ? true : false) }}>Remove custom key UI</Button></div>}
          {customKeyUiRemove && <span className="field-hint">Custom key UI will be removed on save.</span>}
        </div>
        <TextInput label="Key prefix" hint={`New keys look like ${keyPrefix.trim() || 'lc'}_ followed by random characters. Existing keys do not change.`} value={keyPrefix} onChange={event => setKeyPrefix(event.target.value)} maxLength={20} placeholder="lc" autoComplete="off" />
      </div> : tab === 'team' ? <TeamSection project={project} /> : tab === 'journeys' ? <JourneysSection project={project} /> : tab === 'monetization' ? <div className="form-stack">
        <div>
          <div className="field-label">Number of checkpoints <span className="recommended-pill">Recommended: 3</span></div>
          <p className="field-hint">Choose 1 to 4 steps. Leave at 0 if monetization is not configured.</p>
          <SegmentedControl className="checkpoint-count" label="Number of checkpoints" value={String(checkpoints.length)} onChange={value => resize(Number(value))} options={[0, 1, 2, 3, 4].map(count => ({ value: String(count), label: String(count) }))} />
        </div>
        {!checkpoints.length && <EmptyState icon={<IconKey size={24} aria-hidden="true" />} title="No checkpoints configured" description="General settings can be saved now. Add checkpoints when you are ready to define the key reward flow." headingLevel={3}><Button onClick={() => resize(3)}><IconPlus size={16} aria-hidden="true" />Use 3 checkpoints</Button></EmptyState>}
        <div className="form-two-columns">
          <Field label="LootLabs tier" hint="Ad quality tier, project wide."><Select value={tier} onChange={setTier} options={[{ value: '1', label: '1 · Trending' }, { value: '2', label: '2 · Gaming' }, { value: '3', label: '3 · Profit' }, { value: '4', label: '4 · Maximum' }]} label="LootLabs tier" /></Field>
          <Field label="LootLabs tasks" hint="Maximum ads per session, project wide."><Select value={tasks} onChange={setTasks} options={[1, 2, 3, 4, 5].map(value => ({ value: String(value), label: String(value) }))} label="LootLabs tasks" /></Field>
        </div>
        <TextInput label="LootLabs API token" hint={isApiConfigured() ? 'Saved encrypted on the server. Leave blank to keep the current token.' : `Requires a connected server. ${WORKSPACE_LABEL} does not send or persist provider tokens.`} type="password" value={lootlabsToken} onChange={event => setLootlabsToken(event.target.value)} disabled={!isApiConfigured()} autoComplete="off" placeholder={isApiConfigured() ? 'Leave blank to keep current' : 'Server connection required'} />
        <TextInput label="Linkvertise anti-bypass token" hint={isApiConfigured() ? 'Saved encrypted on the server. Leave blank to keep the current token.' : `Requires a connected server. ${WORKSPACE_LABEL} does not send or persist provider tokens.`} type="password" value={linkvertiseToken} onChange={event => setLinkvertiseToken(event.target.value)} disabled={!isApiConfigured()} autoComplete="off" placeholder={isApiConfigured() ? 'Leave blank to keep current' : 'Server connection required'} />
        <ExternalKeySystemSection projectId={project.id} />
        <div className="checkpoint-rows">{checkpoints.map((checkpoint, index) => <div className="checkpoint-row" key={index}>
          <span className="step-number">{index + 1}</span>
          <TextInput label={`Checkpoint ${index + 1} label`} required maxLength={60} value={checkpoint.label} onChange={event => patchCheckpoint(index, { label: event.target.value })} />
          <div className="field"><span className="field-label" id={`checkpoint-${index}-providers-label`}>Providers</span><MultiSelect label={`Checkpoint ${index + 1} providers`} labelId={`checkpoint-${index}-providers-label`} values={checkpoint.providers} options={['Linkvertise', 'LootLabs', 'Custom'].map(provider => ({ value: provider, label: provider, icon: <ProviderIcon provider={provider} size={14} /> }))} onChange={values => patchCheckpoint(index, { providers: values as CheckpointProvider[] })} /></div>
          {checkpoint.providers.map(provider => <TextInput key={provider} label={`${provider} ad link`} hint={provider === 'LootLabs' ? 'Leave empty to auto-create a locker per session (requires server LootLabs token).' : 'Distinct HTTPS link per checkpoint.'} type="url" maxLength={2048} value={checkpoint.adLinks[provider] ?? ''} placeholder="https://..." onChange={event => setAdLink(index, provider, event.target.value)} />)}
          <TextInput label={`Checkpoint ${index + 1} verification URL (auto-generated)`} hint="Users land here after the ad flow. Completion is verified by provider postback/hash server-side — nothing to configure." readOnly copyable mono value={`${getApiBase() || (typeof window !== 'undefined' ? window.location.origin : '')}/go/${hashToken(`${project.id}|${index}`)}`} />
          {checkpoint.providers.includes('LootLabs') && <TextInput label="LootLabs postback URL" hint="Paste into the LootLabs panel Advanced tab postback settings." readOnly copyable mono value={`${getApiBase() || (typeof window !== 'undefined' ? window.location.origin : '')}/api/lootlabs/postback`} />}
          {checkpoint.providers.includes('Linkvertise') && <TextInput label="Linkvertise callback URL" hint="Linkvertise appends a completion hash to the verification URL; it is checked server-side." readOnly copyable mono value={`${getApiBase() || (typeof window !== 'undefined' ? window.location.origin : '')}/api/linkvertise/callback`} />}
        </div>)}</div>
        {checkpoints.length > 0 && <div className="checkpoint-preview"><div className="eyebrow">CHECKPOINT FLOW</div><div className="checkpoint-flow">{checkpoints.map((item, index) => <div className="preview-step" key={index}><span>{index + 1}/{checkpoints.length}</span><strong>{item.label || `Checkpoint ${index + 1}`}</strong><small>{item.providers.join(' · ') || 'No provider'}</small></div>)}<span className="preview-reward"><IconKey size={20} aria-hidden="true" /><strong>{reward || '—'}h key</strong></span></div></div>}
      </div> : <div className="form-stack webhook-config">
        <p className="muted">{isApiConfigured() ? 'Requests are delivered by the server to this endpoint when enabled.' : <>Configure an HTTPS endpoint for a future server connection. {WORKSPACE_LABEL} does not send webhook requests.</>}</p>
        <TextInput label="Endpoint URL" type="url" value={webhook.url} onChange={event => setWebhook({ ...webhook, url: event.target.value })} placeholder="https://example.com/hook" />
        <TextInput label="Events (comma separated)" value={webhook.events} onChange={event => setWebhook({ ...webhook, events: event.target.value })} />
        <Field label="Format" hint="Discord sends a rich embed, Slack sends a text block, Generic sends the raw JSON event."><Select value={webhook.template} onChange={value => setWebhook({ ...webhook, template: value as 'generic' | 'discord' | 'slack' })} options={[{ value: 'generic', label: 'Generic JSON' }, { value: 'discord', label: 'Discord embed' }, { value: 'slack', label: 'Slack text' }]} label="Webhook format" /></Field>
        <WebhookTestButton projectId={project.id} />
        <TextInput label="Signing secret" hint="Kept for this session only and removed from browser storage. Leave blank to keep a server-side secret." type="password" value={webhook.secret} onChange={event => setWebhook({ ...webhook, secret: event.target.value })} placeholder="Leave blank to keep" autoComplete="new-password" />
        <Checkbox checked={webhook.enabled} onChange={value => setWebhook({ ...webhook, enabled: value })} label="Enabled when server delivery is connected" />
        <WebhookDeliveries projectId={project.id} />
      </div>}
      <ErrorText message={error} />
      <div className={`modal-actions ${dirty ? 'has-changes' : ''}`}>{dirty && <span className="dirty-note">Unsaved changes</span>}<Button onClick={requestClose}>Cancel</Button><Button type="submit" variant="primary" disabled={!dirty}><IconCheck size={17} aria-hidden="true" />Save changes</Button></div>
    </form>
    {confirmDiscard && <ConfirmDialog title="Discard unsaved changes?" description="Your edits to this project will be lost." action="Discard changes" onClose={() => setConfirmDiscard(false)} onConfirm={onClose} />}
  </Modal>
}

function UploadScript({ projectId, script, onClose }: { projectId: string; script?: Script; onClose: () => void }) {
  const store = useStore()
  const initialName = script?.name ?? ''
  const [name, setName] = useState(initialName)
  const [source, setSource] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const notify = useNotify()
  const dirty = Boolean(file) || name !== initialName
  const requestClose = () => { if (busy) return; if (dirty) setConfirmDiscard(true); else onClose() }
  const upload = async (next: File) => {
    setBusy(true)
    setError('')
    setFile(null)
    setSource('')
    try {
      const text = await readLuaFile(next)
      setSource(text)
      setFile(next)
      if (!name) setName(next.name.slice(0, 80))
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    try {
      if (!file || !source) throw new Error('Choose a Lua source file first.')
      if (script) store.updateScript(script.id, { name: name.trim(), source })
      else store.addScript(projectId, name.trim(), source)
      notify(script ? 'Script replaced. Previous source is available in version history.' : 'Script uploaded.')
      onClose()
    } catch (cause) { setError(errorMessage(cause)) }
  }
  return <Modal title={script ? 'Replace script source' : 'Upload a script'} description={script ? 'Your existing source will remain in version history.' : 'Add a .lua or .luau file to this project.'} onClose={requestClose}>
    <form onSubmit={submit} aria-busy={busy}>
      <div className="form-stack">
        <FileUpload onFile={upload} busy={busy} label={busy ? 'Reading your file…' : file ? 'Choose a different file' : 'Choose a Lua file'} />
        {file && <div className="selected-file" role="status"><IconFileCode size={22} aria-hidden="true" /><div><strong>{file.name}</strong><span>{(file.size / 1024).toFixed(1)} KB · Ready to upload</span></div><IconCheck size={18} className="success-text" aria-hidden="true" /></div>}
        <TextInput label="Script name" hint="Up to 80 characters." required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder="e.g. main.lua" />
      </div>
      <ErrorText message={error} />
      <div className="modal-actions"><Button onClick={requestClose} disabled={busy}>Cancel</Button><Button type="submit" variant="primary" loading={busy} disabled={!file}><IconUpload size={17} aria-hidden="true" />{script ? 'Replace source' : 'Upload script'}</Button></div>
    </form>
    {confirmDiscard && <ConfirmDialog title="Discard script changes?" description="Your selected file and name edits will be lost." action="Discard changes" onClose={() => setConfirmDiscard(false)} onConfirm={onClose} />}
  </Modal>
}

function VersionHistory({ script, onClose }: { script: Script; onClose: () => void }) {
  const rollback = useStore(state => state.rollbackScript)
  const updateScript = useStore(state => state.updateScript)
  const sessionMode = useStore(state => state.sessionMode)
  const currentUser = useStore(state => state.users.find(u => u.id === state.currentUserId) ?? null)
  const currentId = script.versions.at(-1)?.id ?? ''
  const [selected, setSelected] = useState(script.activeVersionId || currentId)
  const [percent, setPercent] = useState(String(script.rolloutPercent ?? 100))
  const [confirmRestore, setConfirmRestore] = useState(false)
  const notify = useNotify()
  const applyRollout = async () => {
    const value = Number(percent)
    if (!Number.isInteger(value) || value < 0 || value > 100) { notify('Rollout percent must be between 0 and 100.', true); return }
    try {
      if (isApiConfigured() && sessionMode === 'api' && currentUser?.apiKey) await api.rolloutScript(currentUser.apiKey, script.id, selected, value)
      updateScript(script.id, { activeVersionId: selected, rolloutPercent: value })
      notify(`Rolling out ${selected} at ${value}%. Running sessions pick it up on the next heartbeat.`)
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  const rollbackNow = async () => {
    try {
      if (isApiConfigured() && sessionMode === 'api' && currentUser?.apiKey) await api.rollbackScript(currentUser.apiKey, script.id)
      const activeIndex = script.versions.findIndex(item => item.id === (script.activeVersionId ?? ''))
      const target = activeIndex > 0 ? script.versions[activeIndex - 1]!.id : ''
      updateScript(script.id, { activeVersionId: target, rolloutPercent: 100 })
      setSelected(target || currentId)
      setPercent('100')
      notify(target ? `Rolled back to ${target} for everyone.` : 'Rolled back to the head source for everyone.')
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  const version = script.versions.find(item => item.id === selected)
  const isCurrent = selected === currentId
  const restore = () => {
    try {
      rollback(script.id, selected)
      notify('Saved version restored.')
      onClose()
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  return <Modal title="Version history" description={`${script.name} · Restore a saved source version.`} onClose={onClose} wide>
    {script.versions.length ? <>
      <Field label="Saved version"><Select value={selected} onChange={setSelected} options={[...script.versions].reverse().map((item, index) => ({ value: item.id, label: `${item.id === currentId ? 'Current' : `Version ${script.versions.length - index}`} · ${formatTime(item.createdAt)}` }))} label="Saved version" /></Field>
      {version && <pre className="source-preview" tabIndex={0} aria-label="Selected version source"><code>{version.source}</code></pre>}
      <div className="info-callout"><IconInfoCircle size={18} aria-hidden="true" /><span>The latest 100 versions are retained. Restoring replaces the current source and adds the previous source to history.</span></div>
      <p className="small muted" role="status">Serving now: <strong>{script.activeVersionId || 'Head source'}</strong> · {script.rolloutPercent ?? 100}% rollout · Crash spikes (20 reports in 10 minutes) roll back automatically.</p>
      <div className="form-two-columns"><NumberInput label="Rollout percent" hint="Share of keys that receive the selected version. 0% serves the previous version, 100% serves it to everyone." min="0" max="100" step="1" required value={percent} onChange={event => setPercent(event.target.value)} /></div>
      <div className="row-actions"><Button type="button" onClick={() => void applyRollout()} disabled={!version}><IconBolt size={15} aria-hidden="true" />Apply rollout</Button><Button type="button" onClick={() => void rollbackNow()} disabled={!(script.activeVersionId)}><IconHistory size={15} aria-hidden="true" />Rollback</Button></div>
      <div className="modal-actions"><ModalCancel /><Button variant="primary" disabled={!version || isCurrent} onClick={() => setConfirmRestore(true)}><IconHistory size={17} aria-hidden="true" />Restore version</Button></div>
    </> : <EmptyState icon={<IconHistory size={25} aria-hidden="true" />} title="No saved versions yet" description="Replacing this script will preserve its previous source here." />}
    {confirmRestore && version && <ConfirmDialog title="Restore this version?" description="The current source will be replaced. It will remain available in version history." action="Restore version" onClose={() => setConfirmRestore(false)} onConfirm={restore} />}
  </Modal>
}

function ProtectPublish({ script, onClose }: { script: Script; onClose: () => void }) {
  const updateScript = useStore(state => state.updateScript)
  const recordObfuscationFor = useStore(state => state.recordObfuscationFor)
  const sessionMode = useStore(state => state.sessionMode)
  const currentUser = useStore(state => state.users.find(u => u.id === state.currentUserId) ?? null)
  const [output, setOutput] = useState('')
  const [running, setRunning] = useState(false)
  const [message, setMessage] = useState('Ready. Publishing counts as one obfuscation on your plan.')
  const [error, setError] = useState('')
  const [published, setPublished] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const notify = useNotify()
  const ownerBypass = isOwnerUser(currentUser)
  const plan = effectivePlan(currentUser)
  const limit = PLANS[plan].obfuscations
  const used = currentUser?.obfuscationsUsed ?? 0
  const exhausted = !ownerBypass && used >= limit
  const gated = sessionMode !== 'api'
  const run = async () => {
    if (running || published) return
    const abort = new AbortController()
    controller.current = abort
    setRunning(true)
    setError('')
    setOutput('')
    setMessage('Starting the obfuscation engine…')
    try {
      const result = await obfuscateSourceWithManifest(script.source, 'max', { buildTimestamp: new Date().toISOString() }, abort.signal, progress => {
        if (controller.current === abort && !abort.signal.aborted) setMessage(progress)
      })
      if (controller.current !== abort || abort.signal.aborted) return
      setOutput(result.output)
      setMessage('Protected output ready. Publish it to replace the current source — the previous source stays in version history.')
    } catch (cause) {
      if (controller.current !== abort) return
      if (abort.signal.aborted || (cause instanceof Error && cause.name === 'AbortError')) setMessage('Cancelled. Your script is unchanged.')
      else { setError(errorMessage(cause)); setMessage('The engine could not process this source. Your script is unchanged.') }
    } finally {
      if (controller.current === abort) { setRunning(false); controller.current = null }
    }
  }
  const publish = () => {
    try {
      recordObfuscationFor(script.projectId)
      updateScript(script.id, { source: output })
      setPublished(true)
      notify('Protected version published. Previous source saved in version history.')
    } catch (cause) { setError(errorMessage(cause)) }
  }
  const filename = `${script.name.replace(/\.(lua|luau)$/i, '')}.obfuscated.lua`
  return <Modal title={`Protect ${script.name}`} description="Run the full-protection obfuscator and publish the output as the current source." onClose={() => { controller.current?.abort(); onClose() }}>
    <div className="form-stack">
      {gated ? <>
        <p>Sign in with your workspace account to run the obfuscator.</p>
        <div className="modal-actions"><ModalCancel onClick={() => onClose()} /><LinkButton to="/login" variant="primary">Sign in</LinkButton></div>
      </> : limit === 0 && !ownerBypass ? <>
        <p>The obfuscator is not included in the Free plan. Starter includes 50 obfuscations, Intermediate 100, and Advance 300.</p>
        <div className="modal-actions"><ModalCancel onClick={() => onClose()} /><LinkButton to="/app/account?tab=plans" variant="primary">View plans</LinkButton></div>
      </> : exhausted ? <>
        <p>You have used all {limit} obfuscations on the {plan} plan. Ask the owner to reset your usage or upgrade your plan.</p>
        <div className="modal-actions"><ModalCancel onClick={() => onClose()} /></div>
      </> : published ? <>
        <p role="status">Published. This script now serves the protected output, and the previous source is in version history.</p>
        <div className="modal-actions"><Button variant="primary" onClick={onClose}>Done</Button></div>
      </> : <>
        <p className="small muted">{(new Blob([script.source]).size / 1024).toFixed(1)} KB source · {ownerBypass ? `${used} obfuscations run (owner — no limit)` : `${used} of ${limit} obfuscations used on ${plan}`}</p>
        <div className="obfuscator-run">
          <div className={`engine-status ${output ? 'finished' : ''}`} role="status" aria-live="polite">{running ? <Spinner size={19} /> : output ? <IconCheck size={19} aria-hidden="true" /> : <span className="status-dot muted-dot" />}<span>{message}</span></div>
          {running ? <Button onClick={() => controller.current?.abort()}><IconPlayerStop size={17} aria-hidden="true" />Cancel</Button> : !output ? <Button variant="primary" onClick={() => void run()}><IconBolt size={17} aria-hidden="true" />Run obfuscator</Button> : <Button variant="primary" onClick={publish}><IconShieldCheck size={17} aria-hidden="true" />Publish protected version</Button>}
        </div>
        {output && <p className="small muted">Protected output: {(new Blob([output]).size / 1024).toFixed(1)} KB. Test it in your target runtime after publishing — you can roll back from version history anytime.</p>}
        <ErrorText message={error} />
        <div className="modal-actions">
          {output && <Button onClick={() => { try { downloadFile(output, filename) } catch (cause) { setError(errorMessage(cause)) } }}><IconDownload size={16} aria-hidden="true" />Download .lua</Button>}
          <ModalCancel onClick={() => { controller.current?.abort(); onClose() }} />
        </div>
      </>}
    </div>
  </Modal>
}

export default function Scripts() {
  const { store, user, projects, scripts, keys } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [replace, setReplace] = useState<Script | null>(null)
  const [history, setHistory] = useState<Script | null>(null)
  const [protecting, setProtecting] = useState<Script | null>(null)
  const [deleting, setDeleting] = useState<{ type: 'project' | 'script'; id: string; name: string } | null>(null)
  const [search, setSearch] = useState('')
  const notify = useNotify()
  const createRequested = params.get('create') === '1'
  const project = projects.find(item => item.id === params.get('project')) ?? projects[0]
  const myRole: ProjectRole | null = project ? projectRoleOf(store.projectMembers, projects, user, project.id) : null
  const projectScripts = scripts.filter(script => script.projectId === project?.id)
  const visible = projectScripts.filter(script => script.name.toLowerCase().includes(search.toLowerCase()))
  const openCreate = () => setParams(current => { const next = new URLSearchParams(current); next.set('create', '1'); return next })
  const closeCreate = () => setParams(current => { const next = new URLSearchParams(current); next.delete('create'); return next }, { replace: true })
  const mutate = (action: () => void, message: string) => { try { action(); notify(message) } catch (cause) { notify(errorMessage(cause), true) } }
  return <>
    <PageHeader eyebrow="PROJECTS & VERSIONS" title="Scripts" description="Create a project, upload a file, and keep up to 100 versions ready to restore."><Button onClick={openCreate}><IconPlus size={17} aria-hidden="true" />New project</Button><Button variant="primary" disabled={!project} onClick={() => setUploadOpen(true)}><IconUpload size={17} aria-hidden="true" />Upload script</Button></PageHeader>
    {projects.length === 0 ? <Card><EmptyState icon={<IconFolder size={30} aria-hidden="true" />} title="Your next project starts here" description="Create a project, then upload your first Lua script."><Button variant="primary" onClick={openCreate}><IconPlus size={17} aria-hidden="true" />Create project</Button></EmptyState></Card> : project && <>
      <div className="project-toolbar"><Field label="Current project"><Select value={project.id} onChange={value => { setParams(current => { const next = new URLSearchParams(current); next.set('project', value); return next }); setSearch('') }} options={projects.map(item => ({ value: item.id, label: item.name }))} label="Current project" /></Field><span className="small muted">{projects.length} {projects.length === 1 ? 'project' : 'projects'} in your workspace</span></div>
      <Card className="project-summary">{projectLogoUrl(project) ? <img className="project-icon large" src={projectLogoUrl(project)} alt="" /> : <span className="project-icon large"><IconCode size={28} stroke={1.75} aria-hidden="true" /></span>}<div className="project-summary-copy"><div className="title-with-icon"><h2>{project.name}</h2><Badge tone="neutral">Project</Badge>{myRole && myRole !== 'owner' && <Badge tone="indigo">{myRole} role</Badge>}</div><p>{formatCount(projectScripts.length, 'script')}<span className="inline-dot">·</span>{formatCount(keys.filter(key => key.projectId === project.id).length, 'key')}<span className="inline-dot">·</span>{formatCount(project.checkpoints.length, 'checkpoint')}</p></div><div className="project-summary-actions"><Button onClick={() => setSettingsOpen(true)}><IconSettings size={17} aria-hidden="true" />Settings</Button><IconButton label={`Delete ${project.name}`} onClick={() => setDeleting({ type: 'project', id: project.id, name: project.name })}><IconTrash size={18} aria-hidden="true" /></IconButton></div></Card>
      <LoaderPanel projectId={project.id} scriptIds={projectScripts.map(item => ({ id: item.id, name: item.name }))} />
      <Card className="script-table-card">
        <CardHeader><div className="title-with-icon"><IconFileCode size={19} aria-hidden="true" /><h2>Project scripts</h2><span className="count-pill">{projectScripts.length}</span></div><TextInput aria-label="Search scripts" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search scripts…" className="search-input-wrap" /></CardHeader>
        {visible.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Project scripts"><table className="data-table scripts-table">
          <caption className="sr-only">Scripts in {project.name}</caption>
          <thead><tr><th scope="col">Script name</th><th scope="col">Status</th><th scope="col">Versions</th><th scope="col">Enabled</th><th scope="col" className="align-right">Actions</th></tr></thead>
          <tbody>{visible.map(script => <tr key={script.id}>
            <td><div className="table-name"><span className="file-icon"><IconFileCode size={22} stroke={1.75} aria-hidden="true" /></span><div><strong>{script.name}</strong><span>{(new Blob([script.source]).size / 1024).toFixed(1)} KB<span className="inline-dot">·</span>Lua source</span><Select className="table-select" label={`Channel for ${script.name}`} value={script.channel ?? 'stable'} onChange={value => mutate(() => store.updateScript(script.id, { channel: value as 'stable' | 'beta' }), 'Channel updated.')} options={[{ value: 'stable', label: 'stable' }, { value: 'beta', label: 'beta' }]} /></div></div></td>
            <td data-label="Status"><Badge tone={script.enabled ? 'success' : 'neutral'}>{script.enabled ? 'Enabled' : 'Disabled'}</Badge></td>
            <td data-label="History"><button className="subtle-link" onClick={() => setHistory(script)} type="button"><IconHistory size={15} aria-hidden="true" />{script.versions.length} saved</button></td>
            <td data-label="Script availability"><Toggle label={`Enable ${script.name}`} checked={script.enabled} onChange={() => mutate(() => store.updateScript(script.id, { enabled: !script.enabled }), script.enabled ? 'Script disabled.' : 'Script enabled.')} /></td>
            <td data-label="Actions"><div className="row-actions"><IconButton label={`Protect ${script.name}`} onClick={() => setProtecting(script)}><IconShieldCheck size={18} aria-hidden="true" /></IconButton><IconButton label={`Replace ${script.name}`} onClick={() => setReplace(script)}><IconUpload size={18} aria-hidden="true" /></IconButton><IconButton label={`History for ${script.name}`} onClick={() => setHistory(script)}><IconHistory size={18} aria-hidden="true" /></IconButton><IconButton label={`Delete ${script.name}`} onClick={() => setDeleting({ type: 'script', id: script.id, name: script.name })}><IconTrash size={18} aria-hidden="true" /></IconButton></div></td>
          </tr>)}</tbody>
        </table></div> : <EmptyState icon={<IconFileCode size={28} aria-hidden="true" />} title={search ? 'No scripts found' : 'Ready for your first script'} description={search ? 'Try a different name or clear your search.' : 'Upload a .lua or .luau file to start building your project.'}>{!search && <Button onClick={() => setUploadOpen(true)}><IconUpload size={17} aria-hidden="true" />Upload script</Button>}</EmptyState>}
        <div className="table-footer"><span>{visible.length} of {formatCount(projectScripts.length, 'script')}</span></div>
      </Card>
      <div className="two-feature-grid"><Link className="card feature-link" to={`/app/keys?project=${encodeURIComponent(project.id)}`}><span className="feature-icon"><IconKey size={23} aria-hidden="true" /></span><div><h3>Manage project access</h3><p>Generate, pause, and organize your keys.</p></div><IconArrowRight size={19} aria-hidden="true" /></Link><button type="button" className="card feature-link" onClick={() => setSettingsOpen(true)}><span className="feature-icon"><IconSettings size={23} aria-hidden="true" /></span><div><h3>Make it your project</h3><p>Set up checkpoints, rewards, and HWID cooldowns.</p></div><IconArrowRight size={19} aria-hidden="true" /></button></div>
    </>}
    {createRequested && <CreateProject onClose={closeCreate} onCreated={id => setParams({ project: id })} />}
    {settingsOpen && project && <ProjectSettings project={project} onClose={() => setSettingsOpen(false)} />}
    {uploadOpen && project && <UploadScript projectId={project.id} onClose={() => setUploadOpen(false)} />}
    {replace && <UploadScript projectId={replace.projectId} script={replace} onClose={() => setReplace(null)} />}
    {history && <VersionHistory script={history} onClose={() => setHistory(null)} />}
    {protecting && <ProtectPublish script={protecting} onClose={() => setProtecting(null)} />}
    {deleting && <ConfirmDialog title={`Delete ${deleting.type}?`} description={`"${deleting.name}" ${deleting.type === 'project' ? 'and all of its scripts, versions, and keys' : 'and all of its saved versions'} will be removed. You can undo the most recent deletion until another item is deleted.`} action={`Delete ${deleting.type}`} onClose={() => setDeleting(null)} onConfirm={() => {
      if (deleting.type === 'project') store.deleteProject(deleting.id)
      else store.deleteScript(deleting.id)
      notify(`${deleting.type === 'project' ? 'Project' : 'Script'} deleted.`, false, { label: 'Undo', run: () => { if (store.undoDelete()) notify('Restored from undo.') } })
    }} />}
  </>
}
