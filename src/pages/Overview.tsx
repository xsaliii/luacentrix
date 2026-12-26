import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { IconActivity, IconArrowRight, IconArrowUpRight, IconBox, IconCheck, IconChevronRight, IconCode, IconFolder, IconKey, IconPlus, IconSparkles } from '@tabler/icons-react'
import { PLANS, effectivePlan, isOwnerUser, useStore } from '../lib/store'
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, SegmentedControl, formatCount, formatDate, formatLimit, formatNumber, formatTime, useWorkspace } from '../components/ui'
import { KeysCreatedChart } from '../components/KeysCreatedChart'
import { COPY } from '../lib/siteContent'
import { api, isApiConfigured, type AnalyticsData } from '../lib/api'
import { projectLogoUrl } from '../lib/projectLogo'

function AnalyticsCard() {
  const { user, keys } = useWorkspace()
  const sessionMode = useStore(state => state.sessionMode)
  const [days, setDays] = useState(30)
  const [data, setData] = useState<AnalyticsData | null>(null)
  const [hoverBar, setHoverBar] = useState<number | null>(null)
  useEffect(() => {
    if (!isApiConfigured() || sessionMode !== 'api' || !user?.apiKey) return
    let cancelled = false
    api.analytics(user.apiKey, days).then(result => { if (!cancelled) setData(result) }).catch(() => {})
    return () => { cancelled = true }
  }, [days, sessionMode, user?.apiKey])
  const localExecutions = keys.reduce((sum, key) => sum + key.executions, 0)
  const maxChecks = Math.max(1, ...(data ? data.byDay.map(point => point.checks) : []))
  return <Card className="analytics-card"><CardHeader><div><div className="title-with-icon"><IconActivity size={19} aria-hidden="true" /><h2>License checks</h2></div><p>{data ? `Server-recorded key checks over the last ${data.days} days. The filled part of each bar passed.` : 'Key uses recorded in this workspace. Connect the server API for full check analytics.'}</p></div><SegmentedControl className="compact-segment" label="Analytics period" value={String(days)} onChange={value => setDays(Number(value))} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }]} /></CardHeader>
    {data ? <>
      <div className="analytics-totals">
        <div><span>Checks</span><strong>{formatNumber(data.totals.checks)}</strong></div>
        <div><span>Successful</span><strong>{formatNumber(data.totals.active)}</strong></div>
        <div><span>Denied</span><strong>{formatNumber(data.totals.denied)}</strong></div>
        <div><span>Rate limited</span><strong>{formatNumber(data.totals.rateLimited)}</strong></div>
        <div><span>Live sessions</span><strong>{formatNumber(data.totals.activeSessions ?? 0)}</strong></div>
        <div><span>Reward sessions</span><strong>{formatNumber(data.funnel.sessions)}</strong></div>
        <div><span>Keys earned</span><strong>{formatNumber(data.funnel.completed)}</strong></div>
      </div>
      <div className="analytics-bars" role="img" aria-label={`Checks per day for the last ${data.days} days, highest ${maxChecks}`} onMouseLeave={() => setHoverBar(null)}>
        {hoverBar !== null && data.byDay[hoverBar] && <div className="chart-tooltip analytics-tooltip" style={{ left: `${((hoverBar + 0.5) / data.byDay.length) * 100}%`, transform: `translate(${(hoverBar + 0.5) / data.byDay.length < 0.18 ? '-12%' : (hoverBar + 0.5) / data.byDay.length > 0.82 ? '-88%' : '-50%'}, 0)` }} role="status"><strong>{formatNumber(data.byDay[hoverBar].checks)} checks</strong><span>{data.byDay[hoverBar].date} · {formatNumber(data.byDay[hoverBar].active)} passed</span></div>}
        {data.byDay.map((point, index) => <div key={point.date} className="analytics-bar" tabIndex={0} aria-label={`${point.date}: ${point.checks} checks, ${point.active} passed`} onMouseEnter={() => setHoverBar(index)} onFocus={() => setHoverBar(index)} onBlur={() => setHoverBar(null)} style={{ height: `${Math.max(3, (point.checks / maxChecks) * 100)}%` }}><span style={{ height: `${point.checks ? (point.active / point.checks) * 100 : 0}%` }} /></div>)}
      </div>
      <div className="analytics-axis"><span>{data.byDay[0]?.date}</span><span>{data.byDay[data.byDay.length - 1]?.date}</span></div>
      {data.totals.byReason && Object.entries(data.totals.byReason).filter(([reason]) => reason !== 'ACTIVE').sort((a, b) => b[1] - a[1]).slice(0, 3).length > 0 && <div className="analytics-scripts"><h3>Top denial reasons</h3>{Object.entries(data.totals.byReason).filter(([reason]) => reason !== 'ACTIVE').sort((a, b) => b[1] - a[1]).slice(0, 3).map(([reason, count]) => <div className="funnel-row" key={reason}><span>{reason}</span><div className="funnel-track"><i style={{ transform: `scaleX(${data.totals.denied ? count / Math.max(1, data.totals.denied) : 0})` }} /></div><strong>{formatNumber(count)}</strong></div>)}</div>}
      {data.byScript.length > 0 && <div className="analytics-scripts"><h3>Most checked scripts</h3>{data.byScript.slice(0, 5).map(script => <div className="funnel-row" key={script.scriptId || script.name}><span>{script.name}</span><div className="funnel-track"><i style={{ transform: `scaleX(${data.totals.checks ? script.checks / Math.max(1, ...data.byScript.map(item => item.checks)) : 0})` }} /></div><strong>{script.checks} ({script.active} ok)</strong></div>)}</div>}
    </> : <div className="analytics-totals">
      <div><span>Key uses</span><strong>{formatNumber(localExecutions)}</strong></div>
      <div><span>Active keys</span><strong>{formatNumber(keys.filter(key => key.status === 'active').length)}</strong></div>
    </div>}
  </Card>
}

function NeedsAttentionCard() {
  const { user, keys } = useWorkspace()
  const purchaseRequests = useStore(state => state.purchaseRequests)
  const bugReports = useStore(state => state.bugReports)
  const owner = isOwnerUser(user)
  const now = Date.now()
  const expiringKeys = keys.filter(key => key.status === 'active' && key.expiresAt !== null && key.expiresAt > now && key.expiresAt - now < 7 * 86400000)
  const expiredSoon = user?.planExpiresAt ? user.planExpiresAt - now : null
  const items = [
    expiringKeys.length ? { label: `${expiringKeys.length} key${expiringKeys.length === 1 ? '' : 's'} expire within 7 days`, to: '/app/keys', tone: 'warning' as const } : null,
    owner && purchaseRequests.some(item => item.status === 'pending') ? { label: `${purchaseRequests.filter(item => item.status === 'pending').length} purchase request${purchaseRequests.filter(item => item.status === 'pending').length === 1 ? '' : 's'} waiting for approval`, to: '/app/owner', tone: 'warning' as const } : null,
    owner && bugReports.some(item => item.status === 'open') ? { label: `${bugReports.filter(item => item.status === 'open').length} open bug report${bugReports.filter(item => item.status === 'open').length === 1 ? '' : 's'}`, to: '/app/owner', tone: 'danger' as const } : null,
    !owner && expiredSoon !== null && expiredSoon > 0 && expiredSoon < 14 * 86400000 ? { label: `Your plan expires ${formatDate(user!.planExpiresAt!)}`, to: '/app/account?tab=plans', tone: 'warning' as const } : null,
  ].filter((item): item is { label: string; to: string; tone: 'warning' | 'danger' } => item !== null)
  if (!items.length) return null
  return <Card className="needs-attention"><CardHeader><div className="title-with-icon"><IconActivity size={19} aria-hidden="true" /><h2>Needs attention</h2><span className="count-pill">{items.length}</span></div></CardHeader>
    <ul>{items.map(item => <li key={item.label}><Badge tone={item.tone}>{item.tone === 'danger' ? 'Action' : 'Soon'}</Badge><span>{item.label}</span><Link className="text-link" to={item.to}>Review<IconArrowRight size={15} aria-hidden="true" /></Link></li>)}</ul>
  </Card>
}

export default function Overview() {
  const { store, user, projects, scripts, keys } = useWorkspace()
  const [days, setDays] = useState(7)
  if (!user) return null
  const plan = effectivePlan(user)
  const limits = PLANS[plan]
  const activeKeys = keys.filter(key => key.status === 'active' && (!key.expiresAt || key.expiresAt > Date.now()))
  const stats = [
    { name: 'Total projects', value: projects.length, icon: IconFolder, detail: `${formatLimit(limits.projects)} project allowance`, to: '/app/scripts' },
    { name: 'Uploaded scripts', value: scripts.length, icon: IconCode, detail: `${scripts.filter(script => script.enabled).length} enabled in your workspace`, to: '/app/scripts' },
    { name: 'Active keys', value: activeKeys.length, icon: IconKey, detail: `${formatCount(keys.length, 'key')} in total`, to: '/app/keys' },
    { name: 'Plan allowance', value: limits.scripts, icon: IconBox, detail: `Script limit on ${plan}`, to: '/app/account' },
  ]
  const now = new Date()
  const history = Array.from({ length: days }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + index + 1)
    const end = new Date(date); end.setDate(end.getDate() + 1)
    return { date, total: keys.filter(key => new Date(key.createdAt).getTime() >= date.getTime() && new Date(key.createdAt).getTime() < end.getTime()).length }
  })
  const totalKeysCreated = history.reduce((sum, point) => sum + point.total, 0)
  const maxScriptsPerProject = Math.max(0, ...projects.map(project => scripts.filter(script => script.projectId === project.id).length))
  if (projects.length === 0 && keys.length === 0) return <><PageHeader eyebrow="WORKSPACE STATUS" title={COPY.workspaceStatus} description={`0 projects · 0 active keys · ${user.plan} plan`}><LinkButton to="/app/scripts?create=1" variant="primary"><IconPlus size={18} aria-hidden="true" />New project</LinkButton></PageHeader><Card className="workspace-welcome"><EmptyState icon={<IconSparkles size={25} aria-hidden="true" />} title="Welcome to LuaCentrix" description="Create your first project, upload a script, and issue your first key."><div className="btn-group"><LinkButton to="/app/scripts?create=1" variant="primary"><IconPlus size={17} aria-hidden="true" />Create your first project</LinkButton><LinkButton to="/app/obfuscator" variant="secondary">Upload a script</LinkButton></div></EmptyState></Card></>
  return <><PageHeader eyebrow="WORKSPACE STATUS" title={COPY.workspaceStatus} description={`${projects.length} ${projects.length === 1 ? 'project' : 'projects'} · ${activeKeys.length} active keys · ${plan} plan`}><LinkButton to="/app/scripts?create=1" variant="primary"><IconPlus size={18} aria-hidden="true" />New project</LinkButton></PageHeader><div className="stats-shell"><div className="stats-grid">{stats.map(({ name, value, icon: Icon, detail, to }) => <Link className="stat-card card" to={to} key={name}><div className="stat-top"><span>{name}</span><Icon size={19} stroke={1.75} aria-hidden="true" /></div><div className="stat-number"><span>{formatNumber(value)}</span><IconArrowUpRight size={18} aria-hidden="true" /></div><p>{detail}</p></Link>)}</div></div><NeedsAttentionCard /><div className="overview-middle"><Card className="chart-card"><CardHeader><div><div className="title-with-icon"><IconActivity size={19} aria-hidden="true" /><h2>Keys created</h2></div><p>Counted from key creation timestamps in this workspace.</p></div><SegmentedControl className="compact-segment" label="History period" value={String(days)} onChange={value => setDays(Number(value))} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }]} /></CardHeader><div className="chart-total">{formatNumber(totalKeysCreated)}<span><span className="chart-legend-dot" aria-hidden="true" />keys created</span></div><KeysCreatedChart history={history} days={days} /></Card><Card className="usage-card"><CardHeader><div className="title-with-icon"><IconBox size={19} aria-hidden="true" /><h2>Workspace usage</h2></div><Badge tone="neutral">{plan}</Badge></CardHeader><p className="muted">{COPY.projectsUsed(projects.length, limits.projects)}</p><div className="quota-group">{[{ label: 'Projects', count: projects.length, limit: limits.projects, icon: IconFolder }, { label: 'Scripts / project', count: maxScriptsPerProject, limit: limits.scripts, icon: IconCode }].map(({ label, count, limit, icon: Icon }) => <div className="quota" key={label}><div className="quota-label"><span><Icon size={16} aria-hidden="true" />{label}</span><strong>{count}<span> / {formatLimit(limit)}</span></strong></div><progress value={count} max={Number.isFinite(limit) ? Math.max(limit, 1) : Math.max(count, 1)} aria-label={`${label}: ${count} of ${formatLimit(limit)}`} />{Number.isFinite(limit) && <span className="quota-note">{Math.max(0, limit - count)} remaining</span>}</div>)}</div><div className="usage-note"><IconCheck size={17} aria-hidden="true" /><span>Plan limits apply to this workspace.</span></div><Link className="text-link" to="/app/account">Manage your account<IconArrowRight size={16} aria-hidden="true" /></Link></Card></div><AnalyticsCard /><div className="overview-bottom"><Card className="projects-overview"><CardHeader><div className="title-with-icon"><IconFolder size={19} aria-hidden="true" /><h2>Projects</h2><span className="count-pill">{projects.length}</span></div><Link className="text-link" to="/app/scripts">View all<IconArrowUpRight size={16} aria-hidden="true" /></Link></CardHeader>{projects.length === 0 ? <EmptyState icon={<IconFolder size={25} aria-hidden="true" />} title={COPY.noProjects} description="Each project isolates scripts, keys, checkpoints, and place IDs."><Link className="text-link" to="/app/scripts?create=1">Create a project<IconArrowRight size={16} aria-hidden="true" /></Link></EmptyState> : <div className="project-list">{projects.slice(0, 4).map(project => <Link to={`/app/scripts?project=${encodeURIComponent(project.id)}`} className="project-list-item" key={project.id}>{projectLogoUrl(project) ? <img className="project-icon" src={projectLogoUrl(project)} alt="" /> : <span className="project-icon"><IconCode size={21} aria-hidden="true" /></span>}<div className="project-list-copy"><strong>{project.name}</strong><span>{scripts.filter(script => script.projectId === project.id).length} scripts<span className="inline-dot">·</span>{keys.filter(key => key.projectId === project.id).length} keys</span></div><Badge tone={scripts.some(script => script.projectId === project.id && script.enabled) ? 'success' : 'neutral'}>{scripts.some(script => script.projectId === project.id && script.enabled) ? 'Enabled scripts' : 'No enabled scripts'}</Badge><IconChevronRight size={17} className="muted" aria-hidden="true" /></Link>)}</div>}<div className="card-bottom-link"><IconSparkles size={16} aria-hidden="true" /><span>Create a project to add scripts.</span><Link to="/app/scripts?create=1" aria-label="Create another project"><IconPlus size={18} aria-hidden="true" /></Link></div></Card><Card className="activity-card"><CardHeader><div className="title-with-icon"><IconActivity size={19} aria-hidden="true" /><h2>Recent activity</h2></div></CardHeader>{store.activities.length ? <ol className="activity-list">{[...store.activities].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).slice(0, 5).map((activity, index) => <li key={activity.id}><span className={`activity-node ${index === 0 ? 'recent' : ''}`} /><div><p>{activity.message}</p><time dateTime={new Date(activity.at).toISOString()}>{formatTime(activity.at)}</time></div></li>)}</ol> : <EmptyState icon={<IconActivity size={24} aria-hidden="true" />} title={COPY.noActivity} description="Key generation, uploads, and setting changes appear here." />}</Card></div><Card className="funnel-card"><CardHeader><div><div className="title-with-icon"><IconActivity size={19} aria-hidden="true" /><h2>Key health</h2></div><p>Current state of every key in this workspace.</p></div></CardHeader>{keys.length ? <div className="funnel-rows">{[{ label: 'Active', count: keys.filter(key => (key.status === 'active' && key.expiresAt !== null && key.expiresAt <= Date.now() ? 'expired' : key.status) === 'active').length }, { label: 'Paused', count: keys.filter(key => key.status === 'paused').length }, { label: 'Banned', count: keys.filter(key => key.status === 'banned').length }, { label: 'Expired', count: keys.filter(key => (key.status === 'active' && key.expiresAt !== null && key.expiresAt <= Date.now() ? 'expired' : key.status) === 'expired').length }].map(item => <div className="funnel-row" key={item.label}><span>{item.label}</span><div className="funnel-track"><i style={{ transform: `scaleX(${keys.length ? item.count / keys.length : 0})` }} /></div><strong>{item.count}</strong></div>)}</div> : <p className="funnel-empty">No keys yet. Key health will appear here once you generate a key.</p>}</Card><div className="workspace-tip"><span className="tip-icon"><IconSparkles size={20} aria-hidden="true" /></span><div><strong>{keys.length || scripts.length ? COPY.nextStep('Review your keys and scripts.') : COPY.nextStep('Upload a script')}</strong><span>{keys.length || scripts.length ? 'Extend expirations, reset hardware IDs, or upload a new version.' : 'Create a project, then upload a .lua or .luau file.'}</span></div><Link to="/app/scripts" className="text-link">Go to scripts<IconArrowRight size={17} aria-hidden="true" /></Link></div></>
}
