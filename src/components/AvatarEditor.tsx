import { useRef, useState, type ChangeEvent } from 'react'
import { IconCamera, IconTrash, IconUpload } from '@tabler/icons-react'
import { useStore } from '../lib/store'
import { Button, ErrorText, Field, IconButton, Modal, TextInput, errorMessage, useNotify } from './ui'

export function AvatarDisplay({ name, avatar, size = 58, editable = false, onEdit }: {
  name: string
  avatar: string
  size?: number
  editable?: boolean
  onEdit?: () => void
}) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.33) }
  const content = avatar ? <img src={avatar} alt="" className="avatar-image" loading="lazy" decoding="async" /> : name.slice(0, 2).toUpperCase()
  if (!editable) return <span className={`avatar ${size >= 50 ? 'profile-avatar' : ''}`} style={style}>{content}</span>
  return <button type="button" className="avatar avatar-editable" style={style} onClick={onEdit} aria-label="Change profile picture" title="Change profile picture">{content}<span className="avatar-camera"><IconCamera size={14} aria-hidden="true" /></span></button>
}

export function AvatarEditor({ onClose }: { onClose: () => void }) {
  const setAvatar = useStore(state => state.setAvatar)
  const user = useStore(state => state.users.find(item => item.id === state.currentUserId))
  const [url, setUrl] = useState(user?.avatar && !user.avatar.startsWith('data:') ? user.avatar : '')
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const notify = useNotify()
  if (!user) return null
  const apply = (value: string, message: string) => {
    setError('')
    try { setAvatar(value); notify(message); onClose() } catch (cause) { setError(errorMessage(cause)) }
  }
  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!/^image\/(png|jpeg|jpg|gif|webp|avif)$/.test(file.type)) { setError('Choose a PNG, JPEG, GIF, WebP or AVIF image.'); return }
    if (file.size > 250000) { setError('Image must be under 250 KB.'); return }
    const reader = new FileReader()
    reader.onload = () => { if (typeof reader.result === 'string') apply(reader.result, 'Profile picture updated.') }
    reader.onerror = () => setError('Could not read that image.')
    reader.readAsDataURL(file)
  }
  return <Modal title="Profile picture" description="Upload an image or paste an HTTPS image URL. Discord avatars are not loaded automatically — paste a Discord image URL if you want one." onClose={onClose}>
    <div className="form-stack">
      <div className="avatar-preview"><AvatarDisplay name={user.name} avatar={user.avatar} size={64} /><div><strong>{user.name}</strong><span className="small muted">{user.avatar ? 'Custom picture set' : 'Using initials'}</span></div></div>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif" hidden onChange={onFile} />
      <Button onClick={() => fileRef.current?.click()}><IconUpload size={16} aria-hidden="true" />Upload image</Button>
      <TextInput label="Or paste an image URL" placeholder="https://cdn.example.com/avatar.png" value={url} onChange={event => setUrl(event.target.value)} />
      <ErrorText message={error} />
      <div className="modal-actions">
        {user.avatar && <Button onClick={() => apply('', 'Profile picture removed.')}><IconTrash size={16} aria-hidden="true" />Remove</Button>}
        <Button variant="primary" disabled={!url.trim()} onClick={() => apply(url.trim(), 'Profile picture updated.')}>Save URL</Button>
      </div>
    </div>
  </Modal>
}
