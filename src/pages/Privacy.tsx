import { Link } from 'react-router-dom'
import { IconCheck, IconInfoCircle, IconShieldCheck } from '@tabler/icons-react'
import LegalPage, { type LegalSection } from '../components/LegalPage'
import { LIMITATIONS, SITE } from '../lib/siteContent'

const path = [
  { step: '1', label: 'Browser', detail: 'You open a script and pick a protection profile. The file is read in this tab.', icon: IconCheck, leaves: 'Nothing uploaded' },
  { step: '2', label: 'Browser engine', detail: 'A WebAssembly Luau engine transforms and validates the script in this tab.', icon: IconShieldCheck, leaves: 'Source stays here' },
  { step: '3', label: 'LuaCentrix API', detail: 'Keys, hardware IDs, reward checkpoints, and signed payload delivery are checked server-side at ' + SITE.docsDomain + '.', icon: IconShieldCheck, leaves: 'Key checks and HWID only' },
  { step: '4', label: 'Ad providers', detail: 'Checkpoint completion is verified with LootLabs or Linkvertise before a key is issued.', icon: IconInfoCircle, leaves: 'Completion tokens' },
  { step: '5', label: 'Output', detail: 'You download the obfuscated build and run it in your executor.', icon: IconCheck, leaves: 'The protected file' },
]

const sections: LegalSection[] = [
  {
    id: 'introduction',
    label: 'Introduction',
    content: <>
      <p>This privacy policy explains how LuaCentrix ("LuaCentrix", "we", "us") handles information when you use the website at {SITE.domain}, the dashboard workspace, the obfuscation engine, and the key, HWID, and checkpoint API at {SITE.docsDomain} (together, the "Service"). By using the Service you agree to the practices described here. For the rules that govern use of the Service, see our <Link to="/terms" className="text-link">Terms of service</Link>.</p>
      <p>LuaCentrix is designed around a clear boundary: obfuscation runs in your browser, while key verification, hardware binding, and checkpoint delivery run on our servers. This document describes what happens on each side of that boundary. If you do not agree with this policy, do not use the Service.</p>
    </>,
  },
  {
    id: 'scope',
    label: 'Scope and roles',
    content: <>
      <p>This policy covers public pages, the dashboard workspace, the obfuscator, the get-key flow, and the API endpoints documented at <Link to="/docs" className="text-link">/docs</Link>. It does not cover third-party services you choose to use, such as LootLabs, Linkvertise, Discord, or Roblox; those services have their own privacy policies and are governed by their own terms.</p>
      <p>Where a project owner configures reward checkpoints or provider credentials, that owner decides which providers are used and what links users are sent to. LuaCentrix supplies the mechanism; the owner is responsible for the provider relationship and for the accuracy of anything shown on their key pages.</p>
    </>,
  },
  {
    id: 'at-a-glance',
    label: 'At a glance',
    content: <>
      <p>The table below is a summary only. The sections that follow give the full detail.</p>
      <div className="docs-table-wrap" tabIndex={0} role="region" aria-label="Data handling summary"><table className="docs-table"><thead><tr><th scope="col">Category</th><th scope="col">Where it goes</th><th scope="col">Purpose</th></tr></thead><tbody>
        <tr><td>Source files and scripts</td><td>Processed in your browser only; not uploaded for obfuscation</td><td>Transformation and validation in your browser</td></tr>
        <tr><td>Workspace data</td><td>Stored on our servers for your account</td><td>Projects, keys, preferences, account profile</td></tr>
        <tr><td>Key checks and HWID</td><td>Sent to the LuaCentrix API</td><td>Access verification and device binding</td></tr>
        <tr><td>Checkpoint progress</td><td>Sent to the LuaCentrix API and the providers you complete</td><td>Issue a key after verification</td></tr>
        <tr><td>Provider credentials</td><td>Saved through the API, encrypted, write-only</td><td>Verify provider completions</td></tr>
        <tr><td>IP and verification tokens</td><td>Processed by the API</td><td>Rate limiting and human verification</td></tr>
      </tbody></table></div>
    </>,
  },
  {
    id: 'information-we-collect',
    label: 'Information we collect',
    content: <>
      <p>We collect only the data needed to run the Service. The categories below reflect what the current implementation actually stores and transmits.</p>
      <div className="docs-table-wrap" tabIndex={0} role="region" aria-label="Information we collect"><table className="docs-table"><thead><tr><th scope="col">Data</th><th scope="col">Details</th><th scope="col">Source</th></tr></thead><tbody>
        <tr><td>Account profile</td><td>Name, email address, role, plan, account API key, and Discord ID when linked</td><td>You, or an owner creating an account</td></tr>
        <tr><td>Workspace data</td><td>Projects, scripts and saved versions, access keys, notes, checkpoints, place IDs, HWID cooldowns, and preferences stored on our servers for your account</td><td>You, in the dashboard; the API</td></tr>
        <tr><td>Script source</td><td>Uploaded .lua/.luau files, up to 1 MB each, parsed and transformed in this tab</td><td>You, in the obfuscator</td></tr>
        <tr><td>Access keys</td><td>Key value, status, expiry, tier, note, hardware ID, execution count, creation and reset times</td><td>Generated by you or issued by a reward session</td></tr>
        <tr><td>Hardware identifier</td><td>A stable device identifier: the Roblox client ID from RbxAnalyticsService in loaders, or a stable machine ID you supply in external clients</td><td>Your runtime or client</td></tr>
        <tr><td>Reward session data</td><td>Session identifiers, checkpoint states, completion tokens, and step proofs</td><td>The get-key flow and configured providers</td></tr>
        <tr><td>Technical and request data</td><td>IP address, request timestamps, proof-of-work verification tokens, and rate-limit counters</td><td>Automatic when you call the API</td></tr>
        <tr><td>Provider credentials</td><td>LootLabs API tokens and Linkvertise anti-bypass tokens, encrypted with AES-GCM using the operator's encryption key</td><td>Project owner, through the API</td></tr>
      </tbody></table></div>
      <div className="docs-callout"><IconCheck size={18} aria-hidden="true" /><div><strong>Source is not uploaded</strong><p>Obfuscation is performed by a WebAssembly Luau engine inside your browser tab. Your source files are not sent to LuaCentrix servers for processing. Keep an original copy: generated output is delivered as a download and is not stored in this browser.</p></div></div>
      <div className="docs-callout"><IconInfoCircle size={18} aria-hidden="true" /><div><strong>Credentials are write-only</strong><p>Provider tokens are saved through the API and are never returned to the browser after saving. If you lose one, replace it with a new token.</p></div></div>
    </>,
  },
  {
    id: 'how-data-flows',
    label: 'How data flows',
    content: <>
      <p>Every hop, and what crosses it:</p>
      <ol className="path-list">
        {path.map(({ step, label, detail, icon: Icon, leaves }) => <li className="path-item" key={step}><span className="path-index">{step}</span><span className="path-icon"><Icon size={18} aria-hidden="true" /></span><div><strong>{label}</strong><p>{detail}</p></div><span className="path-leaves">{leaves}</span></li>)}
      </ol>
      <p>The key API is available to any HTTPS client. A key check supplies the key value, optional script ID, and hardware ID; the API returns a status, expiry, and a short-lived session token used to fetch a protected payload. A key is bound to the first real hardware ID that successfully activates it; later checks from a different device fail until the owner resets the binding.</p>
    </>,
  },
  {
    id: 'how-we-use-information',
    label: 'How we use information',
    content: <>
      <p>We use the information described above to:</p>
      <ul className="docs-list">
        <li>Provide the dashboard and obfuscator.</li>
        <li>Verify access keys, enforce expiry, and bind keys to a hardware ID.</li>
        <li>Run checkpoint sessions and issue a key only after the configured verification succeeds.</li>
        <li>Deliver protected payloads to clients holding a valid session token.</li>
        <li>Protect the API with rate limits, human verification tokens, and request checks.</li>
        <li>Administer accounts, plans, roles, and owner-initiated changes such as password resets or HWID resets.</li>
      </ul>
      <p>We do not sell your personal information, and we do not use your script source for advertising, profiling, or model training.</p>
    </>,
  },
  {
    id: 'cookies',
    label: 'Cookies',
    content: <>
      <p>The Service uses browser storage that is strictly necessary for it to work. It does not use advertising or cross-site analytics cookies.</p>
      <ul className="docs-list">
        <li><strong>Session cookie</strong> — <code>lc_session</code> is an HttpOnly cookie that keeps you signed in. It is a session cookie by default and lasts 30 days only when you check “Remember me”. Signing out deletes it.</li>
        <li><strong>Theme preference</strong> — <code>lc_theme</code> remembers your chosen light, dark, slate, or graphite appearance.</li>
        <li><strong>Short-lived flow cookies</strong> — <code>lc_qr_poll</code> for QR sign-in and <code>lc_pending</code> for store checkout expire automatically within minutes.</li>
        <li><strong>Verification tokens</strong> — short-lived proof-of-work tokens are sent in request headers during registration and request submission. They are bound to the requesting IP and expire after 10 minutes.</li>
        <li><strong>Session tokens</strong> — 10-minute tokens issued by a key check allow a single protected payload fetch. They are not tracking cookies.</li>
      </ul>
    </>,
  },
  {
    id: 'sharing',
    label: 'Sharing with third parties',
    content: <>
      <p>LuaCentrix does not share your source files. We disclose only what is required to operate the Service:</p>
      <ul className="docs-list">
        <li><strong>Cloudflare</strong> — hosts the API, Worker, D1 database, and KV store that hold key, HWID, reward, account, and session data.</li>
        <li><strong>LootLabs and Linkvertise</strong> — receive completion data when you are sent through their checkpoints, so the Service can verify that a reward step was completed. Custom checkpoints use signed step tokens instead.</li>
        <li><strong>Discord</strong> — only if you choose to sign in with Discord or an owner links a Discord ID to an account. Avatar images are loaded from Discord's CDN.</li>
        <li><strong>Roblox</strong> — the loader reads a client identifier from RbxAnalyticsService at runtime. LuaCentrix is not affiliated with Roblox Corporation.</li>
        <li><strong>Legal requirements</strong> — information may be disclosed if required by law or to protect the rights and safety of the Service and its users.</li>
      </ul>
    </>,
  },
  {
    id: 'store-orders',
    label: 'Store orders and payments',
    content: <>
      <p>When you buy from a creator storefront, the information you enter in the product’s order form (for example your Roblox username or contact details) is shared with that store owner so they can fulfill your order. Order records — product, amount, payment method, status, and form answers — are kept by the store owner’s workspace.</p>
      <p>Payments are processed by the creator’s chosen provider: card payments through Stripe’s hosted checkout, PayPal through PayPal, or Thai bank transfer verified with SlipOK. Card details go directly to the payment provider and are never stored by LuaCentrix. Bank slip images you upload are forwarded to SlipOK for verification and are not stored by LuaCentrix; we keep only the slip reference and verification outcome on the order record.</p>
    </>,
  },
  {
    id: 'analytics-bugs',
    label: 'Analytics and bug reports',
    content: <>
      <p>To protect accounts and show creators useful statistics, our servers record key-check events (time, project, script, and result such as success or denied; IP addresses are used transiently for rate limiting and session binding but are not stored in analytics events). Aggregates of these events power the dashboard analytics charts.</p>
      <p>When a script using LuaCentrix Core reports an error — manually or automatically through <code>lib.call</code>/<code>lib.run</code> — we receive your Roblox username, the place ID, your executor name if it identifies itself, the script name, and the error message with traceback. Bug reports are visible to the project owner and the LuaCentrix owner, and are kept until they are resolved and deleted by the owner or the account is deleted.</p>
    </>,
  },
  {
    id: 'retention',
    label: 'Retention and deletion',
    content: <>
      <p>Data kept in this browser remains until you clear site data. Export any keys you need before clearing storage, because browser-only workspace data is not synced to a server.</p>
      <p>Server-side data (accounts, keys, HWID bindings, reward sessions, and provider credentials) is kept while the account and its projects are active, and is removed when an account is deleted or when it is no longer needed for the Service. We keep limited request data for rate limiting and security. To request access to, correction of, or deletion of server-side information, contact us on Discord and include the account identifier involved.</p>
    </>,
  },
  {
    id: 'security',
    label: 'Security',
    content: <>
      <p>API traffic uses HTTPS. Provider credentials are encrypted at rest and are write-only. Session and checkpoint tokens are short-lived, and registration and request endpoints require proof-of-work verification. You can rotate your account API key and revoke or reset access keys from the dashboard; rotate any credential you believe may have been exposed.</p>
      <p>No system is perfectly secure, and we do not claim absolute confidentiality. In particular, these limits apply:</p>
      <ul className="plain-list">{LIMITATIONS.map(item => <li key={item}>{item}</li>)}</ul>
      <p>Obfuscation raises reverse-engineering cost; it is not cryptographic protection against a runtime you do not control. Always test generated output in your target executor before shipping.</p>
    </>,
  },
  {
    id: 'your-choices',
    label: 'Your choices and rights',
    content: <>
      <p>You can clear browser workspace data at any time from your browser settings. You can generate, pause, revoke, and delete keys, request an owner HWID reset, rotate your account API key, and choose whether to link Discord. You can ask us to access, correct, or delete server-side information by contacting us on Discord.</p>
      <p>Depending on where you live, you may have rights to access, correct, export, or delete personal information, and to object to certain processing. We will honor applicable requests. We do not sell personal information or use it for cross-site advertising.</p>
    </>,
  },
  {
    id: 'children',
    label: "Children's privacy",
    content: <p>The Service is intended for creators of Roblox and other scripts and is not directed to children under 13. We do not knowingly collect personal information from children under 13. If you believe a child has provided information through the Service, contact us on Discord so we can remove it.</p>,
  },
  {
    id: 'changes',
    label: 'Changes to this policy',
    content: <p>We may update this policy as the Service changes. The effective and last-updated dates at the top of this page show the current version. Material changes will be reflected on this page before they take effect. Your continued use of the Service after a change means you accept the updated policy.</p>,
  },
  {
    id: 'contact',
    label: 'Contact',
    content: <p>For privacy questions or requests, contact the LuaCentrix team on Discord. Include enough detail to identify the account or key involved, but never send us a credential you still need to keep secret.</p>,
  },
]

export default function Privacy() {
  return <LegalPage kind="privacy" title="Privacy policy" description="How LuaCentrix handles workspace data, API keys, hardware IDs, checkpoints, and third-party services." sections={sections} />
}
