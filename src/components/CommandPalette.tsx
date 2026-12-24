import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { IconArrowRight, IconCode, IconCommand, IconFilePlus, IconKey, IconLayoutDashboard, IconMoon, IconSearch, IconSettings, IconSparkles, IconSun, IconUsers, IconX } from '@tabler/icons-react'
import { useStore } from '../lib/store'
import { Modal } from './ui'

type Command = { id: string; label: string; hint: string; icon: typeof IconSearch; run: () => void }

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const theme = useStore(state => state.theme)
  const setTheme = useStore(state => state.setTheme)
  const role = useStore(state => state.users.find(user => user.id === state.currentUserId)?.role)
  const logout = useStore(state => state.logout)

  const commands = useMemo<Command[]>(() => {
    const go = (to: string) => () => { navigate(to); onClose() }
    const list: Command[] = [
      { id: 'overview', label: 'Go to Overview', hint: 'Workspace', icon: IconLayoutDashboard, run: go('/app') },
      { id: 'scripts', label: 'Go to Scripts', hint: 'Workspace', icon: IconCode, run: go('/app/scripts') },
      { id: 'keys', label: 'Go to Keys', hint: 'Workspace', icon: IconKey, run: go('/app/keys') },
      { id: 'obfuscator', label: 'Go to Obfuscator', hint: 'Workspace', icon: IconSparkles, run: go('/app/obfuscator') },
      { id: 'account', label: 'Go to Account', hint: 'Workspace', icon: IconSettings, run: go('/app/account') },
      { id: 'new-project', label: 'Create a project', hint: 'Action', icon: IconFilePlus, run: go('/app/scripts?create=1') },
      { id: 'new-keys', label: 'Generate keys', hint: 'Action', icon: IconKey, run: go('/app/keys?create=1') },
      { id: 'docs', label: 'Open documentation', hint: 'Resources', icon: IconSearch, run: go('/docs') },
      { id: 'getkey', label: 'Open key page', hint: 'Resources', icon: IconKey, run: go('/getkey') },
      { id: 'status', label: 'Service status', hint: 'Resources', icon: IconLayoutDashboard, run: go('/status') },
      { id: 'theme-dark', label: 'Theme: Dark', hint: 'Appearance', icon: IconMoon, run: () => { setTheme('dark'); onClose() } },
      { id: 'theme-light', label: 'Theme: Light', hint: 'Appearance', icon: IconSun, run: () => { setTheme('light'); onClose() } },
      { id: 'theme-slate', label: 'Theme: Slate', hint: 'Appearance', icon: IconMoon, run: () => { setTheme('slate'); onClose() } },
      { id: 'theme-graphite', label: 'Theme: Graphite', hint: 'Appearance', icon: IconMoon, run: () => { setTheme('graphite'); onClose() } },
      { id: 'theme-system', label: 'Theme: System', hint: 'Appearance', icon: IconSparkles, run: () => { setTheme('system'); onClose() } },
      { id: 'logout', label: 'Sign out', hint: 'Session', icon: IconX, run: () => { logout(); onClose(); navigate('/') } },
    ]
    if (role === 'owner') list.splice(5, 0, { id: 'owner', label: 'Go to Owner panel', hint: 'Owner', icon: IconUsers, run: go('/app/owner') })
    return list
  }, [navigate, onClose, role, setTheme, theme, logout])

  const filtered = commands.filter(command => `${command.label} ${command.hint}`.toLowerCase().includes(query.toLowerCase()))

  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => { setActive(0) }, [query])
  useEffect(() => { setActive(current => Math.min(current, Math.max(0, filtered.length - 1))) }, [filtered.length])

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (!filtered.length) return
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive(current => Math.min(current + 1, filtered.length - 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(current => Math.max(current - 1, 0)) }
    else if (event.key === 'Home') { event.preventDefault(); setActive(0) }
    else if (event.key === 'End') { event.preventDefault(); setActive(filtered.length - 1) }
    else if (event.key === 'Enter') { event.preventDefault(); filtered[active]?.run() }
  }

  return <Modal title="Command palette" onClose={onClose} bare className="command-modal" initialFocusRef={input}>
    <div className="command-panel" onKeyDown={onKeyDown}>
      <div className="command-search"><IconSearch size={18} aria-hidden="true" /><input ref={input} role="combobox" aria-expanded="true" aria-autocomplete="list" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search commands and pages…" aria-label="Search commands" aria-controls="command-results" aria-activedescendant={filtered[active] ? `command-${filtered[active]!.id}` : undefined} /><span className="command-esc">ESC</span></div>
      <div className="command-list" id="command-results" role="listbox" aria-label="Commands">{filtered.length ? filtered.map((command, index) => <button type="button" id={`command-${command.id}`} key={command.id} role="option" aria-selected={index === active} tabIndex={-1} className={`command-item ${index === active ? 'active' : ''}`} onMouseEnter={() => setActive(index)} onClick={command.run}><command.icon size={17} aria-hidden="true" /><span>{command.label}</span><small>{command.hint}</small><IconArrowRight size={14} aria-hidden="true" /></button>) : <div className="command-empty" role="status">No matching commands</div>}</div>
      <div className="command-footer"><span><IconCommand size={13} aria-hidden="true" />K to open</span><span>↑↓ navigate · Enter select</span></div>
    </div>
  </Modal>
}
