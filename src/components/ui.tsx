import { cloneElement, createContext, forwardRef, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, type ReactNode, type RefObject, type TextareaHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { IconCheck, IconChevronDown, IconCopy, IconDeviceDesktop, IconEye, IconEyeOff, IconInfoCircle, IconMoon, IconSun, IconUpload, IconX } from '@tabler/icons-react'
import { useStore, type ThemeId } from '../lib/store'
import { usePresence } from '../lib/motion'

export function cx(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ')
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
type ButtonSize = 'sm' | 'md' | 'lg'

export function Spinner({ size = 16, className = '' }: { size?: number; className?: string }) {
  return <svg className={cx('spinner', className)} style={{ width: size, height: size }} viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="var(--hover)" strokeWidth="3" /><circle cx="12" cy="12" r="9" stroke="var(--accent)" strokeWidth="3" strokeDasharray="40 17" strokeLinecap="round" /></svg>
}

export function Button({ children, className = '', variant = 'secondary', size = 'md', loading = false, loadingText, disabled, type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize; loading?: boolean; loadingText?: string }) {
  return <button type={type} className={cx('button', `button-${variant}`, `button-${size}`, className)} disabled={disabled || loading} aria-busy={loading || undefined} {...props}><span className="button-content">{loading && <Spinner />}{children}{loading && loadingText ? <span className="sr-only">{loadingText}</span> : null}</span></button>
}

export function LinkButton({ to, children, className = '', variant = 'secondary', size = 'md', ...props }: { to: string; children: ReactNode; className?: string; variant?: ButtonVariant; size?: ButtonSize; 'aria-label'?: string }) {
  return <Link to={to} className={cx('button', `button-${variant}`, `button-${size}`, className)} {...props}><span className="button-content">{children}</span></Link>
}

export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { label: string; size?: 'sm' | 'md' }>(function IconButton({ label, children, className = '', size = 'md', ...props }, ref) {
  return <button ref={ref} type="button" className={cx('icon-button', size === 'sm' && 'icon-button-sm', className)} aria-label={label} title={label} {...props}>{children}</button>
})

export function Field({ label, children, hint, error, htmlFor }: { label: string; children: ReactNode; hint?: string; error?: string; htmlFor?: string }) {
  const autoId = useId()
  const inputId = htmlFor ?? autoId
  const hintId = `${inputId}-hint`
  const errorId = `${inputId}-error`
  const child = children as ReactElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }>
  const control = child?.props?.id === undefined ? cloneElement(child, { id: inputId, 'aria-describedby': [hint ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined, 'aria-invalid' : error ? true : undefined }) : child
  return <div className="field"><label className="field-label" htmlFor={inputId}>{label}</label>{control}{hint && <span className="field-hint" id={hintId}>{hint}</span>}{error && <ErrorText id={errorId} message={error} />}</div>
}

export function NumberInput({ label, unit, hint, error, className = '', id, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; unit?: string; hint?: string; error?: string }) {
  const autoId = useId()
  const inputId = id ?? autoId
  const hintId = `${inputId}-hint`
  const errorId = `${inputId}-error`
  const describedBy = [hint ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined
  return <div className="field"><label className="field-label" htmlFor={inputId}>{label}</label><div className={`text-control ${error ? 'has-error' : ''} ${className}`}><input id={inputId} className="text-input" type="number" aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...props} />{unit && <span className="input-unit">{unit}</span>}</div>{hint && <span className="field-hint" id={hintId}>{hint}</span>}{error && <ErrorText id={errorId} message={error} />}</div>
}

export function TextInput({ label, hint, error, className = '', id, copyable = false, mono = false, ...props }: InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: string; error?: string; copyable?: boolean; mono?: boolean }) {
  const autoId = useId()
  const inputId = id ?? autoId
  const hintId = `${inputId}-hint`
  const errorId = `${inputId}-error`
  const notify = useNotify()
  const [show, setShow] = useState(false)
  const [copied, setCopied] = useState(false)
  const isPassword = props.type === 'password'
  const type = isPassword && show ? 'text' : props.type
  const describedBy = [props['aria-describedby'], hint ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined
  const copy = async () => {
    try { await navigator.clipboard.writeText(String(props.value ?? props.defaultValue ?? '')); setCopied(true); window.setTimeout(() => setCopied(false), 1600) } catch { notify('Copy failed. Select the value and copy it manually.', true) }
  }
  const control = <div className={`text-control ${error ? 'has-error' : ''} ${mono ? 'mono-control' : ''} ${className}`}><input id={inputId} className="text-input" aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...props} type={type} />{isPassword && <button type="button" className="field-action" aria-label={show ? 'Hide value' : 'Show value'} onClick={() => setShow(value => !value)}>{show ? <IconEyeOff size={15} aria-hidden="true" /> : <IconEye size={15} aria-hidden="true" />}</button>}{copyable && <button type="button" className="field-action" aria-label={copied ? 'Copied' : 'Copy value'} onClick={() => void copy()}>{copied ? <IconCheck size={15} aria-hidden="true" /> : <IconCopy size={15} aria-hidden="true" />}</button>}</div>
  if (!label) return <>{control}{error ? <ErrorText id={errorId} message={error} /> : null}</>
  return <div className="field"><label className="field-label" htmlFor={inputId}>{label}</label>{control}{hint && <span className="field-hint" id={hintId}>{hint}</span>}{error ? <ErrorText id={errorId} message={error} /> : null}</div>
}

export function TextArea({ label, hint, error, className = '', id, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; hint?: string; error?: string }) {
  const autoId = useId()
  const inputId = id ?? autoId
  const hintId = `${inputId}-hint`
  const errorId = `${inputId}-error`
  const describedBy = [props['aria-describedby'], hint ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined
  const control = <div className={`text-control ${error ? 'has-error' : ''} ${className}`}><textarea id={inputId} className="text-input text-area" aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...props} /></div>
  if (!label) return <>{control}{error ? <ErrorText id={errorId} message={error} /> : null}</>
  return <div className="field"><label className="field-label" htmlFor={inputId}>{label}</label>{control}{hint && <span className="field-hint" id={hintId}>{hint}</span>}{error ? <ErrorText id={errorId} message={error} /> : null}</div>
}

export function ErrorText({ message, id }: { message: string; id?: string }) {
  if (!message) return null
  return <div id={id} className="form-error" role="alert" aria-live="assertive">{message}</div>
}

export function Badge({ children, tone = 'neutral', dot = tone !== 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'indigo'; dot?: boolean }) {
  return <span className={`badge badge-${tone}`}>{dot && <span className="badge-dot" aria-hidden="true" />}{children}</span>
}

export function PageHeader({ eyebrow, title, description, children }: { eyebrow: string; title: string; description: string; children?: ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{children && <div className="heading-actions">{children}</div>}</div>
}

export function EmptyState({ icon, title, description, children, headingLevel = 2 }: { icon: ReactNode; title: string; description: string; children?: ReactNode; headingLevel?: 2 | 3 }) {
  const Heading = headingLevel === 3 ? 'h3' : 'h2'
  return <div className="empty-state" role="status"><div className="empty-icon">{icon}</div><Heading>{title}</Heading><p>{description}</p>{children}</div>
}

export function Card({ children, className = '', as: Tag = 'section', ...props }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'article' | 'aside' } & React.HTMLAttributes<HTMLElement>) {
  return <Tag className={cx('card', className)} {...props}>{children}</Tag>
}

export function CardHeader({ children, className = '', ...props }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('card-heading', className)} {...props}>{children}</div>
}

export function CardBody({ children, className = '', ...props }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('card-body', className)} {...props}>{children}</div>
}

export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className="sr-only">{children}</span>
}

const modalStack: string[] = []
let modalLockCount = 0
let bodyOverflowBeforeModals = ''

const ModalCloseContext = createContext<() => void>(() => {})
export const useModalClose = () => useContext(ModalCloseContext)

export function Modal({ title, description, children, onClose, wide = false, drawer = false, className = '', bare = false, initialFocusRef }: { title: string; description?: string; children: ReactNode; onClose: () => void; wide?: boolean; drawer?: boolean; className?: string; bare?: boolean; initialFocusRef?: RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  const modalId = useId()
  closeRef.current = onClose
  const titleId = useId()
  const descriptionId = useId()
  const [closing, setClosing] = useState(false)
  const closingRef = useRef(false)
  const exitTimer = useRef<number | null>(null)
  const touchStartY = useRef<number | null>(null)
  const requestClose = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    setClosing(true)
    exitTimer.current = window.setTimeout(() => closeRef.current(), 140)
  }, [])
  useLayoutEffect(() => {
    modalStack.push(modalId)
    const previous = document.activeElement as HTMLElement | null
    if (modalLockCount === 0) bodyOverflowBeforeModals = document.body.style.overflow
    modalLockCount += 1
    document.body.style.overflow = 'hidden'
    const focusable = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]') ?? []).filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0)
    const timer = window.setTimeout(() => (initialFocusRef?.current ?? focusable()[0] ?? ref.current)?.focus(), 0)
    const handleKey = (event: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== modalId) return
      if (event.key === 'Escape') { event.preventDefault(); requestClose() }
      if (event.key === 'Tab') {
        const elements = focusable()
        const first = elements[0]
        const last = elements[elements.length - 1]
        if (!first) { event.preventDefault(); ref.current?.focus(); return }
        if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => { if (exitTimer.current !== null) window.clearTimeout(exitTimer.current); window.clearTimeout(timer); modalStack.splice(modalStack.indexOf(modalId), 1); modalLockCount = Math.max(0, modalLockCount - 1); if (modalLockCount === 0) document.body.style.overflow = bodyOverflowBeforeModals; document.removeEventListener('keydown', handleKey); previous?.focus() }
  }, [modalId, initialFocusRef, requestClose])
  return createPortal(<div className={`modal-backdrop ${drawer ? 'drawer-backdrop' : ''} ${closing ? 'is-closing' : ''}`} onMouseDown={event => { if (event.target === event.currentTarget) requestClose() }}><div className={`modal ${wide ? 'modal-wide' : ''} ${drawer ? 'modal-drawer' : ''} ${closing ? 'is-closing' : ''} ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined} ref={ref} tabIndex={-1} onTouchStart={event => { if (!drawer && ref.current && ref.current.scrollTop <= 8) touchStartY.current = event.touches[0]?.clientY ?? null }} onTouchEnd={event => { if (drawer || touchStartY.current === null) return; const delta = (event.changedTouches[0]?.clientY ?? touchStartY.current) - touchStartY.current; touchStartY.current = null; if (delta > 80) requestClose() }}><span className="modal-handle" aria-hidden="true" />{!bare && <div className="modal-header"><div><h2 id={titleId}>{title}</h2>{description && <p id={descriptionId}>{description}</p>}</div><IconButton label="Close dialog" onClick={requestClose}><IconX size={20} aria-hidden="true" /></IconButton></div>}{bare && <h2 id={titleId} className="sr-only">{title}</h2>}<ModalCloseContext.Provider value={requestClose}>{children}</ModalCloseContext.Provider></div></div>, document.body)
}

export function ModalCancel({ children = 'Cancel', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const close = useModalClose()
  return <Button {...props} onClick={close}>{children}</Button>
}

export function ConfirmDialog({ title, description, onConfirm, onClose, action = 'Delete' }: { title: string; description: string; onConfirm: () => void; onClose: () => void; action?: string }) {
  const [error, setError] = useState('')
  return <Modal title={title} description={description} onClose={onClose}><ErrorText message={error} /><div className="modal-actions"><ModalCancel /><Button variant="danger" onClick={() => { try { onConfirm(); onClose() } catch (cause) { setError(errorMessage(cause)) } }}>{action}</Button></div></Modal>
}

export type NoticeAction = { label: string; run: () => void }
export type NoticeItem = { message: string; error: boolean; id: number; at: number }
type NoticeValue = (message: string, error?: boolean, action?: NoticeAction) => void
const NoticeContext = createContext<NoticeValue>(() => {})
const NoticeHistoryContext = createContext<{ items: NoticeItem[]; clear: () => void; unread: number; markRead: () => void }>({ items: [], clear: () => {}, unread: 0, markRead: () => {} })
export function NoticeProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<{ message: string; error: boolean; id: number; action?: NoticeAction } | null>(null)
  const [history, setHistory] = useState<NoticeItem[]>([])
  const [unread, setUnread] = useState(0)
  const [paused, setPaused] = useState(false)
  const notify = useCallback<NoticeValue>((message, error = false, action) => {
    const id = Date.now() + Math.random()
    setNotice({ message, error, id, action })
    setHistory(current => [{ message, error, id, at: Date.now() }, ...current].slice(0, 30))
    setUnread(current => current + 1)
  }, [])
  useEffect(() => {
    if (!notice || paused || document.hidden) return
    const timer = window.setTimeout(() => setNotice(null), notice.action ? 9000 : 6000)
    return () => window.clearTimeout(timer)
  }, [notice, paused])
  useEffect(() => {
    const visibility = () => { if (!document.hidden) setPaused(false) }
    document.addEventListener('visibilitychange', visibility)
    return () => document.removeEventListener('visibilitychange', visibility)
  }, [])
  const historyValue = { items: history, clear: () => setHistory([]), unread, markRead: () => setUnread(0) }
  return <NoticeHistoryContext.Provider value={historyValue}><NoticeContext.Provider value={notify}>{children}<div className="toast-region" role={notice?.error ? 'alert' : 'status'} aria-live={notice?.error ? 'assertive' : 'polite'} aria-atomic="true" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocusCapture={() => setPaused(true)} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false) }}>{notice && <div className={`toast ${notice.error ? 'toast-error' : ''}`}>{notice.error ? <IconInfoCircle size={20} aria-hidden="true" /> : <IconCheck size={20} aria-hidden="true" />}<span>{notice.message}</span>{notice.action && <button type="button" className="toast-action" onClick={() => { notice.action?.run(); setNotice(null) }}>{notice.action.label}</button>}<IconButton label="Dismiss notification" onClick={() => setNotice(null)}><IconX size={16} aria-hidden="true" /></IconButton></div>}</div></NoticeContext.Provider></NoticeHistoryContext.Provider>
}
export const useNotify = () => useContext(NoticeContext)
export const useNotices = () => useContext(NoticeHistoryContext)
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.'
export const formatDate = (value: number | string) => new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
export const formatTime = (value: number | string) => new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
export const formatNumber = (value: number) => new Intl.NumberFormat().format(value)
export const formatLimit = (value: number) => Number.isFinite(value) ? formatNumber(value) : 'Unlimited'

export function useWorkspace() {
  const store = useStore()
  const user = store.users.find(item => item.id === store.currentUserId)
  const memberProjectIds = new Set(store.projectMembers.filter(item => item.userId === user?.id).map(item => item.projectId))
  const projects = store.projects.filter(item => item.ownerId === user?.id || memberProjectIds.has(item.id))
  const ids = new Set(projects.map(item => item.id))
  return { store, user, projects, scripts: store.scripts.filter(item => ids.has(item.projectId)), keys: store.keys.filter(item => ids.has(item.projectId)) }
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return <button type="button" className={`toggle ${checked ? 'is-on' : ''}`} role="switch" aria-checked={checked} aria-label={label} onClick={onChange}><span className="toggle-thumb" /></button>
}

const THEMES: { id: ThemeId; label: string; bg: string; card: string; accent: string; wide?: boolean }[] = [
  { id: 'dark', label: 'Dark', bg: '#000000', card: '#121212', accent: '#F5F5F5' },
  { id: 'light', label: 'Light', bg: '#F6F7F8', card: '#FFFFFF', accent: '#111113' },
  { id: 'slate', label: 'Slate', bg: '#0B0F17', card: '#1E293B', accent: '#60A5FA' },
  { id: 'graphite', label: 'Graphite', bg: '#111110', card: '#21211E', accent: '#E5E0D5' },
  { id: 'system', label: 'System', bg: '#000000', card: '#FFFFFF', accent: '#A1A1AA', wide: true },
]

export function ThemePicker() {
  const theme = useStore(s => s.theme)
  const setTheme = useStore(s => s.setTheme)
  const notify = useNotify()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const presence = usePresence(open)
  useEffect(() => {
    if (!open) return
    ref.current?.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="true"]')?.focus()
    const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() } }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', key) }
  }, [open])
  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const radios = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
    const index = radios.indexOf(document.activeElement as HTMLButtonElement)
    if (index < 0) return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? radios.length - 1 : (index + (event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1) + radios.length) % radios.length
    radios[next]?.focus()
  }
  const triggerIcon = theme === 'light' ? <IconSun size={19} aria-hidden="true" /> : theme === 'system' ? <IconDeviceDesktop size={19} aria-hidden="true" /> : <IconMoon size={19} aria-hidden="true" />
  return <div className="theme-picker" ref={ref} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <IconButton ref={trigger} label="Change appearance" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(value => !value)}>{triggerIcon}</IconButton>
    {presence.mounted && <div className="theme-popover" data-state={presence.state} aria-hidden={presence.state === 'closed' || undefined} role="dialog" aria-label="Appearance" onKeyDown={onMenuKeyDown}>
      <div className="theme-popover-header">
        <span className="theme-popover-title">Appearance</span>
        <span className="theme-popover-badge">{theme}</span>
      </div>
      <div className="appearance-group" role="radiogroup" aria-label="Theme">
        {THEMES.map(item => {
          const selected = theme === item.id
          return <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={`${item.label} theme`}
            className={cx('appearance-option', item.wide && 'appearance-option-wide', selected && 'selected')}
            onClick={() => { try { setTheme(item.id); setOpen(false); trigger.current?.focus() } catch (cause) { notify(errorMessage(cause), true) } }}
          >
            {!item.wide && <span className="appearance-preview" style={{ background: item.bg }}>
              <span className="appearance-preview-card" style={{ background: item.card }} />
              <span className="appearance-preview-dot" style={{ background: item.accent }} />
            </span>}
            <span className="appearance-option-meta">
              <span className="appearance-option-label">
                {item.wide && <IconDeviceDesktop size={14} aria-hidden="true" />}
                <span>{item.label}</span>
              </span>
              {selected && <IconCheck size={14} className="appearance-check" aria-hidden="true" />}
            </span>
          </button>
        })}
      </div>
    </div>}
  </div>
}

export async function readLuaFile(file: File) {
  if (!/\.(lua|luau)$/i.test(file.name)) throw new Error('Choose a .lua or .luau file.')
  if (file.size > 2621440) throw new Error('Your file is too large. The maximum size is 2.5 MB.')
  if (file.size === 0) throw new Error('Your file is empty. Choose a file with Lua source.')
  const source = await file.text()
  if (!source.trim()) throw new Error('Your file must contain Lua source.')
  return source
}

export function FileUpload({ onFile, busy = false, compact = false, label = 'Choose a Lua file' }: { onFile: (file: File) => void; busy?: boolean; compact?: boolean; label?: string }) {
  return <label className={`file-upload ${compact ? 'compact' : ''} ${busy ? 'disabled' : ''}`}><IconUpload size={compact ? 20 : 30} stroke={1.75} aria-hidden="true" /><span className="upload-title">{label}</span>{!compact && <span className="field-hint">.lua or .luau · Up to 2.5 MB</span>}<input type="file" aria-label={label} accept=".lua,.luau" disabled={busy} onChange={event => { const file = event.target.files?.[0]; if (file) onFile(file); event.target.value = '' }} /></label>
}

export function downloadFile(content: string, filename: string, type = 'text/plain') {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 100) || 'download.txt'
  const url = URL.createObjectURL(new Blob([content], { type }))
  const anchor = document.createElement('a')
  try { anchor.href = url; anchor.download = safeName; document.body.append(anchor); anchor.click() } finally { anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000) }
}

export function SelectIcon() { return <IconChevronDown size={16} aria-hidden="true" /> }

export type SelectOption = { value: string; label: string }

export function Select({ value, onChange, options, label, disabled = false, className = '', searchable = false, id, 'aria-describedby': describedBy, 'aria-invalid': invalid }: {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  label?: string
  disabled?: boolean
  className?: string
  searchable?: boolean
  id?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const [position, setPosition] = useState({ top: 0, left: 0, width: 0, above: false })
  const autoId = useId()
  const triggerId = id ?? autoId
  const listId = `${triggerId}-listbox`
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popover = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const presence = usePresence(open)
  const filtered = options.filter(option => option.label.toLowerCase().includes(query.toLowerCase()))
  const current = options.find(option => option.value === value)
  useLayoutEffect(() => {
    if (!open) return
    const selected = filtered.findIndex(option => option.value === value)
    setHighlight(selected >= 0 ? selected : 0)
    if (searchable) search.current?.focus()
    const place = () => {
      const rect = trigger.current?.getBoundingClientRect()
      if (!rect) return
      const height = popover.current?.offsetHeight ?? 280
      const gap = 8
      const width = Math.min(Math.max(rect.width, 200), window.innerWidth - gap * 2)
      const left = Math.min(Math.max(gap, rect.left), window.innerWidth - width - gap)
      const above = rect.bottom + gap + height > window.innerHeight && rect.top > height + gap
      const top = above ? Math.max(gap, rect.top - height - gap) : Math.min(rect.bottom + gap, Math.max(gap, window.innerHeight - height - gap))
      setPosition({ top, left, width, above })
    }
    const outside = (event: MouseEvent) => {
      const target = event.target as Node
      if (!root.current?.contains(target) && !popover.current?.contains(target)) setOpen(false)
    }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setOpen(false); trigger.current?.focus() } }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', key)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', key) }
  }, [open, presence.mounted])
  useEffect(() => {
    if (!open || !searchable) return
    popover.current?.querySelector<HTMLElement>(`#${CSS.escape(`${listId}-${highlight}`)}`)?.scrollIntoView({ block: 'nearest' })
  }, [highlight, listId, open, searchable])
  const choose = (option: SelectOption) => { onChange(option.value); setOpen(false); setQuery(''); trigger.current?.focus() }
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'Tab') { setOpen(false); return }
    if (event.key === 'Home' && open) { event.preventDefault(); setHighlight(0) }
    else if (event.key === 'End' && open) { event.preventDefault(); setHighlight(Math.max(0, filtered.length - 1)) }
    else if (event.key === 'ArrowDown') { event.preventDefault(); if (!open) setOpen(true); else if (filtered.length) setHighlight(index => (index + 1) % filtered.length) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); if (!open) setOpen(true); else if (filtered.length) setHighlight(index => (index - 1 + filtered.length) % filtered.length) }
    else if (event.key === 'Enter' && open && filtered[highlight]) { event.preventDefault(); choose(filtered[highlight]!) }
    else if (event.key === 'Escape' && open) { event.preventDefault(); setOpen(false); trigger.current?.focus() }
  }
  const popup = presence.mounted && createPortal(<div ref={popover} data-state={presence.state} aria-hidden={presence.state === 'closed' || undefined} className={`select-popover ${position.above ? 'opens-up' : ''}`} style={{ position: 'fixed', top: position.top, left: position.left, width: position.width }} role="listbox" id={listId} aria-label={label ?? 'Options'} onKeyDown={onKeyDown}>
    {searchable && <input ref={search} className="select-search" value={query} onChange={event => { setQuery(event.target.value); setHighlight(0) }} placeholder="Filter…" aria-label={`Filter ${label ?? 'options'}`} aria-controls={listId} aria-activedescendant={filtered[highlight] ? `${listId}-${highlight}` : undefined} aria-autocomplete="list" autoComplete="off" />}
    {filtered.length ? filtered.map((option, index) => <button type="button" key={option.value} id={`${listId}-${index}`} role="option" aria-selected={option.value === value} tabIndex={-1} className={`select-option ${option.value === value ? 'selected' : ''} ${index === highlight ? 'highlight' : ''}`} onMouseEnter={() => setHighlight(index)} onClick={() => choose(option)}><span className="select-option-check" aria-hidden="true">{option.value === value ? <IconCheck size={13} stroke={2.5} aria-hidden="true" /> : null}</span><span>{option.label}</span></button>) : <div className="select-empty" role="status">No options</div>}
  </div>, document.body)
  return <div className={`custom-select ${className}`} ref={root} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget) && !popover.current?.contains(event.relatedTarget)) setOpen(false)
  }}>
    <button ref={trigger} id={id} type="button" className={`select-trigger ${open ? 'is-open' : ''}`} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-activedescendant={open && !searchable && filtered[highlight] ? `${listId}-${highlight}` : undefined} aria-label={label ? `${label}: ${current?.label ?? value}` : current?.label ?? value} aria-describedby={describedBy} aria-invalid={invalid} disabled={disabled} onClick={() => setOpen(value => !value)} onKeyDown={onKeyDown}>
      <span className="select-value">{current?.label ?? value}</span>
      <span className="select-chevron"><SelectIcon /></span>
    </button>
    {popup}
  </div>
}

export function Checkbox({ checked, onChange, label, disabled = false, id }: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  disabled?: boolean
  id?: string
}) {
  const autoId = useId()
  const inputId = id ?? autoId
  return <label className={`custom-checkbox ${disabled ? 'is-disabled' : ''}`} htmlFor={inputId}>
    <input id={inputId} type="checkbox" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />
    <span className="checkbox-box"><span className="checkbox-tick"><IconCheck size={12} stroke={2.5} aria-hidden="true" /></span></span>
    <span className="checkbox-label-text">{label}</span>
  </label>
}

export function Slider({ value, onChange, min = 0, max = 100, step = 1, label, disabled = false }: {
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  label?: string
  disabled?: boolean
}) {
  const percent = max === min ? 0 : ((value - min) / (max - min)) * 100
  return <div className={`custom-slider ${disabled ? 'is-disabled' : ''}`}>
    <div className="slider-track"><div className="slider-fill" style={{ width: `${percent}%` }} /></div>
    <span className="slider-thumb" style={{ left: `${percent}%` }} />
    <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} aria-label={label ?? 'Adjust value'} aria-valuetext={`${value}`} onChange={event => onChange(Number(event.target.value))} />
  </div>
}

export function Tabs({ value, onChange, options, label, panelId }: {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string; icon?: ReactNode }[]
  label: string
  panelId?: string
}) {
  const autoId = useId()
  const baseId = panelId ?? autoId
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const listRef = useRef<HTMLDivElement>(null)
  const [pill, setPill] = useState({ x: 0, width: 0, opacity: 0 })
  const selectedIndex = options.findIndex(option => option.value === value)
  const placePill = useCallback(() => {
    const list = listRef.current
    const selected = refs.current[selectedIndex]
    if (!list || !selected) { setPill(current => ({ ...current, opacity: 0 })); return }
    setPill({ x: selected.offsetLeft + 4, width: Math.max(0, selected.offsetWidth - 8), opacity: 1 })
  }, [selectedIndex])
  useLayoutEffect(() => { placePill() }, [placePill, options])
  useEffect(() => {
    if (selectedIndex < 0) return
    refs.current[selectedIndex]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    placePill()
  }, [selectedIndex, placePill])
  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const observer = new ResizeObserver(placePill)
    observer.observe(list)
    window.addEventListener('resize', placePill)
    return () => { observer.disconnect(); window.removeEventListener('resize', placePill) }
  }, [placePill])
  const move = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : event.key === 'Home' ? -index : event.key === 'End' ? options.length - 1 - index : 0
    if (!delta) return
    event.preventDefault()
    const next = (index + delta + options.length) % options.length
    onChange(options[next]!.value)
    refs.current[next]?.focus()
  }
  return <div className="account-tabs" ref={listRef} role="tablist" aria-label={label} aria-orientation="horizontal">
    <span className="tab-pill" aria-hidden="true" style={{ width: pill.width, opacity: pill.opacity, transform: `translateX(${pill.x}px)` }} />
    {options.map((option, index) => {
      const selected = option.value === value
      return <button key={option.value} ref={element => { refs.current[index] = element }} id={`${baseId}-tab-${option.value}`} type="button" role="tab" aria-selected={selected} aria-controls={`${baseId}-panel-${option.value}`} tabIndex={selected ? 0 : -1} className={`account-tab ${selected ? 'selected' : ''}`} onClick={() => onChange(option.value)} onKeyDown={event => move(event, index)}>
        {option.icon}{option.label}
      </button>
    })}
  </div>
}

export function SegmentedControl({ value, onChange, options, label, labelledBy, className = '', disabled = false }: {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  label: string
  labelledBy?: string
  className?: string
  disabled?: boolean
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const listRef = useRef<HTMLDivElement>(null)
  const [pill, setPill] = useState({ x: 0, width: 0, opacity: 0 })
  const selectedIndex = options.findIndex(option => option.value === value)
  const placePill = useCallback(() => {
    const selected = refs.current[selectedIndex]
    if (!selected) { setPill(current => ({ ...current, opacity: 0 })); return }
    setPill({ x: selected.offsetLeft + 3, width: Math.max(0, selected.offsetWidth - 6), opacity: 1 })
  }, [selectedIndex])
  useLayoutEffect(() => { placePill() }, [placePill, options])
  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const observer = new ResizeObserver(placePill)
    observer.observe(list)
    window.addEventListener('resize', placePill)
    return () => { observer.disconnect(); window.removeEventListener('resize', placePill) }
  }, [placePill])
  return <div ref={listRef} className={`segmented ${className}`.trim()} role="group" aria-label={labelledBy ? undefined : label} aria-labelledby={labelledBy}>
    <span className="segmented-pill" aria-hidden="true" style={{ width: pill.width, opacity: pill.opacity, transform: `translateX(${pill.x}px)` }} />
    {options.map((option, index) => <button key={option.value} ref={element => { refs.current[index] = element }} type="button" aria-pressed={option.value === value} disabled={disabled} className={option.value === value ? 'selected' : ''} onClick={() => onChange(option.value)}><span>{option.label}</span></button>)}
  </div>
}

export function formatCount(count: number, singular: string, plural = `${singular}s`): string {
  return `${count.toLocaleString()} ${count === 1 ? singular : plural}`
}
