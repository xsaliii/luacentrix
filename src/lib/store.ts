import { create } from 'zustand'
import { hashToken, parsePlaceIds } from './api-core'
import { ApiError, api, isApiConfigured } from './api'

const BUILD_ENV = typeof import.meta !== 'undefined' ? (import.meta as { env?: Record<string, string | undefined> & { DEV?: boolean; PROD?: boolean } }).env : undefined
const PRODUCTION_BUILD = BUILD_ENV?.PROD === true
const LOCAL_PREVIEW = BUILD_ENV?.DEV === true && BUILD_ENV?.VITE_WORKSPACE_MODE === 'local-preview'
export const WORKSPACE_MODE = (LOCAL_PREVIEW ? 'local-preview' : 'remote') as 'local-preview' | 'remote'
export type Plan = 'Free' | 'Starter' | 'Intermediate' | 'Advance'
export const OWNER_DISCORD_ID = '849513829527453746'
export type User = { id: string; name: string; email: string; discordId: string; role: 'owner' | 'member'; plan: Plan; apiKey: string; avatar: string; passwordHash: string; obfuscationsUsed: number; planExpiresAt: number | null; status?: string }
export type PurchaseRequest = { id: string; userId: string; plan: Plan; months: number; paymentRef: string; discordId: string; status: 'pending' | 'approved' | 'rejected'; createdAt: number; decidedAt: number | null }
export type BugReport = { id: string; projectId: string; scriptId: string; scriptName: string; projectName: string; ownerId: string; username: string; placeId: number; executor: string; title: string; message: string; traceback: string; lineInfo: string; count: number; status: 'open' | 'resolved'; createdAt: number; lastSeenAt: number }
export type StoreProfile = { id: string; ownerId: string; slug: string; name: string; logo: string; currency: string; status: 'active' | 'suspended'; bankInfo: string; stripeSecret: string; stripeWebhookSecret: string; paypalClientId: string; paypalSecret: string; paypalWebhookId: string; slipokKey: string }
export type StoreField = { key: string; label: string; required: boolean }
export type StoreProduct = { id: string; storeId: string; projectId: string; type: 'license' | 'code' | 'service'; title: string; description: string; priceMinor: number; currency: string; image: string; fields: StoreField[]; tier: 'free' | 'premium'; durationHours: number | null; active: boolean; soldCount: number }
export type StoreStock = { id: string; productId: string; code: string; claimedOrderId: string | null; createdAt: number }
export type StoreOrder = { id: string; storeId: string; productId: string; quantity: number; form: Record<string, string>; amountMinor: number; currency: string; method: string; status: 'pending' | 'review' | 'paid' | 'delivered' | 'failed' | 'cancelled' | 'refunded'; createdAt: number; paidAt: number | null; deliveredAt: number | null; delivered: string[]; receiptTokenHash: string }
export type ModerationEntry = { id: string; actorId: string; action: string; targetType: string; targetId: string; reason: string; createdAt: number }
export type ProjectRole = 'owner' | 'admin' | 'developer'
export type ProjectMember = { projectId: string; userId: string; role: Exclude<ProjectRole, 'owner'>; invitedBy: string; createdAt: number }
export function projectRoleOf(members: ProjectMember[], projects: Array<Pick<Project, 'id' | 'ownerId'>>, user: Pick<User, 'id' | 'role' | 'discordId'> | null | undefined, projectId: string): ProjectRole | null {
  if (!user) return null
  const project = projects.find(item => item.id === projectId)
  if (project?.ownerId === user.id) return 'owner'
  return members.find(item => item.projectId === projectId && item.userId === user.id)?.role ?? null
}
export const storeCanCreate = (value: Pick<User, 'plan' | 'role' | 'discordId' | 'planExpiresAt'> | null | undefined): boolean => { const plan = effectivePlan(value); return plan === 'Intermediate' || plan === 'Advance' }
export const RESERVED_SLUGS = new Set(['official', 'support', 'help', 'admin', 'lua-centrix', 'luacentrix', 'payment', 'payments', 'checkout', 'store', 'api', 'www', 'mail', 'billing', 'security', 'staff', 'team', 'owner', 'mine', 'update', 'products', 'stock', 'orders', 'webhook'])
export const SENSITIVE_FIELD_KEY = /password|passwd|passcode|otp|pin|token|secret|cvv|card|ssn/
export function isSafeImageValue(value: string): boolean {
  if (!value) return true
  if (/^data:image\/(png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/.test(value)) return true
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch { return false }
}
export const PURCHASE_MONTHS = [1, 3, 6, 12] as const
export function effectivePlan(user: Pick<User, 'plan' | 'role' | 'discordId' | 'planExpiresAt'> | null | undefined, now = Date.now()): Plan {
  if (!user) return 'Free'
  if (isOwnerUser(user)) return user.plan
  if (user.planExpiresAt !== null && user.planExpiresAt <= now) return 'Free'
  return user.plan
}
export function planExpiryDate(months: number, from = Date.now()): number {
  const date = new Date(from)
  date.setMonth(date.getMonth() + months)
  return date.getTime()
}
export type UpdatePost = { id: string; authorId: string; authorName: string; title: string; body: string; image: string; createdAt: number }
export const isOwnerUser = (value: Pick<User, 'role' | 'discordId'> | null | undefined): boolean => !!value && value.role === 'owner'
export type CheckpointProvider = 'Linkvertise' | 'LootLabs' | 'Custom'
export type Checkpoint = { label: string; providers: CheckpointProvider[]; adLinks: Partial<Record<CheckpointProvider, string>>; targetLink?: string; puid?: string; bypassToken?: string; required?: boolean }
export type Project = {
  id: string; ownerId: string; name: string; webhookUrl: string; hwidCooldown: number
  checkpoints: Checkpoint[]; rewardHours: number; placeIds: string
  lootlabsToken?: string; linkvertiseToken?: string; lootlabsTier: number; lootlabsTasks: number
  keySystemEnabled: boolean; maxSessions: number; entitlements: Array<{ name: string; premiumOnly?: boolean }>; remoteConfig: Record<string, string | number | boolean>; remoteConfigVersion: number; hasCustomKeyUi: boolean; customKeyUiUpdatedAt: number | null; keyPrefix: string; customKeyUiSourceLocal?: string; customKeyUiNameLocal?: string; keyUiEnabled: boolean; keyUiTitle: string; keyUiDescription: string; keyUiPlaceholder: string; keyUiGetButtonText: string; keyUiRedeemButtonText: string; hasKeyUiIcon?: boolean; keyUiIconUpdatedAt: number | null; keyUiIconLocal?: string
  webhook?: { url: string; events: string; secret: string; enabled: boolean; template?: 'generic' | 'discord' | 'slack' }
}
export type Script = { id: string; projectId: string; name: string; source: string; enabled: boolean; channel?: 'stable' | 'beta'; rolloutPercent: number; activeVersionId: string; versions: { id: string; source: string; createdAt: number; channel?: 'stable' | 'beta' }[] }
export type Key = { id: string; projectId: string; value: string; status: 'active' | 'paused' | 'banned'; tier: 'free' | 'premium'; createdAt: number; expiresAt: number | null; note: string; hwid: string | null; lastResetAt: number | null; executions: number; isTest?: boolean }
export type Activity = { id: string; at: number; message: string }
export const PLANS: Record<Plan, { projects: number; scripts: number; obfuscations: number }> = Object.freeze({ Free: Object.freeze({ projects: 1, scripts: 2, obfuscations: 0 }), Starter: Object.freeze({ projects: 2, scripts: 10, obfuscations: 50 }), Intermediate: Object.freeze({ projects: 3, scripts: 20, obfuscations: 100 }), Advance: Object.freeze({ projects: 5, scripts: 30, obfuscations: 300 }) })
export const BILLING: Record<Plan, { monthly: number; yearly: number }> = Object.freeze({ Free: Object.freeze({ monthly: 0, yearly: 0 }), Starter: Object.freeze({ monthly: 3.59, yearly: 35.9 }), Intermediate: Object.freeze({ monthly: 5.99, yearly: 59.9 }), Advance: Object.freeze({ monthly: 9.99, yearly: 99.9 }) })
export type ThemeId = 'system' | 'dark' | 'light' | 'slate' | 'graphite'
const THEME_IDS: readonly ThemeId[] = ['system', 'dark', 'light', 'slate', 'graphite']
function themeFromCookie(): ThemeId {
  if (typeof document === 'undefined') return 'dark'
  const match = document.cookie.match(/(?:^|; )lc_theme=([^;]+)/)
  const value = match ? decodeURIComponent(match[1]!) : ''
  return THEME_IDS.includes(value as ThemeId) ? value as ThemeId : 'dark'
}
type Data = { users: User[]; currentUserId: string | null; sessionMode: 'local' | 'api' | null; projects: Project[]; scripts: Script[]; keys: Key[]; activities: Activity[]; updates: UpdatePost[]; purchaseRequests: PurchaseRequest[]; bugReports: BugReport[]; stores: StoreProfile[]; storeProducts: StoreProduct[]; storeStock: StoreStock[]; storeOrders: StoreOrder[]; moderationLog: ModerationEntry[]; projectMembers: ProjectMember[]; theme: ThemeId }
type ProjectPatch = Partial<Pick<Project, 'name' | 'webhookUrl' | 'hwidCooldown' | 'checkpoints' | 'rewardHours' | 'placeIds' | 'lootlabsToken' | 'linkvertiseToken' | 'lootlabsTier' | 'lootlabsTasks' | 'keySystemEnabled' | 'maxSessions' | 'entitlements' | 'remoteConfig' | 'remoteConfigVersion' | 'hasCustomKeyUi' | 'customKeyUiUpdatedAt' | 'keyPrefix' | 'customKeyUiSourceLocal' | 'customKeyUiNameLocal' | 'webhook' | 'keyUiEnabled' | 'keyUiTitle' | 'keyUiDescription' | 'keyUiPlaceholder' | 'keyUiGetButtonText' | 'keyUiRedeemButtonText' | 'hasKeyUiIcon' | 'keyUiIconUpdatedAt' | 'keyUiIconLocal'>>
export type RemoteWorkspaceImport = {
  users?: Array<{ id: string; name: string; email?: string | null; discord_id?: string | null; role: string; plan: string; api_key: string; plan_expires_at?: number | null }>
  projects?: Array<{ id: string; owner_id: string; name: string; webhook_url?: string; hwid_cooldown?: number; checkpoints?: string | unknown[]; reward_hours?: number; place_ids?: string; lootlabs_tier?: number; lootlabs_tasks?: number; key_system_enabled?: number | boolean; max_sessions?: number; entitlements?: string | Array<{ name: string; premiumOnly?: boolean }>; remote_config?: string | Record<string, string | number | boolean>; remote_config_version?: number; has_custom_key_ui?: number | boolean; custom_key_ui_updated_at?: number | null; key_prefix?: string; key_ui_enabled?: number | boolean; key_ui_title?: string; key_ui_desc?: string; key_ui_placeholder?: string; key_ui_get_button?: string; key_ui_redeem_button?: string; key_ui_icon?: string; key_ui_icon_updated_at?: number | null }>
  scripts?: Array<{ id: string; project_id: string; name: string; source: string; enabled: number | boolean; versions?: string | unknown[]; created_at?: number; rollout_percent?: number; active_version_id?: string }>
  keys?: Array<{ id: string; project_id: string; value: string; status: string; created_at?: number; expires_at?: number | null; note?: string; hwid?: string | null; last_reset_at?: number | null; executions?: number; plan?: string; is_test?: number | boolean }>
  projectMembers?: Array<{ project_id: string; user_id: string; role: string; invited_by?: string; created_at?: number }>
}
export type Store = Data & {
  trash: { projects: Project[]; scripts: Script[]; keys: Key[]; projectMembers?: ProjectMember[] } | null
  undoDelete(): boolean
  enterWorkspace(): void
  loginApiKey(key: string): boolean
  loginRemoteUser(apiKey: string, remote: { id: string; name: string; email?: string | null; discord_id?: string | null; avatar?: string | null; role: string; plan: string; plan_expires_at?: number | null }, workspace?: RemoteWorkspaceImport, syncLocal?: boolean): void
  refreshWorkspace(): Promise<void>
  refreshUsage(): Promise<void>
  logout(): void
  setTheme(theme: Data['theme']): void
  createProject(name: string): string
  updateProject(id: string, patch: ProjectPatch): void
  deleteProject(id: string): void
  addScript(projectId: string, name: string, source: string): string
  updateScript(id: string, patch: { name?: string; source?: string; enabled?: boolean; channel?: 'stable' | 'beta'; rolloutPercent?: number; activeVersionId?: string }): void
  rollbackScript(id: string, versionId: string): void
  deleteScript(id: string): void
  generateKeys(projectId: string, amount: number, hours: number | null, note: string, tier?: Key['tier'], hwid?: string | null, isTest?: boolean): string[]
  importGeneratedKeys(projectId: string, values: string[], hours: number | null, isTest: boolean): void
  updateKey(id: string, patch: { status?: Key['status']; expiresAt?: number | null }): void
  resetHwid(id: string): void
  deleteKey(id: string): void
  importKeys(projectId: string, json: string): void
  assignPlan(userId: string, plan: Plan, months?: number): void
  addMember(name: string, plan: Plan): void
  revokeMember(userId: string): void
  rotateApiKey(): string
  setAvatar(value: string): void
  updateProfile(name: string, email: string): void
  changePassword(current: string, next: string): Promise<void>
  createUser(name: string, email: string, password: string, role: User['role'], plan: Plan): Promise<void>
  updateUser(userId: string, patch: { name?: string; email?: string; role?: User['role']; plan?: Plan; status?: string; planExpiresAt?: number | null; discordId?: string }): void
  resetUserPassword(userId: string, password: string): Promise<void>
  deleteUser(userId: string): void
  recordObfuscation(): void
  resetObfuscationUsage(userId: string): void
  resetAllObfuscationUsage(): void
  resetUserWorkspace(userId: string): void
  resetAllHwids(): void
  ownerResetHwid(keyId: string): void
  publishUpdate(post: { title: string; body: string; image: string }): string
  deleteUpdate(id: string): void
  requestPurchase(input: { plan: Plan; months: number; paymentRef: string; discordId: string }): string
  decidePurchaseRequest(id: string, approve: boolean, months?: number): void
  addBugReport(input: Omit<BugReport, 'id' | 'count' | 'status' | 'createdAt' | 'lastSeenAt'>): string
  setBugReportStatus(id: string, status: BugReport['status']): void
  deleteBugReport(id: string): void
  inviteProjectMember(projectId: string, identifier: string, role: Exclude<ProjectRole, 'owner'>): void
  setProjectMemberRole(projectId: string, userId: string, role: Exclude<ProjectRole, 'owner'>): void
  removeProjectMember(projectId: string, userId: string): void
  recordObfuscationFor(projectId: string): void
  createStore(input: { slug: string; name: string; logo: string; currency: string }): string
  updateStore(input: { name?: string; logo?: string; bankInfo?: string }): void
  setStorePaymentSettings(input: { stripeSecret?: string; stripeWebhookSecret?: string; paypalClientId?: string; paypalSecret?: string; paypalWebhookId?: string; slipokKey?: string }): void
  setStoreStatus(storeId: string, status: StoreProfile['status'], reason?: string): void
  createStoreProduct(input: Omit<StoreProduct, 'id' | 'storeId' | 'currency' | 'active' | 'soldCount'>): string
  updateStoreProduct(productId: string, patch: { title?: string; description?: string; priceMinor?: number }): void
  hydrateStoreFromServer(input: { store: Record<string, unknown>; products: Array<Record<string, unknown>>; orders?: Array<Record<string, unknown>> }): void
  markStoreOrderRefunded(orderId: string): void
  deleteStoreProduct(productId: string): void
  moderateRemoveProduct(productId: string, reason: string): void
  addStoreStock(productId: string, codesText: string): number
  placeStoreOrder(input: { slug: string; productId: string; quantity: number; form: Record<string, string>; method: string }): { orderId: string; receiptToken: string }
  confirmStoreOrder(orderId: string): void
  cancelStoreOrder(orderId: string): void
  deliverServiceOrder(orderId: string): void
}
export async function hashLocalPassword(password: string, salt: string): Promise<string> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100000, hash: 'SHA-256' }, material, 256)
  return Array.from(new Uint8Array(bits), byte => byte.toString(16).padStart(2, '0')).join('')
}
export async function makeLocalPasswordHash(password: string): Promise<string> {
  const salt = secret('salt')
  return `${salt}:${await hashLocalPassword(password, salt)}`
}
const fail = (message: string): never => { throw new Error(message) }
const id = () => crypto.randomUUID()
const secret = (prefix: string) => `${prefix}_${Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, '0')).join('')}`
function text(value: unknown, max = 120, empty = false): string {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) return fail('Invalid text')
  return value
}
function number(value: unknown, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) return fail('Invalid number')
  return value
}
function choice<T extends string>(value: unknown, values: readonly T[]): T {
  if (typeof value !== 'string' || !values.includes(value as T)) return fail('Invalid option')
  return value as T
}
function object(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return fail('Invalid object')
  if (Object.keys(value).some(key => !fields.includes(key))) return fail('Unknown field')
  return value as Record<string, unknown>
}
const planValue = (value: unknown) => choice(value, ['Free', 'Starter', 'Intermediate', 'Advance'] as const)
const timestamp = (value: unknown) => number(value, 0, 8640000000000000, true)
const nullableTime = (value: unknown) => value === null ? null : timestamp(value)
function avatarValue(value: unknown): string {
  if (typeof value !== 'string' || value.length > 350000) return fail('Invalid avatar')
  if (!value) return ''
  if (value.startsWith('data:image/')) {
    if (!/^data:image\/(png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/.test(value)) return fail('Invalid avatar image')
    return value
  }
  let url: URL
  try { url = new URL(value) } catch { return fail('Invalid avatar URL') }
  if (url.protocol !== 'https:' || url.username || url.password) return fail('Avatar URL must use HTTPS')
  return value
}
function emailValue(value: unknown): string {
  if (typeof value !== 'string' || value.length > 200) return fail('Invalid email')
  if (!value) return ''
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return fail('Enter a valid email address')
  return value.toLowerCase()
}
function passwordHashValue(value: unknown): string {
  if (typeof value !== 'string' || value.length > 512) return fail('Invalid password hash')
  if (!value) return ''
  if (!/^[A-Za-z0-9_-]+:[a-f0-9]{64}$/.test(value)) return fail('Invalid password hash')
  return value
}
function passwordValue(value: unknown): string {
  if (typeof value !== 'string' || value.length > 200 || value.length < 8) return fail('Password must be at least 8 characters')
  return value
}
function safeJsonParse(value: unknown, fallback: unknown): unknown {
  if (typeof value !== 'string') return value ?? fallback
  try { return JSON.parse(value) } catch { return fallback }
}
function entitlementsValue(value: unknown): Array<{ name: string; premiumOnly?: boolean }> {
  if (!Array.isArray(value) || value.length > 50) fail('Invalid entitlements')
  const items = value as unknown[]
  const out: Array<{ name: string; premiumOnly?: boolean }> = []
  for (const item of items) {
    if (typeof item === 'string' && /^[a-z0-9_-]{1,40}$/i.test(item)) out.push({ name: item })
    else if (item && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string' && /^[a-z0-9_-]{1,40}$/i.test((item as { name: string }).name)) out.push({ name: (item as { name: string }).name, premiumOnly: (item as { premiumOnly?: unknown }).premiumOnly === true })
    else fail('Invalid entitlements')
  }
  return out
}
function remoteConfigValue(value: unknown): Record<string, string | number | boolean> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Invalid remote config')
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length > 100) fail('Invalid remote config')
  const out: Record<string, string | number | boolean> = {}
  for (const [key, entry] of entries) {
    if (!/^[a-z0-9_.-]{1,64}$/i.test(key)) fail('Invalid remote config key')
    if (!(typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean')) fail('Invalid remote config value')
    if (typeof entry === 'string' && entry.length > 500) fail('Invalid remote config value')
    out[key] = entry as string | number | boolean
  }
  if (JSON.stringify(out).length > 16384) fail('Invalid remote config')
  return out
}
function projectPatch(value: unknown): ProjectPatch {
  const p = object(value, ['name', 'webhookUrl', 'hwidCooldown', 'checkpoints', 'rewardHours', 'placeIds', 'lootlabsToken', 'linkvertiseToken', 'lootlabsTier', 'lootlabsTasks', 'keySystemEnabled', 'maxSessions', 'entitlements', 'remoteConfig', 'remoteConfigVersion', 'hasCustomKeyUi', 'customKeyUiUpdatedAt', 'keyPrefix', 'customKeyUiSourceLocal', 'customKeyUiNameLocal', 'webhook', 'keyUiEnabled', 'keyUiTitle', 'keyUiDescription', 'keyUiPlaceholder', 'keyUiGetButtonText', 'keyUiRedeemButtonText', 'hasKeyUiIcon', 'keyUiIconUpdatedAt', 'keyUiIconLocal'])
  const result: ProjectPatch = {}
  const validateLink = (value: string, name: string) => {
    let parsed: URL
    try { parsed = new URL(value) } catch { return fail(`Invalid ${name}`) }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) fail(`${name} must use HTTPS without credentials`)
  }
  if ('name' in p) result.name = text(p.name, 50)
  if ('webhookUrl' in p) {
    result.webhookUrl = text(p.webhookUrl, 250, true)
    if (result.webhookUrl) validateLink(result.webhookUrl, 'webhook URL')
  }
  if ('hwidCooldown' in p) result.hwidCooldown = number(p.hwidCooldown, 0, 87600)
  if ('rewardHours' in p) result.rewardHours = number(p.rewardHours, 0.01, 87600)
  if ('keySystemEnabled' in p) { if (typeof p.keySystemEnabled !== 'boolean') fail('Invalid key system toggle'); result.keySystemEnabled = p.keySystemEnabled === true }
  if ('maxSessions' in p) { const v = number(p.maxSessions, 1, 10); if (!Number.isInteger(v)) fail('Invalid session limit'); result.maxSessions = v }
  if ('entitlements' in p) result.entitlements = entitlementsValue(p.entitlements)
  if ('remoteConfig' in p) result.remoteConfig = remoteConfigValue(p.remoteConfig)
  if ('remoteConfigVersion' in p) { const v = number(p.remoteConfigVersion, 1, Number.MAX_SAFE_INTEGER, true); if (!Number.isInteger(v) || v < 1) fail('Invalid remote config version'); result.remoteConfigVersion = v }
  if ('hasCustomKeyUi' in p) { if (typeof p.hasCustomKeyUi !== 'boolean') fail('Invalid custom key UI flag'); result.hasCustomKeyUi = p.hasCustomKeyUi === true }
  if ('customKeyUiUpdatedAt' in p) result.customKeyUiUpdatedAt = p.customKeyUiUpdatedAt === null ? null : number(p.customKeyUiUpdatedAt, 0, Number.MAX_SAFE_INTEGER, true)
  if ('keyPrefix' in p) { const v = typeof p.keyPrefix === 'string' ? p.keyPrefix.trim() : ''; if (!/^[A-Za-z0-9_-]{2,20}$/.test(v)) fail('Invalid key prefix'); result.keyPrefix = v }
  if ('customKeyUiSourceLocal' in p) result.customKeyUiSourceLocal = text(p.customKeyUiSourceLocal, 2621440, true)
  if ('customKeyUiNameLocal' in p) result.customKeyUiNameLocal = text(p.customKeyUiNameLocal, 255, true)
  if ('keyUiEnabled' in p) { if (typeof p.keyUiEnabled !== 'boolean') fail('Invalid key UI toggle'); result.keyUiEnabled = p.keyUiEnabled === true }
  if ('keyUiTitle' in p) result.keyUiTitle = text(p.keyUiTitle, 80, true)
  if ('keyUiDescription' in p) result.keyUiDescription = text(p.keyUiDescription, 300, true)
  if ('keyUiPlaceholder' in p) result.keyUiPlaceholder = text(p.keyUiPlaceholder, 80, true)
  if ('keyUiGetButtonText' in p) result.keyUiGetButtonText = text(p.keyUiGetButtonText, 40, true)
  if ('keyUiRedeemButtonText' in p) result.keyUiRedeemButtonText = text(p.keyUiRedeemButtonText, 40, true)
  if ('hasKeyUiIcon' in p) { if (typeof p.hasKeyUiIcon !== 'boolean') fail('Invalid key UI icon flag'); result.hasKeyUiIcon = p.hasKeyUiIcon === true }
  if ('keyUiIconUpdatedAt' in p) result.keyUiIconUpdatedAt = p.keyUiIconUpdatedAt === null ? null : number(p.keyUiIconUpdatedAt, 0, Number.MAX_SAFE_INTEGER, true)
  if ('keyUiIconLocal' in p) {
    const v = text(p.keyUiIconLocal, 1400000, true)
    if (v !== '' && !/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(v)) fail('Invalid project logo')
    result.keyUiIconLocal = v
  }
  if ('lootlabsToken' in p && typeof p.lootlabsToken === 'string') result.lootlabsToken = text(p.lootlabsToken, 512, true)
  if ('linkvertiseToken' in p && typeof p.linkvertiseToken === 'string') result.linkvertiseToken = text(p.linkvertiseToken, 512, true)
  if ('lootlabsTier' in p) result.lootlabsTier = number(p.lootlabsTier, 1, 4)
  if ('lootlabsTasks' in p) result.lootlabsTasks = number(p.lootlabsTasks, 1, 5)
  if ('webhook' in p && p.webhook && typeof p.webhook === 'object') {
    const w = object(p.webhook, ['url', 'events', 'secret', 'enabled', 'template'])
    const url = text(w.url ?? '', 2048, true)
    if (url) validateLink(url, 'webhook URL')
    result.webhook = { url, events: text(w.events ?? 'key.verified', 500, true), secret: text(w.secret ?? '', 256, true), enabled: Boolean(w.enabled ?? true), template: 'template' in w ? choice(w.template, ['generic', 'discord', 'slack'] as const) : 'generic' }
  }
  if ('placeIds' in p) {
    result.placeIds = text(p.placeIds, 500, true).trim()
    if (result.placeIds && parsePlaceIds(result.placeIds).length === 0) fail('Invalid place IDs')
    if (parsePlaceIds(result.placeIds).length > 20) fail('Use no more than 20 place IDs')
  }
  if ('checkpoints' in p) {
    if (!Array.isArray(p.checkpoints) || p.checkpoints.length > 4) return fail('Use no more than 4 checkpoints')
    const providers = ['Linkvertise', 'LootLabs', 'Custom'] as const
    result.checkpoints = p.checkpoints.map(item => {
      const c = object(item, ['provider', 'label', 'providers', 'adLinks', 'targetLink', 'puid', 'bypassToken', 'required', 'url'])
      const legacyProvider = 'provider' in c ? choice(c.provider, providers) : null
      const selected = Array.isArray(c.providers) && c.providers.length
        ? [...new Set(c.providers.map((value: unknown) => choice(value, providers)))]
        : legacyProvider ? [legacyProvider] : ['Custom' as const]
      const rawLinks = c.adLinks && typeof c.adLinks === 'object' && !Array.isArray(c.adLinks) ? c.adLinks as Record<string, unknown> : {}
      const links: Partial<Record<CheckpointProvider, string>> = {}
      for (const provider of selected) {
        const raw = rawLinks[provider] ?? (provider === legacyProvider ? c.url : undefined)
        if (raw === undefined || raw === '') continue
        const link = text(raw, 2048, true)
        validateLink(link, 'checkpoint ad link')
        links[provider] = link
      }
      const targetLink = c.targetLink === undefined || c.targetLink === '' ? undefined : text(c.targetLink, 2048, true)
      if (targetLink) validateLink(targetLink, 'checkpoint reward target link')
      const puid = c.puid === undefined ? undefined : text(c.puid, 256, true)
      const bypassToken = c.bypassToken === undefined ? undefined : text(c.bypassToken, 512, true)
      return { label: text(c.label), providers: selected, adLinks: links, ...(targetLink ? { targetLink } : {}), ...(puid ? { puid } : {}), ...(bypassToken ? { bypassToken } : {}), ...(c.required === undefined ? {} : { required: Boolean(c.required) }) }
    })
    const normalize = (value: string) => value.trim().toLowerCase().replace(/\/+$/, '')
    const urls = result.checkpoints.flatMap(checkpoint => Object.values(checkpoint.adLinks).filter(Boolean).map(link => normalize(link!)))
    if (new Set(urls).size !== urls.length) fail('Each checkpoint must use a distinct ad link')
  }
  return result
}
function seed(): Data {
  const ownerId = id()
  const users: User[] = [
    { id: ownerId, email: '', discordId: OWNER_DISCORD_ID, name: 'Owner', role: 'owner', plan: 'Advance', apiKey: secret('lc_key'), avatar: '', passwordHash: '', obfuscationsUsed: 0, planExpiresAt: null },
  ]
  const projects: Project[] = [{ id: id(), ownerId, name: 'My First Project', webhookUrl: '', hwidCooldown: 24, checkpoints: [], rewardHours: 24, placeIds: '', lootlabsTier: 1, lootlabsTasks: 3, keySystemEnabled: true, maxSessions: 1, entitlements: [], remoteConfig: {}, remoteConfigVersion: 1, hasCustomKeyUi: false, customKeyUiUpdatedAt: null, keyPrefix: 'lc', keyUiEnabled: true, keyUiTitle: '', keyUiDescription: '', keyUiPlaceholder: '', keyUiGetButtonText: '', keyUiRedeemButtonText: '', keyUiIconUpdatedAt: null }]
  const now = Date.now()
  const scripts: Script[] = projects.map(project => {
    const source = `print("Welcome to ${project.name}")`
    return { id: id(), projectId: project.id, name: 'Main.lua', source, enabled: true, rolloutPercent: 100, activeVersionId: '', versions: [{ id: id(), source, createdAt: now }] }
  })
  return { users, currentUserId: null, sessionMode: null, projects, scripts, keys: [], activities: [], updates: [], purchaseRequests: [], bugReports: [], stores: [], storeProducts: [], storeStock: [], storeOrders: [], moderationLog: [], projectMembers: [], theme: themeFromCookie() }
}
function readKey(value: unknown, projectId: string, now: number): Key {
  const k = object(value, ['id', 'projectId', 'value', 'status', 'tier', 'createdAt', 'expiresAt', 'note', 'hwid', 'lastResetAt', 'executions', 'isTest'])
  if ('id' in k) text(k.id)
  if ('projectId' in k && k.projectId !== projectId) fail('Key belongs to another project')
  return { id: id(), projectId, value: text(k.value, 256), status: choice('status' in k ? k.status : 'active', ['active', 'paused', 'banned'] as const), tier: choice('tier' in k ? k.tier : 'free', ['free', 'premium'] as const), createdAt: 'createdAt' in k ? timestamp(k.createdAt) : now, expiresAt: 'expiresAt' in k ? nullableTime(k.expiresAt) : null, note: 'note' in k ? text(k.note, 1000, true) : '', hwid: k.hwid === undefined || k.hwid === null ? null : text(k.hwid, 256), lastResetAt: 'lastResetAt' in k ? nullableTime(k.lastResetAt) : null, executions: 'executions' in k ? number(k.executions, 0, Number.MAX_SAFE_INTEGER, true) : 0, isTest: 'isTest' in k ? k.isTest === true : false }
}
type PendingUsageRecord = { authKey: string; userId: string; idem: string; projectId?: string; sourceBytes?: number }
let pendingUsage: PendingUsageRecord[] = []
function emptyWorkspace(): Data {
  return { users: [], currentUserId: null, sessionMode: null, projects: [], scripts: [], keys: [], activities: [], updates: [], purchaseRequests: [], bugReports: [], stores: [], storeProducts: [], storeStock: [], storeOrders: [], moderationLog: [], projectMembers: [], theme: themeFromCookie() }
}
const initial = PRODUCTION_BUILD ? emptyWorkspace() : seed()
export const useStore = create<Store>()((set, get) => {
  const user = () => get().users.find(u => u.id === get().currentUserId) ?? fail('Log in to your workspace first')
  const owner = () => { if (!isOwnerUser(user())) fail('Owner access required') }
  const roleOf = (projectId: string): ProjectRole | null => projectRoleOf(get().projectMembers, get().projects, user(), projectId)
  const project = (projectId: string): Project => { const found = get().projects.find(p => p.id === projectId); if (!found) fail('Project not found in your workspace'); if (!roleOf(projectId)) fail('Project not found in your workspace'); return found as Project }
  const requireRole = (projectId: string, allowed: ProjectRole[]) => { project(projectId); const role = roleOf(projectId); if (!role || !allowed.includes(role)) fail('Insufficient permission for this project'); return role }
  const script = (scriptId: string) => { const s = get().scripts.find(s => s.id === scriptId) ?? fail('Script not found'); project(s.projectId); return s }
  const key = (keyId: string) => { const k = get().keys.find(k => k.id === keyId) ?? fail('Key not found'); project(k.projectId); return k }
  const change = (patch: Partial<Data>, message: string) => set(s => ({ ...patch, activities: [{ id: id(), at: Date.now(), message }, ...s.activities].slice(0, 200) }))
  const syncToServer = (task: (key: string) => Promise<unknown>) => {
    const state = get()
    const ownerKey = state.users.find(item => item.id === state.currentUserId)?.apiKey
    if (state.sessionMode !== 'api' || !ownerKey || !isApiConfigured()) return
    void task(ownerKey).catch(() => { try { change({}, 'Saved on this device — server sync failed and will retry on next sign-in') } catch {} })
  }
  const projectSyncPayload = (item: Project): Record<string, unknown> => ({ id: item.id, name: item.name, webhookUrl: item.webhookUrl, hwidCooldown: item.hwidCooldown, checkpoints: item.checkpoints, rewardHours: item.rewardHours, placeIds: item.placeIds, lootlabsTier: item.lootlabsTier, lootlabsTasks: item.lootlabsTasks, keySystemEnabled: item.keySystemEnabled, maxSessions: item.maxSessions, entitlements: item.entitlements, remoteConfig: item.remoteConfig, remoteConfigVersion: item.remoteConfigVersion, keyPrefix: item.keyPrefix })
  const scriptSyncPayload = (item: Script): Record<string, unknown> => ({ id: item.id, projectId: item.projectId, name: item.name, source: item.source, enabled: item.enabled, rolloutPercent: item.rolloutPercent, activeVersionId: item.activeVersionId, versions: item.versions })
  const keySyncPayload = (item: Key): Record<string, unknown> => ({ id: item.id, value: item.value, status: item.status, tier: item.tier, expiresAt: item.expiresAt, note: item.note, hwid: item.hwid, lastResetAt: item.lastResetAt, executions: item.executions, isTest: item.isTest })
  const syncProject = (item: Project) => syncToServer(key => api.workspaceProject(key, projectSyncPayload(item)))
  const syncScript = (item: Script) => syncToServer(key => api.workspaceScript(key, scriptSyncPayload(item)))
  const syncKeys = (projectId: string, items: Key[]) => { if (items.length) syncToServer(key => api.workspaceKeys(key, projectId, items.map(keySyncPayload))) }
  const syncDelete = (kind: 'project' | 'script' | 'key', entityId: string) => syncToServer(key => api.workspaceDelete(key, kind, entityId))
  const scriptQuota = (projectId: string) => { const proj = project(projectId); const ownerUser = get().users.find(item => item.id === proj.ownerId) ?? fail('Project owner not found'); if (get().scripts.filter(s => s.projectId === projectId).length >= PLANS[effectivePlan(ownerUser)].scripts) fail('Script quota reached for this project') }
  return {
    ...initial,
    trash: null,
    undoDelete() {
      const trash = get().trash
      if (!trash) return false
      set({ projects: [...get().projects, ...trash.projects], scripts: [...get().scripts, ...trash.scripts], keys: [...get().keys, ...trash.keys], projectMembers: [...get().projectMembers, ...(trash.projectMembers ?? []).filter(member => !get().projectMembers.some(item => item.projectId === member.projectId && item.userId === member.userId))], trash: null })
      for (const item of trash.projects) syncProject(item)
      for (const item of trash.scripts) syncScript(item)
      if (trash.keys.length) syncToServer(key => api.workspaceKeys(key, trash.keys[0].projectId, trash.keys.map(keySyncPayload)))
      return true
    },
    enterWorkspace() {
      const ownerUser = get().users.find(u => u.role === 'owner') ?? get().users[0]
      if (!ownerUser) fail('Workspace unavailable')
      set({ currentUserId: ownerUser.id, sessionMode: 'local', trash: null })
    },
    loginApiKey(value) {
      if (typeof value !== 'string' || value.length > 256) return false
      const u = get().users.find(u => u.apiKey === value)
      if (!u) return false
      set({ currentUserId: u.id, sessionMode: 'api', trash: null }); return true
    },
    loginRemoteUser(value, remote, workspace?, syncLocal = true) {
      if (typeof value !== 'string' || !value || value.length > 256) fail('Invalid API key')
      const mapRemoteUser = (item: { id: string; name: string; email?: string | null; discord_id?: string | null; avatar?: string | null; role: string; plan: string; plan_expires_at?: number | null }, key: string): User => ({
        id: text(item.id, 120),
        name: text(item.name, 120),
        email: typeof item.email === 'string' ? item.email.toLowerCase().slice(0, 200) : '',
        discordId: typeof item.discord_id === 'string' ? item.discord_id.slice(0, 120) : '',
        role: item.role === 'owner' ? 'owner' : 'member',
        plan: (['Free', 'Starter', 'Intermediate', 'Advance'] as Plan[]).includes(item.plan as Plan) ? item.plan as Plan : 'Free',
        apiKey: key,
        avatar: typeof item.avatar === 'string' && /^https:\/\/(cdn\.discordapp\.com|media\.discordapp\.net)\//.test(item.avatar) ? item.avatar : '',
        passwordHash: '',
        obfuscationsUsed: 0,
        planExpiresAt: typeof item.plan_expires_at === 'number' && Number.isFinite(item.plan_expires_at) ? item.plan_expires_at : null,
        status: (item as { status?: string }).status === 'suspended' ? 'suspended' : 'active',
      })
      const upsertById = <T extends { id: string }>(list: T[], item: T): T[] => list.some(entry => entry.id === item.id) ? list.map(entry => entry.id === item.id ? item : entry) : [...list, item]
      let users = upsertById(get().users, mapRemoteUser(remote, value))
      const mapped = users.find(item => item.id === text(remote.id, 120))!
      if (!workspace) { set({ users, currentUserId: mapped.id, sessionMode: 'api', trash: null }); return }
      for (const item of workspace.users ?? []) {
        try { users = upsertById(users, mapRemoteUser(item, typeof item.api_key === 'string' && item.api_key ? item.api_key : value)) } catch {}
      }
      if (mapped.role === 'owner') users = users.map(item => item.id === mapped.id || item.role !== 'owner' ? item : { ...item, role: 'member' as const })
      let projects = [...get().projects]
      for (const item of workspace.projects ?? []) {
        try {
          if (!users.some(entry => entry.id === item.owner_id)) continue
          let checkpoints: unknown = []
          if (typeof item.checkpoints === 'string') { try { const parsed: unknown = JSON.parse(item.checkpoints); if (Array.isArray(parsed)) checkpoints = parsed } catch {} }
          else if (Array.isArray(item.checkpoints)) checkpoints = item.checkpoints
          const fields = projectPatch({ name: item.name, webhookUrl: item.webhook_url ?? '', hwidCooldown: item.hwid_cooldown ?? 24, checkpoints, rewardHours: item.reward_hours ?? 24, placeIds: item.place_ids ?? '', lootlabsTier: item.lootlabs_tier ?? 1, lootlabsTasks: item.lootlabs_tasks ?? 3, keySystemEnabled: item.key_system_enabled === undefined ? true : item.key_system_enabled === 1 || item.key_system_enabled === true, maxSessions: Number.isInteger(item.max_sessions) ? Math.min(10, Math.max(1, item.max_sessions as number)) : 1, entitlements: entitlementsValue(safeJsonParse(item.entitlements, [])), remoteConfig: remoteConfigValue(safeJsonParse(item.remote_config, {})), remoteConfigVersion: Number.isInteger(item.remote_config_version) ? Math.max(1, item.remote_config_version as number) : 1, hasCustomKeyUi: item.has_custom_key_ui === 1 || item.has_custom_key_ui === true, customKeyUiUpdatedAt: typeof item.custom_key_ui_updated_at === 'number' && Number.isFinite(item.custom_key_ui_updated_at) ? item.custom_key_ui_updated_at : null, keyPrefix: typeof item.key_prefix === 'string' && /^[A-Za-z0-9_-]{2,20}$/.test(item.key_prefix.trim()) ? item.key_prefix.trim() : 'lc', keyUiEnabled: item.key_ui_enabled === undefined ? true : item.key_ui_enabled === 1 || item.key_ui_enabled === true, keyUiTitle: typeof item.key_ui_title === 'string' ? item.key_ui_title : '', keyUiDescription: typeof item.key_ui_desc === 'string' ? item.key_ui_desc : '', keyUiPlaceholder: typeof item.key_ui_placeholder === 'string' ? item.key_ui_placeholder : '', keyUiGetButtonText: typeof item.key_ui_get_button === 'string' ? item.key_ui_get_button : '', keyUiRedeemButtonText: typeof item.key_ui_redeem_button === 'string' ? item.key_ui_redeem_button : '', hasKeyUiIcon: typeof item.key_ui_icon === 'string' && item.key_ui_icon.startsWith('data:image/'), keyUiIconUpdatedAt: typeof item.key_ui_icon_updated_at === 'number' && Number.isFinite(item.key_ui_icon_updated_at) ? item.key_ui_icon_updated_at : null }) as Required<ProjectPatch>
          const existingProject = projects.find(entry => entry.id === item.id)
          projects = upsertById(projects, { id: text(item.id, 120), ownerId: item.owner_id, ...fields, ...(existingProject?.customKeyUiSourceLocal ? { customKeyUiSourceLocal: existingProject.customKeyUiSourceLocal, customKeyUiNameLocal: existingProject.customKeyUiNameLocal ?? '' } : {}), ...(existingProject?.keyUiIconLocal ? { keyUiIconLocal: existingProject.keyUiIconLocal } : {}) })
        } catch {}
      }
      let scripts = [...get().scripts]
      for (const item of workspace.scripts ?? []) {
        try {
          if (!projects.some(entry => entry.id === item.project_id)) continue
          const createdAt = typeof item.created_at === 'number' && Number.isFinite(item.created_at) ? item.created_at : Date.now()
          let versions: Script['versions'] = []
          try {
            const parsed: unknown = typeof item.versions === 'string' ? JSON.parse(item.versions) : item.versions
            if (Array.isArray(parsed)) versions = parsed.map((entry, index) => { const v = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {}; return { id: typeof v.id === 'string' && v.id ? v.id.slice(0, 120) : `${item.id}-v${index + 1}`, source: typeof v.source === 'string' ? v.source.slice(0, 1048576) : '', createdAt: typeof v.createdAt === 'number' && Number.isFinite(v.createdAt) ? v.createdAt : createdAt } })
          } catch {}
          if (!versions.length) versions = [{ id: `${item.id}-v1`, source: typeof item.source === 'string' ? item.source : '', createdAt }]
          scripts = upsertById(scripts, { id: text(item.id, 120), projectId: item.project_id, name: text(item.name, 120), source: text(item.source ?? '', 1048576, true), enabled: item.enabled === true || item.enabled === 1, rolloutPercent: Number.isInteger(item.rollout_percent) ? Math.min(100, Math.max(0, item.rollout_percent as number)) : 100, activeVersionId: typeof item.active_version_id === 'string' ? item.active_version_id.slice(0, 120) : '', versions: versions.slice(0, 100) })
        } catch {}
      }
      let keys = [...get().keys]
      for (const item of workspace.keys ?? []) {
        try {
          if (!projects.some(entry => entry.id === item.project_id)) continue
          const keyValue = text(item.value, 256)
          const key: Key = {
            id: text(item.id, 120),
            projectId: item.project_id,
            value: keyValue,
            status: item.status === 'paused' ? 'paused' : item.status === 'active' ? 'active' : 'banned',
            tier: item.plan && item.plan !== 'Free' ? 'premium' : 'free',
            createdAt: typeof item.created_at === 'number' && Number.isFinite(item.created_at) ? item.created_at : Date.now(),
            expiresAt: typeof item.expires_at === 'number' && Number.isFinite(item.expires_at) ? item.expires_at : null,
            note: typeof item.note === 'string' ? item.note.slice(0, 1000) : '',
            hwid: typeof item.hwid === 'string' && item.hwid ? item.hwid.slice(0, 256) : null,
            lastResetAt: typeof item.last_reset_at === 'number' && Number.isFinite(item.last_reset_at) ? item.last_reset_at : null,
            executions: typeof item.executions === 'number' && Number.isFinite(item.executions) ? item.executions : 0,
            isTest: item.is_test === 1 || item.is_test === true,
          }
          keys = upsertById(keys.filter(entry => entry.value !== keyValue), key)
        } catch {}
      }
      let projectMembers = [...get().projectMembers]
      for (const item of workspace.projectMembers ?? []) {
        try {
          if (!projects.some(entry => entry.id === item.project_id) || !users.some(entry => entry.id === item.user_id)) continue
          if (item.role !== 'admin' && item.role !== 'developer') continue
          const member: ProjectMember = { projectId: item.project_id, userId: item.user_id, role: item.role, invitedBy: typeof item.invited_by === 'string' && item.invited_by ? item.invited_by.slice(0, 120) : item.user_id, createdAt: typeof item.created_at === 'number' && Number.isFinite(item.created_at) ? item.created_at : Date.now() }
          projectMembers = projectMembers.some(entry => entry.projectId === member.projectId && entry.userId === member.userId) ? projectMembers.map(entry => entry.projectId === member.projectId && entry.userId === member.userId ? member : entry) : [...projectMembers, member]
        } catch {}
      }
      set({ users, projects, scripts, keys, projectMembers, currentUserId: mapped.id, sessionMode: 'api', trash: null })
      if (!syncLocal) return
      const serverProjectIds = new Set((workspace.projects ?? []).map(item => item.id))
      const serverScriptIds = new Set((workspace.scripts ?? []).map(item => item.id))
      const serverKeyIds = new Set((workspace.keys ?? []).map(item => item.id))
      for (const item of projects.filter(entry => entry.ownerId === mapped.id && !serverProjectIds.has(entry.id))) syncProject(item)
      for (const item of scripts.filter(entry => projects.some(projectItem => projectItem.id === entry.projectId && projectItem.ownerId === mapped.id) && !serverScriptIds.has(entry.id))) syncScript(item)
      const localKeysByProject = new Map<string, Key[]>()
      for (const item of keys.filter(entry => projects.some(projectItem => projectItem.id === entry.projectId && projectItem.ownerId === mapped.id) && !serverKeyIds.has(entry.id))) {
        const group = localKeysByProject.get(item.projectId) ?? []
        group.push(item)
        localKeysByProject.set(item.projectId, group)
      }
      for (const [projectId, items] of localKeysByProject) syncKeys(projectId, items)
    },
    async refreshWorkspace() {
      if (!isApiConfigured()) return
      const me = await api.me()
      const key = (me.user as { api_key?: string }).api_key ?? ''
      if (!key) return
      const workspace = await api.workspace(key)
      get().loginRemoteUser(key, workspace.user, workspace, false)
      await get().refreshUsage().catch(() => {})
    },
    async refreshUsage() {
      const u = get().users.find(item => item.id === get().currentUserId)
      if (!u?.apiKey || !isApiConfigured() || get().sessionMode !== 'api') return
      const queued = pendingUsage
      pendingUsage = []
      for (const item of queued) {
        try {
          const result = await api.recordObfuscation(item.authKey, { idem: item.idem, projectId: item.projectId, sourceBytes: item.sourceBytes })
          if (!result.unlimited) set(state => ({ users: state.users.map(entry => entry.id === item.userId ? { ...entry, obfuscationsUsed: result.used } : entry) }))
        } catch (cause) {
          if (cause instanceof ApiError && cause.kind === 'network') { pendingUsage.push(item); break }
        }
      }
      const usage = await api.usage(u.apiKey)
      if (usage.unlimited) return
      set(state => ({ users: state.users.map(entry => entry.id === u.id ? { ...entry, obfuscationsUsed: usage.used } : entry) }))
    },
    logout() { set({ currentUserId: null, sessionMode: null, trash: null }) },
    setTheme(theme) { set({ theme: choice(theme, THEME_IDS) }) },
    createProject(name) {
      const u = user()
      name = text(name, 50).trim()
      if (get().projects.filter(p => p.ownerId === u.id).length >= PLANS[effectivePlan(u)].projects) fail('Project quota reached for your plan')
      const p: Project = { id: id(), ownerId: u.id, name, webhookUrl: '', hwidCooldown: 24, checkpoints: [], rewardHours: 24, placeIds: '', lootlabsTier: 1, lootlabsTasks: 3, keySystemEnabled: true, maxSessions: 1, entitlements: [], remoteConfig: {}, remoteConfigVersion: 1, hasCustomKeyUi: false, customKeyUiUpdatedAt: null, keyPrefix: 'lc', keyUiEnabled: true, keyUiTitle: '', keyUiDescription: '', keyUiPlaceholder: '', keyUiGetButtonText: '', keyUiRedeemButtonText: '', keyUiIconUpdatedAt: null }
      change({ projects: [...get().projects, p] }, 'Project created'); syncProject(p); return p.id
    },
    updateProject(projectId, patch) {
      requireRole(projectId, ['owner', 'admin'])
      const validated = projectPatch(patch)
      change({ projects: get().projects.map(p => p.id === projectId ? { ...p, ...validated } : p) }, 'Project updated')
      const updatedProject = get().projects.find(p => p.id === projectId)
      if (updatedProject) syncProject(updatedProject)
    },
    deleteProject(projectId) {
      requireRole(projectId, ['owner'])
      const removed = { projects: get().projects.filter(p => p.id === projectId), scripts: get().scripts.filter(s => s.projectId === projectId), keys: get().keys.filter(k => k.projectId === projectId), projectMembers: get().projectMembers.filter(m => m.projectId === projectId) }
      set({ trash: removed })
      change({ projects: get().projects.filter(p => p.id !== projectId), scripts: get().scripts.filter(s => s.projectId !== projectId), keys: get().keys.filter(k => k.projectId !== projectId), projectMembers: get().projectMembers.filter(m => m.projectId !== projectId) }, 'Project deleted')
      syncDelete('project', projectId)
    },
    addScript(projectId, name, source) {
      project(projectId); scriptQuota(projectId); name = text(name, 80); source = text(source, 1048576, true)
      const s: Script = { id: id(), projectId, name, source, enabled: true, rolloutPercent: 100, activeVersionId: '', versions: [{ id: id(), source, createdAt: Date.now() }] }
      change({ scripts: [...get().scripts, s] }, 'Script created'); syncScript(s); return s.id
    },
    updateScript(scriptId, patch) {
      const s = script(scriptId)
      const p = object(patch, ['name', 'source', 'enabled', 'channel', 'rolloutPercent', 'activeVersionId'])
      const next = { ...s }
      if ('name' in p) next.name = text(p.name, 80)
      if ('enabled' in p) { if (typeof p.enabled !== 'boolean') fail('Invalid enabled flag'); next.enabled = p.enabled as boolean }
      if ('channel' in p) next.channel = choice(p.channel, ['stable', 'beta'] as const)
      if ('rolloutPercent' in p) { const v = number(p.rolloutPercent, 0, 100); if (!Number.isInteger(v)) fail('Invalid rollout percent'); next.rolloutPercent = v }
      if ('activeVersionId' in p) next.activeVersionId = text(p.activeVersionId, 120, true)
      if ('source' in p) {
        next.source = text(p.source, 1048576, true)
        if (next.source !== s.source) next.versions = [...s.versions, { id: id(), source: next.source, createdAt: Date.now(), channel: next.channel ?? 'stable' }].slice(-100)
      }
      change({ scripts: get().scripts.map(item => item.id === scriptId ? next : item) }, 'Script updated')
      syncScript(next)
    },
    rollbackScript(scriptId, versionId) {
      const s = script(scriptId)
      const version = s.versions.find(v => v.id === versionId) ?? fail('Version not found')
      get().updateScript(scriptId, { source: version.source })
    },
    deleteScript(scriptId) {
      script(scriptId)
      set({ trash: { projects: [], scripts: get().scripts.filter(s => s.id === scriptId), keys: [] } })
      change({ scripts: get().scripts.filter(s => s.id !== scriptId) }, 'Script deleted')
      syncDelete('script', scriptId)
    },
    generateKeys(projectId, amount, hours, note, tier = 'free', hwid = null, isTest = false) {
      const proj = project(projectId); number(amount, 1, 1000, true); note = text(note, 200, true)
      if (tier === 'premium' && effectivePlan(user()) === 'Free') fail('Premium keys require the Starter plan or higher')
      if (hours !== null) number(hours, 0.01, 87600)
      if (get().keys.filter(k => k.projectId === projectId).length + amount > 10000) fail('Project key limit reached')
      const boundHwid = typeof hwid === 'string' ? hwid.trim().slice(0, 60).replace(/[\r\n|:=&]/g, '') : ''
      const now = Date.now()
      const keyPrefix = /^[A-Za-z0-9_-]{2,20}$/.test(proj.keyPrefix ?? '') ? proj.keyPrefix : 'lc'
      const secretPrefix = keyPrefix === 'lc' ? 'lc_key' : keyPrefix
      const keys: Key[] = Array.from({ length: amount }, () => ({ id: id(), projectId, value: secret(secretPrefix), status: 'active', tier, createdAt: now, expiresAt: hours === null ? null : now + Math.round(hours * 3600000), note, hwid: boundHwid && boundHwid !== 'unknown' ? boundHwid : null, lastResetAt: null, executions: 0, isTest }))
      change({ keys: [...get().keys, ...keys] }, 'Keys generated')
      syncKeys(projectId, keys)
      return keys.map(item => item.value)
    },
    importGeneratedKeys(projectId, values, hours, isTest) {
      project(projectId)
      if (!values.length || values.length > 10) fail('Invalid generated keys')
      if (hours !== null) number(hours, 0.01, 87600)
      const now = Date.now()
      const existing = new Set(get().keys.map(item => item.value))
      const created: Key[] = []
      for (const raw of values) {
        const value = text(raw, 256)
        if (existing.has(value)) fail('Duplicate key value')
        existing.add(value)
        created.push({ id: id(), projectId, value, status: 'active', tier: 'free', createdAt: now, expiresAt: hours === null ? null : now + Math.round(hours * 3600000), note: 'test', hwid: null, lastResetAt: null, executions: 0, isTest })
      }
      change({ keys: [...get().keys, ...created] }, 'Test keys added')
      syncKeys(projectId, created)
    },
    updateKey(keyId, patch) {
      const existing = key(keyId)
      requireRole(existing.projectId, ['owner', 'admin'])
      const p = object(patch, ['status', 'expiresAt'])
      const next: Partial<Pick<Key, 'status' | 'expiresAt'>> = {}
      if ('status' in p) next.status = choice(p.status, ['active', 'paused', 'banned'] as const)
      if ('expiresAt' in p) next.expiresAt = nullableTime(p.expiresAt)
      change({ keys: get().keys.map(k => k.id === keyId ? { ...k, ...next } : k) }, 'Key updated')
      const updatedKey = get().keys.find(k => k.id === keyId)
      if (updatedKey) syncKeys(updatedKey.projectId, [updatedKey])
    },
    resetHwid(keyId) {
      const k = key(keyId); requireRole(k.projectId, ['owner', 'admin']); const p = project(k.projectId); const now = Date.now()
      if (k.lastResetAt !== null && now - k.lastResetAt < p.hwidCooldown * 3600000) fail('HWID reset cooldown is active')
      change({ keys: get().keys.map(item => item.id === keyId ? { ...item, hwid: null, lastResetAt: now } : item) }, 'HWID reset')
      const resetKey = get().keys.find(item => item.id === keyId)
      if (resetKey) syncKeys(resetKey.projectId, [resetKey])
    },
    deleteKey(keyId) {
      key(keyId)
      set({ trash: { projects: [], scripts: [], keys: get().keys.filter(k => k.id === keyId) } })
      change({ keys: get().keys.filter(k => k.id !== keyId) }, 'Key deleted')
      syncDelete('key', keyId)
    },
    importKeys(projectId, json) {
      requireRole(projectId, ['owner', 'admin']); text(json, 2000000)
      let values: unknown
      try { values = JSON.parse(json) } catch { return fail('Invalid key JSON') }
      if (!Array.isArray(values) || values.length < 1 || values.length > 1000) return fail('Import must contain 1–1000 keys')
      if (get().keys.filter(k => k.projectId === projectId).length + values.length > 10000) fail('Project key limit reached')
      const keys = values.map(value => readKey(value, projectId, Date.now()))
      const existing = new Set(get().keys.map(k => k.value))
      for (const k of keys) { if (existing.has(k.value)) fail('Duplicate key value'); existing.add(k.value) }
      change({ keys: [...get().keys, ...keys] }, 'Keys imported')
      syncKeys(projectId, keys)
    },
    assignPlan(userId, plan, months) {
      owner(); plan = planValue(plan)
      const target = get().users.find(u => u.id === userId) ?? fail('User not found')
      let planExpiresAt: number | null = null
      if (months !== undefined) {
        const validMonths = number(months, 1, 120, true)
        const now = Date.now()
        const base = target.planExpiresAt !== null && target.planExpiresAt > now && target.plan === plan ? target.planExpiresAt : now
        const expiryDate = new Date(base)
        expiryDate.setMonth(expiryDate.getMonth() + validMonths)
        planExpiresAt = expiryDate.getTime()
      }
      change({ users: get().users.map(u => u.id === userId ? { ...u, plan, planExpiresAt: isOwnerUser(u) ? null : planExpiresAt } : u) }, 'Plan updated')
    },
    addMember(name, plan) {
      owner(); name = text(name); plan = planValue(plan)
      if (get().users.length >= 100) fail('Member limit reached')
      change({ users: [...get().users, { id: id(), email: '', name, discordId: '', role: 'member', plan, apiKey: secret('lc_member'), avatar: '', passwordHash: '', obfuscationsUsed: 0, planExpiresAt: null }] }, 'Member added')
    },
    revokeMember(userId) {
      owner()
      const u = get().users.find(u => u.id === userId) ?? fail('User not found')
      if (u.role !== 'member') fail('Cannot revoke the owner')
      const ids = new Set(get().projects.filter(p => p.ownerId === userId).map(p => p.id))
      change({ users: get().users.filter(u => u.id !== userId), projects: get().projects.filter(p => !ids.has(p.id)), scripts: get().scripts.filter(s => !ids.has(s.projectId)), keys: get().keys.filter(k => !ids.has(k.projectId)) }, 'Member revoked')
    },
    rotateApiKey() {
      const u = user(); const apiKey = secret('lc_key')
      change({ users: get().users.map(item => item.id === u.id ? { ...item, apiKey } : item) }, 'Access key rotated'); return apiKey
    },
    setAvatar(value) {
      const u = user()
      const avatar = avatarValue(value)
      change({ users: get().users.map(item => item.id === u.id ? { ...item, avatar } : item) }, 'Profile picture updated')
    },
    updateProfile(name, email) {
      const u = user()
      name = text(name, 80)
      email = emailValue(email)
      if (email && get().users.some(item => item.email === email && item.id !== u.id)) fail('Email already in use')
      change({ users: get().users.map(item => item.id === u.id ? { ...item, name, email } : item) }, 'Profile updated')
    },
    async changePassword(current, next) {
      const u = user()
      current = passwordValue(current)
      next = passwordValue(next)
      if (!u.passwordHash) fail('This account has no password. Ask the workspace owner to set one.')
      const [salt, hash] = u.passwordHash.split(':')
      if (await hashLocalPassword(current, salt!) !== hash) fail('Current password is incorrect')
      const passwordHash = await makeLocalPasswordHash(next)
      change({ users: get().users.map(item => item.id === u.id ? { ...item, passwordHash } : item) }, 'Password changed')
    },
    async createUser(name, email, password, role, plan) {
      owner()
      name = text(name, 80)
      email = emailValue(email)
      password = passwordValue(password)
      role = choice(role, ['owner', 'member'] as const)
      plan = planValue(plan)
      if (get().users.length >= 100) fail('Member limit reached')
      if (email && get().users.some(item => item.email === email)) fail('Email already in use')
      const passwordHash = await makeLocalPasswordHash(password)
      change({ users: [...get().users, { id: id(), name, email, discordId: '', role, plan, apiKey: secret(role === 'owner' ? 'lc_key' : 'lc_member'), avatar: '', passwordHash, obfuscationsUsed: 0, planExpiresAt: null }] }, 'Account created')
    },
    updateUser(userId, patch) {
      owner()
      const target = get().users.find(item => item.id === userId) ?? fail('User not found')
      const next = { ...target }
      if (patch.name !== undefined) next.name = text(patch.name, 80)
      if (patch.email !== undefined) {
        next.email = emailValue(patch.email)
        if (next.email && get().users.some(item => item.email === next.email && item.id !== userId)) fail('Email already in use')
      }
      if (patch.role !== undefined) {
        next.role = choice(patch.role, ['owner', 'member'] as const)
        if (userId === user().id && next.role !== 'owner') fail('You cannot remove your own owner role')
      }
      if (patch.plan !== undefined) next.plan = planValue(patch.plan)
      if (patch.status !== undefined) next.status = choice(patch.status, ['active', 'suspended'] as const)
      if (patch.planExpiresAt !== undefined) next.planExpiresAt = patch.planExpiresAt === null ? null : timestamp(patch.planExpiresAt)
      if (patch.discordId !== undefined) next.discordId = text(patch.discordId, 120, true)
      change({ users: get().users.map(item => item.id === userId ? next : item) }, 'User updated')
    },
    async resetUserPassword(userId, password) {
      owner()
      password = passwordValue(password)
      if (!get().users.some(item => item.id === userId)) fail('User not found')
      const passwordHash = await makeLocalPasswordHash(password)
      change({ users: get().users.map(item => item.id === userId ? { ...item, passwordHash } : item) }, 'Password reset')
    },
    deleteUser(userId) {
      owner()
      if (userId === user().id) fail('You cannot delete your own account')
      const target = get().users.find(item => item.id === userId) ?? fail('User not found')
      if (target.role === 'owner') fail('Cannot delete the owner')
      const ids = new Set(get().projects.filter(p => p.ownerId === userId).map(p => p.id))
      change({ users: get().users.filter(item => item.id !== userId), projects: get().projects.filter(p => !ids.has(p.id)), scripts: get().scripts.filter(s => !ids.has(s.projectId)), keys: get().keys.filter(k => !ids.has(k.projectId)), projectMembers: get().projectMembers.filter(m => m.userId !== userId && !ids.has(m.projectId)) }, 'Account deleted')
    },
    recordObfuscation() {
      const u = user()
      if (!isOwnerUser(u) && u.obfuscationsUsed >= PLANS[effectivePlan(u)].obfuscations) fail('Obfuscation limit reached for your plan')
      change({ users: get().users.map(item => item.id === u.id ? { ...item, obfuscationsUsed: item.obfuscationsUsed + 1 } : item) }, 'Obfuscation run')
      if (!isApiConfigured() || get().sessionMode !== 'api' || isOwnerUser(u)) return
      const idem = crypto.randomUUID()
      void api.recordObfuscation(u.apiKey, { idem }).then(result => {
        if (result.unlimited) return
        set(state => ({ users: state.users.map(item => item.id === u.id ? { ...item, obfuscationsUsed: result.used } : item) }))
      }).catch(cause => { if (cause instanceof ApiError && cause.kind === 'network') pendingUsage.push({ authKey: u.apiKey, userId: u.id, idem }) })
    },
    resetObfuscationUsage(userId) {
      owner()
      if (!get().users.some(item => item.id === userId)) fail('User not found')
      change({ users: get().users.map(item => item.id === userId ? { ...item, obfuscationsUsed: 0 } : item) }, 'Obfuscation usage reset')
    },
    resetAllObfuscationUsage() {
      owner()
      change({ users: get().users.map(item => ({ ...item, obfuscationsUsed: 0 })) }, 'All obfuscation usage reset')
    },
    resetUserWorkspace(userId) {
      owner()
      if (!get().users.some(item => item.id === userId)) fail('User not found')
      const ids = new Set(get().projects.filter(p => p.ownerId === userId).map(p => p.id))
      change({ users: get().users.map(item => item.id === userId ? { ...item, obfuscationsUsed: 0 } : item), projects: get().projects.filter(p => !ids.has(p.id)), scripts: get().scripts.filter(s => !ids.has(s.projectId)), keys: get().keys.filter(k => !ids.has(k.projectId)) }, 'Workspace reset')
    },
    resetAllHwids() {
      owner()
      change({ keys: get().keys.map(item => ({ ...item, hwid: null, lastResetAt: null })) }, 'All HWID bindings reset')
    },
    ownerResetHwid(keyId) {
      owner()
      if (!get().keys.some(item => item.id === keyId)) fail('Key not found')
      change({ keys: get().keys.map(item => item.id === keyId ? { ...item, hwid: null, lastResetAt: null } : item) }, 'HWID reset by owner')
    },
    publishUpdate(post) {
      const u = user()
      if (!isOwnerUser(u)) fail('Owner access required')
      const title = text(post.title, 120).trim()
      const body = text(post.body, 4000).trim()
      let image = ''
      if (post.image) {
        if (post.image.length > 1500000 || !/^data:image\/(png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/.test(post.image)) fail('Attached image is invalid or too large')
        image = post.image
      }
      const entry: UpdatePost = { id: id(), authorId: u.id, authorName: u.name, title, body, image, createdAt: Date.now() }
      change({ updates: [entry, ...get().updates].slice(0, 100) }, 'Update published')
      return entry.id
    },
    deleteUpdate(postId) {
      owner()
      if (!get().updates.some(item => item.id === postId)) fail('Update not found')
      change({ updates: get().updates.filter(item => item.id !== postId) }, 'Update deleted')
    },
    requestPurchase(input) {
      const u = user()
      const plan = planValue(input.plan)
      if (plan === 'Free') fail('Choose a paid plan')
      if (!PURCHASE_MONTHS.includes(input.months as typeof PURCHASE_MONTHS[number])) fail('Invalid period')
      const paymentRef = text(input.paymentRef, 120).trim()
      const discordId = text(input.discordId ?? '', 120, true).trim()
      if (get().purchaseRequests.some(item => item.userId === u.id && item.status === 'pending')) fail('You already have a pending purchase request')
      const entry: PurchaseRequest = { id: id(), userId: u.id, plan, months: input.months, paymentRef, discordId, status: 'pending', createdAt: Date.now(), decidedAt: null }
      change({ purchaseRequests: [entry, ...get().purchaseRequests].slice(0, 500) }, 'Purchase requested')
      return entry.id
    },
    addBugReport(input) {
      const now = Date.now()
      const firstLine = input.message.split('\n')[0] ?? input.message
      const existing = get().bugReports.find(item => item.scriptId === input.scriptId && (item.message.split('\n')[0] ?? item.message) === firstLine && now - item.lastSeenAt < 3600000)
      if (existing) {
        change({ bugReports: get().bugReports.map(item => item.id === existing.id ? { ...item, count: item.count + 1, lastSeenAt: now } : item) }, 'Bug report updated')
        return existing.id
      }
      const entry: BugReport = { ...input, id: id(), count: 1, status: 'open', createdAt: now, lastSeenAt: now }
      change({ bugReports: [entry, ...get().bugReports].slice(0, 500) }, 'Bug report received')
      return entry.id
    },
    setBugReportStatus(reportId, status) {
      const u = user()
      const report = get().bugReports.find(item => item.id === reportId) ?? fail('Bug report not found')
      const project = get().projects.find(item => item.id === report.projectId)
      if (!isOwnerUser(u) && project?.ownerId !== u.id && report.ownerId !== u.id) fail('Owner access required')
      status = choice(status, ['open', 'resolved'] as const)
      change({ bugReports: get().bugReports.map(item => item.id === reportId ? { ...item, status } : item) }, 'Bug report updated')
    },
    deleteBugReport(reportId) {
      const u = user()
      const report = get().bugReports.find(item => item.id === reportId) ?? fail('Bug report not found')
      const project = get().projects.find(item => item.id === report.projectId)
      if (!isOwnerUser(u) && project?.ownerId !== u.id && report.ownerId !== u.id) fail('Owner access required')
      change({ bugReports: get().bugReports.filter(item => item.id !== reportId) }, 'Bug report deleted')
    },
    inviteProjectMember(projectId, identifier, role) {
      requireRole(projectId, ['owner'])
      const memberRole = choice(role, ['admin', 'developer'] as const)
      const needle = text(identifier, 200).trim()
      const target = get().users.find(item => item.id === needle || item.email === needle.toLowerCase() || item.discordId === needle) ?? fail('No LuaCentrix account matches that email or Discord ID')
      const proj = project(projectId)
      if (target.id === proj.ownerId) fail('The project owner already has full access')
      const existing = get().projectMembers.find(item => item.projectId === projectId && item.userId === target.id)
      const members = existing
        ? get().projectMembers.map(item => item.projectId === projectId && item.userId === target.id ? { ...item, role: memberRole } : item)
        : [...get().projectMembers, { projectId, userId: target.id, role: memberRole, invitedBy: user().id, createdAt: Date.now() }]
      change({ projectMembers: members }, 'Team member invited')
    },
    setProjectMemberRole(projectId, userId, role) {
      requireRole(projectId, ['owner'])
      const memberRole = choice(role, ['admin', 'developer'] as const)
      if (!get().projectMembers.some(item => item.projectId === projectId && item.userId === userId)) fail('Team member not found')
      change({ projectMembers: get().projectMembers.map(item => item.projectId === projectId && item.userId === userId ? { ...item, role: memberRole } : item) }, 'Team role updated')
    },
    removeProjectMember(projectId, userId) {
      requireRole(projectId, ['owner'])
      if (!get().projectMembers.some(item => item.projectId === projectId && item.userId === userId)) fail('Team member not found')
      change({ projectMembers: get().projectMembers.filter(item => !(item.projectId === projectId && item.userId === userId)) }, 'Team member removed')
    },
    recordObfuscationFor(projectId) {
      requireRole(projectId, ['owner', 'admin', 'developer'])
      const proj = project(projectId)
      const ownerUser = get().users.find(item => item.id === proj.ownerId) ?? fail('Project owner not found')
      if (!isOwnerUser(ownerUser) && ownerUser.obfuscationsUsed >= PLANS[effectivePlan(ownerUser)].obfuscations) fail('Obfuscation limit reached for the project owner plan')
      change({ users: get().users.map(item => item.id === ownerUser.id ? { ...item, obfuscationsUsed: item.obfuscationsUsed + 1 } : item) }, 'Obfuscation run')
      const actor = user()
      if (!isApiConfigured() || get().sessionMode !== 'api' || isOwnerUser(ownerUser)) return
      const idem = crypto.randomUUID()
      void api.recordObfuscation(actor.apiKey, { idem, projectId }).then(result => {
        if (result.unlimited) return
        set(state => ({ users: state.users.map(item => item.id === ownerUser.id ? { ...item, obfuscationsUsed: result.used } : item) }))
      }).catch(cause => { if (cause instanceof ApiError && cause.kind === 'network') pendingUsage.push({ authKey: actor.apiKey, userId: ownerUser.id, idem, projectId }) })
    },
    createStore(input) {
      const u = user()
      if (!storeCanCreate(u)) fail('A store requires the Intermediate or Advance plan')
      const slug = text(input.slug, 32).toLowerCase().trim()
      if (!/^[a-z0-9][a-z0-9-]{2,31}$/.test(slug)) fail('Store slug must be 3-32 lowercase letters, digits, or hyphens')
      if (RESERVED_SLUGS.has(slug)) fail('That store name is reserved')
      if (!isSafeImageValue(input.logo ?? '')) fail('Logo must be an HTTPS image URL or a PNG/JPEG/WebP/GIF image')
      if (get().stores.some(item => item.ownerId === u.id)) fail('You already have a store')
      if (get().stores.some(item => item.slug === slug)) fail('Store name is taken')
      const entry: StoreProfile = { id: id(), ownerId: u.id, slug, name: text(input.name, 80).trim(), logo: text(input.logo ?? '', 350000, true), currency: /^[A-Z]{3}$/.test(input.currency) ? input.currency : 'THB', status: 'active', bankInfo: '', stripeSecret: '', stripeWebhookSecret: '', paypalClientId: '', paypalSecret: '', paypalWebhookId: '', slipokKey: '' }
      change({ stores: [...get().stores, entry] }, 'Store created')
      return entry.id
    },
    updateStore(input) {
      const u = user()
      const store = get().stores.find(item => item.ownerId === u.id) ?? fail('Store not found')
      const next = { ...store }
      if (input.name !== undefined) next.name = text(input.name, 80).trim()
      if (input.logo !== undefined) { next.logo = text(input.logo, 350000, true); if (!isSafeImageValue(next.logo)) fail('Logo must be an HTTPS image URL or a PNG/JPEG/WebP/GIF image') }
      if (input.bankInfo !== undefined) next.bankInfo = text(input.bankInfo, 500, true)
      change({ stores: get().stores.map(item => item.id === store.id ? next : item) }, 'Store updated')
    },
    setStorePaymentSettings(input) {
      const u = user()
      const store = get().stores.find(item => item.ownerId === u.id) ?? fail('Store not found')
      const next = { ...store }
      if (input.stripeSecret !== undefined) next.stripeSecret = text(input.stripeSecret, 512, true)
      if (input.stripeWebhookSecret !== undefined) next.stripeWebhookSecret = text(input.stripeWebhookSecret, 512, true)
      if (input.paypalClientId !== undefined) next.paypalClientId = text(input.paypalClientId, 200, true)
      if (input.paypalSecret !== undefined) next.paypalSecret = text(input.paypalSecret, 512, true)
      if (input.paypalWebhookId !== undefined) next.paypalWebhookId = text(input.paypalWebhookId, 200, true)
      if (input.slipokKey !== undefined) next.slipokKey = text(input.slipokKey, 512, true)
      change({ stores: get().stores.map(item => item.id === store.id ? next : item) }, 'Payment settings updated')
    },
    setStoreStatus(storeId, status, reason) {
      const u = user()
      if (!isOwnerUser(u)) fail('LuaCentrix owner access required')
      status = choice(status, ['active', 'suspended'] as const)
      const store = get().stores.find(item => item.id === storeId) ?? fail('Store not found')
      const entry: ModerationEntry = { id: id(), actorId: u.id, action: status === 'suspended' ? 'store.suspend' : 'store.reactivate', targetType: 'store', targetId: store.id, reason: text(reason ?? '', 500, true), createdAt: Date.now() }
      change({ stores: get().stores.map(item => item.id === storeId ? { ...item, status } : item), moderationLog: [entry, ...get().moderationLog].slice(0, 500) }, 'Store status updated')
    },
    createStoreProduct(input) {
      const u = user()
      const store = get().stores.find(item => item.ownerId === u.id) ?? fail('Store not found')
      const type = choice(input.type, ['license', 'code', 'service'] as const)
      const priceMinor = number(input.priceMinor, 0, 100000000, true)
      if (!isSafeImageValue(input.image ?? '')) fail('Product image must be an HTTPS image URL or a PNG/JPEG/WebP/GIF image')
      const fields = (Array.isArray(input.fields) ? input.fields : []).slice(0, 6).map(field => {
        const key = text(field.key, 32).trim()
        if (!/^[a-z][a-z0-9_]{0,31}$/.test(key)) fail('Invalid field key')
        if (SENSITIVE_FIELD_KEY.test(key)) fail('Field keys cannot ask for passwords, PINs, tokens, or card details')
        return { key, label: text(field.label, 60).trim(), required: field.required === true }
      })
      if (new Set(fields.map(field => field.key)).size !== fields.length) fail('Duplicate form field')
      let projectId = ''
      if (type === 'license') {
        projectId = text(input.projectId, 120)
        const proj = get().projects.find(item => item.id === projectId) ?? fail('Project not found')
        if (proj.ownerId !== u.id && !isOwnerUser(u)) fail('Project owner access required')
      }
      const durationHours = input.durationHours === null || input.durationHours === undefined ? null : number(input.durationHours, 0.01, 87600)
      const entry: StoreProduct = { id: id(), storeId: store.id, projectId, type, title: text(input.title, 120).trim(), description: text(input.description ?? '', 2000, true), priceMinor, currency: store.currency, image: text(input.image ?? '', 350000, true), fields, tier: choice(input.tier, ['free', 'premium'] as const), durationHours, active: true, soldCount: 0 }
      change({ storeProducts: [...get().storeProducts, entry] }, 'Product created')
      return entry.id
    },
    updateStoreProduct(productId, patch) {
      const u = user()
      const product = get().storeProducts.find(item => item.id === productId) ?? fail('Product not found')
      const store = get().stores.find(item => item.id === product.storeId)
      if (store?.ownerId !== u.id && !isOwnerUser(u)) fail('Store owner access required')
      const next = { ...product }
      if (patch.title !== undefined) next.title = text(patch.title, 120).trim()
      if (patch.description !== undefined) next.description = text(patch.description, 2000, true)
      if (patch.priceMinor !== undefined) next.priceMinor = number(patch.priceMinor, 0, 100000000, true)
      change({ storeProducts: get().storeProducts.map(item => item.id === productId ? next : item) }, 'Product updated')
    },
    hydrateStoreFromServer(input) {
      const u = user()
      if (!isApiConfigured() || get().sessionMode !== 'api') return
      const raw = input.store
      const profileId = text(raw.id, 120)
      const existing = get().stores.find(item => item.id === profileId)
      const profile: StoreProfile = {
        id: profileId,
        ownerId: u.id,
        slug: text(raw.slug, 32).toLowerCase(),
        name: text(raw.name, 80),
        logo: text(raw.logo ?? '', 350000, true),
        currency: /^[A-Z]{3}$/.test(String(raw.currency)) ? String(raw.currency) : 'THB',
        status: raw.status === 'suspended' ? 'suspended' : 'active',
        bankInfo: text(raw.bankInfo ?? '', 500, true),
        stripeSecret: existing?.stripeSecret ?? '',
        stripeWebhookSecret: existing?.stripeWebhookSecret ?? '',
        paypalClientId: existing?.paypalClientId ?? '',
        paypalSecret: existing?.paypalSecret ?? '',
        paypalWebhookId: existing?.paypalWebhookId ?? '',
        slipokKey: existing?.slipokKey ?? '',
      }
      const products: StoreProduct[] = input.products.slice(0, 500).map(row => {
        const fields = Array.isArray(row.fields) ? row.fields.slice(0, 6).map(field => { const record = (field ?? {}) as Record<string, unknown>; return { key: text(record.key, 32), label: text(record.label, 60), required: record.required === true } }) : []
        return {
          id: text(row.id, 120),
          storeId: profileId,
          projectId: text(row.projectId ?? '', 120, true),
          type: choice(row.type, ['license', 'code', 'service'] as const),
          title: text(row.title, 120),
          description: text(row.description ?? '', 2000, true),
          priceMinor: number(row.priceMinor, 0, 100000000, true),
          currency: profile.currency,
          image: text(row.image ?? '', 350000, true),
          fields,
          tier: choice(row.tier ?? 'free', ['free', 'premium'] as const),
          durationHours: row.durationHours === null || row.durationHours === undefined ? null : number(row.durationHours, 0.01, 87600),
          active: row.active !== false,
          soldCount: number(row.soldCount ?? 0, 0, 100000000, true),
        }
      })
      const orders: StoreOrder[] = (input.orders ?? []).slice(0, 1000).map(row => {
        let form: Record<string, string> = {}
        try { const parsed = JSON.parse(String(row.form_json ?? '{}')); if (parsed && typeof parsed === 'object') form = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, String(value ?? '').slice(0, 500)])) } catch {}
        const status = ['pending', 'review', 'paid', 'delivered', 'failed', 'cancelled', 'refunded'].includes(String(row.status)) ? String(row.status) as StoreOrder['status'] : 'pending'
        return {
          id: text(row.id, 120),
          storeId: profileId,
          productId: text(row.product_id, 120),
          quantity: number(row.quantity ?? 1, 1, 10, true),
          form,
          amountMinor: number(row.amount_minor, 0, 100000000, true),
          currency: /^[A-Z]{3}$/.test(String(row.currency)) ? String(row.currency) : profile.currency,
          method: text(row.method ?? 'manual', 40, true),
          status,
          createdAt: timestamp(row.created_at),
          paidAt: row.paid_at === null || row.paid_at === undefined ? null : timestamp(row.paid_at),
          deliveredAt: row.delivered_at === null || row.delivered_at === undefined ? null : timestamp(row.delivered_at),
          delivered: [],
          receiptTokenHash: '',
        }
      })
      change({
        stores: existing ? get().stores.map(item => item.id === profileId ? profile : item) : [...get().stores, profile],
        storeProducts: [...get().storeProducts.filter(item => item.storeId !== profileId), ...products],
        storeOrders: input.orders ? [...get().storeOrders.filter(item => item.storeId !== profileId), ...orders].slice(0, 2000) : get().storeOrders,
      }, 'Store loaded from server')
    },
    deleteStoreProduct(productId) {
      const u = user()
      const product = get().storeProducts.find(item => item.id === productId) ?? fail('Product not found')
      const store = get().stores.find(item => item.id === product.storeId)
      if (store?.ownerId !== u.id && !isOwnerUser(u)) fail('Store owner access required')
      change({ storeProducts: get().storeProducts.map(item => item.id === productId ? { ...item, active: false } : item) }, 'Product removed')
    },
    moderateRemoveProduct(productId, reason) {
      const u = user()
      if (!isOwnerUser(u)) fail('LuaCentrix owner access required')
      const product = get().storeProducts.find(item => item.id === productId) ?? fail('Product not found')
      const entry: ModerationEntry = { id: id(), actorId: u.id, action: 'product.remove', targetType: 'product', targetId: product.id, reason: text(reason, 500).trim(), createdAt: Date.now() }
      change({ storeProducts: get().storeProducts.map(item => item.id === productId ? { ...item, active: false } : item), moderationLog: [entry, ...get().moderationLog].slice(0, 500) }, 'Product removed by moderation')
    },
    addStoreStock(productId, codesText) {
      const u = user()
      const product = get().storeProducts.find(item => item.id === productId) ?? fail('Product not found')
      const store = get().stores.find(item => item.id === product.storeId)
      if (store?.ownerId !== u.id) fail('Store owner access required')
      if (product.type !== 'code') fail('Stock codes only apply to code products')
      const codes = text(codesText, 200000).split('\n').map(line => line.trim()).filter(Boolean)
      if (!codes.length || codes.length > 500) fail('Add between 1 and 500 codes')
      if (codes.some(code => code.length > 200)) fail('A code is too long')
      const entries: StoreStock[] = codes.map(code => ({ id: id(), productId, code, claimedOrderId: null, createdAt: Date.now() }))
      change({ storeStock: [...get().storeStock, ...entries].slice(-200000) }, 'Stock added')
      return entries.length
    },
    placeStoreOrder(input) {
      const store = get().stores.find(item => item.slug === input.slug) ?? fail('Store not found')
      if (store.status !== 'active') fail('Store is unavailable')
      const product = get().storeProducts.find(item => item.id === input.productId && item.storeId === store.id && item.active) ?? fail('Product not found')
      const quantity = number(input.quantity, 1, 10, true)
      const method = product.priceMinor === 0 ? 'free' : choice(input.method, ['stripe', 'paypal', 'slip'] as const)
      const form: Record<string, string> = {}
      for (const field of product.fields) {
        const value = String(input.form?.[field.key] ?? '').slice(0, 500)
        if (field.required && !value.trim()) fail(`Please fill in ${field.label}`)
        form[field.key] = value
      }
      if (product.type === 'code' && get().storeStock.filter(item => item.productId === product.id && item.claimedOrderId === null).length < quantity) fail('Out of stock')
      const receiptToken = secret('rcpt')
      const orderId = id()
      const now = Date.now()
      const order: StoreOrder = { id: orderId, storeId: store.id, productId: product.id, quantity, form, amountMinor: product.priceMinor * quantity, currency: store.currency, method, status: 'pending', createdAt: now, paidAt: null, deliveredAt: null, delivered: [], receiptTokenHash: hashToken(receiptToken) }
      let stock = get().storeStock
      let keys = get().keys
      const delivered: string[] = []
      if (product.type === 'license') {
        for (let i = 0; i < quantity; i++) {
          const value = secret('lc_key')
          keys = [...keys, { id: id(), projectId: product.projectId, value, status: 'active', tier: product.tier, createdAt: now, expiresAt: product.durationHours ? now + Math.round(product.durationHours * 3600000) : null, note: `Store order ${orderId}`, hwid: null, lastResetAt: null, executions: 0 }]
          delivered.push(value)
        }
      } else if (product.type === 'code') {
        for (let i = 0; i < quantity; i++) {
          const index = stock.findIndex(item => item.productId === product.id && item.claimedOrderId === null)
          delivered.push(stock[index]!.code)
          stock = stock.map((item, itemIndex) => itemIndex === index ? { ...item, claimedOrderId: orderId } : item)
        }
      }
      const fulfilled: StoreOrder = { ...order, status: 'delivered', paidAt: now, deliveredAt: now, delivered }
      change({
        storeOrders: [fulfilled, ...get().storeOrders].slice(0, 1000),
        storeStock: stock,
        keys,
        storeProducts: get().storeProducts.map(item => item.id === product.id ? { ...item, soldCount: item.soldCount + quantity } : item),
      }, 'Store order delivered')
      return { orderId, receiptToken }
    },
    confirmStoreOrder(orderId) {
      const u = user()
      const order = get().storeOrders.find(item => item.id === orderId) ?? fail('Order not found')
      const store = get().stores.find(item => item.id === order.storeId)
      if (store?.ownerId !== u.id && !isOwnerUser(u)) fail('Store owner access required')
      if (order.status !== 'pending' && order.status !== 'review') fail('Order already processed')
      const product = get().storeProducts.find(item => item.id === order.productId) ?? fail('Product not found')
      const now = Date.now()
      let stock = get().storeStock
      let keys = get().keys
      const delivered: string[] = []
      if (product.type === 'license') {
        for (let i = 0; i < order.quantity; i++) {
          const value = secret('lc_key')
          keys = [...keys, { id: id(), projectId: product.projectId, value, status: 'active', tier: product.tier, createdAt: now, expiresAt: product.durationHours ? now + Math.round(product.durationHours * 3600000) : null, note: `Store order ${orderId}`, hwid: null, lastResetAt: null, executions: 0 }]
          delivered.push(value)
        }
      } else if (product.type === 'code') {
        if (stock.filter(item => item.productId === product.id && item.claimedOrderId === null).length < order.quantity) fail('Out of stock')
        for (let i = 0; i < order.quantity; i++) {
          const index = stock.findIndex(item => item.productId === product.id && item.claimedOrderId === null)
          delivered.push(stock[index]!.code)
          stock = stock.map((item, itemIndex) => itemIndex === index ? { ...item, claimedOrderId: orderId } : item)
        }
      }
      change({
        storeOrders: get().storeOrders.map(item => item.id === orderId ? { ...item, status: 'delivered' as const, paidAt: item.paidAt ?? now, deliveredAt: now, delivered } : item),
        storeStock: stock,
        keys,
        storeProducts: get().storeProducts.map(item => item.id === product.id ? { ...item, soldCount: item.soldCount + order.quantity } : item),
      }, 'Store order confirmed')
    },
    cancelStoreOrder(orderId) {
      const u = user()
      const order = get().storeOrders.find(item => item.id === orderId) ?? fail('Order not found')
      const store = get().stores.find(item => item.id === order.storeId)
      if (store?.ownerId !== u.id && !isOwnerUser(u)) fail('Store owner access required')
      if (order.status !== 'pending' && order.status !== 'review') fail('Order already processed')
      change({ storeOrders: get().storeOrders.map(item => item.id === orderId ? { ...item, status: 'cancelled' as const } : item) }, 'Store order cancelled')
    },
    markStoreOrderRefunded(orderId) {
      const u = user()
      const order = get().storeOrders.find(item => item.id === orderId) ?? fail('Order not found')
      const store = get().stores.find(item => item.id === order.storeId)
      if (store?.ownerId !== u.id && !isOwnerUser(u)) fail('Store owner access required')
      if (order.status !== 'delivered' && order.status !== 'paid') fail('Only paid or delivered orders can be refunded')
      change({ storeOrders: get().storeOrders.map(item => item.id === orderId ? { ...item, status: 'refunded' as const } : item) }, 'Store order refunded')
    },
    deliverServiceOrder(orderId) {
      const u = user()
      const order = get().storeOrders.find(item => item.id === orderId) ?? fail('Order not found')
      const store = get().stores.find(item => item.id === order.storeId)
      if (store?.ownerId !== u.id && !isOwnerUser(u)) fail('Store owner access required')
      const product = get().storeProducts.find(item => item.id === order.productId)
      if (product?.type !== 'service') fail('Only service orders are delivered manually')
      if (order.status === 'delivered' || order.status === 'cancelled') fail('Order already processed')
      const now = Date.now()
      change({
        storeOrders: get().storeOrders.map(item => item.id === orderId ? { ...item, status: 'delivered' as const, paidAt: item.paidAt ?? now, deliveredAt: now } : item),
        storeProducts: get().storeProducts.map(item => item.id === order.productId ? { ...item, soldCount: item.soldCount + order.quantity } : item),
      }, 'Service order delivered')
    },
    decidePurchaseRequest(requestId, approve, months) {
      owner()
      const request = get().purchaseRequests.find(item => item.id === requestId) ?? fail('Purchase request not found')
      if (request.status !== 'pending') fail('Request already decided')
      const now = Date.now()
      if (approve) {
        const period = months ?? request.months
        if (!PURCHASE_MONTHS.includes(period as typeof PURCHASE_MONTHS[number])) fail('Invalid period')
        const target = get().users.find(item => item.id === request.userId) ?? fail('User not found')
        const base = target.planExpiresAt !== null && target.planExpiresAt > now && target.plan === request.plan ? target.planExpiresAt : now
        change({
          purchaseRequests: get().purchaseRequests.map(item => item.id === requestId ? { ...item, status: 'approved' as const, decidedAt: now } : item),
          users: get().users.map(item => item.id === request.userId ? { ...item, plan: request.plan, planExpiresAt: planExpiryDate(period, base) } : item),
        }, 'Purchase approved')
      } else {
        change({ purchaseRequests: get().purchaseRequests.map(item => item.id === requestId ? { ...item, status: 'rejected' as const, decidedAt: now } : item) }, 'Purchase rejected')
      }
    },
  }
})
