import { useState } from 'react'
import { IconArrowRight, IconCpu, IconFolder, IconKey, IconLayersLinked, IconSettings, IconShare, IconUpload } from '@tabler/icons-react'
import PublicShell, { SignInButton } from '../components/PublicShell'
import { LinkButton, SegmentedControl } from '../components/ui'
import { Container, CTASection, FeatureShowcase, SectionHeader, WorkflowStep } from '../components/Premium'
import { BILLING, PLANS, type Plan } from '../lib/store'
import { HERO, RECOMMENDED_PLAN } from '../lib/siteContent'
import { AllUpdatesModal, UpdatePostCard, useUpdatePosts } from '../components/UpdatePosts'

const tiers: Plan[] = ['Free', 'Starter', 'Intermediate', 'Advance']

const workflow = [
  { n: '01', title: 'Upload Script', detail: 'Drop in your Luau file and select your protection preset.', icon: <IconUpload size={20} stroke={1.75} aria-hidden="true" /> },
  { n: '02', title: 'Configure Access', detail: 'Set key expiration, device limits, and optional monetized checkpoints.', icon: <IconSettings size={20} stroke={1.75} aria-hidden="true" /> },
  { n: '03', title: 'Share & Track', detail: 'Distribute your loader link and monitor active sessions live.', icon: <IconShare size={20} stroke={1.75} aria-hidden="true" /> },
]

const capabilities = [
  { title: 'Obfuscate & Check', detail: 'Protect your source with layered VMs, then compare original and protected behavior in an isolated sandbox before shipping.', icon: <IconCpu size={22} stroke={1.75} aria-hidden="true" />, to: '/app/obfuscator' },
  { title: 'Instant Key Control', detail: 'Generate, pause, reset device locks, or revoke user keys in real time.', icon: <IconKey size={22} stroke={1.75} aria-hidden="true" />, to: '/app/keys' },
  { title: 'Checkpoint Monetization', detail: 'Connect Linkvertise, LootLabs, or custom steps so players unlock keys effortlessly.', icon: <IconLayersLinked size={22} stroke={1.75} aria-hidden="true" />, to: '/getkey' },
  { title: 'Unified Dashboard', detail: 'Organize projects, script versions, and analytics in one distraction-free workspace.', icon: <IconFolder size={22} stroke={1.75} aria-hidden="true" />, to: '/app' },
]

export default function Landing() {
  const [yearly, setYearly] = useState(false)
  const allUpdates = useUpdatePosts()
  const updates = allUpdates.slice(0, 3)
  const [showAllUpdates, setShowAllUpdates] = useState(false)

  const primaryCta = <SignInButton from="/app">Open workspace<IconArrowRight size={16} aria-hidden="true" /></SignInButton>
  const secondaryCta = <LinkButton to="/docs" variant="secondary">Read documentation</LinkButton>

  return (
    <PublicShell>
      <section id="hero" className="lab-hero premium-hero" aria-label="Hero">
        <Container>
          <div className="lab-hero-copy">
            <h1>{HERO.headline}</h1>
            <p className="lab-subhead">{HERO.subhead}</p>
            <div className="lab-hero-actions">
              <SignInButton size="lg" from="/app">
                {HERO.primary}<IconArrowRight size={16} aria-hidden="true" />
              </SignInButton>
              <LinkButton to="/docs" variant="secondary" size="lg">Read documentation</LinkButton>
            </div>
          </div>
        </Container>
      </section>

      <section id="product" className="lab-section" aria-label="What is in the workspace">
        <span id="features" className="sr-only" aria-hidden="true" />
        <Container>
          <SectionHeader kicker="WHAT'S INSIDE" title="Built for script creators." description="Protection, keys, checkpoints, and project management share the same workspace." />
          <div className="capability-grid">
            {capabilities.map((item) => (
              <FeatureShowcase key={item.title} title={item.title} detail={item.detail} icon={item.icon} to={item.to} />
            ))}
          </div>
        </Container>
      </section>

      <section id="workflow" className="lab-section" aria-label="How a project moves through LuaCentrix">
        <Container>
          <SectionHeader kicker="HOW IT WORKS" title="From upload to earning." description="Three steps. Stop after any of them." />
          <ol className="workflow-list">
            {workflow.map((step) => <WorkflowStep key={step.n} n={step.n} title={step.title} detail={step.detail} icon={step.icon} />)}
          </ol>
        </Container>
      </section>

      <section id="pricing" className="lab-section" aria-label="Pricing">
        <Container>
          <SectionHeader kicker="PRICING" title="Start free, move up when a project earns.">
            <SegmentedControl className="billing-toggle" label="Billing period" value={yearly ? 'yearly' : 'monthly'} onChange={value => setYearly(value === 'yearly')} options={[{ value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly - 2 months free' }]} />
          </SectionHeader>
          <div className="landing-plans">
            {tiers.map((tier) => {
              const recommended = tier === RECOMMENDED_PLAN
              return (
                <div key={tier} className={`landing-plan ${recommended ? 'recommended' : ''}`}>
                  <div className="landing-plan-top">
                    <h3>{tier}</h3>
                    {recommended && <span className="recommended-pill">Recommended</span>}
                  </div>
                  <div className="landing-plan-price">
                    ${(yearly ? BILLING[tier].yearly : BILLING[tier].monthly).toFixed(2)}
                    <span>/{yearly ? 'yr' : 'mo'}</span>
                  </div>
                  <p>{PLANS[tier].projects} projects · {PLANS[tier].scripts} scripts / project</p>
                  <ul className="landing-plan-includes">
                    {tier === 'Free' ? <li>Obfuscator not included</li> : <li>Obfuscator — {PLANS[tier].obfuscations} builds</li>}
                    <li>Access keys with HWID binding</li>
                    <li>Checkpoint monetization</li>
                  </ul>
                  <SignInButton from="/app" variant={recommended ? 'primary' : 'secondary'} className="full-width">Get started<IconArrowRight size={16} aria-hidden="true" /></SignInButton>
                </div>
              )
            })}
          </div>
        </Container>
      </section>

      {updates.length > 0 && <section id="updates" className="lab-section" aria-label="Latest updates">
        <Container>
          <SectionHeader kicker="UPDATE LOG" title="Latest updates." description="What changed recently, posted by the owner." />
          <div className="update-post-grid">
            {updates.map(post => <UpdatePostCard key={post.id} post={post} onExpand={() => setShowAllUpdates(true)} />)}
          </div>
          {showAllUpdates && <AllUpdatesModal posts={allUpdates} onClose={() => setShowAllUpdates(false)} />}
          <div className="section-action"><LinkButton to="/changelog" variant="secondary">All updates<IconArrowRight size={16} aria-hidden="true" /></LinkButton></div>
        </Container>
      </section>}

      <CTASection
        title="Ready to ship your first protected script?"
        detail="Create a project, run a build, and read the receipt before you decide."
        primary={primaryCta}
        secondary={secondaryCta}
      />
    </PublicShell>
  )
}
