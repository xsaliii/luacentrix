import { useCallback, useEffect, useState } from 'react'
import { IconActivity, IconAlertTriangle, IconCheck, IconCircleDashed, IconRefresh } from '@tabler/icons-react'
import { api } from '../lib/api'
import PublicShell from '../components/PublicShell'
import { Button, Card, CardHeader, ErrorText } from '../components/ui'

type StatusData = { status: string; checks: { api: string; database: string; cache: string }; time: number }

const LABELS: Record<string, string> = { api: 'API service', database: 'Database', cache: 'Session cache' }

export default function Status() {
  const [data, setData] = useState<StatusData | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const refresh = useCallback(async () => {
    setLoading(true); setError('')
    try { const result = await api.status(); if (!result || typeof result.status !== 'string' || !result.checks || typeof result.time !== 'number' || !Number.isFinite(result.time)) throw new Error('Unexpected status response'); setData(result) } catch { setError('Status service is unreachable or returned an unexpected response.'); setData(null) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void refresh(); const timer = window.setInterval(() => void refresh(), 30000); return () => window.clearInterval(timer) }, [refresh])
  const operational = data?.status === 'operational'
  const degraded = Boolean(data) && !operational
  const bannerIcon = operational ? <IconCheck size={26} aria-hidden="true" /> : degraded ? <IconAlertTriangle size={26} aria-hidden="true" /> : <IconCircleDashed size={26} aria-hidden="true" />
  const bannerTitle = operational ? 'All systems operational' : degraded ? 'Some systems are degraded' : 'Status unavailable'
  const bannerText = operational ? 'Every component is responding normally.' : degraded ? 'We are investigating an issue. Check individual components below.' : 'The status service is not responding. Component states below are unknown until a check succeeds.'
  return <PublicShell footer={false}>
    <div className={`status-banner ${degraded ? 'status-banner-down' : ''} ${!data ? 'status-banner-unknown' : ''}`} role="status" aria-live="polite">{!loading && <span className="status-banner-icon">{bannerIcon}</span>}<div><h1>{loading ? 'Checking service state' : bannerTitle}</h1><p>{loading ? 'Requesting the current component checks.' : bannerText}</p></div></div>
    <Card className="status-card"><CardHeader><div className="title-with-icon"><IconActivity size={19} aria-hidden="true" /><h2>Components</h2></div><Button onClick={() => void refresh()} loading={loading} loadingText="Refreshing"><IconRefresh size={16} aria-hidden="true" />Refresh</Button></CardHeader><div className="status-components" role="list">{['api', 'database', 'cache'].map(key => { const value = data?.checks?.[key as keyof StatusData['checks']] ?? 'unknown'; const up = value === 'up'; const down = value === 'down'; const label = !data ? 'Unknown' : up ? 'Operational' : down ? 'Down' : 'Unknown'; const tone = !data ? 'unknown' : up ? 'up' : 'down'; return <div className="status-component" role="listitem" key={key}>{!data ? <IconCircleDashed size={17} className="muted" aria-hidden="true" /> : up ? <IconCheck size={17} className="success-text" aria-hidden="true" /> : <IconAlertTriangle size={17} className={down ? 'danger-text' : 'muted'} aria-hidden="true" />}<strong>{LABELS[key]}</strong><span className={`status-pill ${tone}`}>{label}</span></div> })}</div><ErrorText message={error} />{data && <p className="small muted status-updated">Last checked <time dateTime={new Date(data.time).toISOString()}>{new Date(data.time).toLocaleTimeString()}</time></p>}</Card>
    <Card className="status-card"><CardHeader><div><div className="title-with-icon"><IconActivity size={19} aria-hidden="true" /><h2>Uptime history</h2></div><p>Historical checks are not recorded yet.</p></div><span className="status-pill unknown">No data</span></CardHeader><p className="small muted status-history-note">This page reports live checks only. Past results are unavailable until check history is stored, so no uptime percentage is shown.</p></Card>
  </PublicShell>
}
