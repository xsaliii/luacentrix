import { IconCheck, IconMinus } from '@tabler/icons-react'
import PublicShell from '../components/PublicShell'
import { PublicCta, PublicHeading } from '../components/PublicHeading'
import { PASS_LEDGER, RUNTIME_COST } from '../lib/siteContent'

const profiles = [
  { name: 'Low', use: 'Public scripts where near-native runtime matters more than resistance.' },
  { name: 'Medium', use: 'Reversible constant encoding, renaming, layout variation, and generated checks with external integrity verification.' },
  { name: 'Max', use: 'Additional source-layout and generated-check variation; no stronger correctness or secrecy guarantee is implied.' },
]

function Cell({ value }: { value: boolean | string }) {
  if (typeof value === 'string') return <span className="small muted">{value}</span>
  return value ? <><IconCheck size={17} className="success-text" aria-hidden="true" /><span className="sr-only">Included</span></> : <><IconMinus size={17} className="muted" aria-hidden="true" /><span className="sr-only">Not included</span></>
}

export default function Compare() {
  return <PublicShell>
    <PublicHeading kicker="PROTECTION PROFILES" title="Compare protection" description="Every profile is generated in your browser and stays seed-shuffled. Medium and Max add verified source transformations; they are not encrypted or VM-compiled payloads."><PublicCta /></PublicHeading>
    <div className="docs-table-wrap" tabIndex={0} role="region" aria-label="Protection comparison"><table className="docs-table"><caption className="sr-only">Capabilities and runtime cost by protection profile</caption><thead><tr><th scope="col">Capability</th><th scope="col">Low</th><th scope="col" className="recommended-col">Medium</th><th scope="col">Max</th></tr></thead><tbody>{PASS_LEDGER.map(row => <tr key={row.name}><th scope="row">{row.name}</th><td><Cell value={row.low} /></td><td><Cell value={row.medium} /></td><td><Cell value={row.max} /></td></tr>)}<tr><th scope="row">Runtime cost</th><td><Cell value={RUNTIME_COST.low} /></td><td><Cell value={RUNTIME_COST.medium} /></td><td><Cell value={RUNTIME_COST.max} /></td></tr></tbody></table></div>
    <section className="docs-section" aria-labelledby="compare-profiles-heading"><h2 id="compare-profiles-heading">When to use each profile</h2><div className="profile-guides">{profiles.map(profile => <div className={`profile-guide ${profile.name === 'Medium' ? 'recommended' : ''}`} key={profile.name}><h3>{profile.name}{profile.name === 'Medium' && <span className="recommended-pill">Recommended</span>}</h3><p>{profile.use}</p></div>)}</div></section>
    <section className="docs-section" aria-labelledby="compare-costs-heading"><h2 id="compare-costs-heading">What each profile costs</h2><p>Runtime cost is not inferred from profile name. Run repeated measurements on your target workload. All three validate generated Luau syntax before you download; external artifact hashes verify accidental modification, not trustworthiness.</p><h3>Testing and limits</h3><p>Always run generated output in your target executor before shipping. Source protection increases reverse-engineering cost but cannot make client-distributed source unrecoverable.</p></section>
  </PublicShell>
}
