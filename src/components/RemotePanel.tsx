import { useEffect, useState, type FormEvent } from 'react'
import { IconArrowRight, IconCopy, IconLink, IconMail, IconMessage, IconSend, IconShield } from '@tabler/icons-react'
import { api, type RemoteMessage } from '../lib/api'
import { PLANS, type Plan, useStore } from '../lib/store'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorText, Field, IconButton, Select, TextInput, errorMessage, formatDate, useNotify } from './ui'
import { VerifyBox, useVerifyToken } from './VerifyBox'
import { WORKSPACE_LABEL } from '../lib/siteContent'

export function LoaderPanel({ projectId, scriptIds }: { projectId: string; scriptIds: { id: string; name: string }[] }) {
  const notify = useNotify()
  const [channel, setChannel] = useState<'stable' | 'beta'>('stable')
  const loaderUrlFor = (id: string) => channel === 'beta' ? `${api.loaderUrl(id)}?channel=beta` : api.loaderUrl(id)
  const loaderSnippetFor = (id: string) => `loadstring(game:HttpGet("${loaderUrlFor(id)}"))()`
  const bundleSnippetFor = () => `loadstring(game:HttpGet("${channel === 'beta' ? `${api.bundleUrl(projectId)}?channel=beta` : api.bundleUrl(projectId)}"))()`
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      notify('Loader snippet copied.')
    } catch { notify('Clipboard access failed. Select the snippet and copy it manually.', true) }
  }
  return <Card className="remote-card loader-panel">
    <CardHeader><div className="title-with-icon"><IconLink size={19} aria-hidden="true" /><h2>Loader links</h2></div><Badge tone="neutral">{WORKSPACE_LABEL}</Badge></CardHeader>
    <p className="muted">Copy a loader snippet and give it to your users. Each link serves the published version of that script from LuaCentrix.</p>
    <Field label="Channel" hint="Beta links serve the newest beta-tagged version of each script; stable serves the current source."><Select value={channel} onChange={value => setChannel(value as 'stable' | 'beta')} options={[{ value: 'stable', label: 'Stable' }, { value: 'beta', label: 'Beta' }]} label="Loader channel" /></Field>
    {scriptIds.length ? <div className="form-stack">{scriptIds.map(script => <Field key={script.id} label={script.name}><div className="api-key-input text-control"><input aria-label={`Loader snippet for ${script.name}`} className="text-input" readOnly value={loaderSnippetFor(script.id)} /><IconButton label={`Copy loader snippet for ${script.name}`} onClick={() => void copy(loaderSnippetFor(script.id))}><IconCopy size={18} aria-hidden="true" /></IconButton></div></Field>)}<Field label="All scripts in this project"><div className="api-key-input text-control"><input aria-label="Loader snippet for all scripts in this project" className="text-input" readOnly value={bundleSnippetFor()} /><IconButton label="Copy loader snippet for all scripts in this project" onClick={() => void copy(bundleSnippetFor())}><IconCopy size={18} aria-hidden="true" /></IconButton></div></Field></div> : <EmptyState icon={<IconLink size={24} aria-hidden="true" />} title="No scripts yet" description="Upload a script to get its loader link." headingLevel={3} />}
    <p className="small muted">Project reference: <code className="mono">{projectId}</code>.</p>
  </Card>
}




export function RequestAccess() {
  const [baseUrl, setBaseUrl] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const notify = useNotify()
  const verification = useVerifyToken()
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    if (!verification.token) { setError('Complete the verification box first.'); return }
    setSending(true)
    try {
      await api.sendRequest(baseUrl.trim(), body.trim(), verification.token)
      setBaseUrl(''); setBody('')
      notify('Request sent to the workspace owner.')
    } catch (cause) { setError(errorMessage(cause)) } finally { setSending(false) }
  }
  return <Card className="remote-card"><CardHeader><div className="title-with-icon"><IconSend size={19} aria-hidden="true" /><h2>Send a request</h2></div><Badge tone="indigo">Owner inbox</Badge></CardHeader><p className="muted">Using an external program? Send its base URL and it will appear in the owner's messages.</p><form onSubmit={event => void submit(event)}><div className="form-stack"><TextInput label="Base URL" type="url" required placeholder="https://your-program.example.com" value={baseUrl} onChange={event => setBaseUrl(event.target.value)} /><TextInput label="Message (optional)" placeholder="What would you like the owner to know?" value={body} onChange={event => setBody(event.target.value)} /><VerifyBox token={verification.token} state={verification.state} error={verification.error} onVerify={() => void verification.verify()} /></div><ErrorText message={error} /><div className="modal-actions"><Button type="submit" variant="primary" loading={sending} disabled={!verification.token}><IconSend size={16} aria-hidden="true" />Send request</Button></div></form></Card>
}

export function OwnerMessages() {
  const apiKey = useStore(state => state.users.find(user => user.id === state.currentUserId)?.apiKey ?? '')
  const [messages, setMessages] = useState<RemoteMessage[]>([])
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const notify = useNotify()
  useEffect(() => {
    let active = true
    api.ownerMessages(apiKey).then(data => { if (active) setMessages(data.messages ?? []) }).catch(() => {})
    return () => { active = false }
  }, [apiKey])
  const read = async (id: string) => {
    try { await api.ownerReadMessage(apiKey, id); setMessages(current => current.map(item => item.id === id ? { ...item, read: 1 } : item)) } catch (cause) { notify(errorMessage(cause), true) }
  }
  const refresh = async () => {
    setError(''); setRefreshing(true)
    try { setMessages((await api.ownerMessages(apiKey)).messages ?? []) } catch (cause) { setError(errorMessage(cause)) } finally { setRefreshing(false) }
  }
  return <Card className="remote-card"><CardHeader><div className="title-with-icon"><IconMessage size={19} aria-hidden="true" /><h2>Messages</h2></div><Badge>{messages.filter(item => !item.read).length} new</Badge></CardHeader><Button onClick={() => void refresh()} loading={refreshing}><IconArrowRight size={16} aria-hidden="true" />Refresh</Button><ErrorText message={error} />{messages.length ? <div className="message-list">{messages.map(item => <div className={`message-item ${item.read ? '' : 'unread'}`} key={item.id}><div><IconMail size={17} aria-hidden="true" /><strong className="mono">{item.from_user}</strong></div><code className="mono">{item.base_url}</code>{item.body && <span>{item.body}</span>}<small>{formatDate(item.created_at)}</small>{!item.read && <Button onClick={() => void read(item.id)}>Mark read</Button>}</div>)}</div> : <EmptyState icon={<IconMessage size={24} aria-hidden="true" />} title="No requests yet" description="Incoming requests from external programs appear here." headingLevel={3} />}</Card>
}

export function OwnerControls() {
  const apiKey = useStore(state => state.users.find(user => user.id === state.currentUserId)?.apiKey ?? '')
  const users = useStore(state => state.users)
  const [userId, setUserId] = useState('')
  const [plan, setPlan] = useState<Plan>('Starter')
  const [hours, setHours] = useState('24')
  const [error, setError] = useState('')
  const [assigning, setAssigning] = useState(false)
  const [generating, setGenerating] = useState(false)
  const notify = useNotify()
  const assign = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setAssigning(true)
    try { await api.ownerAssignPlan(apiKey, userId, plan); notify('Plan assigned on the server.') } catch (cause) { setError(errorMessage(cause)) } finally { setAssigning(false) }
  }
  const generate = async () => {
    setError(''); setGenerating(true)
    try { const result = await api.ownerGenerateKey(apiKey, userId, plan, Number(hours)); notify(`Generated ${result.plan} API key: ${result.key}`) } catch (cause) { setError(errorMessage(cause)) } finally { setGenerating(false) }
  }
  return <Card className="remote-card"><CardHeader><div className="title-with-icon"><IconShield size={19} aria-hidden="true" /><h2>Owner controls</h2></div><Badge tone="warning">Server</Badge></CardHeader><form onSubmit={event => void assign(event)}><div className="form-stack"><TextInput label="User ID or Discord ID" required placeholder="User ID or Discord ID" value={userId} onChange={event => setUserId(event.target.value)} /><Field label="Plan"><Select value={plan} onChange={value => setPlan(value as Plan)} options={(Object.keys(PLANS) as Plan[]).map(value => ({ value, label: value }))} label="Plan" /></Field><TextInput label="Duration (hours)" type="number" min="0.01" max="87600" step="0.01" value={hours} onChange={event => setHours(event.target.value)} /></div><ErrorText message={error} /><div className="modal-actions"><Button type="submit" variant="primary" loading={assigning} disabled={generating}>Assign plan</Button><Button onClick={() => void generate()} loading={generating} disabled={assigning}>Generate API key</Button></div></form></Card>
}
