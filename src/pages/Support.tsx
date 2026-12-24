import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { IconCheck, IconMessage, IconPaperclip, IconPlus, IconSend, IconShieldCheck, IconX } from '@tabler/icons-react'
import { api, isApiConfigured, type SupportAttachment, type SupportMessage, type SupportTicket } from '../lib/api'
import { Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, ErrorText, Field, Modal, PageHeader, Select, TextInput, errorMessage, formatDate, useNotify, useWorkspace } from '../components/ui'

const CATEGORIES = [
  { value: 'account', label: 'Account & plan' },
  { value: 'billing', label: 'Payment & billing' },
  { value: 'store', label: 'Store & orders' },
  { value: 'bug', label: 'Bug report' },
  { value: 'other', label: 'Other' },
]

type PendingFile = { id: string; file: File; preview: string | null; progress: number; error: string }

const CANNED_RESPONSES = [
  'Thanks for reaching out — we are looking into this now and will update you here shortly.',
  'Could you please attach a screenshot of the error together with your username? That helps us reproduce it quickly.',
  'Your payment/order has been received. Delivery is in progress and will appear on your order page.',
  'This is fixed now — please try again and let us know if you still see the problem.',
]

async function compressImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  try {
    const bitmap = await createImageBitmap(file)
    const maxSide = 1920
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    if (scale >= 1 && file.size < 1800000) return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) return file
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>(resolvePromise => canvas.toBlob(resolvePromise, 'image/webp', 0.85))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.webp', { type: 'image/webp' })
  } catch { return file }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export default function Support() {
  const { user } = useWorkspace()
  const notify = useNotify()
  const apiKey = user?.apiKey ?? ''
  const [tickets, setTickets] = useState<SupportTicket[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [ticket, setTicket] = useState<SupportTicket | null>(null)
  const [messages, setMessages] = useState<SupportMessage[]>([])
  const [attachments, setAttachments] = useState<SupportAttachment[]>([])
  const [staff, setStaff] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState('')
  const [internal, setInternal] = useState(false)
  const [pending, setPending] = useState<PendingFile[]>([])
  const [sending, setSending] = useState(false)
  const [lightbox, setLightbox] = useState<SupportAttachment | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  const [searchParams] = useSearchParams()
  const presetStoreSlug = searchParams.get('storeSlug') ?? ''
  const presetOrderId = searchParams.get('orderId') ?? ''
  const [newSubject, setNewSubject] = useState(() => searchParams.get('subject') ?? '')
  const [newCategory, setNewCategory] = useState(() => {
    const value = searchParams.get('category') ?? ''
    return CATEGORIES.some(option => option.value === value) ? value : 'other'
  })
  const [newBody, setNewBody] = useState('')
  const [creating, setCreating] = useState(false)
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  const messagesRef = useRef<HTMLDivElement | null>(null)
  const nearBottomRef = useRef(true)
  const justSentRef = useRef(false)
  const pendingRef = useRef<PendingFile[]>([])
  const sinceRef = useRef(0)
  const [showCreateForm, setShowCreateForm] = useState(false)

  const loadTickets = useCallback(async () => {
    if (!isApiConfigured()) return
    try {
      const result = await api.supportTickets(apiKey)
      setTickets(result.tickets)
      setStaff(result.staff)
      setError('')
    } catch (cause) { setError(errorMessage(cause)) } finally { setLoading(false) }
  }, [apiKey])

  const loadThread = useCallback(async (ticketId: string, append: boolean) => {
    try {
      const result = await api.supportTicket(apiKey, ticketId, append ? sinceRef.current : 0)
      setTicket(result.ticket)
      setStaff(result.staff)
      if (append) {
        setMessages(current => {
          const known = new Set(current.map(item => item.id))
          return [...current, ...result.messages.filter(item => !known.has(item.id))]
        })
        setAttachments(current => {
          const known = new Set(current.map(item => item.id))
          return [...current, ...result.attachments.filter(item => !known.has(item.id))]
        })
      } else {
        setMessages(result.messages)
        setAttachments(result.attachments)
      }
      const last = result.messages[result.messages.length - 1]
      if (last) sinceRef.current = last.created_at
    } catch (cause) { setError(errorMessage(cause)) }
  }, [apiKey])

  useEffect(() => { void loadTickets() }, [loadTickets])

  useEffect(() => {
    if (!selectedId) return
    sinceRef.current = 0
    nearBottomRef.current = true
    setMessages([])
    setAttachments([])
    void loadThread(selectedId, false)
  }, [selectedId, loadThread])

  useEffect(() => {
    if (!selectedId) return
    const timer = window.setInterval(() => {
      if (document.hidden) return
      void loadThread(selectedId, true)
      void loadTickets()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [selectedId, loadThread, loadTickets])

  useEffect(() => {
    const el = messagesRef.current
    if (!el) return
    if (!justSentRef.current && !nearBottomRef.current) return
    justSentRef.current = false
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ top: el.scrollHeight, behavior: reduced ? 'auto' : 'smooth' })
  }, [messages, selectedId])

  useEffect(() => { pendingRef.current = pending }, [pending])

  useEffect(() => () => {
    for (const item of pendingRef.current) if (item.preview) URL.revokeObjectURL(item.preview)
  }, [])

  const growComposer = useCallback(() => {
    const el = composerRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`
  }, [])

  useEffect(() => { growComposer() }, [draft, selectedId, growComposer])

  if (!user) return null
  const selected = tickets.find(item => item.id === selectedId) ?? ticket
  const isSellerTicket = Boolean(selected && selected.store_id && selected.requester_id !== user.id && !staff)
  const unreadTotal = tickets.reduce((sum, item) => sum + (item.unread ?? 0), 0)

  const addFiles = async (files: FileList | File[]) => {
    const incoming = [...files]
    if (!incoming.length) return
    if (pending.length + incoming.length > 3) { notify('You can attach up to 3 files per message.', true); return }
    const prepared: PendingFile[] = []
    for (const raw of incoming) {
      if (raw.size > 5242880) { notify(`${raw.name} is larger than 5 MB.`, true); continue }
      const file = raw.type.startsWith('image/') ? await compressImage(raw) : raw
      prepared.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, file, preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null, progress: 0, error: '' })
    }
    setPending(current => [...current, ...prepared].slice(0, 3))
    composerRef.current?.focus()
  }

  const createTicket = async (event: FormEvent) => {
    event.preventDefault()
    setCreating(true)
    try {
      const result = await api.createSupportTicket(apiKey, { subject: newSubject.trim(), category: newCategory, body: newBody.trim(), storeSlug: presetStoreSlug || undefined, orderId: presetOrderId || undefined })
      setNewSubject('')
      setNewBody('')
      setShowCreateForm(false)
      await loadTickets()
      setSelectedId(result.ticketId)
      notify('Support ticket created.')
    } catch (cause) { notify(errorMessage(cause), true) } finally { setCreating(false) }
  }

  const sendMessage = async (event: FormEvent) => {
    event.preventDefault()
    if (!selectedId || sending) return
    if (!draft.trim() && pending.length === 0) return
    setSending(true)
    setError('')
    try {
      const attachmentIds: string[] = []
      for (const item of pending) {
        const uploaded = await api.supportUploadAttachment(apiKey, selectedId, item.file, percent => {
          setPending(current => current.map(entry => entry.id === item.id ? { ...entry, progress: percent } : entry))
        })
        attachmentIds.push(uploaded.attachment.id)
      }
      await api.supportSendMessage(apiKey, selectedId, { body: draft.trim(), attachmentIds, internal: internal && staff })
      for (const item of pending) if (item.preview) URL.revokeObjectURL(item.preview)
      setPending([])
      setDraft('')
      setInternal(false)
      justSentRef.current = true
      sinceRef.current = Math.max(0, sinceRef.current - 1000)
      await loadThread(selectedId, true)
      await loadTickets()
    } catch (cause) {
      setError(errorMessage(cause))
      notify(errorMessage(cause), true)
    } finally { setSending(false) }
  }

  const act = async (runAction: () => Promise<unknown>, done: string) => {
    try {
      await runAction()
      notify(done)
      if (selectedId) await loadThread(selectedId, false)
      await loadTickets()
    } catch (cause) { notify(errorMessage(cause), true) }
  }

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    void addFiles(event.dataTransfer.files)
  }

  const attachmentsFor = (messageId: string) => attachments.filter(item => item.message_id === messageId)

  return <div className="support-page">
    <PageHeader eyebrow="SUPPORT" title="Support tickets" description="Ask the team or a seller anything. Attach screenshots and files directly in the chat."><Badge tone="indigo">{unreadTotal > 0 ? `${unreadTotal} unread` : 'All caught up'}</Badge></PageHeader>
    {error && <div className="support-error-row"><ErrorText message={error} /><Button type="button" size="sm" onClick={() => void loadTickets()}>Retry</Button></div>}
    <div className={`support-shell${selectedId ? ' thread-open' : ''}`}>
      <aside className="support-list card" aria-label="Your tickets">
        <div className="support-list-head"><div className="support-list-title"><h2>{staff ? 'All tickets' : 'Your tickets'}</h2><span className="count-pill">{tickets.length}</span></div><Button type="button" size="sm" onClick={() => setShowCreateForm(value => !value)} aria-expanded={showCreateForm || tickets.length === 0}><IconPlus size={15} aria-hidden="true" />{showCreateForm ? 'Close' : 'New ticket'}</Button></div>
        {loading ? <div className="support-skeleton-list" role="status" aria-label="Loading tickets">{[0, 1, 2].map(item => <span key={item} className="support-skeleton" />)}</div> : tickets.length ? <ul className="support-ticket-list">
          {tickets.map(item => <li key={item.id}>
            <button type="button" className={`support-ticket-item${item.id === selectedId ? ' active' : ''}`} onClick={() => setSelectedId(item.id)} aria-current={item.id === selectedId ? 'page' : undefined}>
              <span className="support-ticket-top"><strong>{item.subject}</strong>{(item.unread ?? 0) > 0 && <span className="notice-count">{item.unread}</span>}</span>
              <span className="small muted">{CATEGORIES.find(option => option.value === item.category)?.label ?? item.category} · {formatDate(item.last_message_at)}</span>
              <Badge tone={item.status === 'closed' ? 'neutral' : item.status === 'resolved' ? 'success' : 'warning'}>{item.status === 'resolved' ? 'Resolved — waiting your confirmation' : item.status}</Badge>
            </button>
          </li>)}
        </ul> : <EmptyState icon={<IconMessage size={26} aria-hidden="true" />} title="No tickets yet" description="Create your first ticket with the form — you can attach screenshots right away." />}
        {(showCreateForm || tickets.length === 0) && <form onSubmit={createTicket} className="support-create"><div className="form-stack">
          <h3>New ticket</h3>
          {presetOrderId && <p className="field-hint" role="status">Linked to order <span className="mono">{presetOrderId.slice(0, 8)}…</span>{presetStoreSlug ? <> at store <span className="mono">/store/{presetStoreSlug}</span></> : null}. The seller will see this ticket.</p>}
          <TextInput label="Subject" required maxLength={160} value={newSubject} onChange={event => setNewSubject(event.target.value)} placeholder="e.g. Key stopped working after reset" />
          <Field label="Category"><Select label="Category" value={newCategory} onChange={setNewCategory} options={CATEGORIES} /></Field>
          <div className="field"><span className="field-label" id="support-new-body-label">How can we help?</span>
            <textarea id="support-new-body" aria-labelledby="support-new-body-label" required rows={4} maxLength={4000} value={newBody} onChange={event => setNewBody(event.target.value)} className="text-input support-textarea" placeholder="Describe the problem. You can attach files in the chat right after creating the ticket." />
          </div>
          <div className="modal-actions"><Button type="submit" variant="primary" loading={creating}><IconSend size={15} aria-hidden="true" />Create ticket</Button></div>
        </div></form>}
      </aside>

      <section className="support-thread card" aria-label="Ticket conversation" onDragOver={event => event.preventDefault()} onDrop={onDrop}>
        {!selected ? <EmptyState icon={<IconMessage size={28} aria-hidden="true" />} title="Pick a ticket" description="Choose a ticket on the left, or create a new one. On your phone, tickets open one at a time — use Back to return to the list." /> : <>
          <div className="support-thread-head">
            <button type="button" className="button button-secondary button-md support-back" onClick={() => { setSelectedId(null); sinceRef.current = 0 }}>Back</button>
            <div className="support-thread-title">
              <h2>{selected.subject}</h2>
              <span className="small muted">{CATEGORIES.find(option => option.value === selected.category)?.label ?? selected.category} · opened {formatDate(selected.created_at)}</span>
            </div>
            <Badge tone={selected.status === 'closed' ? 'neutral' : selected.status === 'resolved' ? 'success' : 'warning'}>{selected.status}</Badge>
          </div>
          {selected.status === 'resolved' && <div className="info-callout support-resolved-note" role="status"><IconCheck size={17} aria-hidden="true" /><span>Marked resolved. Confirm it is fixed within 48 hours — after that the ticket closes and attached files are deleted automatically. Still broken? Reopen below.</span></div>}
          {selected.status === 'closed' && <div className="info-callout support-resolved-note" role="status"><IconShieldCheck size={17} aria-hidden="true" /><span>This ticket is closed and its attachments have been removed.</span></div>}
          <div className="support-messages" role="log" aria-label="Conversation" ref={messagesRef} onScroll={() => { const el = messagesRef.current; if (el) nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120 }}>
            {messages.map(message => {
              const mine = message.author_id === user.id
              const files = attachmentsFor(message.id)
              return <article key={message.id} className={`support-bubble-row${mine ? ' mine' : ''}${message.kind === 'internal' ? ' internal' : ''}`}>
                <div className="support-bubble">
                  {message.kind === 'internal' && <span className="support-internal-tag">Internal note — not sent to the user</span>}
                  {message.body && <p>{message.body}</p>}
                  {files.length > 0 && <div className="support-files">
                    {files.map(file => file.status === 'purged'
                      ? <span key={file.id} className="support-file-card purged">Attachment removed</span>
                      : file.kind === 'image'
                        ? <button type="button" key={file.id} className="support-image-thumb" onClick={() => setLightbox(file)} aria-label={`View ${file.original_name}`}><img src={api.supportAttachmentUrl(selected.id, file.id)} alt={file.original_name} loading="lazy" width="320" height="200" /></button>
                        : <a key={file.id} className="support-file-card" href={api.supportAttachmentUrl(selected.id, file.id)} download={file.original_name}><IconPaperclip size={16} aria-hidden="true" /><span>{file.original_name}</span><span className="small muted">{formatBytes(file.size)}</span></a>)}
                  </div>}
                  <time dateTime={new Date(message.created_at).toISOString()}>{formatDate(message.created_at)}</time>
                </div>
              </article>
            })}
          </div>
          {selected.status !== 'closed' && <form onSubmit={sendMessage} className={`support-composer${staff && internal ? ' is-internal' : ''}`}>
            {pending.length > 0 && <div className="support-pending">
              {pending.map(item => <span key={item.id} className="support-pending-chip">
                {item.preview ? <img src={item.preview} alt="" width="34" height="34" /> : <IconPaperclip size={15} aria-hidden="true" />}
                <span className="support-pending-name">{item.file.name}{sending && item.progress > 0 && item.progress < 100 ? ` · ${item.progress}%` : ''}</span>
                <button type="button" aria-label={`Remove ${item.file.name}`} disabled={sending} onClick={() => { if (item.preview) URL.revokeObjectURL(item.preview); setPending(current => current.filter(entry => entry.id !== item.id)) }}><IconX size={14} aria-hidden="true" /></button>
              </span>)}
            </div>}
            {staff && <div className={`support-internal-pill${internal ? ' is-on' : ''}`}><Checkbox checked={internal} onChange={setInternal} label="Internal note" /><span className="support-internal-hint">Only the team sees this</span></div>}
            <div className="support-composer-row">
              <label className="button button-secondary button-md support-attach-btn"><IconPaperclip size={17} aria-hidden="true" /><span>Attach</span><input type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,.txt,.log,.lua,.json,.md,.pdf,.zip" className="sr-only" disabled={sending} onChange={event => { void addFiles(event.target.files ?? []); event.target.value = '' }} /></label>
              <textarea ref={composerRef} aria-label="Message" rows={1} maxLength={4000} value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} onPaste={event => { if (event.clipboardData.files.length) { event.preventDefault(); void addFiles(event.clipboardData.files) } }} className="text-input support-textarea" placeholder={selected.status === 'resolved' ? 'Still broken? Tell us — or reopen the ticket below.' : 'Type your message… (paste an image with Ctrl+V)'} />
              <Button type="submit" variant="primary" loading={sending} disabled={!draft.trim() && pending.length === 0} aria-label="Send message"><IconSend size={16} aria-hidden="true" /><span className="support-send-label">Send</span></Button>
            </div>
            <div className="support-composer-actions">
              {(staff || isSellerTicket) && <div className="support-quickreply"><Select label="Quick reply templates" value="" onChange={value => { if (value) setDraft(current => current ? `${current}\n${value}` : value) }} options={[{ value: '', label: 'Insert a template…' }, ...CANNED_RESPONSES.map((text, index) => ({ value: text, label: `Template ${index + 1}: ${text.slice(0, 42)}…` }))]} /></div>}
              <div className="support-status-actions">
                {(staff || isSellerTicket) && selected.status !== 'resolved' && <Button type="button" size="sm" onClick={() => void act(() => api.supportResolve(apiKey, selected.id), 'Ticket marked resolved. Files will be deleted if it closes in 48 hours.')}>Mark resolved</Button>}
                {selected.status === 'resolved' && user.id === selected.requester_id && <><Button type="button" size="sm" variant="primary" onClick={() => { setConfirmClose(true) }}>Confirm fixed &amp; close</Button><Button type="button" size="sm" onClick={() => void act(() => api.supportReopen(apiKey, selected.id), 'Ticket reopened.')}>Still broken — reopen</Button></>}
                {(staff || user.id === selected.requester_id) && selected.status !== 'resolved' && <Button type="button" size="sm" onClick={() => setConfirmClose(true)}>Close ticket</Button>}
              </div>
              <span className="support-composer-hint">Ctrl+Enter to send · Paste images with Ctrl+V</span>
            </div>
          </form>}
        </>}
      </section>
    </div>
    {lightbox && selectedId && <Modal title={lightbox.original_name} onClose={() => setLightbox(null)} wide><img className="support-lightbox-img" src={api.supportAttachmentUrl(selectedId, lightbox.id)} alt={lightbox.original_name} /></Modal>}
    {confirmClose && selected && <ConfirmDialog title="Close this ticket?" action="Close ticket" description="Closing deletes all attached images and files permanently. The conversation text stays for reference." onClose={() => setConfirmClose(false)} onConfirm={() => { setConfirmClose(false); void act(() => api.supportClose(apiKey, selected.id), 'Ticket closed. Attachments removed.') }} />}
  </div>
}
