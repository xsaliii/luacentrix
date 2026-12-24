import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { IconActivity, IconBan, IconCheck, IconClockPlus, IconCopy, IconDots, IconDownload, IconFileImport, IconInfoCircle, IconKey, IconPlayerPause, IconPlayerPlay, IconPlayerStop, IconPlus, IconRefresh, IconSearch, IconTrash } from '@tabler/icons-react'

import { useSearchParams } from 'react-router-dom'
import { useStore, type Key, type Project } from '../lib/store'
import { api, isApiConfigured } from '../lib/api'
import { usePresence } from '../lib/motion'
import { ModalCancel, Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, ErrorText, Field, IconButton, LinkButton, Modal, NumberInput, PageHeader, Select, TextArea, downloadFile, errorMessage, formatDate, formatNumber, formatTime, useNotify, useWorkspace } from '../components/ui'

function GenerateKeys({ projects, initialProject, onClose }: { projects: Project[]; initialProject: string; onClose: () => void }) {
  const generateKeys = useStore(state => state.generateKeys)
  const [projectId, setProjectId] = useState(initialProject)
  const [amount, setAmount] = useState('1')
  const [hours, setHours] = useState('24')
  const [unlimited, setUnlimited] = useState(false)
  const [note, setNote] = useState('')
  const [tier, setTier] = useState<Key['tier']>('free')
  const [isTest, setIsTest] = useState(false)
  const importGeneratedKeys = useStore(state => state.importGeneratedKeys)
  const sessionMode = useStore(state => state.sessionMode)
  const currentUser = useStore(state => state.users.find(u => u.id === state.currentUserId) ?? null)
  const plan = useStore(state => state.users.find(u => u.id === state.currentUserId)?.plan)
  const premiumAllowed = plan !== undefined && plan !== 'Free'
  const [error, setError] = useState('')
  const notify = useNotify()
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    try {
      const count = Number(amount)
      const duration = unlimited ? null : Number(hours)
      if (isTest && isApiConfigured() && sessionMode === 'api' && currentUser?.apiKey) {
        const created = await api.createTestKeys(currentUser.apiKey, projectId, count, duration)
        importGeneratedKeys(projectId, created.keys, duration, true)
        notify(`${count} test ${count === 1 ? 'key' : 'keys'} generated. Test keys are excluded from analytics.`)
      } else {
        generateKeys(projectId, count, duration, note.trim(), tier, undefined, isTest)
        notify(`${amount} ${tier} ${Number(amount) === 1 ? 'key' : 'keys'} generated.`)
      }
      onClose()
    } catch (cause) { setError(errorMessage(cause)) }
  }
  return <Modal title="Generate access keys" description="Create access keys for your project." onClose={onClose}><form onSubmit={event => void submit(event)}><div className="form-stack"><Field label="Project"><Select value={projectId} onChange={setProjectId} options={projects.map(project => ({ value: project.id, label: project.name }))} label="Project" /></Field><Field label="Key type" hint={premiumAllowed ? 'Premium keys can be used for paid script-hub tiers.' : 'Premium keys require the Starter plan or higher.'}><Select value={tier} onChange={value => setTier(value as Key['tier'])} options={premiumAllowed ? [{ value: 'free', label: 'Free' }, { value: 'premium', label: 'Premium' }] : [{ value: 'free', label: 'Free' }]} label="Key type" /></Field><div className="form-two-columns"><NumberInput label="Number of keys" hint="Between 1 and 1,000." min="1" max="1000" step="1" required value={amount} onChange={event => setAmount(event.target.value)} /><NumberInput label="Duration" unit="hours" hint="Starts at the time of creation." min="0.01" max="87600" step="0.01" required={!unlimited} disabled={unlimited} value={hours} onChange={event => setHours(event.target.value)} /></div><Checkbox checked={unlimited} onChange={setUnlimited} label="No expiration" /><Checkbox checked={isTest} onChange={value => { setIsTest(value); if (value) setTier('free') }} label="Test keys (excluded from analytics)" /><TextArea label="Note (optional)" hint="Up to 200 characters." maxLength={200} rows={3} value={note} onChange={event => setNote(event.target.value)} placeholder="A little context for these keys…" /></div><ErrorText message={error} /><div className="modal-actions"><ModalCancel /><Button type="submit" variant="primary"><IconPlus size={17} aria-hidden="true" />Generate keys</Button></div></form></Modal>
}

function ImportKeys({ project, onClose }: { project: Project; onClose: () => void }) {
  const importKeys = useStore(state => state.importKeys)
  const [json, setJson] = useState('')
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const [filename, setFilename] = useState('')
  const notify = useNotify()
  const read = async (file: File) => { setReading(true); setError(''); try { if (!/\.json$/i.test(file.name)) throw new Error('Choose a .json file.'); if (file.size > 2000000) throw new Error('JSON imports must be under 2 MB.'); setJson(await file.text()); setFilename(file.name) } catch (cause) { setError(errorMessage(cause)) } finally { setReading(false) } }
  const submit = (event: FormEvent) => { event.preventDefault(); try { importKeys(project.id, json); notify('Keys imported.'); onClose() } catch (cause) { setError(errorMessage(cause)) } }
  return <Modal title="Import keys" description={`Import into ${project.name}. Existing key values cannot be duplicated.`} onClose={onClose} wide><form onSubmit={submit}><div className="form-stack"><Field label="JSON file (optional)" hint="Choose a file, or paste your JSON array below. Up to 1,000 keys and 2 MB."><input type="file" accept=".json,application/json" disabled={reading} onChange={event => { const file = event.target.files?.[0]; if (file) void read(file); event.target.value = '' }} /></Field>{filename && <span className="small muted">Loaded {filename}</span>}<TextArea label="Key JSON" hint="Required: value. Optional: status, expiresAt, note, createdAt, hwid, lastResetAt, executions. Timestamps use milliseconds." className="mono" required spellCheck={false} rows={8} value={json} onChange={event => setJson(event.target.value)} placeholder={'[\n  { "value": "key_value", "status": "active", "expiresAt": null, "note": "Optional note" }\n]'} /><div className="info-callout"><IconInfoCircle size={18} aria-hidden="true" /><span>Exports from this project can be re-imported after the original keys are deleted. A projectId, when included, must match this project.</span></div></div><ErrorText message={error} /><div className="modal-actions"><ModalCancel /><Button variant="primary" type="submit" disabled={reading || !json.trim()}><IconFileImport size={17} aria-hidden="true" />Import keys</Button></div></form></Modal>
}

function MigrationWizard({ project, onClose }: { project: Project; onClose: () => void }) {
  const store = useStore()
  const notify = useNotify()
  const [text, setText] = useState('')
  const [reissue, setReissue] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Awaited<ReturnType<typeof api.migrateProject>> | null>(null)
  const me = store.users.find(u => u.id === store.currentUserId)
  const apiReady = isApiConfigured() && store.sessionMode === 'api' && !!me?.apiKey
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!apiReady || !me?.apiKey) return
    setError('')
    try {
      const parsed: unknown = JSON.parse(text)
      const payload = Array.isArray(parsed) ? { keys: parsed as Array<Record<string, unknown>> } : parsed as { keys?: Array<Record<string, unknown>>; scripts?: Array<Record<string, unknown>> }
      if (!payload || !Array.isArray(payload.keys)) throw new Error('Migration JSON must be an array of keys or an object with a keys array.')
      if (payload.keys.length > 1000) throw new Error('At most 1000 keys can be migrated at once.')
      setBusy(true)
      const migrated = await api.migrateProject(me.apiKey, project.id, { keys: payload.keys, scripts: payload.scripts ?? [], reissue })
      setResult(migrated)
      notify(`Migration complete: ${migrated.inserted} inserted, ${migrated.skipped} skipped.`)
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  const noticeText = result?.mappings.length ? `Your LuaCentrix key changed. Your old key no longer works — use this new key:\n${result.mappings.map(item => `${item.oldValue} -> ${item.newValue}`).join('\n')}` : ''
  return <Modal title="Migrate keys from another service" description={`Import keys and scripts into ${project.name} from a competitor or spreadsheet export. Duplicates are skipped.`} onClose={onClose} wide><form onSubmit={event => void submit(event)}><div className="form-stack">
    {!apiReady && <p className="small muted" role="status">Migration requires a server connection.</p>}
    <TextArea label="Migration JSON" hint="An array of keys, or an object with keys and optional scripts. Key fields: value (required), status, expiresAt (ms), note, hwid." rows={8} spellCheck={false} className="mono" value={text} onChange={event => setText(event.target.value)} placeholder={'{\n  "keys": [{ "value": "OLD-KEY-1", "expiresAt": 1735689600000 }],\n  "scripts": [{ "name": "Main.lua", "source": "print(1)" }]\n}'} />
    <Checkbox checked={reissue} onChange={setReissue} label="Reissue keys with this project's prefix (send each customer their new key)" />
    <ErrorText message={error} />
    {result && <div className="info-callout" role="status"><span>{result.inserted} keys inserted · {result.skipped} skipped · {result.scriptsCreated} scripts created{result.mappings.length ? ` · ${result.mappings.length} reissued` : ''}</span></div>}
    {result && result.mappings.length > 0 && <><TextArea label="Customer notice" hint="Copy this to your customers. Old keys stop working once reissued keys are active." rows={6} spellCheck={false} readOnly value={noticeText} onChange={() => {}} /><div><Button type="button" size="sm" onClick={() => void navigator.clipboard.writeText(noticeText).then(() => notify('Customer notice copied.')).catch(() => notify('Clipboard access failed.', true))}><IconCopy size={15} aria-hidden="true" />Copy customer notice</Button></div></>}
    <div className="modal-actions"><ModalCancel onClick={onClose} /><Button type="submit" variant="primary" loading={busy} disabled={busy || !apiReady}><IconRefresh size={17} aria-hidden="true" />Run migration</Button></div>
  </div></form></Modal>
}

function ExtendKey({ item, onClose }: { item: Key; onClose: () => void }) {
  const updateKey = useStore(state => state.updateKey)
  const [hours, setHours] = useState('24')
  const [unlimited, setUnlimited] = useState(false)
  const [error, setError] = useState('')
  const notify = useNotify()
  const submit = (event: FormEvent) => { event.preventDefault(); try { const duration = Number(hours); if (!unlimited && (!Number.isFinite(duration) || duration <= 0 || duration > 87600)) throw new Error('Enter a duration between 0.01 and 87,600 hours.'); const expiresAt = unlimited ? null : Math.max(item.expiresAt ?? Date.now(), Date.now()) + Math.round(duration * 3600000); updateKey(item.id, { expiresAt }); notify('Key expiration updated.'); onClose() } catch (cause) { setError(errorMessage(cause)) } }
  return <Modal title="Update key expiration" description="Extend an existing lifetime or change its expiration policy." onClose={onClose}><form onSubmit={submit}><div className="form-stack"><div className="key-detail"><code>{item.value}</code><span>Current expiration: {item.expiresAt ? formatTime(item.expiresAt) : 'Never'}</span><span>Hardware ID: {item.hwid ?? 'Not bound'}</span><span>Last HWID reset: {item.lastResetAt ? formatTime(item.lastResetAt) : 'Never'}</span></div><NumberInput label={item.expiresAt ? 'Extend by' : 'Set lifetime to'} unit="hours" hint="For expired or non-expiring keys, the duration starts now." min="0.01" max="87600" step="0.01" required={!unlimited} disabled={unlimited} value={hours} onChange={event => setHours(event.target.value)} /><Checkbox checked={unlimited} onChange={setUnlimited} label="No expiration" /></div><ErrorText message={error} /><div className="modal-actions"><ModalCancel /><Button type="submit" variant="primary"><IconClockPlus size={17} aria-hidden="true" />Update expiration</Button></div></form></Modal>
}

function KeySessions({ item, onClose }: { item: Key; onClose: () => void }) {
  const store = useStore()
  const notify = useNotify()
  const [rows, setRows] = useState<Awaited<ReturnType<typeof api.keySessions>>['sessions']>([])
  const [events, setEvents] = useState<Awaited<ReturnType<typeof api.keyTimeline>>['events']>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const me = store.users.find(u => u.id === store.currentUserId)
  const apiReady = isApiConfigured() && store.sessionMode === 'api' && !!me?.apiKey
  useEffect(() => {
    if (!apiReady || !me?.apiKey) { setLoading(false); return }
    let live = true
    setLoading(true)
    void Promise.all([api.keySessions(me.apiKey, item.value), api.keyTimeline(me.apiKey, item.value).catch(() => ({ events: [] }))]).then(([sessionResult, timelineResult]) => { if (live) { setRows(sessionResult.sessions); setEvents(timelineResult.events); setError('') } }).catch((cause: unknown) => { if (live) setError(errorMessage(cause)) }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [apiReady, me?.apiKey, item.value, reload])
  const kick = (hwid: string) => {
    if (!me?.apiKey) return
    void api.kickKeySessions(me.apiKey, item.value, hwid).then(result => { notify(result.ended > 0 ? 'Session kicked.' : 'Session already ended.'); setReload(value => value + 1) }).catch((cause: unknown) => notify(errorMessage(cause), true))
  }
  const liveRows = rows.filter(row => row.ended_at === null)
  return <Modal title="Live sessions" description={`Sessions for key ...${item.value.slice(-6)}`} onClose={onClose} wide><div className="form-stack">
    {!apiReady && <p className="small muted" role="status">Live sessions require a server connection. Connect the API and reopen this key.</p>}
    {apiReady && loading && <p className="small muted" role="status">Loading sessions…</p>}
    <ErrorText message={error} />
    {apiReady && !loading && !error && liveRows.length === 0 && <EmptyState icon={<IconActivity size={28} aria-hidden="true" />} title="No live sessions" description="This key is not running anywhere right now. Recent ended sessions are listed below when available." />}
    {rows.map(row => <div className="key-detail" key={row.id}><span><strong>{row.username || 'Unknown user'}</strong> · {row.executor || 'Unknown executor'} · Place {row.place_id || '—'}</span><span>IP {row.ip || '—'} · HWID …{row.hwid.slice(-6)}</span><span>Last seen {formatTime(row.last_seen_at)}{row.ended_at ? ` · Ended ${formatTime(row.ended_at)}` : ''}</span>{row.ended_at === null && me?.apiKey && <div><Button type="button" size="sm" onClick={() => kick(row.hwid)}><IconPlayerStop size={15} aria-hidden="true" />Kick session</Button></div>}</div>)}
    {events.length > 0 && <div className="form-stack"><span className="field-label">Recent checks</span>{events.slice(0, 8).map((event, index) => <span className="small muted" key={`${event.created_at}-${index}`}>{formatTime(event.created_at)} · {event.reason || event.status} · {event.ip || '—'}{event.hwid ? ` · HWID …${event.hwid.slice(-6)}` : ''}</span>)}</div>}
    <div className="modal-actions"><ModalCancel onClick={onClose} /></div>
  </div></Modal>
}

function KeyMenu({ item, onMutate, onConfirm, onSessions }: { item: Key; onMutate: (action: () => void, message: string) => void; onConfirm: (value: { kind: 'delete' | 'reset' | 'ban'; item: Key }) => void; onSessions: (item: Key) => void }) {
  const store = useStore()
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState({ top: 0, left: 0, width: 180 })
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const presence = usePresence(open)
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const rect = trigger.current?.getBoundingClientRect()
      if (!rect) return
      const width = Math.min(180, window.innerWidth - 16)
      const height = menu.current?.offsetHeight ?? 164
      const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
      const below = rect.bottom + 6
      const top = below + height > window.innerHeight - 8 && rect.top - height - 6 >= 8 ? rect.top - height - 6 : Math.min(below, window.innerHeight - height - 8)
      setPosition({ top: Math.max(8, top), left, width })
    }
    place()
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus()
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node) && !menu.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() } }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, presence.mounted])
  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'))
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next]?.focus()
  }
  const close = () => { setOpen(false); trigger.current?.focus() }
  const pause = () => onMutate(() => store.updateKey(item.id, { status: item.status === 'paused' ? 'active' : 'paused' }), item.status === 'paused' ? 'Key resumed.' : 'Key paused.')
  const notify = useNotify()
  const kickSessions = () => {
    if (!isApiConfigured() || store.sessionMode !== 'api') { notify('Kicking live sessions requires a server connection.', true); return }
    const me = store.users.find(u => u.id === store.currentUserId)
    if (!me?.apiKey) { notify('Sign in to kick sessions.', true); return }
    void api.kickKeySessions(me.apiKey, item.value).then(result => notify(result.ended > 0 ? `Kicked ${result.ended} live session${result.ended === 1 ? '' : 's'}.` : 'No live sessions to kick.')).catch((cause: unknown) => notify(errorMessage(cause), true))
  }
  return <div className="row-menu" ref={ref} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget) && !menu.current?.contains(event.relatedTarget)) setOpen(false) }}>
    <IconButton ref={trigger} label={`More actions for key ${item.value.slice(-6)}`} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(value => !value)}><IconDots size={17} aria-hidden="true" /></IconButton>
    {presence.mounted && createPortal(<div ref={menu} id={menuId} data-state={presence.state} aria-hidden={presence.state === 'closed' || undefined} className="row-menu-popover" role="menu" aria-label={`Actions for key ${item.value.slice(-6)}`} style={{ top: position.top, left: position.left, width: position.width }} onKeyDown={onMenuKeyDown}>
      <button type="button" role="menuitem" disabled={item.status === 'banned'} onClick={() => { pause(); close() }}>{item.status === 'paused' ? <IconPlayerPlay size={15} aria-hidden="true" /> : <IconPlayerPause size={15} aria-hidden="true" />}{item.status === 'paused' ? 'Resume' : 'Pause'}</button>
      <button type="button" role="menuitem" onClick={() => { item.status === 'banned' ? onMutate(() => store.updateKey(item.id, { status: 'active' }), 'Key unbanned.') : onConfirm({ kind: 'ban', item }); close() }}>{item.status === 'banned' ? <IconCheck size={15} aria-hidden="true" /> : <IconBan size={15} aria-hidden="true" />}{item.status === 'banned' ? 'Unban' : 'Ban'}</button>
      <button type="button" role="menuitem" onClick={() => { onConfirm({ kind: 'reset', item }); close() }}><IconRefresh size={15} aria-hidden="true" />Reset HWID</button>
      <button type="button" role="menuitem" onClick={() => { kickSessions(); close() }}><IconPlayerStop size={15} aria-hidden="true" />Kick live sessions</button>
      <button type="button" role="menuitem" onClick={() => { onSessions(item); close() }}><IconActivity size={15} aria-hidden="true" />Live sessions</button>
      <button type="button" role="menuitem" className="row-menu-danger" onClick={() => { onConfirm({ kind: 'delete', item }); close() }}><IconTrash size={15} aria-hidden="true" />Delete</button>
    </div>, document.body)}
  </div>
}

export default function Keys() {
  const { store, projects, keys } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const project = projects.find(item => item.id === params.get('project')) ?? projects[0]
  const createRequested = params.get('create') === '1'
  const [generate, setGenerate] = useState(createRequested)
  const [importing, setImporting] = useState(false)
  const [migrating, setMigrating] = useState(false)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [page, setPage] = useState(1)
  const [extend, setExtend] = useState<Key | null>(null)
  const [sessionsItem, setSessionsItem] = useState<Key | null>(null)
  const [confirm, setConfirm] = useState<{ kind: 'delete' | 'reset' | 'ban'; item: Key } | null>(null)
  const notify = useNotify()
  const projectKeys = keys.filter(key => key.projectId === project?.id)
  const effectiveStatus = (item: Key) => item.status === 'active' && item.expiresAt !== null && item.expiresAt <= Date.now() ? 'expired' : item.status
  const filtered = projectKeys.filter(item => (status === 'all' || effectiveStatus(item) === status) && `${item.value} ${item.note} ${item.hwid ?? ''}`.toLowerCase().includes(search.toLowerCase()))
  const totalPages = Math.max(1, Math.ceil(filtered.length / 15))
  const safePage = Math.min(page, totalPages)
  const visible = filtered.slice((safePage - 1) * 15, safePage * 15)
  useEffect(() => { setPage(1) }, [search, status, project?.id])
  useEffect(() => {
    if (!createRequested || !project) return
    setGenerate(true)
    setParams(current => { const next = new URLSearchParams(current); next.delete('create'); return next }, { replace: true })
  }, [createRequested, project, setParams])
  const mutate = (action: () => void, message: string) => { try { action(); notify(message) } catch (cause) { notify(errorMessage(cause), true) } }
  const copy = async (value: string) => { try { await navigator.clipboard.writeText(value); notify('Key copied.'); } catch { notify('Clipboard access failed. Select the key text and copy it manually.', true) } }
  const exportKeys = () => { try { downloadFile(JSON.stringify(projectKeys, null, 2), `${project?.name ?? 'project'}-keys.json`, 'application/json'); notify('Project keys exported as JSON.'); } catch (cause) { notify(errorMessage(cause), true) } }
  const bulkExtend = () => mutate(() => { const now = Date.now(); for (const item of filtered) { const base = item.expiresAt !== null && item.expiresAt > now ? item.expiresAt : now; store.updateKey(item.id, { expiresAt: base + 30 * 86400000 }) } }, `${filtered.length} keys extended by 30 days.`)
  const bulkPause = () => mutate(() => { for (const item of filtered) store.updateKey(item.id, { status: 'paused' }) }, `${filtered.length} keys paused.`)
  const exportCsv = () => {
    try {
      const escapeCsv = (value: string) => `"${value.replace(/"/g, '""')}"`
      const rows = [['value', 'status', 'tier', 'created', 'expires', 'executions', 'hwid', 'note'], ...filtered.map(item => [item.value, item.status, item.tier, new Date(item.createdAt).toISOString(), item.expiresAt ? new Date(item.expiresAt).toISOString() : '', String(item.executions), item.hwid ?? '', item.note])]
      downloadFile(rows.map(row => row.map(escapeCsv).join(',')).join('\n'), `${project?.name ?? 'project'}-keys.csv`, 'text/csv')
      notify('Filtered keys exported as CSV.')
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  return <><PageHeader eyebrow="KEY INVENTORY" title="Access keys" description="Generate, extend, pause, and bind keys for the selected project."><Button onClick={() => setMigrating(true)} disabled={!project}><IconRefresh size={17} aria-hidden="true" />Migrate</Button><Button onClick={() => setImporting(true)} disabled={!project}><IconFileImport size={17} aria-hidden="true" />Import</Button><Button variant="primary" disabled={!project} onClick={() => setGenerate(true)}><IconPlus size={17} aria-hidden="true" />Generate keys</Button></PageHeader>{!project ? <Card><EmptyState icon={<IconKey size={30} aria-hidden="true" />} title="A project comes first" description="Create a project to start generating and managing access keys."><LinkButton to="/app/scripts?create=1" variant="primary"><IconPlus size={17} aria-hidden="true" />Create project</LinkButton></EmptyState></Card> : <><div className="key-stats-grid">{[{ label: 'Total keys', value: projectKeys.length, tone: '' }, { label: 'Active', value: projectKeys.filter(key => effectiveStatus(key) === 'active').length, tone: 'success-text' }, { label: 'Paused', value: projectKeys.filter(key => key.status === 'paused').length, tone: 'warning-text' }, { label: 'Banned', value: projectKeys.filter(key => key.status === 'banned').length, tone: 'danger-text' }].map(item => <Card as="div" className="mini-stat" key={item.label}><span><span className={`status-dot ${item.tone}`} />{item.label}</span><strong>{formatNumber(item.value)}</strong></Card>)}</div><Card className="keys-card"><div className="keys-toolbar"><div className="keys-filters"><Field label="Project"><Select value={project.id} onChange={value => setParams({ project: value })} options={projects.map(item => ({ value: item.id, label: item.name }))} label="Project" /></Field><Field label="Status"><Select value={status} onChange={setStatus} options={[{ value: 'all', label: 'All statuses' }, { value: 'active', label: 'Active' }, { value: 'paused', label: 'Paused' }, { value: 'banned', label: 'Banned' }, { value: 'expired', label: 'Expired' }]} label="Status" /></Field></div><Button disabled={!projectKeys.length} onClick={exportKeys} title="Export every key in this project"><IconDownload size={17} aria-hidden="true" />Export JSON</Button></div><div className="keys-search-row"><div className="search-box"><IconSearch size={18} aria-hidden="true" /><input className="text-input" aria-label="Search keys, notes, or hardware IDs" placeholder="Search keys, notes, or hardware IDs…" value={search} onChange={event => setSearch(event.target.value)} /></div><span className="small muted">{formatNumber(filtered.length)} keys</span></div><div className="row-actions bulk-actions" role="group" aria-label="Bulk actions for filtered keys"><span className="small muted">Bulk:</span><Button size="sm" disabled={!filtered.length} onClick={bulkExtend}><IconClockPlus size={15} aria-hidden="true" />Extend +30 days</Button><Button size="sm" disabled={!filtered.length} onClick={bulkPause}><IconPlayerPause size={15} aria-hidden="true" />Pause</Button><Button size="sm" disabled={!filtered.length} onClick={exportCsv}><IconDownload size={15} aria-hidden="true" />Export CSV</Button></div>{visible.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Access keys"><table className="data-table keys-table"><caption className="sr-only">Access keys for the selected project</caption><thead><tr><th scope="col">Key / note</th><th scope="col">Status</th><th scope="col">Expires</th><th scope="col">Executions</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>{visible.map(item => { const displayStatus = effectiveStatus(item); return <tr key={item.id}><td><div className="key-value"><code title={item.value}>{item.value}</code><IconButton label={`Copy key ${item.value.slice(-6)}`} onClick={() => void copy(item.value)}><IconCopy size={16} aria-hidden="true" /></IconButton></div><span className="key-note" title={item.note}>{item.isTest ? 'Test · ' : ''}{item.tier === 'premium' ? 'Premium' : 'Free'} · {item.note || 'No note'}<span className="inline-dot">·</span>{item.hwid ? 'HWID bound' : 'Not bound'}</span></td><td data-label="Status"><Badge tone={displayStatus === 'active' ? 'success' : displayStatus === 'paused' ? 'warning' : displayStatus === 'banned' ? 'danger' : 'neutral'}><span className="capitalize">{displayStatus}</span></Badge></td><td data-label="Expires"><span className={displayStatus === 'expired' ? 'danger-text' : ''} title={item.expiresAt ? formatTime(item.expiresAt) : 'No expiration'}>{item.expiresAt ? formatDate(item.expiresAt) : 'Never'}</span><span className="cell-subtext">Created {formatDate(item.createdAt)}</span></td><td data-label="Executions" className="mono">{formatNumber(item.executions)}</td><td data-label="Actions"><div className="row-actions"><Button className="row-action-btn" onClick={() => setExtend(item)}><IconClockPlus size={16} aria-hidden="true" />Extend</Button><Button className="row-action-btn" onClick={() => void copy(item.value)}><IconCopy size={16} aria-hidden="true" />Copy</Button><KeyMenu item={item} onMutate={mutate} onConfirm={setConfirm} onSessions={setSessionsItem} /></div></td></tr> })}</tbody></table></div> : <EmptyState icon={<IconKey size={28} aria-hidden="true" />} title={projectKeys.length ? 'No matching keys' : 'Your access starts here'} description={projectKeys.length ? 'Try a different search or status filter.' : 'Generate your first key for this project.'}>{!projectKeys.length && <Button variant="primary" onClick={() => setGenerate(true)}><IconPlus size={17} aria-hidden="true" />Generate keys</Button>}</EmptyState>}<div className="table-footer"><span>{filtered.length ? `${(safePage - 1) * 15 + 1}–${Math.min(safePage * 15, filtered.length)}` : '0'} of {formatNumber(filtered.length)} keys</span><div className="pagination"><Button disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>Previous</Button><span>{safePage} / {totalPages}</span><Button disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>Next</Button></div></div></Card></>}{generate && project && <GenerateKeys projects={projects} initialProject={project.id} onClose={() => setGenerate(false)} />}{importing && project && <ImportKeys project={project} onClose={() => setImporting(false)} />}{migrating && project && <MigrationWizard project={project} onClose={() => setMigrating(false)} />}{extend && <ExtendKey item={extend} onClose={() => setExtend(null)} />}{sessionsItem && <KeySessions item={sessionsItem} onClose={() => setSessionsItem(null)} />}{confirm && <ConfirmDialog title={confirm.kind === 'delete' ? 'Delete this key?' : confirm.kind === 'reset' ? 'Reset hardware ID?' : 'Ban this key?'} action={confirm.kind === 'delete' ? 'Delete key' : confirm.kind === 'reset' ? 'Reset HWID' : 'Ban key'} description={confirm.kind === 'delete' ? 'This key will be removed. You can undo the most recent deletion until another item is deleted.' : confirm.kind === 'reset' ? `This clears the hardware binding and starts the ${project?.hwidCooldown ?? 24}-hour reset cooldown.` : 'This marks the key as banned. You can unban it later.'} onClose={() => setConfirm(null)} onConfirm={() => { if (confirm.kind === 'delete') { store.deleteKey(confirm.item.id); notify('Key deleted.', false, { label: 'Undo', run: () => { if (store.undoDelete()) notify('Key restored.') } }) } else if (confirm.kind === 'reset') { try { store.resetHwid(confirm.item.id); if (isApiConfigured() && store.sessionMode === 'api') { const me = store.users.find(u => u.id === store.currentUserId); if (me?.apiKey) void api.resetHwid(me.apiKey, confirm.item.value).catch(() => {}) } notify('Hardware ID reset.') } catch (cause) { notify(errorMessage(cause), true) } } else { store.updateKey(confirm.item.id, { status: 'banned' }); notify('Key banned.') } }} />}</>
}