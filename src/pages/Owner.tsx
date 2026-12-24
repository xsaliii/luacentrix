import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react'
import { IconCrown, IconGift, IconKey, IconPhoto, IconPlus, IconRefresh, IconTrash, IconUsers } from '@tabler/icons-react'
import { PLANS, PURCHASE_MONTHS, effectivePlan, isOwnerUser, useStore, type BugReport, type Plan, type PurchaseRequest, type UpdatePost, type User } from '../lib/store'
import { Badge, Button, Card, CardHeader, Checkbox, ConfirmDialog, EmptyState, ErrorText, Field, IconButton, LinkButton, Modal, ModalCancel, PageHeader, Select, TextArea, TextInput, errorMessage, formatDate, formatLimit, useNotify, useWorkspace } from '../components/ui'
import { AvatarDisplay } from '../components/AvatarEditor'
import { AllUpdatesModal, UpdatePostCard } from '../components/UpdatePosts'
import { ApiError, api, isApiConfigured, type RemoteApiKey, type RemotePurchaseRequest } from '../lib/api'
import { ownerQueue } from '../lib/ownerQueue'

const planOptions = Object.keys(PLANS).map(value => ({ value, label: value }))

type Confirm = { kind: 'hwids' } | { kind: 'usage' } | { kind: 'workspace'; user: User } | { kind: 'deleteUser'; user: User } | { kind: 'deleteUpdate'; post: UpdatePost } | null

function PostUpdateForm({ onPublished }: { onPublished?: () => Promise<void> }) {
  const publishUpdate = useStore(state => state.publishUpdate)
  const users = useStore(state => state.users)
  const currentUserId = useStore(state => state.currentUserId)
  const sessionMode = useStore(state => state.sessionMode)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [image, setImage] = useState('')
  const [imageName, setImageName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const notify = useNotify()
  const insertPrefix = (prefix: string) => {
    const area = document.getElementById('owner-update-body') as HTMLTextAreaElement | null
    const start = area?.selectionStart ?? body.length
    const prefixAtLineStart = start === 0 || body[start - 1] === '\n'
    const insertion = (prefixAtLineStart ? '' : '\n') + `[${prefix}] `
    const next = body.slice(0, start) + insertion + body.slice(start)
    setBody(next)
    requestAnimationFrame(() => {
      const target = document.getElementById('owner-update-body') as HTMLTextAreaElement | null
      if (!target) return
      target.focus()
      const caret = start + insertion.length
      target.setSelectionRange(caret, caret)
    })
  }
  const attach = (file: File | undefined) => {
    setError('')
    if (!file) return
    if (!file.type.startsWith('image/')) { setError('Attached file must be an image.'); return }
    if (file.size > 1100000) { setError('Image is too large. Use an image under 1.1 MB.'); return }
    const reader = new FileReader()
    reader.onload = () => { setImage(String(reader.result)); setImageName(file.name) }
    reader.onerror = () => setError('Could not read that file.')
    reader.readAsDataURL(file)
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const me = users.find(u => u.id === currentUserId)
      if (isApiConfigured() && sessionMode === 'api' && me?.apiKey) {
        await api.ownerPublishUpdate(me.apiKey, { title: title.trim(), body: body.trim(), image })
        await onPublished?.()
      } else {
        publishUpdate({ title: title.trim(), body: body.trim(), image })
      }
      setTitle('')
      setBody('')
      setImage('')
      setImageName('')
      notify('Update published to the landing page and changelog.')
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  return <Card><CardHeader><div className="title-with-icon"><IconPlus size={19} aria-hidden="true" /><h2>Post an update</h2></div></CardHeader>
    <form onSubmit={submit}><div className="form-stack">
      <TextInput label="Title" required maxLength={120} value={title} onChange={event => setTitle(event.target.value)} placeholder="e.g. Obfuscator limits and owner panel" />
      <div className="field"><span className="field-label" id="owner-update-format-label">Changes</span>
        <div className="update-format-actions" role="group" aria-labelledby="owner-update-format-label">
          <Button type="button" size="sm" onClick={() => insertPrefix('+')}>[+] Added</Button>
          <Button type="button" size="sm" onClick={() => insertPrefix('-')} >[-] Removed</Button>
          <Button type="button" size="sm" onClick={() => insertPrefix('/')} >[/] Improved</Button>
        </div>
        <TextArea id="owner-update-body" aria-label="Update changes" required rows={6} maxLength={4000} value={body} onChange={event => setBody(event.target.value)} placeholder={'[+] Added checkpoint auto-verification\n[-] Removed manual reward target\n[/] Improved obfuscator speed'} />
        <span className="field-hint">One change per line. Plain lines without a prefix also work.</span>
      </div>
      <Field label="Attachment" hint="Optional image shown at the top of the post. Up to 1.1 MB.">
        <div className="update-attach-row">
          <label className="button button-secondary button-md update-attach-button"><IconPhoto size={17} aria-hidden="true" />Attach image / file<input type="file" accept="image/*" className="sr-only" onChange={event => { attach(event.target.files?.[0]); event.target.value = '' }} /></label>
          {imageName && <span className="update-attach-name">{imageName}<IconButton label="Remove attachment" onClick={() => { setImage(''); setImageName('') }}><IconTrash size={16} aria-hidden="true" /></IconButton></span>}
        </div>
      </Field>
      {image && <img className="update-attach-preview" src={image} alt="Attached update" />}
      <ErrorText message={error} />
      <div className="modal-actions"><Button type="submit" variant="primary" loading={busy}><IconPlus size={17} aria-hidden="true" />Publish update</Button></div>
    </div></form></Card>
}

function PurchaseRequestsCard() {
  const localRequests = useStore(state => state.purchaseRequests)
  const users = useStore(state => state.users)
  const decidePurchaseRequest = useStore(state => state.decidePurchaseRequest)
  const resource = useOwnerResource(key => api.ownerPurchaseRequests(key).then(result => result.requests))
  const [monthsById, setMonthsById] = useState<Record<string, string>>({})
  const [rejecting, setRejecting] = useState<PurchaseRequest | null>(null)
  const notify = useNotify()
  const requests: PurchaseRequest[] = resource.connected
    ? (resource.data ?? []).map(item => ({ id: item.id, userId: item.user_id, plan: (['Free', 'Starter', 'Intermediate', 'Advance'].includes(item.plan) ? item.plan : 'Starter') as Plan, months: item.months, paymentRef: item.payment_ref, discordId: item.discord_id ?? '', status: item.status === 'approved' ? 'approved' : item.status === 'rejected' ? 'rejected' : 'pending', createdAt: item.created_at, decidedAt: item.decided_at }))
    : localRequests
  const sorted = [...requests].sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || b.createdAt - a.createdAt)
  const act = async (request: PurchaseRequest, approve: boolean) => {
    const months = Number(monthsById[request.id] ?? request.months)
    if (resource.connected) {
      try {
        await api.ownerDecidePurchase(resource.apiKey, request.id, approve ? 'approve' : 'reject', months)
        notify(approve ? 'Purchase approved and plan assigned.' : 'Purchase request rejected.')
        await resource.reload()
      } catch (cause) { notify(errorMessage(cause), true) }
      return
    }
    try {
      decidePurchaseRequest(request.id, approve, months)
      notify(approve ? 'Purchase approved and plan assigned.' : 'Purchase request rejected.')
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  return <Card><CardHeader><div className="title-with-icon"><IconKey size={19} aria-hidden="true" /><h2>Purchase requests</h2><span className="count-pill">{requests.filter(item => item.status === 'pending').length} pending</span></div></CardHeader>
    {resource.error && <ErrorText message={resource.error} />}
    {sorted.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Purchase requests"><table className="data-table"><caption className="sr-only">Manual plan purchases awaiting confirmation</caption><thead><tr><th scope="col">Buyer</th><th scope="col">Plan</th><th scope="col">Period</th><th scope="col">Payment reference</th><th scope="col">Status</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
      {sorted.map(request => {
        const buyer = users.find(u => u.id === request.userId)
        return <tr key={request.id}>
          <td><strong>{buyer?.name ?? 'Unknown user'}</strong><span className="cell-subtext">{buyer?.email || request.discordId || buyer?.discordId || 'No contact given'}</span><span className="cell-subtext">Now: {buyer ? effectivePlan(buyer) : '—'}</span></td>
          <td data-label="Plan"><strong>{request.plan}</strong></td>
          <td data-label="Period"><Select className="table-select" label={`Period for ${buyer?.name ?? 'buyer'}`} value={monthsById[request.id] ?? String(request.months)} disabled={request.status !== 'pending'} onChange={value => setMonthsById(current => ({ ...current, [request.id]: value }))} options={PURCHASE_MONTHS.map(value => ({ value: String(value), label: `${value} mo` }))} /></td>
          <td data-label="Payment reference"><code className="owner-key-value">{request.paymentRef}</code><span className="cell-subtext">{formatDate(request.createdAt)}</span></td>
          <td data-label="Status"><Badge tone={request.status === 'approved' ? 'success' : request.status === 'rejected' ? 'danger' : 'warning'}>{request.status}</Badge></td>
          <td><div className="row-actions">{request.status === 'pending' && <><Button size="sm" variant="primary" onClick={() => act(request, true)}>Approve</Button><Button size="sm" onClick={() => setRejecting(request)}>Reject</Button></>}</div></td>
        </tr>
      })}
    </tbody></table></div> : <EmptyState icon={<IconKey size={24} aria-hidden="true" />} title="No purchase requests yet" description="Requests from Account → Plans appear here for one-click approval." />}
    {rejecting && <ConfirmDialog title="Reject this purchase request?" action="Reject request" description={`${rejecting.plan} for ${users.find(u => u.id === rejecting.userId)?.name ?? 'the buyer'} will not be assigned. The buyer can submit a new request afterwards.`} onClose={() => setRejecting(null)} onConfirm={() => { act(rejecting, false); setRejecting(null) }} />}
  </Card>
}

function AddMember({ onClose }: { onClose: () => void }) {
  const addMember = useStore(state => state.addMember)
  const refreshWorkspace = useStore(state => state.refreshWorkspace)
  const { apiKey, connected } = useOwnerApiKey()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [plan, setPlan] = useState<Plan>('Starter')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const notify = useNotify()
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (connected) {
        await api.ownerCreateUser(apiKey, name.trim(), email.trim(), password, 'member', plan)
        await refreshWorkspace()
      } else {
        addMember(name.trim(), plan)
      }
      notify('Member added.')
      onClose()
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  return <Modal title="Add member" description="Create another workspace member." onClose={onClose}><form onSubmit={submit}><div className="form-stack"><TextInput label="Member name" autoFocus required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Alex Morgan" />{connected && <><TextInput label="Email" type="email" required maxLength={200} value={email} onChange={event => setEmail(event.target.value)} placeholder="member@example.com" /><TextInput label="Temporary password" type="password" required minLength={8} maxLength={200} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} placeholder="At least 8 characters" /></>}<Field label="Plan"><Select value={plan} onChange={value => setPlan(value as Plan)} options={planOptions} label="Plan" /></Field><div className="plan-summary"><span>{formatLimit(PLANS[plan].projects)} projects</span><span>{formatLimit(PLANS[plan].scripts)} scripts / project</span><span>{PLANS[plan].obfuscations === 0 ? 'No obfuscator' : `${PLANS[plan].obfuscations} obfuscations`}</span></div></div><ErrorText message={error} /><div className="modal-actions"><ModalCancel /><Button type="submit" variant="primary" loading={busy}><IconPlus size={17} aria-hidden="true" />Add member</Button></div></form></Modal>
}

function BugReportsCard() {
  const localReports = useStore(state => state.bugReports)
  const users = useStore(state => state.users)
  const currentUserId = useStore(state => state.currentUserId)
  const sessionMode = useStore(state => state.sessionMode)
  const setBugReportStatus = useStore(state => state.setBugReportStatus)
  const deleteBugReport = useStore(state => state.deleteBugReport)
  const [remoteReports, setRemoteReports] = useState<BugReport[]>([])
  const [filter, setFilter] = useState<'open' | 'resolved' | 'all'>('open')
  const notify = useNotify()
  useEffect(() => {
    if (!isApiConfigured() || sessionMode !== 'api') return
    const me = users.find(u => u.id === currentUserId)
    if (!me?.apiKey) return
    let cancelled = false
    api.fetchBugReports(me.apiKey).then(({ reports }) => {
      if (cancelled) return
      setRemoteReports(reports.map(report => ({
        id: report.id, projectId: report.project_id, scriptId: report.script_id,
        scriptName: report.script_name ?? report.script_id, projectName: report.project_name ?? report.project_id,
        ownerId: report.owner_id, username: report.username, placeId: report.place_id, executor: report.executor,
        title: report.title, message: report.message, traceback: report.traceback, lineInfo: report.line_info,
        count: report.count, status: report.status === 'resolved' ? 'resolved' : 'open', createdAt: report.created_at, lastSeenAt: report.last_seen_at,
      })))
    }).catch(() => {})
    return () => { cancelled = true }
  }, [isApiConfigured(), sessionMode, currentUserId])
  const merged: BugReport[] = isApiConfigured() && sessionMode === 'api' ? [...remoteReports] : [...localReports]
  merged.sort((a, b) => b.lastSeenAt - a.lastSeenAt)
  const visible = filter === 'all' ? merged : merged.filter(item => item.status === filter)
  const me = users.find(u => u.id === currentUserId)
  const actStatus = (report: BugReport, status: BugReport['status']) => {
    try { setBugReportStatus(report.id, status) } catch {}
    if (isApiConfigured() && sessionMode === 'api' && me?.apiKey) {
      void api.setBugReportStatus(me.apiKey, report.id, status).then(() => setRemoteReports(current => current.map(item => item.id === report.id ? { ...item, status } : item))).catch(() => {})
    }
    notify(status === 'resolved' ? 'Bug report resolved.' : 'Bug report reopened.')
  }
  const actDelete = (report: BugReport) => {
    try { deleteBugReport(report.id) } catch {}
    if (isApiConfigured() && sessionMode === 'api' && me?.apiKey) {
      void api.deleteBugReport(me.apiKey, report.id).then(() => setRemoteReports(current => current.filter(item => item.id !== report.id))).catch(() => {})
    }
    notify('Bug report deleted.')
  }
  return <Card><CardHeader><div className="title-with-icon"><IconKey size={19} aria-hidden="true" /><h2>Bug reports</h2><span className="count-pill">{merged.filter(item => item.status === 'open').length} open</span></div>
    <Select label="Filter bug reports by status" value={filter} onChange={value => setFilter(value as 'open' | 'resolved' | 'all')} options={[{ value: 'open', label: 'Open' }, { value: 'resolved', label: 'Resolved' }, { value: 'all', label: 'All' }]} /></CardHeader>
    {visible.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Bug reports"><table className="data-table"><caption className="sr-only">Errors reported by LuaCentrix Core from user scripts</caption><thead><tr><th scope="col">Script</th><th scope="col">Reporter</th><th scope="col">Executor</th><th scope="col">Error</th><th scope="col">Reported</th><th scope="col">Status</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
      {visible.map(report => <tr key={report.id}>
        <td><strong>{report.scriptName}</strong><span className="cell-subtext">{report.projectName}</span></td>
        <td data-label="Reporter"><strong>{report.username}</strong><span className="cell-subtext">Place {report.placeId}</span></td>
        <td data-label="Executor">{report.executor}</td>
        <td data-label="Error"><strong>{report.title}</strong><span className="cell-subtext">{report.lineInfo || '—'}</span><span className="cell-subtext">{report.message.split('\n')[0]}</span>{report.traceback && <details><summary className="small">Traceback</summary><pre className="bug-traceback">{report.traceback}</pre></details>}</td>
        <td data-label="Reported"><span>{formatDate(report.lastSeenAt)}</span>{report.count > 1 && <span className="cell-subtext">×{report.count} reports</span>}</td>
        <td data-label="Status"><Badge tone={report.status === 'open' ? 'warning' : 'success'}>{report.status}</Badge></td>
        <td><div className="row-actions">{report.status === 'open' ? <Button size="sm" onClick={() => actStatus(report, 'resolved')}>Resolve</Button> : <Button size="sm" onClick={() => actStatus(report, 'open')}>Reopen</Button>}<Button size="sm" onClick={() => actDelete(report)}>Delete</Button></div></td>
      </tr>)}
    </tbody></table></div> : <EmptyState icon={<IconKey size={24} aria-hidden="true" />} title="No bug reports" description="Errors caught by LuaCentrix Core (lib.call / lib.run) in your scripts appear here with the username, place, line, and executor." />}
  </Card>
}

type OwnerStoreRow = { id: string; name: string; slug: string; status: string; owner_id: string; owner_name?: string | null; owner_email?: string | null; order_count?: number; products?: Array<{ id: string; title: string; active: number }> }
type ModerationLogRow = { id: string; actor_name?: string | null; action: string; target_type?: string; target_id?: string; reason?: string; created_at: number }

function ModerationCard() {
  const localStores = useStore(state => state.stores)
  const localProducts = useStore(state => state.storeProducts)
  const localOrders = useStore(state => state.storeOrders)
  const localLog = useStore(state => state.moderationLog)
  const users = useStore(state => state.users)
  const setStoreStatus = useStore(state => state.setStoreStatus)
  const moderateRemoveProduct = useStore(state => state.moderateRemoveProduct)
  const storesResource = useOwnerResource(key => api.ownerStores(key))
  const logResource = useOwnerResource(key => api.ownerModerationLog(key))
  const { run } = useOwnerAction()
  const notify = useNotify()
  const [removing, setRemoving] = useState<{ id: string; title: string } | null>(null)
  const connected = storesResource.connected
  const rows: OwnerStoreRow[] = connected
    ? (storesResource.data?.stores ?? []) as OwnerStoreRow[]
    : localStores.map(store => ({ id: store.id, name: store.name, slug: store.slug, status: store.status, owner_id: store.ownerId, owner_name: users.find(u => u.id === store.ownerId)?.name, owner_email: users.find(u => u.id === store.ownerId)?.email, order_count: localOrders.filter(item => item.storeId === store.id).length, products: localProducts.filter(item => item.storeId === store.id).map(item => ({ id: item.id, title: item.title, active: item.active ? 1 : 0 })) }))
  const log: ModerationLogRow[] = connected
    ? (logResource.data?.log ?? []) as ModerationLogRow[]
    : localLog.slice(0, 10).map(entry => ({ id: entry.id, action: entry.action, target_type: entry.targetType, target_id: entry.targetId, reason: entry.reason, created_at: entry.createdAt, actor_name: users.find(u => u.id === entry.actorId)?.name }))
  const setStatus = async (store: OwnerStoreRow, status: 'active' | 'suspended') => {
    const message = status === 'suspended' ? 'Store suspended.' : 'Store reactivated.'
    if (connected) {
      if (await run(key => api.ownerSetStoreStatus(key, store.id, status, status === 'suspended' ? 'Suspended by LuaCentrix owner' : 'Reactivated by LuaCentrix owner'), message, `${status === 'suspended' ? 'Suspend' : 'Reactivate'} store ${store.name}`)) {
        await storesResource.reload()
        await logResource.reload()
      }
      return
    }
    try { setStoreStatus(store.id, status, status === 'suspended' ? 'Suspended by LuaCentrix owner' : 'Reactivated by LuaCentrix owner'); notify(message) } catch (cause) { notify(errorMessage(cause), true) }
  }
  const removeProduct = async () => {
    if (!removing) return
    const target = removing
    setRemoving(null)
    if (connected) {
      if (await run(key => api.ownerRemoveProduct(key, target.id, 'Removed by moderation'), 'Product removed.')) {
        await storesResource.reload()
        await logResource.reload()
      }
      return
    }
    try { moderateRemoveProduct(target.id, 'Removed by moderation'); notify('Product removed.') } catch (cause) { notify(errorMessage(cause), true) }
  }
  return <Card><CardHeader><div className="title-with-icon"><IconCrown size={19} aria-hidden="true" /><h2>All stores — moderation</h2><span className="count-pill">{rows.length}</span></div></CardHeader>
    <p className="muted small">LuaCentrix-owner controls: suspend a store or remove products that violate the law or platform terms. Every action is recorded in the audit log below.</p>
    {(storesResource.error || logResource.error) && <ErrorText message={storesResource.error || logResource.error} />}
    {rows.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="All stores"><table className="data-table"><thead><tr><th scope="col">Store</th><th scope="col">Owner</th><th scope="col">Products</th><th scope="col">Orders</th><th scope="col">Status</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
      {rows.map(store => {
        const products = (store.products ?? []).filter(item => item.active)
        return <tr key={store.id}>
          <td><strong>{store.name}</strong><span className="cell-subtext">/store/{store.slug}</span>
            {products.map(product => <span className="cell-subtext" key={product.id}>{product.title} <button type="button" className="subtle-link" onClick={() => setRemoving({ id: product.id, title: product.title })}>Remove</button></span>)}
          </td>
          <td data-label="Owner"><span>{store.owner_name ?? 'Unknown'}</span><span className="cell-subtext">{store.owner_email || '—'}</span></td>
          <td data-label="Products">{products.length}</td>
          <td data-label="Orders">{store.order_count ?? 0}</td>
          <td data-label="Status"><Badge tone={store.status === 'active' ? 'success' : 'danger'}>{store.status}</Badge></td>
          <td><div className="row-actions">{store.status === 'active'
            ? <Button size="sm" onClick={() => void setStatus(store, 'suspended')}>Suspend</Button>
            : <Button size="sm" variant="primary" onClick={() => void setStatus(store, 'active')}>Reactivate</Button>}
          </div></td>
        </tr>
      })}
    </tbody></table></div> : <EmptyState icon={<IconCrown size={24} aria-hidden="true" />} title="No stores yet" description="Stores created by Intermediate and Advance creators appear here for moderation." />}
    {log.length > 0 && <><h3>Moderation log</h3><ol className="activity-list">{log.slice(0, 10).map(entry => <li key={entry.id}><span className="activity-node" /><div><p>{entry.action} — {entry.target_type}: {entry.target_id}{entry.reason ? ` (${entry.reason})` : ''}</p><time dateTime={new Date(entry.created_at).toISOString()}>{formatDate(entry.created_at)} · by {entry.actor_name ?? 'Owner'}</time></div></li>)}</ol></>}
    {removing && <ConfirmDialog title={`Remove “${removing.title}”?`} action="Remove product" description="The product is hidden from the storefront immediately. Illegal or policy-violating content can be removed without notice." onClose={() => setRemoving(null)} onConfirm={() => void removeProduct()} />}
  </Card>
}

function SharingAlertsCard() {
  const resource = useOwnerResource(key => api.ownerSharingFlags(key))
  const notify = useNotify()
  const flags = resource.data?.flags ?? []
  const act = async (keyId: string, action: 'ban' | 'reset' | 'clear') => {
    if (!resource.connected) return
    try {
      await api.ownerSharingAction(resource.apiKey, keyId, action)
      notify(action === 'ban' ? 'Key banned.' : action === 'reset' ? 'HWID reset and flag cleared.' : 'Flag cleared.')
      await resource.reload()
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  return <Card><CardHeader><div className="title-with-icon"><IconKey size={19} aria-hidden="true" /><h2>Sharing alerts</h2><span className="count-pill">{flags.length}</span></div><Button size="sm" onClick={() => void resource.reload()}>Refresh</Button></CardHeader>
    <p className="muted small">Keys flagged when one key is used from several devices or too many sessions at once. Review the signals, then ban, reset the HWID, or clear the flag.</p>
    {resource.error && <ErrorText message={resource.error} />}
    {flags.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Sharing alerts"><table className="data-table"><thead><tr><th scope="col">Key</th><th scope="col">Project</th><th scope="col">Signals</th><th scope="col">Store order</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
      {flags.map(flag => <tr key={flag.id}>
        <td><code className="owner-key-value">{flag.masked}</code><span className="cell-subtext">{flag.status}{flag.hwidMasked ? ` · ${flag.hwidMasked}` : ' · unbound'}</span></td>
        <td data-label="Project">{flag.projectName}</td>
        <td data-label="Signals"><strong>{flag.sharingScore}</strong><span className="cell-subtext">{flag.flagReason}</span></td>
        <td data-label="Store order">{flag.originOrderId ? <code className="owner-key-value">{flag.originOrderId.slice(0, 10)}…</code> : '—'}</td>
        <td><div className="row-actions"><Button size="sm" onClick={() => void act(flag.id, 'ban')}>Ban</Button><Button size="sm" onClick={() => void act(flag.id, 'reset')}>Reset HWID</Button><Button size="sm" onClick={() => void act(flag.id, 'clear')}>Clear</Button></div></td>
      </tr>)}
    </tbody></table></div> : <EmptyState icon={<IconKey size={24} aria-hidden="true" />} title="No sharing alerts" description="Keys used from multiple devices or over the session limit appear here for review." />}
  </Card>
}

function PasswordReset({ target, onClose }: { target: User; onClose: () => void }) {
  const resetUserPassword = useStore(state => state.resetUserPassword)
  const { apiKey, connected } = useOwnerApiKey()
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const notify = useNotify()
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    try {
      if (connected) await api.ownerResetPassword(apiKey, target.id, password)
      else await resetUserPassword(target.id, password)
      notify(`Password reset for ${target.name}.`)
      onClose()
    } catch (cause) { setError(errorMessage(cause)) }
  }
  return <Modal title={`Reset password — ${target.name}`} description="Set a new password for this account. The old password stops working immediately." onClose={onClose}><form onSubmit={submit}><div className="form-stack"><TextInput label="New password" type="password" required minLength={8} maxLength={200} autoFocus value={password} onChange={event => setPassword(event.target.value)} /><ErrorText message={error} /></div><div className="modal-actions"><ModalCancel /><Button type="submit" variant="primary">Reset password</Button></div></form></Modal>
}

const DURATION_PRESETS = [
  { value: '24', label: '24 hours' },
  { value: '168', label: '7 days' },
  { value: '720', label: '30 days' },
  { value: '2160', label: '90 days' },
  { value: '8760', label: '1 year' },
  { value: '0', label: 'Never expires' },
  { value: 'custom', label: 'Custom hours…' },
]

function useOwnerApiKey() {
  const users = useStore(state => state.users)
  const currentUserId = useStore(state => state.currentUserId)
  const sessionMode = useStore(state => state.sessionMode)
  const me = users.find(item => item.id === currentUserId)
  return { apiKey: me?.apiKey ?? '', connected: isApiConfigured() && sessionMode === 'api' && !!me?.apiKey }
}

function useOwnerResource<T>(loader: (key: string) => Promise<T>) {
  const { apiKey, connected } = useOwnerApiKey()
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const load = async () => {
    if (!connected) return
    setLoading(true)
    setError('')
    try { setData(await loader(apiKey)) } catch (cause) { setError(errorMessage(cause)) } finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [connected, apiKey])
  return { data, loading, error, reload: load, connected, apiKey }
}

function useOwnerAction() {
  const { apiKey, connected } = useOwnerApiKey()
  const notify = useNotify()
  const run = async (task: (key: string) => Promise<unknown>, message: string, queueLabel?: string) => {
    if (!connected) { notify('Server connection required.', true); return false }
    try { await task(apiKey); notify(message); return true }
    catch (cause) {
      if (queueLabel && cause instanceof ApiError && cause.kind === 'network') {
        ownerQueue.enqueue(queueLabel, async () => { await task(apiKey); await useStore.getState().refreshWorkspace() })
        notify(`${queueLabel} queued. It will retry when the server is reachable.`)
        return true
      }
      notify(errorMessage(cause), true)
      return false
    }
  }
  return { run, connected }
}

function OwnerQueueBanner() {
  const items = useSyncExternalStore(ownerQueue.subscribe, ownerQueue.getSnapshot)
  useEffect(() => {
    const retry = () => ownerQueue.flush()
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [])
  useEffect(() => {
    if (!items.length) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [items.length])
  if (!items.length) return null
  return <Card className="owner-queue" role="status">
    <CardHeader><div className="title-with-icon"><IconRefresh size={19} aria-hidden="true" /><h2>Pending owner actions</h2><span className="count-pill">{items.length}</span></div></CardHeader>
    <div className="owner-queue-list">
      {items.map(item => <div key={item.id} className={`owner-queue-item is-${item.status}`}>
        <div><strong>{item.label}</strong><span className="cell-subtext">{item.status === 'failed' ? item.error || 'Failed' : item.status === 'running' ? 'Sending…' : `Waiting to retry${item.attempts ? ` · attempt ${item.attempts}` : ''}`}</span></div>
        <div className="row-actions">{item.status === 'failed' && <Button size="sm" onClick={() => ownerQueue.retry(item.id)}>Retry</Button>}<Button size="sm" onClick={() => ownerQueue.dismiss(item.id)}>Dismiss</Button></div>
      </div>)}
    </div>
    <p className="field-hint">The queue lives in this tab only and clears on refresh.</p>
  </Card>
}

function ApiKeysCard() {
  const users = useStore(state => state.users)
  const { apiKey, connected } = useOwnerApiKey()
  const notify = useNotify()
  const [keys, setKeys] = useState<RemoteApiKey[]>([])
  const [userId, setUserId] = useState('')
  const [serviceName, setServiceName] = useState('')
  const [plan, setPlan] = useState<Plan>('Starter')
  const [preset, setPreset] = useState('720')
  const [customHours, setCustomHours] = useState('72')
  const [label, setLabel] = useState('')
  const [scope, setScope] = useState<'workspace' | 'owner'>('workspace')
  const [busy, setBusy] = useState(false)
  const [revealed, setRevealed] = useState<{ key: string; expiresAt: number | null } | null>(null)
  const [revoking, setRevoking] = useState<RemoteApiKey | null>(null)
  const load = async () => { if (!connected) return; try { setKeys((await api.ownerApiKeys(apiKey)).keys ?? []) } catch {} }
  useEffect(() => { void load() }, [connected, apiKey])
  const generate = async () => {
    setBusy(true)
    try {
      const hours = preset === 'custom' ? Number(customHours) : Number(preset)
      const isService = userId === ''
      if (isService && !serviceName.trim()) throw new Error('Name the service account first.')
      if (preset === 'custom' && (!Number.isFinite(hours) || hours <= 0 || hours > 87600)) throw new Error('Custom duration must be between 0.01 and 87,600 hours.')
      const result = await api.ownerGenerateKey(apiKey, userId, plan, hours, label.trim(), { scopes: [scope], createServiceAccount: isService, name: serviceName.trim() || undefined })
      setRevealed({ key: result.key, expiresAt: result.expiresAt ?? null })
      notify('API key generated. Copy it now — it is shown only once.')
      await load()
    } catch (cause) { notify(errorMessage(cause), true) } finally { setBusy(false) }
  }
  const act = async (run: () => Promise<unknown>, message: string) => { try { await run(); notify(message); await load() } catch (cause) { notify(errorMessage(cause), true) } }
  const statusOf = (item: RemoteApiKey) => item.revoked_at ? 'Revoked' : item.expires_at && item.expires_at <= Date.now() ? 'Expired' : 'Active'
  return <Card><CardHeader><div className="title-with-icon"><IconKey size={19} aria-hidden="true" /><h2>API keys</h2><span className="count-pill">{keys.filter(item => !item.revoked_at).length} active</span></div></CardHeader>
    <p className="muted small">Keys authenticate as the chosen account without Discord sign-in. They are stored hashed on the server, expire when their duration ends, and can be revoked here any time. The plain key is shown only once at creation.</p>
    {!connected ? <EmptyState icon={<IconKey size={24} aria-hidden="true" />} title="Server connection required" description="API key generation and management need the server API. Connect with your owner key, then return here." /> : <>
      <div className="form-stack">
        <div className="form-two-columns">
          <Field label="Account"><Select value={userId} onChange={setUserId} options={[{ value: '', label: 'New service account (no Discord)' }, ...users.map(item => ({ value: item.id, label: `${item.name} · ${item.plan}` }))]} label="Key account" /></Field>
          <Field label="Plan for this key"><Select value={plan} onChange={value => setPlan(value as Plan)} options={planOptions} label="Key plan" /></Field>
        </div>
        {userId === '' && <TextInput label="Service account name" required maxLength={80} value={serviceName} onChange={event => setServiceName(event.target.value)} placeholder="e.g. Field device sync" />}
        <div className="form-two-columns">
          <Field label="Duration"><Select value={preset} onChange={setPreset} options={DURATION_PRESETS} label="Key duration" /></Field>
          <Field label="Scope"><Select value={scope} onChange={value => setScope(value as 'workspace' | 'owner')} options={[{ value: 'workspace', label: 'Workspace only' }, { value: 'owner', label: 'Workspace + owner actions' }]} label="Key scope" /></Field>
        </div>
        {preset === 'custom' && <TextInput label="Duration (hours)" type="number" min="0.01" max="87600" step="0.01" value={customHours} onChange={event => setCustomHours(event.target.value)} />}
        <TextInput label="Label (optional)" maxLength={120} value={label} onChange={event => setLabel(event.target.value)} placeholder="e.g. Customer tablet — expires after trial" />
        <div className="modal-actions"><Button type="button" variant="primary" loading={busy} onClick={() => void generate()}><IconPlus size={16} aria-hidden="true" />Generate API key</Button></div>
      </div>
      {revealed && <div className="info-callout" role="alert"><IconKey size={18} aria-hidden="true" /><span><strong>Copy this key now — it will not be shown again.</strong><br /><code className="owner-key-value">{revealed.key}</code><br />{revealed.expiresAt ? `Expires ${formatDate(revealed.expiresAt)}.` : 'Never expires.'} <Button size="sm" type="button" onClick={async () => { try { await navigator.clipboard.writeText(revealed.key); notify('API key copied.') } catch { notify('Copy failed — select the key and copy manually.', true) } }}>Copy key</Button> <Button size="sm" type="button" onClick={() => setRevealed(null)}>Done</Button></span></div>}
      {keys.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="All API keys"><table className="data-table"><caption className="sr-only">API keys issued by the owner</caption><thead><tr><th scope="col">Key</th><th scope="col">Account</th><th scope="col">Plan / scope</th><th scope="col">Expires</th><th scope="col">Last used</th><th scope="col">Status</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
        {keys.map(item => <tr key={item.id}><td><code className="owner-key-value">{item.key_prefix || '••••'}…</code><span className="cell-subtext">{item.label || 'No label'}</span></td><td data-label="Account"><strong>{item.user_name ?? 'Unknown'}</strong><span className="cell-subtext">{item.user_email || item.user_id}</span></td><td data-label="Plan / scope">{item.plan ?? '—'} · {item.scopes || 'workspace'}</td><td data-label="Expires">{item.expires_at ? formatDate(item.expires_at) : 'Never'}</td><td data-label="Last used">{item.last_used_at ? `${formatDate(item.last_used_at)} · ${item.use_count ?? 0} uses` : 'Never'}</td><td data-label="Status"><Badge tone={statusOf(item) === 'Active' ? 'success' : statusOf(item) === 'Revoked' ? 'danger' : 'warning'}>{statusOf(item)}</Badge></td><td><div className="row-actions">{!item.revoked_at && <><Button size="sm" onClick={() => void act(() => api.ownerExtendApiKey(apiKey, item.id, 720), 'API key extended by 30 days.')}>+30 days</Button><Button size="sm" onClick={() => setRevoking(item)}>Revoke</Button></>}</div></td></tr>)}
      </tbody></table></div> : <EmptyState icon={<IconKey size={24} aria-hidden="true" />} title="No API keys yet" description="Generate the first expiring, revocable key above." />}
    </>}
    {revoking && <ConfirmDialog title="Revoke this API key?" action="Revoke key" description={`The key starting ${revoking.key_prefix || '••••'} for ${revoking.user_name ?? 'this account'} stops working immediately on every device. This cannot be undone — generate a new key instead.`} onClose={() => setRevoking(null)} onConfirm={() => { const target = revoking; setRevoking(null); void act(() => api.ownerRevokeApiKey(apiKey, target.id), 'API key revoked.') }} />}
  </Card>
}

const PERMISSION_OPTIONS = [
  ['users.view', 'View accounts'], ['users.create', 'Create accounts'], ['users.edit', 'Edit accounts & passwords'], ['users.delete', 'Delete accounts'],
  ['plans.assign', 'Assign plans'], ['keys.generate', 'Generate API keys'], ['keys.revoke', 'Revoke API keys'], ['keys.extend', 'Extend keys'],
  ['projects.view_all', 'View all projects'], ['projects.delete_any', "Delete anyone's projects"], ['stores.moderate', 'Moderate stores'], ['purchases.decide', 'Decide purchases'],
  ['updates.publish', 'Publish updates'], ['messages.view', 'Owner inbox'], ['audit.view', 'View audit log'], ['settings.manage', 'Manage admin grants'],
  ['tickets.view_all', 'View all support tickets'], ['tickets.reply', 'Reply to support tickets'], ['sessions.manage', 'Revoke user sessions'], ['security.ban', 'Manage bans'],
  ['discord.manage', 'Force-unlink Discord'], ['flags.manage', 'Feature flags & maintenance'], ['plans.catalog', 'Edit plan prices'], ['audit.export', 'Export audit log'], ['danger.reset', 'Danger-zone resets'],
] as const

function AdminGrantsCard() {
  const users = useStore(state => state.users)
  const { apiKey, connected } = useOwnerApiKey()
  const notify = useNotify()
  const [grants, setGrants] = useState<Array<{ user_id: string; permissions: string; expires_at?: number | null; user_name?: string }>>([])
  const [userId, setUserId] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [months, setMonths] = useState('0')
  const [busy, setBusy] = useState(false)
  const load = async () => { if (!connected) return; try { setGrants((await api.ownerAdminGrants(apiKey)).grants ?? []) } catch {} }
  useEffect(() => { void load() }, [connected, apiKey])
  const save = async () => {
    setBusy(true)
    try {
      const expiresAt = Number(months) > 0 ? (() => { const date = new Date(); date.setMonth(date.getMonth() + Number(months)); return date.getTime() })() : null
      await api.ownerSetAdminGrant(apiKey, userId, selected, expiresAt)
      notify('Admin permissions saved. They apply immediately.')
      await load()
    } catch (cause) { notify(errorMessage(cause), true) } finally { setBusy(false) }
  }
  return <Card><CardHeader><div className="title-with-icon"><IconUsers size={19} aria-hidden="true" /><h2>Admin permissions</h2><span className="count-pill">{grants.length} granted</span></div></CardHeader>
    <p className="muted small">Give a member only the powers they need instead of full owner access. Owner accounts always keep full access; grants can expire and are recorded in the audit log.</p>
    {!connected ? <EmptyState icon={<IconUsers size={24} aria-hidden="true" />} title="Server connection required" description="Admin grants are enforced by the server. Connect with the owner key first." /> : <>
      <div className="form-stack">
        <div className="form-two-columns">
          <Field label="Member"><Select value={userId} onChange={setUserId} options={[{ value: '', label: 'Choose a member…' }, ...users.filter(item => item.role !== 'owner').map(item => ({ value: item.id, label: `${item.name} · ${item.plan}` }))]} label="Grant member" /></Field>
          <Field label="Grant duration"><Select value={months} onChange={setMonths} options={[{ value: '0', label: 'No expiry' }, { value: '1', label: '1 month' }, { value: '3', label: '3 months' }, { value: '6', label: '6 months' }, { value: '12', label: '12 months' }]} label="Grant duration" /></Field>
        </div>
        <div className="field"><span className="field-label">Permissions</span><div className="permission-grid">{PERMISSION_OPTIONS.map(([value, label]) => <Checkbox key={value} checked={selected.includes(value)} onChange={() => setSelected(current => current.includes(value) ? current.filter(item => item !== value) : [...current, value])} label={label} />)}</div></div>
        <div className="modal-actions"><Button type="button" variant="primary" loading={busy} disabled={!userId} onClick={() => void save()}>Save permissions</Button></div>
      </div>
      {grants.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Admin grants"><table className="data-table"><thead><tr><th scope="col">Member</th><th scope="col">Permissions</th><th scope="col">Expires</th></tr></thead><tbody>
        {grants.map(item => <tr key={item.user_id}><td><strong>{item.user_name ?? item.user_id}</strong></td><td data-label="Permissions">{(() => { try { const parsed: unknown = JSON.parse(item.permissions); return Array.isArray(parsed) ? parsed.join(', ') : '—' } catch { return '—' } })()}</td><td data-label="Expires">{item.expires_at ? formatDate(item.expires_at) : 'Never'}</td></tr>)}
      </tbody></table></div>}
    </>}
  </Card>
}

function AuditCard() {
  const { apiKey, connected } = useOwnerApiKey()
  const [log, setLog] = useState<Array<{ id: string; actor_id?: string; actor_name?: string; action: string; target_type?: string; target_id?: string; detail?: string; created_at: number }>>([])
  useEffect(() => { if (!connected) return; let cancelled = false; api.ownerAuditLog(apiKey).then(data => { if (!cancelled) setLog(data.log ?? []) }).catch(() => {}); return () => { cancelled = true } }, [connected, apiKey])
  return <Card><CardHeader><div className="title-with-icon"><IconRefresh size={19} aria-hidden="true" /><h2>Audit log</h2><span className="count-pill">{log.length}</span></div></CardHeader>
    {!connected ? <p className="muted small">Connect the server to view the owner audit trail.</p> : log.length ? <ol className="activity-list">{log.map(entry => <li key={entry.id}><span className="activity-node" /><div><p><strong>{entry.action}</strong> — {entry.target_type}: {entry.target_id}{entry.detail ? ` (${entry.detail})` : ''}</p><time dateTime={new Date(entry.created_at).toISOString()}>{formatDate(entry.created_at)} · by {entry.actor_name ?? entry.actor_id}</time></div></li>)}</ol> : <EmptyState icon={<IconRefresh size={24} aria-hidden="true" />} title="No audit entries yet" description="Owner actions such as plan changes, key generation, and suspensions are recorded here." />}
  </Card>
}

function SystemPanel() {
  const { apiKey, connected } = useOwnerApiKey()
  const users = useStore(state => state.users)
  const notify = useNotify()
  const [flags, setFlags] = useState<Array<{ key: string; enabled: number }>>([])
  const [maintenance, setMaintenance] = useState(false)
  const [maintenanceMessage, setMaintenanceMessage] = useState('')
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [priceDefaults, setPriceDefaults] = useState<Record<string, number>>({ Starter: 9, Intermediate: 19, Advance: 39 })
  const [bans, setBans] = useState<Array<{ id: string; kind: string; value: string; reason: string }>>([])
  const [banKind, setBanKind] = useState('ip')
  const [banValue, setBanValue] = useState('')
  const [banReason, setBanReason] = useState('')
  const [revokeUserId, setRevokeUserId] = useState('')
  const load = async () => {
    if (!connected) return
    try {
      const [flagResult, banResult, priceResult] = await Promise.all([api.ownerFlags(apiKey), api.ownerBans(apiKey), api.ownerPlanPrices(apiKey)])
      setFlags(flagResult.flags)
      setMaintenance(flagResult.flags.some(flag => flag.key === 'maintenance' && flag.enabled === 1))
      setBans(banResult.bans)
      const next: Record<string, string> = {}
      for (const plan of Object.keys(priceDefaults)) next[plan] = String(priceResult.prices[plan] ?? priceDefaults[plan as keyof typeof priceDefaults])
      setPrices(next)
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  useEffect(() => { void load() }, [connected, apiKey])
  if (!connected) return <Card><CardHeader><div className="title-with-icon"><IconRefresh size={19} aria-hidden="true" /><h2>System</h2></div></CardHeader><EmptyState icon={<IconRefresh size={24} aria-hidden="true" />} title="Server connection required" description="Connect with the owner key to manage flags, prices, and bans." /></Card>
  const queueOnNetwork = (cause: unknown, label: string, task: () => Promise<unknown>) => {
    if (!(cause instanceof ApiError) || cause.kind !== 'network') return false
    ownerQueue.enqueue(label, async () => { await task(); await load() })
    notify(`${label} queued. It will retry when the server is reachable.`)
    return true
  }
  const toggleMaintenance = async () => {
    const next = !maintenance
    try {
      await api.ownerMaintenance(apiKey, next, maintenanceMessage.trim())
      notify(next ? 'Maintenance mode on — users will see the banner.' : 'Maintenance mode off.')
      await load()
    } catch (cause) { if (!queueOnNetwork(cause, next ? 'Turn maintenance on' : 'Turn maintenance off', () => api.ownerMaintenance(apiKey, next, maintenanceMessage.trim()))) notify(errorMessage(cause), true) }
  }
  const savePrice = async (plan: string) => {
    const monthly = Number(prices[plan])
    try {
      await api.ownerSetPlanPrice(apiKey, plan, monthly)
      notify(`${plan} price saved.`)
    } catch (cause) { if (!queueOnNetwork(cause, `Save ${plan} price`, () => api.ownerSetPlanPrice(apiKey, plan, monthly))) notify(errorMessage(cause), true) }
  }
  const addBan = async () => {
    try {
      await api.ownerAddBan(apiKey, { kind: banKind, value: banValue.trim(), reason: banReason.trim() })
      setBanValue('')
      notify('Ban added. Key checks from banned IPs and HWIDs will be denied.')
      await load()
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  const exportAudit = async () => {
    try {
      const result = await api.ownerAuditLog(apiKey)
      const blob = new Blob([JSON.stringify(result.log ?? [], null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'audit-log.json'
      link.click()
      URL.revokeObjectURL(url)
      notify('Audit log exported.')
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  return <div className="form-stack">
    <Card><CardHeader><div className="title-with-icon"><IconRefresh size={19} aria-hidden="true" /><h2>Maintenance mode</h2><Badge tone={maintenance ? 'danger' : 'success'}>{maintenance ? 'On' : 'Off'}</Badge></div></CardHeader>
      <div className="form-stack">
        <TextInput label="Banner message" maxLength={300} value={maintenanceMessage} onChange={event => setMaintenanceMessage(event.target.value)} placeholder="Scheduled maintenance in progress…" />
        <div className="modal-actions"><Button type="button" variant={maintenance ? 'danger' : 'primary'} onClick={() => void toggleMaintenance()}>{maintenance ? 'Turn maintenance off' : 'Turn maintenance on'}</Button></div>
        <span className="field-hint">Feature flags: {flags.filter(flag => flag.key !== 'maintenance').map(flag => `${flag.key}=${flag.enabled ? 'on' : 'off'}`).join(' · ') || 'none set'}</span>
      </div>
    </Card>
    <Card><CardHeader><div className="title-with-icon"><IconKey size={19} aria-hidden="true" /><h2>Plan prices</h2></div></CardHeader>
      <div className="form-stack">
        {(Object.keys(priceDefaults) as Array<keyof typeof priceDefaults>).map(plan => <div className="field-row" key={plan}>
          <TextInput label={`${plan} monthly ($)`} inputMode="decimal" value={prices[plan] ?? ''} onChange={event => setPrices(current => ({ ...current, [plan]: event.target.value }))} />
          <Button type="button" size="sm" onClick={() => void savePrice(plan)}>Save {plan}</Button>
        </div>)}
        <span className="field-hint">Prices shown to buyers update immediately. Plan limits stay as coded: Free 1/2 · Starter 2/10 · Intermediate 3/20 · Advance 5/30 (projects/scripts).</span>
      </div>
    </Card>
    <Card><CardHeader><div className="title-with-icon"><IconUsers size={19} aria-hidden="true" /><h2>Bans &amp; sessions</h2><span className="count-pill">{bans.length} banned</span></div></CardHeader>
      <div className="form-stack">
        <div className="form-two-columns">
          <Field label="Ban type"><Select value={banKind} onChange={setBanKind} options={[{ value: 'ip', label: 'IP address' }, { value: 'hwid', label: 'HWID' }, { value: 'discord', label: 'Discord ID' }]} label="Ban type" /></Field>
          <TextInput label="Value" maxLength={200} value={banValue} onChange={event => setBanValue(event.target.value)} placeholder="203.0.113.9 or HWID-…" />
        </div>
        <TextInput label="Reason" maxLength={500} value={banReason} onChange={event => setBanReason(event.target.value)} />
        <div className="form-actions"><Button type="button" variant="primary" disabled={!banValue.trim()} onClick={() => void addBan()}>Add ban</Button></div>
        <div className="owner-subsection">
          <Field label="Revoke all web sessions for"><Select value={revokeUserId} onChange={setRevokeUserId} options={[{ value: '', label: 'Choose a member…' }, ...users.filter(item => item.role !== 'owner').map(item => ({ value: item.id, label: `${item.name} · ${item.plan}` }))]} label="Revoke sessions for member" /></Field>
          <div className="form-actions">
            {revokeUserId && <Button type="button" onClick={async () => { const target = revokeUserId; const task = () => api.ownerRevokeSessions(apiKey, target); try { const result = await task(); notify(`${result.revoked} session(s) revoked.`) } catch (cause) { if (!queueOnNetwork(cause, 'Revoke web sessions', task)) notify(errorMessage(cause), true) } }}>Revoke sessions</Button>}
            <Button type="button" onClick={() => void exportAudit()}>Export audit log</Button>
          </div>
        </div>
        {bans.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Bans"><table className="data-table"><thead><tr><th scope="col">Type</th><th scope="col">Value</th><th scope="col">Reason</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
          {bans.map(ban => <tr key={ban.id}><td data-label="Type"><Badge tone="danger">{ban.kind}</Badge></td><td><code className="owner-key-value">{ban.value}</code></td><td data-label="Reason">{ban.reason || '—'}</td><td><div className="row-actions"><Button size="sm" onClick={async () => { try { await api.ownerRemoveBan(apiKey, ban.id); notify('Ban removed.'); await load() } catch (cause) { notify(errorMessage(cause), true) } }}>Remove</Button></div></td></tr>)}
        </tbody></table></div>}
      </div>
    </Card>
  </div>
}

function PlanExpiryModal({ member, onClose }: { member: User; onClose: () => void }) {
  const assignPlan = useStore(state => state.assignPlan)
  const refreshWorkspace = useStore(state => state.refreshWorkspace)
  const { apiKey, connected } = useOwnerApiKey()
  const [plan, setPlan] = useState<Plan>(member.plan)
  const [months, setMonths] = useState('1')
  const [busy, setBusy] = useState(false)
  const notify = useNotify()
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      const period = Number(months)
      if (connected) {
        await api.ownerAssignPlan(apiKey, member.id, plan, period > 0 ? { months: period } : {})
        await refreshWorkspace()
      } else {
        assignPlan(member.id, plan, period > 0 ? period : undefined)
      }
      notify(period > 0 ? `${plan} assigned for ${period} month${period === 1 ? '' : 's'}.` : `${plan} assigned with no expiry.`)
      onClose()
    } catch (cause) { notify(errorMessage(cause), true) } finally { setBusy(false) }
  }
  return <Modal title={`Plan & expiry — ${member.name}`} description="Assign a plan and how long it lasts. Extending the same plan adds time on top." onClose={onClose}><form onSubmit={submit}><div className="form-stack">
    <Field label="Plan"><Select value={plan} onChange={value => setPlan(value as Plan)} options={planOptions} label="Plan" /></Field>
    <Field label="Duration"><Select value={months} onChange={setMonths} options={[{ value: '0', label: 'No expiry (lifetime)' }, { value: '1', label: '1 month' }, { value: '3', label: '3 months' }, { value: '6', label: '6 months' }, { value: '12', label: '12 months' }]} label="Plan duration" /></Field>
    {member.planExpiresAt !== null && !isOwnerUser(member) && <p className="field-hint">Currently {member.plan} until {formatDate(member.planExpiresAt)}.</p>}
  </div><div className="modal-actions"><ModalCancel /><Button type="submit" variant="primary" loading={busy}>Assign plan</Button></div></form></Modal>
}

function PromoCodesCard() {
  const { user } = useWorkspace()
  const sessionMode = useStore(state => state.sessionMode)
  const notify = useNotify()
  const [promos, setPromos] = useState<Array<{ id: string; code: string; plan: string; duration_days: number; max_uses: number; used_count: number; active: number; expires_at: number | null; created_at: number }>>([])
  const [code, setCode] = useState('')
  const [plan, setPlan] = useState<Plan>('Starter')
  const [durationDays, setDurationDays] = useState('30')
  const [maxUses, setMaxUses] = useState('10')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState<{ id: string; code: string } | null>(null)
  const connected = isApiConfigured() && sessionMode === 'api' && Boolean(user?.apiKey)
  const load = async () => {
    if (!connected || !user?.apiKey) return
    try { setPromos((await api.ownerPromos(user.apiKey)).promos) } catch (cause) { notify(errorMessage(cause), true) }
  }
  useEffect(() => { void load() }, [connected, user?.apiKey])
  const create = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    if (!connected || !user?.apiKey) { setError('Connect to the live API workspace first.'); return }
    setBusy(true)
    try {
      await api.ownerCreatePromo(user.apiKey, {
        code: code.trim().toUpperCase(),
        plan,
        durationDays: Number(durationDays) || 0,
        maxUses: Math.max(1, Number(maxUses) || 1),
      })
      setCode('')
      notify('Promo code created.')
      await load()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }
  return <Card><CardHeader><div className="title-with-icon"><IconGift size={19} aria-hidden="true" /><h2>Promo codes &amp; giveaways</h2><span className="count-pill">{promos.length}</span></div></CardHeader>
    <form onSubmit={create}><div className="form-stack">
      <div className="form-two-columns">
        <TextInput label="Promo code" required maxLength={40} value={code} onChange={event => setCode(event.target.value.toUpperCase())} placeholder="e.g. CENTRIX-VIP" />
        <Field label="Plan"><Select value={plan} onChange={value => setPlan(value as Plan)} options={planOptions} label="Promo plan" /></Field>
      </div>
      <div className="form-two-columns">
        <TextInput label="Duration (days, 0 = lifetime)" inputMode="numeric" value={durationDays} onChange={event => setDurationDays(event.target.value)} />
        <TextInput label="Max users who can redeem" inputMode="numeric" required value={maxUses} onChange={event => setMaxUses(event.target.value)} />
      </div>
      <ErrorText message={error} />
      <div className="modal-actions"><Button type="submit" variant="primary" disabled={busy}><IconGift size={17} aria-hidden="true" />{busy ? 'Creating...' : 'Create promo code'}</Button></div>
    </div></form>
    {promos.length > 0 ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Promo codes"><table className="data-table"><thead><tr><th scope="col">Code</th><th scope="col">Plan</th><th scope="col">Duration</th><th scope="col">Redeemed</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
      {promos.map(promo => <tr key={promo.id}><td><code className="owner-key-value">{promo.code}</code></td><td data-label="Plan"><Badge tone="neutral">{promo.plan}</Badge></td><td data-label="Duration">{promo.duration_days === 0 ? 'Lifetime' : `${promo.duration_days}d`}</td><td data-label="Redeemed">{promo.used_count} / {promo.max_uses}</td><td><div className="row-actions"><Button size="sm" onClick={() => setDeleting({ id: promo.id, code: promo.code })}><IconTrash size={15} aria-hidden="true" />Delete</Button></div></td></tr>)}
    </tbody></table></div> : <EmptyState icon={<IconGift size={24} aria-hidden="true" />} title="No promo codes yet" description="Create a giveaway promo code above for users to redeem." />}
    {deleting && <ConfirmDialog title={`Delete ${deleting.code}?`} action="Delete code" description="The promo code stops working immediately. Users who already redeemed it keep the plan they received." onClose={() => setDeleting(null)} onConfirm={async () => { const target = deleting; setDeleting(null); if (!user?.apiKey) return; try { await api.ownerDeletePromo(user.apiKey, target.id); notify('Promo code deleted.'); await load() } catch (cause) { notify(errorMessage(cause), true) } }} />}
  </Card>
}

export default function Owner() {
  const { store, user } = useWorkspace()
  const assignPlan = useStore(state => state.assignPlan)
  const resetObfuscationUsage = useStore(state => state.resetObfuscationUsage)
  const resetAllObfuscationUsage = useStore(state => state.resetAllObfuscationUsage)
  const resetUserWorkspace = useStore(state => state.resetUserWorkspace)
  const resetAllHwids = useStore(state => state.resetAllHwids)
  const ownerResetHwid = useStore(state => state.ownerResetHwid)
  const deleteUpdate = useStore(state => state.deleteUpdate)
  const deleteUser = useStore(state => state.deleteUser)
  const updateUser = useStore(state => state.updateUser)
  const sessionMode = useStore(state => state.sessionMode)
  const refreshWorkspace = useStore(state => state.refreshWorkspace)
  const { apiKey, connected } = useOwnerApiKey()
  const updatesResource = useOwnerResource(() => api.fetchUpdates())
  const usageResource = useOwnerResource(key => api.ownerUsage(key))
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [passwordTarget, setPasswordTarget] = useState<User | null>(null)
  const [unlinkTarget, setUnlinkTarget] = useState<User | null>(null)
  const [unlinkReason, setUnlinkReason] = useState('')
  const [expiryTarget, setExpiryTarget] = useState<User | null>(null)
  const [tab, setTab] = useState<'overview' | 'users' | 'promos' | 'access' | 'stores' | 'projects' | 'updates' | 'system'>('overview')
  const [adding, setAdding] = useState(false)
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
  const [showAllUpdates, setShowAllUpdates] = useState(false)
  const notify = useNotify()
  if (!isOwnerUser(user)) return <><PageHeader eyebrow="OWNER PANEL" title="Owner" description="Site administration for the workspace owner."><LinkButton to="/app" variant="secondary">Back to overview</LinkButton></PageHeader><Card><EmptyState icon={<IconCrown size={24} aria-hidden="true" />} title="Owner access required" description="Only site owner accounts can open this panel."><LinkButton to="/app" variant="primary">Go to overview</LinkButton></EmptyState></Card></>
  const run = (action: () => void, message: string) => { try { action(); notify(message) } catch (cause) { notify(errorMessage(cause), true) } }
  const remoteRun = async (task: (key: string) => Promise<unknown>, message: string, queueLabel?: string) => {
    if (!connected) return false
    try { await task(apiKey); notify(message); await refreshWorkspace(); return true }
    catch (cause) {
      if (queueLabel && cause instanceof ApiError && cause.kind === 'network') {
        ownerQueue.enqueue(queueLabel, async () => { await task(apiKey); await refreshWorkspace() })
        notify(`${queueLabel} queued. It will retry when the server is reachable.`)
        return true
      }
      notify(errorMessage(cause), true)
      return false
    }
  }
  const updates = connected ? (updatesResource.data ?? []) : store.updates
  const usageByUser = new Map((usageResource.data?.users ?? []).map(item => [item.id, item]))
  const selectedProject = store.projects.find(p => p.id === selectedProjectId) ?? null
  const selectedScripts = selectedProject ? store.scripts.filter(s => s.projectId === selectedProject.id) : []
  const selectedKeys = selectedProject ? store.keys.filter(k => k.projectId === selectedProject.id) : []
  const confirmCopy: Record<string, { title: string; action: string; description: string }> = {
    hwids: { title: 'Reset every HWID binding?', action: 'Reset all HWIDs', description: 'Every key in every project becomes unbound and can bind to a new device on next use. Cooldowns are cleared too.' },
    usage: { title: 'Reset all obfuscation usage?', action: 'Reset usage', description: 'Every account returns to 0 used obfuscations. Plan limits themselves do not change.' },
  }
  return <><PageHeader eyebrow="OWNER PANEL" title="Owner dashboard" description="Every account, project, script and key in the workspace. Assign plans, reset usage and data, manage HWIDs, and post update logs."><Badge tone="indigo">Owner only</Badge><Button variant="primary" onClick={() => setAdding(true)}><IconPlus size={17} aria-hidden="true" />Add member</Button></PageHeader>
    <div className="owner-stats" role="list" aria-label="Workspace totals">
      <Card as="div" className="owner-stat"><strong>{store.users.length}</strong><span>accounts</span></Card>
      <Card as="div" className="owner-stat"><strong>{store.projects.length}</strong><span>projects</span></Card>
      <Card as="div" className="owner-stat"><strong>{store.scripts.length}</strong><span>scripts</span></Card>
      <Card as="div" className="owner-stat"><strong>{store.keys.length}</strong><span>keys</span></Card>
      <Card as="div" className="owner-stat"><strong>{updates.length}</strong><span>update posts</span></Card>
    </div>

    <nav className="owner-nav" aria-label="Owner sections" role="tablist">
      {([['overview', 'Overview'], ['users', 'Accounts'], ['promos', 'Promo codes'], ['access', 'API keys & access'], ['stores', 'Stores'], ['projects', 'Projects'], ['updates', 'Updates'], ['system', 'System & audit']] as const).map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={tab === value} className={`owner-tab${tab === value ? ' active' : ''}`} onClick={() => setTab(value)}>{label}</button>)}
    </nav>

    <OwnerQueueBanner />

    {tab === 'overview' && <div className="form-stack">
      <div id="owner-purchases"><PurchaseRequestsCard /></div>
      <BugReportsCard />
      <SharingAlertsCard />
    </div>}

    {tab === 'promos' && <div className="form-stack"><PromoCodesCard /></div>}
    {tab === 'stores' && <div id="owner-stores"><ModerationCard /></div>}

    {tab === 'access' && <div className="form-stack">
      <div id="owner-api-keys"><ApiKeysCard /></div>
      <AdminGrantsCard />
    </div>}

    {tab === 'updates' && <div className="form-stack">
    <div id="owner-updates"><PostUpdateForm onPublished={updatesResource.reload} /></div>

    {updates.length > 0 && <Card><CardHeader><div className="title-with-icon"><IconPlus size={19} aria-hidden="true" /><h2>Published updates</h2><span className="count-pill">{updates.length}</span></div></CardHeader>
      <div className="update-post-grid">{updates.map(post => <div key={post.id} className="update-post-manage"><UpdatePostCard post={post} onExpand={() => setShowAllUpdates(true)} /><div className="update-post-actions"><Button size="sm" onClick={() => setConfirm({ kind: 'deleteUpdate', post })}><IconTrash size={15} aria-hidden="true" />Delete post</Button></div></div>)}</div>
      {showAllUpdates && <AllUpdatesModal posts={updates} onClose={() => setShowAllUpdates(false)} />}</Card>}
    </div>}

    {tab === 'users' && <div id="owner-users"><Card><CardHeader><div className="title-with-icon"><IconUsers size={19} aria-hidden="true" /><h2>All accounts</h2><span className="count-pill">{store.users.length}</span></div></CardHeader>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="All accounts"><table className="data-table team-table"><caption className="sr-only">Every account with plan assignment and resets</caption><thead><tr><th scope="col">Account</th><th scope="col">Role</th><th scope="col">Plan</th><th scope="col">Obfuscations</th><th scope="col">Data</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
        {store.users.map(member => {
          const projects = store.projects.filter(p => p.ownerId === member.id)
          const limit = PLANS[effectivePlan(member)].obfuscations
          return <tr key={member.id}><td><div className="table-name"><AvatarDisplay name={member.name} avatar={member.avatar} size={35} /><div><strong>{member.name}{member.id === user?.id && <span className="you-label">You</span>}{member.status === 'suspended' && <Badge tone="danger">Suspended</Badge>}</strong><span>{member.email || 'No email'}</span><span>Discord {member.discordId || '—'}</span></div></div></td>
            <td data-label="Role"><Badge tone={isOwnerUser(member) ? 'indigo' : 'neutral'}><span className="capitalize">{member.role}</span></Badge></td>
            <td data-label="Plan"><Select className="table-select" label={`Plan for ${member.name}`} value={member.plan} onChange={value => { if (connected) void remoteRun(key => api.ownerAssignPlan(key, member.id, value, {}), `Plan changed to ${value} for ${member.name}.`, `Set ${member.name} to ${value}`); else run(() => assignPlan(member.id, value as Plan), `Plan changed to ${value} for ${member.name}.`) }} options={planOptions} />{member.planExpiresAt !== null && !isOwnerUser(member) && <span className="cell-subtext">{member.planExpiresAt <= Date.now() ? `Expired ${formatDate(member.planExpiresAt)} — Free now` : `Until ${formatDate(member.planExpiresAt)}`}</span>}</td>
            <td data-label="Obfuscations"><span>{usageByUser.get(member.id)?.used ?? member.obfuscationsUsed} / {isOwnerUser(member) ? '∞' : usageByUser.get(member.id)?.limit ?? limit} used</span><span className="cell-subtext">{limit === 0 && !isOwnerUser(member) ? 'Obfuscator not included' : `${projects.length} / ${formatLimit(PLANS[effectivePlan(member)].projects)} projects`}</span></td>
            <td data-label="Data"><span>{projects.length} projects</span><span className="cell-subtext">{store.scripts.filter(s => projects.some(p => p.id === s.projectId)).length} scripts · {store.keys.filter(k => projects.some(p => p.id === k.projectId)).length} keys</span></td>
            <td><div className="row-actions">
              <Button size="sm" onClick={() => setExpiryTarget(member)}>Plan expiry</Button>
              {member.discordId && !isOwnerUser(member) && <Button size="sm" onClick={() => { setUnlinkReason(''); setUnlinkTarget(member) }}>Unlink Discord</Button>}
              {member.id !== user?.id && !isOwnerUser(member) && <Button size="sm" onClick={() => { const suspended = member.status !== 'suspended'; if (connected) void remoteRun(key => api.ownerSuspendUser(key, member.id, suspended), suspended ? `${member.name} suspended.` : `${member.name} reactivated.`, `${suspended ? 'Suspend' : 'Reactivate'} ${member.name}`); else run(() => updateUser(member.id, { status: suspended ? 'suspended' : 'active' }), suspended ? `${member.name} suspended.` : `${member.name} reactivated.`) }}>{member.status === 'suspended' ? 'Reactivate' : 'Suspend'}</Button>}
              <IconButton label={`Reset obfuscation usage for ${member.name}`} onClick={async () => { if (connected) { try { await api.ownerResetUsage(apiKey, member.id); notify(`Obfuscation usage reset for ${member.name}.`); await usageResource.reload() } catch (cause) { notify(errorMessage(cause), true) } return } run(() => resetObfuscationUsage(member.id), `Obfuscation usage reset for ${member.name}.`) }}><IconRefresh size={18} aria-hidden="true" /></IconButton>
              <IconButton label={`Reset password for ${member.name}`} onClick={() => setPasswordTarget(member)}><IconKey size={18} aria-hidden="true" /></IconButton>
              <IconButton label={`Reset workspace data for ${member.name}`} onClick={() => setConfirm({ kind: 'workspace', user: member })}><IconRefresh size={18} aria-hidden="true" /></IconButton>
              {member.id !== user?.id && !isOwnerUser(member) && <IconButton label={`Delete ${member.name}`} onClick={() => setConfirm({ kind: 'deleteUser', user: member })}><IconTrash size={18} aria-hidden="true" /></IconButton>}
            </div></td></tr>
        })}
      </tbody></table></div>
      <div className="table-footer"><span>Plan assignment applies immediately. Free includes no obfuscations.</span><span>Site owner accounts keep full access.</span></div>
    </Card></div>}

    {tab === 'system' && <div className="form-stack"><div id="owner-audit"><AuditCard /></div><SystemPanel /></div>}

    {tab === 'projects' && <div className="form-stack"><div id="owner-projects"><Card><CardHeader><div className="title-with-icon"><IconCrown size={19} aria-hidden="true" /><h2>All projects</h2><span className="count-pill">{store.projects.length}</span></div></CardHeader>
      {store.projects.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="All projects"><table className="data-table"><caption className="sr-only">Every project across all accounts</caption><thead><tr><th scope="col">Project</th><th scope="col">Owner</th><th scope="col">Scripts</th><th scope="col">Keys</th><th scope="col">Checkpoints</th><th scope="col" className="align-right">Inspect</th></tr></thead><tbody>
        {store.projects.map(project => {
          const ownerUser = store.users.find(u => u.id === project.ownerId)
          return <tr key={project.id}><td><strong>{project.name}</strong><span className="cell-subtext">{project.placeIds ? `Places: ${project.placeIds}` : 'All places allowed'}</span></td>
            <td data-label="Owner"><span>{ownerUser?.name ?? 'Unknown'}</span><span className="cell-subtext">{ownerUser?.email || ownerUser?.discordId || '—'}</span></td>
            <td data-label="Scripts">{store.scripts.filter(s => s.projectId === project.id).length}</td>
            <td data-label="Keys">{store.keys.filter(k => k.projectId === project.id).length}</td>
            <td data-label="Checkpoints">{project.checkpoints.length}</td>
            <td><div className="row-actions"><Button size="sm" aria-expanded={selectedProjectId === project.id} onClick={() => setSelectedProjectId(selectedProjectId === project.id ? null : project.id)}>{selectedProjectId === project.id ? 'Close' : 'Inspect'}</Button></div></td></tr>
        })}
      </tbody></table></div> : <EmptyState icon={<IconCrown size={24} aria-hidden="true" />} title="No projects yet" description="Projects created by any account appear here." />}
      {selectedProject && <div className="owner-project-detail">
        <h3>{selectedProject.name} — scripts and keys</h3>
        <p className="muted">Owner resets bypass the HWID cooldown. Scripts: {selectedScripts.length}. Keys: {selectedKeys.length}.</p>
        <div className="table-scroll" tabIndex={0} role="region" aria-label={`${selectedProject.name} scripts and keys`}><table className="data-table"><thead><tr><th scope="col">Script</th><th scope="col">Enabled</th><th scope="col">Versions</th><th scope="col">Key</th><th scope="col">Tier / status</th><th scope="col">HWID</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
          {selectedScripts.map(script => <tr key={script.id}><td><strong>{script.name}</strong></td><td data-label="Enabled">{script.enabled ? 'Yes' : 'No'}</td><td data-label="Versions">{script.versions.length}</td><td colSpan={4} aria-hidden="true" /></tr>)}
          {selectedKeys.map(item => <tr key={item.id}><td colSpan={3} aria-hidden="true" /><td><code className="owner-key-value">{item.value}</code></td><td data-label="Tier / status">{item.tier} · {item.status}</td><td data-label="HWID">{item.hwid ?? 'Unbound'}</td><td><div className="row-actions"><Button size="sm" disabled={!item.hwid} onClick={async () => { if (connected) { try { await api.resetHwid(apiKey, item.value); notify('HWID binding reset.'); await refreshWorkspace() } catch (cause) { notify(errorMessage(cause), true) } return } run(() => ownerResetHwid(item.id), 'HWID binding reset.') }}>Reset HWID</Button></div></td></tr>)}
        </tbody></table></div>
        {!selectedScripts.length && !selectedKeys.length && <p className="muted">This project has no scripts or keys yet.</p>}
      </div>}
    </Card></div>

    <Card><CardHeader><div className="title-with-icon"><IconRefresh size={19} aria-hidden="true" /><h2>Reset everything</h2></div></CardHeader>
      <div className="owner-reset-rows">
        <div><div><strong>All HWID bindings</strong><p>Unbind every key in every project and clear cooldowns.</p></div><Button onClick={() => setConfirm({ kind: 'hwids' })}>Reset all HWIDs</Button></div>
        <div><div><strong>All obfuscation usage</strong><p>Return every account to 0 used obfuscations this period.</p></div><Button onClick={() => setConfirm({ kind: 'usage' })}>Reset all usage</Button></div>
      </div>
    </Card>
    </div>}

    {confirm?.kind === 'hwids' && <ConfirmDialog title={confirmCopy.hwids!.title} action={confirmCopy.hwids!.action} description={confirmCopy.hwids!.description} onClose={() => setConfirm(null)} onConfirm={async () => { setConfirm(null); if (connected) { try { await api.ownerResetAllHwids(apiKey); notify('All HWID bindings reset.'); await refreshWorkspace() } catch (cause) { notify(errorMessage(cause), true) } return } run(resetAllHwids, 'All HWID bindings reset.') }} />}
    {confirm?.kind === 'usage' && <ConfirmDialog title={confirmCopy.usage!.title} action={confirmCopy.usage!.action} description={confirmCopy.usage!.description} onClose={() => setConfirm(null)} onConfirm={async () => { setConfirm(null); if (connected) { try { await api.ownerResetAllUsage(apiKey); notify('All obfuscation usage reset.'); await usageResource.reload() } catch (cause) { notify(errorMessage(cause), true) } return } run(resetAllObfuscationUsage, 'All obfuscation usage reset.') }} />}
    {confirm?.kind === 'workspace' && <ConfirmDialog title={`Reset ${confirm.user.name}'s workspace?`} action="Reset workspace" description="This permanently removes their projects, scripts, versions, and keys. The account and plan stay." onClose={() => setConfirm(null)} onConfirm={async () => { const target = confirm.user; setConfirm(null); if (connected) { try { await api.ownerResetWorkspace(apiKey, target.id); notify('Workspace reset.'); await refreshWorkspace() } catch (cause) { notify(errorMessage(cause), true) } return } run(() => resetUserWorkspace(target.id), 'Workspace reset.') }} />}
    {confirm?.kind === 'deleteUser' && <ConfirmDialog title={`Delete ${confirm.user.name}?`} action="Delete account" description="This permanently removes the account and all of its projects, scripts, and keys." onClose={() => setConfirm(null)} onConfirm={() => { const target = confirm.user; setConfirm(null); if (connected) void remoteRun(key => api.ownerDeleteUser(key, target.id), 'Account deleted.'); else run(() => deleteUser(target.id), 'Account deleted.') }} />}
    {confirm?.kind === 'deleteUpdate' && <ConfirmDialog title="Delete this update post?" action="Delete post" description="The post is removed from the landing page and changelog." onClose={() => setConfirm(null)} onConfirm={async () => { const post = confirm.post; setConfirm(null); if (connected) { try { await api.ownerDeleteUpdate(apiKey, post.id); notify('Update deleted.'); await updatesResource.reload() } catch (cause) { notify(errorMessage(cause), true) } return } run(() => deleteUpdate(post.id), 'Update deleted.') }} />}
    {unlinkTarget && <Modal title={`Force-unlink Discord — ${unlinkTarget.name}`} description="The linked Discord ID will be removed. A reason is required and recorded in the audit log." onClose={() => setUnlinkTarget(null)}><form onSubmit={async event => { event.preventDefault(); try { if (isApiConfigured() && sessionMode === 'api' && user?.apiKey) await api.ownerUnlinkDiscord(user.apiKey, unlinkTarget.id, unlinkReason.trim()); run(() => updateUser(unlinkTarget.id, { discordId: '' }), 'Discord unlinked.'); setUnlinkTarget(null) } catch (cause) { notify(errorMessage(cause), true) } }}><div className="form-stack"><TextInput label="Reason" required autoFocus maxLength={500} value={unlinkReason} onChange={event => setUnlinkReason(event.target.value)} placeholder="e.g. User reported a compromised Discord account" /></div><div className="modal-actions"><ModalCancel /><Button type="submit" variant="danger">Unlink Discord</Button></div></form></Modal>}
    {passwordTarget && <PasswordReset target={passwordTarget} onClose={() => setPasswordTarget(null)} />}
    {expiryTarget && <PlanExpiryModal member={expiryTarget} onClose={() => setExpiryTarget(null)} />}
    {adding && <AddMember onClose={() => setAdding(false)} />}
  </>
}
