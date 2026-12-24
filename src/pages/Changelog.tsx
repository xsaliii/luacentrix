import { IconArrowRight } from '@tabler/icons-react'
import PublicShell from '../components/PublicShell'
import { PublicHeading } from '../components/PublicHeading'
import { Badge, LinkButton } from '../components/ui'
import { AllUpdatesModal, UpdatePostCard, useUpdatePosts } from '../components/UpdatePosts'
import { useState } from 'react'

const releases = [
  { version: '1.1', window: 'November 2026', dateTime: '2026-11', scope: 'Monetization and key delivery', items: ['1 to 4 configurable project checkpoints with a 24-hour recommended key duration.', 'Per-checkpoint provider selection with generated reward target URLs.', 'Worker-hosted key pages and the get-key flow at /getkey.', 'Multi-step reward sessions, signed step tokens, PoW on completion, and key issuance.', 'HWID required on first activation, IP-bound session tokens, and postback IP checks.'] },
  { version: '1.0', window: 'October 2026', dateTime: '2026-10', scope: 'Browser obfuscation engine', items: ['Low, Medium and Max protection profiles.', 'Evaluation-preserving reversible string encoding.', 'Seed-derived identifiers and generated-layout variation.', 'Guarded numeric normalization and generated-output syntax validation.', 'Roblox API preservation checks.'] },
]

export default function Changelog() {
  const updates = useUpdatePosts()
  const [showAllUpdates, setShowAllUpdates] = useState(false)
  return <PublicShell>
    <PublicHeading kicker="v1.1 · Updated November 2026" title="Changelog" description="Owner-posted updates first, then versioned releases, in order."><LinkButton to="/docs" variant="secondary">Read the docs<IconArrowRight size={16} aria-hidden="true" /></LinkButton></PublicHeading>
    {updates.length > 0 && <div className="update-post-grid changelog-updates">{updates.map(post => <UpdatePostCard key={post.id} post={post} onExpand={() => setShowAllUpdates(true)} />)}</div>}
    {showAllUpdates && <AllUpdatesModal posts={updates} onClose={() => setShowAllUpdates(false)} />}
    <div className="changelog-list">{releases.map(release => <article className="changelog-item" key={release.version}><div className="changelog-head"><div><div className="title-with-icon"><h2>v{release.version}</h2>{release.version === releases[0].version && <Badge tone="indigo">Latest</Badge>}</div><p className="changelog-scope">{release.scope} · <time dateTime={release.dateTime}>{release.window}</time></p></div><span className="changelog-window">{release.items.length} changes</span></div><ul>{release.items.map(item => <li key={item}>{item}</li>)}</ul></article>)}</div>
  </PublicShell>
}
