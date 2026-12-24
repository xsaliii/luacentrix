import { BILLING, PLANS, WORKSPACE_MODE, type Plan } from './store'

export const SITE = {
  name: 'LuaCentrix',
  version: '1.4',
  domain: 'getcentrix.online',
  docsDomain: 'lua.getcentrix.online',
  updated: 'November 2026',
} as const

export const ENVIRONMENT = {
  workspaceMode: WORKSPACE_MODE,
  keyApiMode: 'live',
  obfuscationMode: 'local-browser',
  apiConfigured: typeof import.meta !== 'undefined' && Boolean((import.meta.env as Record<string, string | undefined> | undefined)?.VITE_API_BASE),
} as const

export const CAPABILITIES = {
  localObfuscation: true,
  localWorkspace: true,
  remoteWorkspace: ENVIRONMENT.apiConfigured,
  liveKeyApi: ENVIRONMENT.keyApiMode === 'live',
} as const

export const WORKSPACE_LABEL = ENVIRONMENT.workspaceMode === 'local-preview' ? 'Local preview' : 'Workspace'
export const WORKSPACE_BADGE = ENVIRONMENT.workspaceMode === 'local-preview' ? 'LOCAL PREVIEW' : 'WORKSPACE'

export const ARCHITECTURE = {
  workspace: ENVIRONMENT.workspaceMode,
  keyApi: ENVIRONMENT.keyApiMode,
} as const

export const CONTENT_STATUS = {
  sample: 'sample',
  live: 'live',
  unavailable: 'unavailable',
} as const

export type ContentStatus = typeof CONTENT_STATUS[keyof typeof CONTENT_STATUS]

export const SUPPORT = {
  primary: { label: 'Documentation', to: '/docs' },
  secondary: { label: 'Service status', to: '/status' },
} as const

export const LIMITATIONS = [
  'Obfuscation raises reverse-engineering cost. No output is guaranteed unrecoverable.',
  'Generated scripts must be tested in your target executor before shipping.',
  'A key that a client must send cannot be hidden from that client.',
  'The dashboard workspace stores data in this browser. The key, HWID and checkpoint API runs on Cloudflare Workers.',
] as const

export const PLAN_MATRIX: { plan: Plan; projects: number; scripts: number; obfuscations: number; monthly: number; yearly: number }[] = (
  Object.keys(PLANS) as Plan[]
).map(plan => ({ plan, projects: PLANS[plan].projects, scripts: PLANS[plan].scripts, obfuscations: PLANS[plan].obfuscations, monthly: BILLING[plan].monthly, yearly: BILLING[plan].yearly }))

export const RECOMMENDED_PLAN: Plan = 'Intermediate'

export const HERO = {
  headline: 'Protect and monetize your Roblox scripts.',
  subhead: 'Lock your Luau code against theft, manage player access keys, and earn from checkpoints—all from one clean workspace.',
  primary: 'Start free',
} as const

export const PASS_LEDGER = [
  { name: 'Identifier renaming', low: true, medium: true, max: true },
  { name: 'Reversible string encoding', low: true, medium: true, max: true },
  { name: 'Guarded numeric normalization', low: false, medium: true, max: true },
  { name: 'Source-layout variation', low: false, medium: true, max: true },
  { name: 'External artifact integrity', low: true, medium: true, max: true },
  { name: 'Additional generated checks', low: false, medium: true, max: true },
  { name: 'User-program VM compilation', low: false, medium: false, max: false },
] as const

export const RUNTIME_COST = { low: 'Near native', medium: 'Low overhead', max: 'Elevated' } as const

export const FAQ: { q: string; a: string; qTh?: string; aTh?: string }[] = [
  { q: 'What does LuaCentrix do?', a: 'It obfuscates Luau scripts in your browser, issues hardware-bound access keys from the LuaCentrix API, and routes key earning through configurable ad checkpoints.', qTh: 'LuaCentrix ทำอะไร?', aTh: 'มัน obfuscate สคริปต์ Luau ในเบราว์เซอร์ของคุณ ออกคีย์ลิขสิทธิ์ที่ผูก HWID จาก API และส่งต่อรายได้จากคีย์ผ่าน checkpoint โฆษณาที่ตั้งค่าได้' },
  { q: 'Where does my source code go?', a: 'Nowhere. Obfuscation runs in your browser through a WebAssembly Luau engine. Source files are not uploaded.', qTh: 'ซอร์สโค้ดของฉันจะไปที่ไหน?', aTh: 'ไม่ไปที่ไหนเลย Obfuscation ทำงานในเบราว์เซอร์ของคุณด้วย WebAssembly Luau engine ไฟล์ซอร์สไม่ถูกอัปโหลด' },
  { q: 'Is obfuscated code guaranteed to be unrecoverable?', a: 'No. Obfuscation raises the cost of reading and modifying a script. Always test generated output in the executor you ship to.', qTh: 'โค้ดที่ obfuscate แล้วรับประกันว่ากู้คืนไม่ได้ใช่ไหม?', aTh: 'ไม่ใช่ Obfuscation เพิ่มต้นทุนการอ่านและดัดแปลงสคริปต์ ทดสอบผลลัพธ์ใน executor ที่คุณจะส่งมอบเสมอ' },
  { q: 'Does obfuscated code still run?', a: 'The engine checks source and generated Luau syntax. Compatible input produces generated output, but target-runtime testing is still required.', qTh: 'โค้ดที่ obfuscate แล้วยังรันได้ไหม?', aTh: 'เครื่องมือจะตรวจไวยากรณ์ Luau ของทั้งซอร์สและผลลัพธ์ อินพุตที่เข้ากันได้จะได้ผลลัพธ์ที่สร้างแล้ว แต่ยังต้องทดสอบใน runtime ปลายทาง' },
  { q: 'How do access keys work?', a: 'A project defines 1 to 4 checkpoints. After the checkpoints complete, the API issues a key bound to one hardware ID for the configured duration.', qTh: 'คีย์เข้าถึงทำงานอย่างไร?', aTh: 'โปรเจกต์กำหนด checkpoint ได้ 1 ถึง 4 ขั้น เมื่อครบทุกขั้น API จะออกคีย์ที่ผูกกับ HWID หนึ่งตัวตามระยะเวลาที่ตั้งไว้' },
]

export const COPY = {
  workspaceStatus: 'Workspace status',
  accessKeys: 'Access keys',
  obfuscate: 'Obfuscate a script',
  projectsUsed: (used: number, total: number) => `${used} of ${total} projects used`,
  noProjects: 'No projects yet. Create one to upload a script.',
  noActivity: 'No activity yet.',
  noScripts: 'Create a project to add scripts.',
  nextStep: (action: string) => action,
  runFirstBuild: 'Run your first build.',
}
