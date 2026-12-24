import { useEffect, useId, useRef, useState } from 'react'
import { IconBell, IconCheck, IconInfoCircle, IconTrash } from '@tabler/icons-react'
import { usePresence } from '../lib/motion'
import { Card, IconButton, formatTime, useNotices } from './ui'

export function NotificationCenter() {
  const { items, clear, unread, markRead } = useNotices()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popoverId = useId()
  const presence = usePresence(open)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => { if (root.current && !root.current.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() } }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape) }
  }, [open])

  return <div className="notice-center" ref={root} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <IconButton ref={trigger} label={`Notifications${unread ? `, ${unread > 9 ? '9+' : unread} unread` : ''}`} className={open ? 'selected' : ''} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popoverId : undefined} onClick={() => { setOpen(value => !value); markRead() }}><IconBell size={19} aria-hidden="true" />{unread > 0 && <span className="notice-count">{unread > 9 ? '9+' : unread}</span>}</IconButton>
    {presence.mounted && <Card as="div" id={popoverId} data-state={presence.state} aria-hidden={presence.state === 'closed' || undefined} className="notice-popover" role="dialog" aria-label="Notifications"><div className="notice-popover-head"><div><strong>Notifications</strong><span className="small muted">{items.length} recent</span></div><IconButton label="Clear notifications" onClick={clear}><IconTrash size={16} aria-hidden="true" /></IconButton></div><div className="notice-list">{items.length ? items.map(item => <div className={`notice-item ${item.error ? 'notice-item-error' : ''}`} key={item.id}>{item.error ? <IconInfoCircle size={16} aria-hidden="true" /> : <IconCheck size={16} aria-hidden="true" />}<div><span>{item.message}</span><small>{formatTime(item.at)}</small></div></div>) : <div className="notice-empty" role="status">No notifications yet.</div>}</div></Card>}
  </div>
}
