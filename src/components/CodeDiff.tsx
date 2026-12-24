import { useMemo, useState } from 'react'
import { IconCheck, IconCopy, IconLineDashed } from '@tabler/icons-react'

export function CodeViewer({ source, label, actions = true }: { source: string; label: string; actions?: boolean }) {
  const [copied, setCopied] = useState(false)
  const [wrap, setWrap] = useState(false)
  const lines = useMemo(() => source.split('\n'), [source])
  const copy = async () => {
    try { await navigator.clipboard.writeText(source); setCopied(true); window.setTimeout(() => setCopied(false), 1600) } catch { setCopied(false) }
  }
  return <div className="code-viewer">
    <div className="code-viewer-head"><span>{label}</span><span className="code-viewer-meta">{lines.length} lines · {new Blob([source]).size} bytes</span>{actions && <span className="code-viewer-actions"><button type="button" className={`code-viewer-action ${wrap ? 'on' : ''}`} aria-pressed={wrap} aria-label="Toggle line wrap" onClick={() => setWrap(value => !value)}><IconLineDashed size={15} aria-hidden="true" /></button><button type="button" className="code-viewer-action" aria-label={`Copy ${label}`} onClick={() => void copy()}>{copied ? <IconCheck size={15} aria-hidden="true" /> : <IconCopy size={15} aria-hidden="true" />}</button></span>}</div>
    <pre className={`code-viewer-body ${wrap ? 'wrap' : ''}`} tabIndex={0}><code>{source}</code></pre>
  </div>
}

