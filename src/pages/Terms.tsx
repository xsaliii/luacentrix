import { Link } from 'react-router-dom'
import { IconInfoCircle, IconShieldCheck } from '@tabler/icons-react'
import LegalPage, { type LegalSection } from '../components/LegalPage'
import { BILLING, PLANS } from '../lib/store'
import { LIMITATIONS, SITE } from '../lib/siteContent'

const tiers = ['Free', 'Starter', 'Intermediate', 'Advance'] as const

const sections: LegalSection[] = [
  {
    id: 'agreement',
    label: 'Agreement to these terms',
    content: <>
      <p>These Terms of service ("Terms") are an agreement between you and LuaCentrix governing your use of the website at {SITE.domain}, the dashboard workspace, the obfuscator, the get-key flow, and the API at {SITE.docsDomain} (together, the "Service"). By accessing or using the Service you agree to these Terms. If you do not agree, do not use the Service.</p>
      <p>These Terms incorporate our <Link to="/privacy" className="text-link">Privacy policy</Link> by reference. If you use the Service on behalf of an organization, you confirm that you have authority to bind that organization, and "you" includes that organization.</p>
    </>,
  },
  {
    id: 'definitions',
    label: 'Definitions',
    content: <>
      <p>Throughout these Terms:</p>
      <div className="docs-table-wrap" tabIndex={0} role="region" aria-label="Definitions"><table className="docs-table"><thead><tr><th scope="col">Term</th><th scope="col">Meaning</th></tr></thead><tbody>
        <tr><td>Service</td><td>The LuaCentrix website, dashboard, obfuscation engine, key API, get-key pages, loaders, and related endpoints.</td></tr>
        <tr><td>Workspace</td><td>The dashboard where you manage projects, scripts, keys, and settings. It runs in your browser and, with a server-backed account, syncs with the server.</td></tr>
        <tr><td>Access key</td><td>A generated or reward-issued key string used to gate a project's scripts through the API.</td></tr>
        <tr><td>HWID</td><td>A hardware or device identifier supplied on key activation and enforced on later checks.</td></tr>
        <tr><td>Checkpoint</td><td>A configurable reward step a user completes to earn a key, served through LootLabs, Linkvertise, or a custom link.</td></tr>
        <tr><td>User content</td><td>Scripts, source files, notes, links, and other material you upload or create in the Service.</td></tr>
      </tbody></table></div>
    </>,
  },
  {
    id: 'eligibility',
    label: 'Eligibility and account responsibility',
    content: <>
      <p>You must be old enough to enter a contract in your jurisdiction and legally able to use the Service. You must provide accurate information when creating an account and keep your credentials current.</p>
      <p>You are responsible for everything that happens under your account, including activity by members you add and keys you issue. Keep your account API key, user keys, and provider tokens confidential. Rotate any credential you believe has been exposed. An owner can create accounts, change roles and plans, reset member passwords, and delete member accounts; members cannot perform owner-only actions.</p>
      <p>Where sign-in is available through Discord, that sign-in is provided by Discord and governed by Discord's terms. LuaCentrix never receives your Discord password.</p>
    </>,
  },
  {
    id: 'service-description',
    label: 'Description of the service',
    content: <>
      <p>LuaCentrix provides three connected capabilities:</p>
      <ul className="docs-list">
        <li><strong>Local obfuscation</strong> — a WebAssembly Luau engine parses, transforms, and validates your source inside your browser tab. Source files are not uploaded for processing. Input files are limited to 1 MB and generated output to 8 MB.</li>
        <li><strong>Key and HWID service</strong> — a Cloudflare Worker verifies keys, enforces expiry, binds a key to the first real hardware ID used, and issues short-lived session tokens for protected payload delivery.</li>
        <li><strong>Checkpoint monetization</strong> — project owners configure one to four reward steps using LootLabs, Linkvertise, or custom links, and the API issues a key after verification completes.</li>
      </ul>
      <p>The Roblox loader is one client of the key API, not the API itself. Any program that can make an HTTPS request can validate a key and use it as its own license gate. Place-ID gating is implemented in the generated loader; the HTTP API itself is place-agnostic.</p>
      <p>Workspace data for signed-in accounts is stored on our servers and available on any device you sign in on.</p>
    </>,
  },
  {
    id: 'plans',
    label: 'Plans, pricing, and limits',
    content: <>
      <p>Plans and their current limits are shown on the pricing section of the site and in the dashboard. Prices are shown as configured and may change; the price displayed before you obtain a plan is the price that applies to that purchase.</p>
      <div className="docs-table-wrap" tabIndex={0} role="region" aria-label="Plan limits"><table className="docs-table"><thead><tr><th scope="col">Plan</th><th scope="col">Projects</th><th scope="col">Scripts per project</th><th scope="col">Monthly</th><th scope="col">Yearly</th></tr></thead><tbody>
        {tiers.map(tier => <tr key={tier}><td>{tier}</td><td>{PLANS[tier].projects}</td><td>{PLANS[tier].scripts}</td><td>${BILLING[tier].monthly.toFixed(2)}</td><td>${BILLING[tier].yearly.toFixed(2)}</td></tr>)}
      </tbody></table></div>
      <p>Purchase and plan assignment are handled manually by contacting the owner; there is no automated checkout on this site. Downgrading preserves existing data but prevents creating resources beyond the lower plan's limits. The owner may change a member's plan in the dashboard.</p>
      <p>Service limits include a 1 MB source-file maximum, an 8 MB output cap, 10-minute session tokens, and per-endpoint rate limits documented at <Link to="/docs" className="text-link">/docs</Link>. We may adjust limits as the Service evolves.</p>
    </>,
  },
  {
    id: 'content',
    label: 'Your content and ownership',
    content: <>
      <p>You retain all rights to the scripts and other content you create or upload. We do not claim ownership of your source. Your original files are never modified by the obfuscator; saved versions exist so you can roll back a replacement.</p>
      <p>To provide the Service, you grant us a limited, non-exclusive licence to process your content solely to parse, transform, validate, store, and deliver it as you direct — for example, to serve a protected payload to a client holding a valid session token. This licence ends when you delete the content or stop using the Service, except for limited backups retained for security and recovery.</p>
      <p>You represent that you have the rights necessary to upload and distribute your content, and that you will not use the Service with material you are not authorized to handle. Because local workspace data is stored in your browser, you are responsible for keeping backups and exports of anything you need to retain.</p>
    </>,
  },
  {
    id: 'acceptable-use',
    label: 'Acceptable use',
    content: <>
      <p>You may use the Service only for lawful purposes and in accordance with these Terms. You must not:</p>
      <ul className="docs-list">
        <li>violate any applicable law, regulation, or court order;</li>
        <li>violate Roblox's Terms of Use or the rules of any platform where you deploy a protected script;</li>
        <li>infringe or misappropriate the rights of others, including intellectual property and privacy rights;</li>
        <li>create or distribute malicious code, malware, scripts intended to harm users or systems, or content that facilitates unauthorized access to third-party accounts or property;</li>
        <li>commit checkpoint fraud: faking, bypassing, or automating reward steps, abusing provider postbacks, or using custom-step proofs in a way that defeats verification;</li>
        <li>share, resell, or publish access keys in a way designed to evade HWID binding, or reverse engineer the API to bypass access checks;</li>
        <li>abuse the API: scrape endpoints, evade rate limits, forge verification tokens, flood requests, or attempt to access another user's account, keys, or data;</li>
        <li>impersonate another person, provide false account information, or help anyone do the above.</li>
      </ul>
      <p>You are responsible for the scripts, keys, checkpoints, and links you configure and distribute, and for the claims you make to your users about them.</p>
    </>,
  },
  {
    id: 'keys-and-checkpoints',
    label: 'Keys, hardware IDs, and checkpoints',
    content: <>
      <p>Access keys are scoped to a project. A key grants access to every enabled script in that project. Keys may have an expiry, a tier (free or premium), a note, and a hardware binding. Premium keys can only be generated by workspaces on an eligible plan.</p>
      <p>On the first successful check that supplies a real hardware ID, the key is bound to that ID. Every later check must supply the same ID or it fails. Passing <code>hwid=unknown</code> or omitting the value is treated as not provided. The owner can reset a binding, subject to a per-project cooldown (24 hours by default). Do not share a key expecting it to work on multiple devices.</p>
      <p>Checkpoints are configured by the project owner with one to four steps. A key is issued only after every configured step is verified. LootLabs and Linkvertise completions are verified with their callbacks and anti-bypass endpoints; custom steps use signed tokens, proof of work, and IP binding. Session tokens expire after 10 minutes and are bound to a single key and project.</p>
      <p>Do not treat a client-supplied signature as trusted. External clients should rely on HTTPS and the API's status field. Keys and tokens are not transferable and may be revoked, paused, or banned.</p>
    </>,
  },
  {
    id: 'third-parties',
    label: 'Third-party services',
    content: <>
      <p>The Service interoperates with third parties you choose or that are configured by a project owner: Cloudflare (hosting and storage), LootLabs and Linkvertise (reward verification), Discord (sign-in and identity linking), and Roblox (the runtime where loaders are used). Their terms and privacy policies govern your use of them.</p>
      <p>LuaCentrix is not affiliated with, endorsed by, or sponsored by Roblox Corporation. You are responsible for complying with Roblox's rules when deploying a script. We do not control third-party services and are not responsible for their availability, content, or practices.</p>
    </>,
  },
  {
    id: 'obfuscation',
    label: 'Obfuscation disclaimer',
    content: <>
      <p>The obfuscator raises the cost of reading and modifying a script. It is not cryptographic security against a runtime you do not control, and no output is guaranteed to be unrecoverable. Generated output must be tested in the executor you actually ship to before release.</p>
      <ul className="plain-list">{LIMITATIONS.map(item => <li key={item}>{item}</li>)}</ul>
      <div className="docs-callout"><IconShieldCheck size={18} aria-hidden="true" /><div><strong>Test before you ship</strong><p>Keep your original source and test generated output in your target runtime. A successful build is not a guarantee that the script will run correctly everywhere.</p></div></div>
      <p>Interpolated strings are supported and normalized before protection. See <Link to="/docs" className="text-link">/docs</Link> for full engine limits and protection-profile details.</p>
    </>,
  },
  {
    id: 'availability',
    label: 'Availability and warranty disclaimer',
    content: <>
      <p>We aim to keep the Service available, but we do not guarantee uninterrupted or error-free operation. Features may change, be suspended, or be discontinued. Status information is provided for convenience and reflects what the status service can observe; unknown components are reported as unknown, not as healthy.</p>
      <p>To the maximum extent permitted by law, the Service is provided "as is" and "as available", without warranties of any kind, express or implied, including warranties of merchantability, fitness for a particular purpose, title, non-infringement, and any warranty that obfuscation will prevent reverse engineering or that the Service will meet your requirements.</p>
      <div className="docs-callout"><IconInfoCircle size={18} aria-hidden="true" /><div><strong>Your responsibility</strong><p>Back up your scripts and keys, test generated builds, and verify your users' access. Do not rely on the Service as your only copy of important work.</p></div></div>
    </>,
  },
  {
    id: 'liability',
    label: 'Limitation of liability',
    content: <>
      <p>To the maximum extent permitted by law, LuaCentrix and its operators are not liable for indirect, incidental, special, consequential, exemplary, or punitive damages, or for lost profits, lost data, lost keys, lost revenue, or business interruption, arising out of or related to your use of the Service, even if advised of the possibility of such damages.</p>
      <p>Our total aggregate liability arising out of or relating to the Service is limited to the amount you paid us for the Service in the twelve months before the event giving rise to the claim, or, if you paid nothing, to zero. Nothing in these Terms excludes liability that cannot lawfully be excluded, including liability for fraud or willful misconduct where applicable.</p>
    </>,
  },
  {
    id: 'termination',
    label: 'Suspension and termination',
    content: <>
      <p>You may stop using the Service at any time and can delete local data by clearing site data. We may suspend or terminate access, revoke keys, or remove content if you violate these Terms, if required by law, or if the Service is withdrawn. We will give notice where reasonably practicable, but immediate action may be taken for abuse or security threats.</p>
      <p>On termination, sections that by their nature should survive — including ownership, disclaimers, liability limits, and dispute terms — remain in effect. Deleting an account removes server-side account data, subject to limited backups retained for recovery and security.</p>
    </>,
  },
  {
    id: 'changes',
    label: 'Changes to these terms',
    content: <p>We may update these Terms as the Service changes. The effective and last-updated dates at the top of this page show the current version. Updates take effect when posted, and your continued use of the Service after an update means you accept the revised Terms. If you do not agree to a change, stop using the Service.</p>,
  },
  {
    id: 'storefronts',
    label: 'Storefronts and creator sales',
    content: <>
      <p>Creators on the Intermediate and Advance plans may operate a storefront at <code>/store/{"{storename}"}</code> selling license keys, stock codes, and services. When you buy from a storefront, your contract is with the store owner (the creator), not LuaCentrix. Payments go directly to the creator through the creator’s own Stripe, PayPal, or bank account — LuaCentrix does not hold purchase funds and is not responsible for delivery, refunds, or support for store orders, although we may assist at our discretion.</p>
      <p>Store owners are responsible for what they sell and for fulfilling orders as described. Prohibited items include anything illegal, stolen accounts or credentials, passwords, malware unrelated to Lua scripts, counterfeit goods, and anything violating applicable law or third-party terms (including Roblox’s). We may remove listings, suspend storefronts, and suspend or terminate accounts that violate this section, without notice where the violation is clear.</p>
      <p>Plan purchases are manual: after you pay by your agreed method and submit a purchase request, the LuaCentrix owner confirms payment and assigns the plan for the stated period. Plan fees for unused periods may be refunded at the owner’s discretion; chargebacks may result in suspension.</p>
    </>,
  },
  {
    id: 'copyright',
    label: 'Copyright and takedown notices',
    content: <>
      <p>We respect intellectual property rights. If you believe content available through a storefront or the Service infringes your copyright, contact us on Discord with: the work claimed to be infringed, the URL or location of the material, your contact information, and a statement made in good faith that the use is unauthorized. We will review notices, remove or disable access to infringing material where appropriate, and notify the store owner.</p>
      <p>Store owners who believe their content was removed in error may submit a counter-notice with their contact information and a statement of good-faith belief. Repeat infringers will be suspended or terminated. Knowingly false notices or counter-notices may result in account suspension.</p>
    </>,
  },
  {
    id: 'contact',
    label: 'Contact',
    content: <p>For questions about these Terms or to reach the team, contact LuaCentrix on Discord. Privacy requests are described in our <Link to="/privacy" className="text-link">Privacy policy</Link>.</p>,
  },
]

export default function Terms() {
  return <LegalPage kind="terms" title="Terms of service" description="The rules for using LuaCentrix, including accounts, plans, acceptable use, keys, third-party services, and liability." sections={sections} />
}
