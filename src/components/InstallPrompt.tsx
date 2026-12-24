import { useEffect, useState } from 'react'
import { IconDownload } from '@tabler/icons-react'
import { IconButton } from './ui'

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

export function InstallPrompt() {
  const [event, setEvent] = useState<InstallEvent | null>(null)
  useEffect(() => {
    const onPrompt = (raw: Event) => { raw.preventDefault(); setEvent(raw as InstallEvent) }
    const onInstalled = () => setEvent(null)
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => { window.removeEventListener('beforeinstallprompt', onPrompt); window.removeEventListener('appinstalled', onInstalled) }
  }, [])
  if (!event) return null
  return <IconButton label="Install app" onClick={async () => { try { await event.prompt(); await event.userChoice } catch {} setEvent(null) }}><IconDownload size={19} aria-hidden="true" /></IconButton>
}
