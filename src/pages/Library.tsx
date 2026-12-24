import { useEffect, useState } from 'react'
import { IconCopy, IconDownload, IconKey, IconRefresh, IconShieldCheck, IconTrash } from '@tabler/icons-react'
import { api, isApiConfigured, type WalletEntry } from '../lib/api'
import { Badge, Button, Card, CardHeader, EmptyState, IconButton, LinkButton, PageHeader, errorMessage, formatDate, useNotify, useWorkspace } from '../components/ui'

export default function Library() {
  const { user } = useWorkspace()
  const notify = useNotify()
  const [entries, setEntries] = useState<WalletEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const apiKey = user?.apiKey ?? ''
  const load = async () => {
    if (!isApiConfigured() || !apiKey) return
    setLoading(true)
    try {
      setEntries((await api.walletList(apiKey)).entries)
      setError('')
    } catch (cause) { setError(errorMessage(cause)) } finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [apiKey])
  if (!user) return null
  const toneFor = (status: string) => status === 'ACTIVE' ? 'success' as const : status === 'FROZEN' ? 'warning' as const : status === 'EXPIRED' || status === 'UNKNOWN' ? 'neutral' as const : 'danger' as const
  const copyKey = async (value: string) => {
    try { await navigator.clipboard.writeText(value); notify('Key copied.') } catch { notify('Clipboard access failed. Copy it manually.', true) }
  }
  const remove = async (id: string) => {
    try {
      await api.walletRemove(apiKey, id)
      setEntries(current => current.filter(entry => entry.id !== id))
      notify('Removed from your library.')
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  const downloadAll = () => {
    const text = entries.map(entry => `${entry.projectName} — ${entry.keyValue} (${entry.status}${entry.expiresAt ? `, expires ${new Date(entry.expiresAt).toISOString().slice(0, 10)}` : ', no expiry'})`).join('\n')
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'my-library-keys.txt'
    link.click()
    URL.revokeObjectURL(url)
  }
  return <div className="form-stack">
    <PageHeader eyebrow="MY LIBRARY" title="My library" description="Every license key you own, in one place — status, expiry, and executions stay live. Free claims and purchased keys appear here once saved.">
      <Button onClick={() => void load()} loading={loading}><IconRefresh size={16} aria-hidden="true" />Refresh</Button>
      {entries.length > 0 && <Button variant="secondary" onClick={downloadAll}><IconDownload size={16} aria-hidden="true" />Download all keys</Button>}
    </PageHeader>
    {error && <p className="field-hint" role="alert">{error}</p>}
    <Card>
      <CardHeader><div className="title-with-icon"><IconKey size={19} aria-hidden="true" /><h2>Your keys</h2><span className="count-pill">{entries.filter(entry => entry.status === 'ACTIVE').length} active</span></div></CardHeader>
      {!isApiConfigured() ? <EmptyState icon={<IconShieldCheck size={26} aria-hidden="true" />} title="Server connection required" description="Your library is stored on your account. Connect the server API to load it."><LinkButton to="/app/account?tab=security" variant="primary">Open account security</LinkButton></EmptyState>
        : loading && entries.length === 0 ? <p className="muted small" role="status">Loading your library…</p>
        : entries.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Your keys"><table className="data-table"><thead><tr><th scope="col">Project</th><th scope="col">Key</th><th scope="col">Status</th><th scope="col">Expires</th><th scope="col">Executions</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
          {entries.map(entry => <tr key={entry.id}>
            <td><strong>{entry.projectName}</strong><span className="cell-subtext">{entry.label || 'Saved key'}</span></td>
            <td data-label="Key"><code className="owner-key-value">{entry.keyValue.slice(0, 10)}…{entry.keyValue.slice(-4)}</code></td>
            <td data-label="Status"><Badge tone={toneFor(entry.status)}>{entry.status}</Badge></td>
            <td data-label="Expires">{entry.expiresAt ? formatDate(entry.expiresAt) : 'Never'}</td>
            <td data-label="Executions" className="mono">{entry.executions}</td>
            <td><div className="row-actions"><Button size="sm" onClick={() => void copyKey(entry.keyValue)}><IconCopy size={15} aria-hidden="true" />Copy key</Button><IconButton label="Remove from library" onClick={() => void remove(entry.id)}><IconTrash size={17} aria-hidden="true" /></IconButton></div></td>
          </tr>)}
        </tbody></table></div>
        : <EmptyState icon={<IconKey size={26} aria-hidden="true" />} title="No keys saved yet" description="Keys you claim or buy can be saved here from your account wallet, then they stay tracked in one place."><LinkButton to="/app/account?tab=plans" variant="primary">Open key wallet</LinkButton></EmptyState>}
      <div className="table-footer"><span>Saved keys never change — activation, bans, and expiry stay with the seller.</span><span>Need help with a key? <LinkButton to="/app/support" variant="ghost" size="sm">Open a support ticket</LinkButton></span></div>
    </Card>
  </div>
}
