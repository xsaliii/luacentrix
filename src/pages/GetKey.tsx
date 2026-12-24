import { useEffect, useRef, useState, type ReactNode } from 'react'
import { IconArrowRight, IconCheck, IconClipboard, IconKey, IconLock, IconShieldCheck } from '@tabler/icons-react'
import PublicShell from '../components/PublicShell'
import { Button, Card, CardHeader, LinkButton, NumberInput, SegmentedControl, TextInput, useNotify } from '../components/ui'
import { useStore } from '../lib/store'
import { isApiConfigured } from '../lib/api'
import { ProviderIcon } from '../components/ProviderIcon'

const providers = ['Linkvertise', 'LootLabs', 'Custom'] as const

function makeSteps(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    provider: providers[index % providers.length],
    label: `Checkpoint ${index + 1}`,
  }))
}

export default function GetKey() {
  const [count, setCount] = useState(3)
  const [steps, setSteps] = useState(makeSteps(3))
  const [done, setDone] = useState<number[]>([])
  const [busy, setBusy] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)
  const [hours, setHours] = useState(24)
  const [hwid, setHwid] = useState(() => (typeof window !== 'undefined' ? (new URLSearchParams(window.location.search).get('hwid') || '').slice(0, 60) : ''))
  const [issuedKey, setIssuedKey] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  const reveal = useRef<HTMLDivElement>(null)
  const issuedRef = useRef(false)
  const notify = useNotify()
  const projectId = useStore(state => state.projects[0]?.id)
  const currentUserId = useStore(state => state.currentUserId)
  const enterWorkspace = useStore(state => state.enterWorkspace)
  const generateKeys = useStore(state => state.generateKeys)
  const apiConfigured = isApiConfigured()
  const complete = done.length === steps.length
  const hwidValid = hwid.trim().length > 0 && hwid.trim().toLowerCase() !== 'unknown'
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current) }, [])
  useEffect(() => { if (issuedKey) reveal.current?.focus() }, [issuedKey])
  useEffect(() => {
    if (!complete || !hwidValid || issuedRef.current || apiConfigured || !projectId) return
    try {
      if (!currentUserId) enterWorkspace()
      const [value] = generateKeys(projectId, 1, hours, 'Reward key', 'free', hwid.trim())
      if (value) { issuedRef.current = true; setIssuedKey(value) }
    } catch { notify('Could not generate your key. Try again.', true) }
  }, [complete, hwidValid, projectId, hours, apiConfigured, generateKeys, hwid, notify, currentUserId, enterWorkspace])

  const changeCount = (next: number) => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    setBusy(null)
    setCount(next)
    setSteps(makeSteps(next))
    setDone([])
    setCopied(false)
    setIssuedKey(null)
    issuedRef.current = false
  }

  const finish = (id: number) => {
    setBusy(id)
    timer.current = window.setTimeout(() => {
      setDone(current => (current.includes(id) ? current : [...current, id]))
      setBusy(null)
      timer.current = null
    }, 420)
  }

  const copy = async () => {
    if (!issuedKey) return
    try { await navigator.clipboard.writeText(issuedKey); setCopied(true); notify('Key copied.') } catch { setCopied(false); notify('Copy failed. Select the key and copy it manually.', true) }
  }

  if (apiConfigured) {
    return <PublicShell>
      <div className="getkey-layout">
        <Card className="getkey-card">
          <span className="eyebrow">CHECKPOINT FLOW</span>
          <h1>Open the get-key link from the creator</h1>
          <p className="muted">Keys are generated on the key server from the creator&apos;s own get-key link. That page verifies each checkpoint, collects your HWID, and issues a key bound to that HWID at generation. This page cannot issue a server key.</p>
          <LinkButton to="/docs/keys" variant="primary">Read the key system docs<IconArrowRight size={16} aria-hidden="true" /></LinkButton>
        </Card>
      </div>
    </PublicShell>
  }

  return <PublicShell>
      <div className="getkey-layout">
        <Card className="getkey-card">
          <span className="eyebrow">CHECKPOINT FLOW</span>
          <h1>Complete the checkpoints to get a key</h1>
          <p className="muted">Complete each checkpoint to unlock your key for this project.</p>
          <TextInput label="Hardware ID (HWID)" hint="Required. Your key is generated bound to this HWID and only activates on first check from that device." placeholder="Paste your HWID" value={hwid} disabled={issuedKey !== null} onChange={event => setHwid(event.target.value)} />
          <div className="getkey-progress" role="progressbar" aria-label="Checkpoint progress" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done.length} aria-valuetext={`${done.length} of ${steps.length} complete`}><div className="getkey-progress-fill" style={{ transform: `scaleX(${done.length / steps.length})` }} /><span aria-live="polite">Step {Math.min(done.length + 1, steps.length)} of {steps.length} · {done.length} complete</span></div>
          <div className="getkey-steps">
            {steps.map((step, index) => {
              const isDone = done.includes(step.id)
              const isBusy = busy === step.id
              return <div className={`getkey-step ${isDone ? 'done' : ''} ${!isDone && index === done.length ? 'current' : ''}`} key={step.id} aria-current={!isDone && index === done.length ? 'step' : undefined}>
                <span className="getkey-step-index">{isDone ? <IconCheck size={16} aria-hidden="true" /> : step.id}</span>
                <div className="getkey-step-copy"><strong>{step.label}</strong><span className="getkey-step-provider"><ProviderIcon provider={step.provider} size={14} />{step.provider} · {isDone ? 'Completed' : 'Waiting'}</span></div>
                {isDone ? <span className="getkey-step-status"><IconCheck size={14} aria-hidden="true" />Done</span> : <div className="getkey-step-actions"><Button size="sm" loading={isBusy} loadingText="Checking…" aria-label={`Continue to checkpoint ${step.id}`} onClick={() => finish(step.id)} disabled={busy !== null || index > done.length}>Continue</Button></div>}
              </div>
            })}
          </div>
          {complete && !issuedKey && <p className="muted" role="status">Enter your HWID above to generate your key.</p>}
          {issuedKey && <div className="getkey-reveal" ref={reveal} tabIndex={-1} role="region" aria-labelledby="key-ready"><div className="getkey-reveal-head"><IconKey size={20} aria-hidden="true" /><strong id="key-ready">Your key is ready</strong></div><code>{issuedKey}</code><div className="getkey-reveal-meta"><span><IconLock size={14} aria-hidden="true" />Valid for {hours} hours</span><span><IconShieldCheck size={14} aria-hidden="true" />HWID bound at generation</span></div><Button variant="primary" onClick={() => void copy()}><IconClipboard size={16} aria-hidden="true" />{copied ? 'Copied' : 'Copy key'}</Button></div>}
        </Card>
        <aside className="getkey-aside">
          <Card className="getkey-settings"><CardHeader><div><div className="title-with-icon"><IconKey size={18} aria-hidden="true" /><h2>Key settings</h2></div><p>Checkpoint count and duration shape the key generated for you.</p></div></CardHeader><div className="form-stack"><div><div className="field-label" id="checkpoint-count-label">Checkpoints <span className="recommended-pill">Recommended: 3</span></div><SegmentedControl className="checkpoint-count" label="Checkpoints" labelledBy="checkpoint-count-label" value={String(count)} disabled={busy !== null} onChange={value => changeCount(Number(value))} options={[1, 2, 3, 4].map(value => ({ value: String(value), label: String(value) }))} /></div><NumberInput label="Key duration" unit="hours" hint="Choose between 1 and 87,600 hours." min={1} max={87600} value={hours} disabled={busy !== null} onChange={event => setHours(Math.min(87600, Math.max(1, Number(event.target.value) || 1)))} /><div className="info-callout"><IconShieldCheck size={18} aria-hidden="true" /><span>Your key is generated bound to the HWID you entered, for the duration above. Copy it into your executor before the checkpoints reset.</span></div><LinkButton to="/docs" className="full-width">Read the key system docs<IconArrowRight size={16} aria-hidden="true" /></LinkButton></div></Card>
        </aside>
      </div>
  </PublicShell>
}
