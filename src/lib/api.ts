import { parsePlaceIds } from './api-core'

export type RemoteUser = { id: string; name: string; email?: string | null; discord_id: string | null; avatar?: string | null; role: string; plan: string; api_key: string; plan_expires_at?: number | null; status?: string }
export type RemoteApiKey = { id: string; user_id: string; key_prefix?: string; label?: string; plan?: string; created_at?: number; expires_at?: number | null; revoked_at?: number | null; scopes?: string; created_by?: string; last_used_at?: number | null; last_used_ip?: string; use_count?: number; user_name?: string; user_email?: string }
export type RemoteProject = { id: string; owner_id: string; name: string; webhook_url: string; hwid_cooldown: number; checkpoints: string; reward_hours: number; place_ids: string; key_system_enabled?: number | boolean; max_sessions?: number; entitlements?: string; remote_config?: string; remote_config_version?: number; has_custom_key_ui?: number | boolean; custom_key_ui_updated_at?: number | null; key_prefix?: string; key_ui_enabled?: number | boolean; key_ui_title?: string; key_ui_desc?: string; key_ui_placeholder?: string; key_ui_get_button?: string; key_ui_redeem_button?: string; key_ui_icon?: string; key_ui_icon_updated_at?: number | null }
export type RemoteScript = { id: string; project_id: string; name: string; source: string; enabled: number; versions: string; rollout_percent?: number; active_version_id?: string }
export type RemoteKey = { id: string; project_id: string; value: string; status: string; created_at: number; expires_at: number | null; note: string; hwid: string | null; last_reset_at: number | null; executions: number; plan: string; is_test?: number }
export type RemoteMessage = { id: string; owner_id: string; from_user: string; base_url: string; body: string; created_at: number; read: number }
export type Workspace = { user: RemoteUser; users: RemoteUser[]; projects: RemoteProject[]; scripts: RemoteScript[]; keys: RemoteKey[]; messages: RemoteMessage[]; projectMembers?: Array<{ project_id: string; user_id: string; role: string; invited_by?: string; created_at?: number }> }
export type RemoteUpdate = { id: string; authorId: string; authorName: string; title: string; body: string; image: string; createdAt: number }
export type WalletEntry = { id: string; keyValue: string; label: string; createdAt: number; projectName: string; status: string; expiresAt: number | null; frozenUntil: number | null; executions: number; tier: string; bound: boolean }
export type RemotePurchaseRequest = { id: string; user_id: string; plan: string; months: number; payment_ref: string; discord_id: string; status: string; created_at: number; decided_at: number | null; slip_status?: string; slip_trans_ref_hash?: string; slip_amount_minor?: number; slip_at?: number; slip_verified_at?: number | null; user_name?: string; user_email?: string | null; user_discord_id?: string | null; current_plan?: string }
export type RemoteBugReport = { id: string; project_id: string; script_id: string; script_name?: string | null; project_name?: string | null; owner_id: string; username: string; place_id: number; executor: string; title: string; message: string; traceback: string; line_info: string; count: number; status: string; created_at: number; last_seen_at: number }
export type AnalyticsData = { days: number; totals: { checks: number; active: number; denied: number; rateLimited: number; activeSessions?: number; byReason?: Record<string, number> }; funnel: { sessions: number; completed: number; stepsTotal: number; stepsCompleted: number }; byDay: Array<{ date: string; checks: number; active: number }>; byScript: Array<{ scriptId: string; name: string; checks: number; active: number }>; byProject: Array<{ projectId: string; name: string; checks: number; active: number }> }
export type RemoteStoreProduct = { id: string; type: string; title: string; description: string; priceMinor: number; currency: string; image: string; fields: Array<{ key: string; label: string; required?: boolean }>; tier: string; durationHours: number | null; soldCount: number; stock: number | null; dropStart?: number | null; dropEnd?: number | null; dropState?: string }
export type RemoteStoreOrder = { id: string; product_id: string; product_title?: string; quantity: number; form_json: string; amount_minor: number; currency: string; method: string; status: string; created_at: number; paid_at: number | null; delivered_at: number | null }

export type SupportTicket = { id: string; requester_id: string; store_id: string | null; order_id: string | null; category: string; subject: string; status: string; priority: string; assignee_id: string | null; created_at: number; updated_at: number; last_message_at: number; resolved_at: number | null; purge_due_at: number | null; closed_at: number | null; unread?: number; requester_name?: string }
export type SupportMessage = { id: string; ticket_id: string; author_id: string; author_role: string; kind: string; body: string; attachment_count: number; created_at: number }
export type SupportAttachment = { id: string; message_id: string | null; original_name: string; mime: string; size: number; kind: string; status: string; created_at: number }
export type StockCodeItem = { id: string; masked: string; status: string; orderId: string | null; createdAt: number; claimedAt: number | null }
export type FeatureFlag = { key: string; enabled: number; updated_by?: string; updated_at?: number }
export type BanItem = { id: string; kind: string; value: string; reason: string; created_by?: string; created_at: number }
export type Coupon = { id: string; code: string; percent_off: number; fixed_off_minor: number; min_spend_minor: number; max_uses: number; used_count: number; active: number; expires_at: number | null; created_at: number }
export type StoreAnalytics = { days: number; totals: { orders: number; paidOrders: number; revenueMinor: number; freeClaims: number; cancelled: number; averageOrderMinor: number }; byDay: Array<{ day: string; orders: number; revenueMinor: number }>; byProduct: Array<{ productId: string; title: string; orders: number; revenueMinor: number }>; byMethod: Array<{ method: string; count: number }>; lowStock: Array<{ productId: string; title: string; available: number; threshold: number }> }

export type ApiErrorKind = 'network' | 'http' | 'invalid-response' | 'unknown'

export class ApiError extends Error {
  kind: ApiErrorKind
  status?: number
  constructor(message: string, kind: ApiErrorKind = 'unknown', status?: number) {
    super(message)
    this.name = 'ApiError'
    this.kind = kind
    this.status = status
  }
}

export function getApiBase(): string {
  const value = typeof import.meta !== 'undefined' ? ((import.meta.env as Record<string, string | undefined> | undefined)?.VITE_API_BASE ?? '') : ''
  return value.replace(/\/$/, '')
}

export function isApiConfigured(): boolean {
  const env = typeof import.meta !== 'undefined' ? (import.meta.env as (Record<string, string | undefined> & { DEV?: boolean }) | undefined) : undefined
  const localPreview = env?.DEV === true && env?.VITE_WORKSPACE_MODE === 'local-preview'
  return getApiBase().length > 0 || !localPreview
}

const base = getApiBase

async function request<T>(path: string, options: { method?: string; body?: unknown; key?: string; verifyToken?: string; headers?: Record<string, string> } = {}): Promise<T> {
  const url = `${base()}${path}`
  const headers: Record<string, string> = { ...(options.headers ?? {}) }
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  if (options.key) headers.authorization = `Bearer ${options.key}`
  if (options.verifyToken) headers['x-verify-token'] = options.verifyToken
  if (options.method && options.method !== 'GET') headers['x-lc-request'] = '1'
  let response: Response
  try {
    response = await fetch(url, { method: options.method ?? 'GET', headers, credentials: 'include', body: options.body !== undefined ? JSON.stringify(options.body) : undefined })
  } catch (cause) {
    throw new ApiError(cause instanceof Error ? cause.message : 'Network request failed', 'network')
  }
  const contentType = response.headers.get('content-type') ?? ''
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const message = data && typeof data === 'object' && typeof (data as { error?: string }).error === 'string'
      ? (data as { error: string }).error
      : `Request failed (${response.status})`
    throw new ApiError(message, 'http', response.status)
  }
  if (!contentType.toLowerCase().includes('application/json') || data === null || typeof data !== 'object') {
    throw new ApiError('The service returned an unexpected response format.', 'invalid-response', response.status)
  }
  return data as T
}

export const api = {
  health: () => request<{ ok: boolean; discordConfigured?: boolean }>('/api/health'),
  status: () => request<{ status: string; discordConfigured?: boolean; checks: { api: string; database: string; cache: string }; time: number }>('/api/status'),
  verifyChallenge: () => request<{ id: string; seed: string; difficulty: number; ip: string }>('/api/verify/challenge', { method: 'POST' }),
  verifySubmit: (id: string, nonce: string) => request<{ token: string }>('/api/verify/submit', { method: 'POST', body: { id, nonce } }),
  register: (name: string, email: string, password: string, remember = false) => request<{ apiKey: string; user: RemoteUser }>('/api/auth/register', { method: 'POST', body: { name, email, password, remember } }),
  login: (email: string, password: string, remember = false) => request<{ apiKey: string; user: RemoteUser }>('/api/auth/login', { method: 'POST', body: { email, password, remember } }),
  qrStart: () => request<{ sessionId: string; pollSecret: string; expiresAt: number }>('/api/auth/qr/start', { method: 'POST' }),
  qrPoll: (sessionId: string, pollSecret: string, remember = false) => request<{ status: string; apiKey?: string; user?: RemoteUser }>(`/api/auth/qr/poll?session=${encodeURIComponent(sessionId)}&remember=${remember ? '1' : '0'}`, pollSecret ? { headers: { 'x-qr-poll-secret': pollSecret } } : {}),
  discordConsume: (code: string, remember = false) => request<{ apiKey: string; user: RemoteUser }>('/api/auth/discord/consume', { method: 'POST', body: { code, remember } }),
  qrSession: (key: string, sessionId: string) => request<{ status: string; ip: string; userAgent: string; createdAt: number; expiresAt: number }>(`/api/auth/qr/session?session=${encodeURIComponent(sessionId)}`, { key }),
  qrApprove: (key: string, sessionId: string, verifyToken: string) => request<{ ok: boolean }>('/api/auth/qr/approve', { method: 'POST', key, verifyToken, body: { sessionId } }),
  qrDeny: (key: string, sessionId: string) => request<{ ok: boolean }>('/api/auth/qr/deny', { method: 'POST', key, body: { sessionId } }),
  workspace: (key: string) => request<Workspace>('/api/workspace', key ? { key } : {}),
  sessionExchange: (apiKey: string, remember = false) => request<{ ok: boolean; user: RemoteUser }>('/api/auth/session', { method: 'POST', body: { apiKey, remember } }),
  me: () => request<{ user: RemoteUser }>('/api/me'),
  mySessions: () => request<{ sessions: Array<{ id: string; ip: string; userAgent: string; createdAt: number; lastSeenAt: number; expiresAt: number; current: boolean }> }>('/api/me/sessions'),
  revokeSession: (id: string) => request<{ ok: boolean }>('/api/me/sessions/revoke', { method: 'POST', body: { id } }),
  revokeAllSessions: () => request<{ ok: boolean; revoked: number }>('/api/me/sessions/revoke-all', { method: 'POST', body: {} }),
  usage: (key: string) => request<{ period: string; used: number; limit: number | null; remaining: number | null; plan: string; unlimited: boolean }>('/api/usage', { key }),
  recordObfuscation: (key: string, input: { idem: string; projectId?: string; sourceBytes?: number }) => request<{ ok: boolean; period: string; used: number; limit: number | null; remaining: number | null; unlimited?: boolean }>('/api/usage/obfuscation', { method: 'POST', key, body: input }),
  ownerUsage: (key: string) => request<{ period: string; users: Array<{ id: string; name: string; plan: string; plan_expires_at: number | null; role: string; discord_id: string | null; used: number; limit: number | null }> }>('/api/owner/usage', { key }),
  ownerResetUsage: (key: string, userId: string) => request<{ ok: boolean }>('/api/owner/users/reset-usage', { method: 'POST', key, body: { userId } }),
  ownerResetAllUsage: (key: string) => request<{ ok: boolean }>('/api/owner/reset-all-usage', { method: 'POST', key, body: {} }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST', body: {} }),
  discordLinkUrl: () => `${base()}/api/auth/discord?mode=link&from=${encodeURIComponent('/app/account?tab=security')}`,
  discordUnlink: (key: string) => request<{ ok: boolean }>('/api/account/discord/unlink', { method: 'POST', key, body: { confirm: true } }),
  flags: () => request<{ flags: FeatureFlag[]; maintenanceMessage: string }>('/api/flags'),
  planCatalog: () => request<{ prices: Record<string, number>; limits: Record<string, { projects: number; scripts: number }> }>('/api/plans'),
  ownerBans: (key: string) => request<{ bans: BanItem[] }>('/api/owner/bans', { key }),
  ownerAddBan: (key: string, input: { kind: string; value: string; reason: string }) => request<{ ok: boolean }>('/api/owner/bans', { method: 'POST', key, body: input }),
  ownerRemoveBan: (key: string, id: string) => request<{ ok: boolean }>(`/api/owner/bans/${encodeURIComponent(id)}`, { method: 'POST', key, body: {} }),
  ownerFlags: (key: string) => request<{ flags: FeatureFlag[] }>('/api/owner/flags', { key }),
  ownerSetFlag: (key: string, flag: string, enabled: boolean) => request<{ ok: boolean }>('/api/owner/flags', { method: 'POST', key, body: { key: flag, enabled } }),
  ownerMaintenance: (key: string, enabled: boolean, message: string) => request<{ ok: boolean }>('/api/owner/maintenance', { method: 'POST', key, body: { enabled, message } }),
  ownerPlanPrices: (key: string) => request<{ prices: Record<string, number>; limits: Record<string, { projects: number; scripts: number }> }>('/api/owner/plan-prices', { key }),
  ownerSetPlanPrice: (key: string, plan: string, monthly: number) => request<{ ok: boolean; prices: Record<string, number> }>('/api/owner/plan-prices', { method: 'POST', key, body: { plan, monthly } }),
  ownerRevokeSessions: (key: string, userId: string) => request<{ ok: boolean; revoked: number }>('/api/owner/users/revoke-sessions', { method: 'POST', key, body: { userId } }),
  ownerUnlinkDiscord: (key: string, userId: string, reason: string) => request<{ ok: boolean }>('/api/owner/unlink-discord', { method: 'POST', key, body: { userId, reason } }),
  supportTickets: (key: string) => request<{ tickets: SupportTicket[]; staff: boolean }>('/api/support/tickets', key ? { key } : {}),
  createSupportTicket: (key: string, input: { subject: string; category: string; body: string; storeId?: string; storeSlug?: string; orderId?: string }) => request<{ ok: boolean; ticketId: string }>('/api/support/tickets', { method: 'POST', key: key || undefined, body: input }),
  supportTicket: (key: string, ticketId: string, since = 0) => request<{ ticket: SupportTicket; messages: SupportMessage[]; attachments: SupportAttachment[]; staff: boolean }>(`/api/support/tickets/${encodeURIComponent(ticketId)}?since=${since}`, key ? { key } : {}),
  supportSendMessage: (key: string, ticketId: string, input: { body: string; attachmentIds?: string[]; internal?: boolean }) => request<{ ok: boolean; messageId: string }>(`/api/support/tickets/${encodeURIComponent(ticketId)}/messages`, { method: 'POST', key: key || undefined, body: input }),
  supportUploadAttachment: async (key: string, ticketId: string, file: File, onProgress?: (percent: number) => void): Promise<{ ok: boolean; attachment: { id: string; name: string; mime: string; size: number; kind: string } }> => {
    return await new Promise((resolvePromise, reject) => {
      const form = new FormData()
      form.append('file', file)
      const xhr = new XMLHttpRequest()
      xhr.open('POST', `${base()}/api/support/tickets/${encodeURIComponent(ticketId)}/attachments`)
      xhr.withCredentials = true
      if (key) xhr.setRequestHeader('authorization', `Bearer ${key}`)
      xhr.setRequestHeader('x-lc-request', '1')
      xhr.upload.onprogress = event => { if (event.lengthComputable && onProgress) onProgress(Math.round(event.loaded / event.total * 100)) }
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText) as { ok?: boolean; attachment?: { id: string; name: string; mime: string; size: number; kind: string }; error?: string }
          if (xhr.status >= 200 && xhr.status < 300 && data.attachment) resolvePromise({ ok: true, attachment: data.attachment })
          else reject(new ApiError(data.error ?? `Upload failed (${xhr.status})`, 'http', xhr.status))
        } catch { reject(new ApiError('Invalid server response', 'invalid-response')) }
      }
      xhr.onerror = () => reject(new ApiError('Network request failed', 'network'))
      xhr.send(form)
    })
  },
  supportAttachmentUrl: (ticketId: string, attachmentId: string) => `${base()}/api/support/tickets/${encodeURIComponent(ticketId)}/attachments/${encodeURIComponent(attachmentId)}`,
  supportResolve: (key: string, ticketId: string) => request<{ ok: boolean }>(`/api/support/tickets/${encodeURIComponent(ticketId)}/resolve`, { method: 'POST', key: key || undefined, body: {} }),
  supportClose: (key: string, ticketId: string) => request<{ ok: boolean }>(`/api/support/tickets/${encodeURIComponent(ticketId)}/close`, { method: 'POST', key: key || undefined, body: {} }),
  supportReopen: (key: string, ticketId: string) => request<{ ok: boolean }>(`/api/support/tickets/${encodeURIComponent(ticketId)}/reopen`, { method: 'POST', key: key || undefined, body: {} }),
  storeStockList: (key: string, productId: string) => request<{ ok: boolean; threshold: number; counts: { available: number; reserved: number; sold: number; disabled: number }; codes: StockCodeItem[] }>(`/api/store/stock?productId=${encodeURIComponent(productId)}`, { key }),
  storeStockManage: (key: string, id: string, action: 'disable' | 'enable' | 'delete') => request<{ ok: boolean }>('/api/store/stock/manage', { method: 'POST', key, body: { id, action } }),
  storeSetThreshold: (key: string, productId: string, threshold: number) => request<{ ok: boolean; threshold: number }>('/api/store/products/threshold', { method: 'POST', key, body: { productId, threshold } }),
  workspaceProject: (key: string, project: Record<string, unknown>) => request<{ ok: boolean; id: string }>('/api/workspace/project', { method: 'POST', key, body: project }),
  workspaceScript: (key: string, script: Record<string, unknown>) => request<{ ok: boolean; id: string }>('/api/workspace/script', { method: 'POST', key, body: script }),
  workspaceKeys: (key: string, projectId: string, keys: Array<Record<string, unknown>>) => request<{ ok: boolean; count: number }>('/api/workspace/keys', { method: 'POST', key, body: { projectId, keys } }),
  workspaceDelete: (key: string, kind: 'project' | 'script' | 'key', id: string) => request<{ ok: boolean }>('/api/workspace/delete', { method: 'POST', key, body: { kind, id } }),
  sendRequest: (baseUrl: string, body = '', verifyToken?: string) => request<{ ok: boolean }>('/api/request', { method: 'POST', body: { baseUrl, body }, verifyToken }),
  saveProjectSettings: (key: string, projectId: string, settings: Record<string, unknown>) => request<{ ok: boolean; lootlabsConfigured: boolean; linkvertiseConfigured: boolean; externalKeySystemConfigured?: boolean; keySystemEnabled?: boolean; maxSessions?: number; hasCustomKeyUi?: boolean; customKeyUiUpdatedAt?: number | null; keyPrefix?: string; keyUiEnabled?: boolean; keyUiTitle?: string; keyUiDescription?: string; keyUiPlaceholder?: string; keyUiGetButtonText?: string; keyUiRedeemButtonText?: string; hasKeyUiIcon?: boolean; keyUiIconUpdatedAt?: number | null }>('/api/project/settings', { method: 'POST', key, body: { projectId, ...settings } }),
  rolloutScript: (key: string, scriptId: string, versionId: string, percent: number) => request<{ ok: boolean; activeVersionId: string; rolloutPercent: number }>('/api/script/rollout', { method: 'POST', key, body: { scriptId, versionId, percent } }),
  rollbackScript: (key: string, scriptId: string) => request<{ ok: boolean; activeVersionId: string; rolloutPercent: number }>('/api/script/rollback', { method: 'POST', key, body: { scriptId } }),
  webhooks: (key: string, projectId: string) => request<{ webhook: { url: string; events: string; enabled: number; template?: string; updated_at: number; secret_configured: number } | null; deliveries: { id: string; event: string; status: string; created_at: number }[] }>(`/api/webhooks?projectId=${encodeURIComponent(projectId)}`, { key }),
  testWebhook: (key: string, projectId: string) => request<{ ok: boolean; status: string }>('/api/webhooks/test', { method: 'POST', key, body: { projectId } }),
  saveWebhook: (key: string, projectId: string, url: string, events: string, secret: string, enabled: boolean) => request<{ ok: boolean }>('/api/webhooks', { method: 'POST', key, body: { projectId, url, events, secret, enabled } }),
  startReward: (key: string, projectId: string, provider: 'LootLabs' | 'Linkvertise' | 'Custom', settings: Record<string, unknown> = {}) => request<{ sessionId: string; rewardUrl: string; getkeyUrl: string; lockerUrl: string; callback: string }>('/api/reward/start', { method: 'POST', key, body: { projectId, provider, ...settings } }),
  ownerAssignPlan: (key: string, userId: string, plan: string, opts: { months?: number; expiresAt?: number | null; hours?: number } = {}) => request<{ ok: boolean; plan?: string; planExpiresAt?: number | null }>('/api/owner/assign-plan', { method: 'POST', key, body: { userId, plan, ...opts } }),
  ownerPromos: (key: string) => request<{ promos: Array<{ id: string; code: string; plan: string; duration_days: number; max_uses: number; used_count: number; active: number; expires_at: number | null; created_at: number }> }>('/api/owner/promos', { key }),
  ownerCreatePromo: (key: string, body: { code: string; plan: string; durationDays?: number; maxUses: number; expiresAt?: number | null }) => request<{ ok: boolean; promo: { id: string; code: string; plan: string; duration_days: number; max_uses: number; used_count: number; active: number; expires_at: number | null; created_at: number } }>('/api/owner/promos', { method: 'POST', key, body }),
  ownerDeletePromo: (key: string, id: string) => request<{ ok: boolean }>(`/api/owner/promos/${encodeURIComponent(id)}`, { method: 'DELETE', key }),
  redeemPromo: (key: string, code: string) => request<{ ok: boolean; plan: string; planExpiresAt: number | null; code: string }>('/api/account/redeem-promo', { method: 'POST', key, body: { code } }),
  ownerGenerateKey: (key: string, userId: string, plan: string, hours = 24, label = '', opts: { scopes?: string[]; createServiceAccount?: boolean; name?: string } = {}) => request<{ key: string; keyId?: string; plan: string; expiresAt?: number | null; userId?: string }>('/api/owner/generate-key', { method: 'POST', key, body: { userId, plan, hours, label, ...opts } }),
  ownerApiKeys: (key: string) => request<{ keys: RemoteApiKey[] }>('/api/owner/api-keys', { key }),
  ownerRevokeApiKey: (key: string, id: string) => request<{ ok: boolean }>('/api/owner/api-keys/revoke', { method: 'POST', key, body: { id } }),
  ownerExtendApiKey: (key: string, id: string, hours: number) => request<{ ok: boolean; expiresAt?: number }>('/api/owner/api-keys/extend', { method: 'POST', key, body: { id, hours } }),
  ownerSuspendUser: (key: string, userId: string, suspended: boolean) => request<{ ok: boolean; suspended?: boolean }>('/api/owner/users/suspend', { method: 'POST', key, body: { userId, suspended } }),
  ownerRotateUserKey: (key: string, userId: string) => request<{ ok: boolean; apiKey?: string }>('/api/owner/users/rotate-key', { method: 'POST', key, body: { userId } }),
  ownerAdminGrants: (key: string) => request<{ grants: Array<{ user_id: string; permissions: string; granted_by?: string; expires_at?: number | null; user_name?: string }> }>('/api/owner/admin-grants', { key }),
  ownerSetAdminGrant: (key: string, userId: string, permissions: string[], expiresAt?: number | null) => request<{ ok: boolean }>('/api/owner/admin-grants', { method: 'POST', key, body: { userId, permissions, expiresAt } }),
  ownerAuditLog: (key: string) => request<{ log: Array<{ id: string; actor_id: string; actor_name?: string; action: string; target_type?: string; target_id?: string; detail?: string; created_at: number }> }>('/api/owner/audit-log', { key }),
  myApiKeys: (key: string) => request<{ keys: RemoteApiKey[] }>('/api/me/api-keys', { key }),
  createMyApiKey: (key: string, label: string, hours?: number | null) => request<{ key: string; expiresAt?: number | null }>('/api/me/api-keys', { method: 'POST', key, body: { label, hours } }),
  revokeMyApiKey: (key: string, id: string) => request<{ ok: boolean }>('/api/me/api-keys/revoke', { method: 'POST', key, body: { id } }),
  myLoginEvents: (key: string) => request<{ events: Array<{ id: string; method: string; ip: string; user_agent: string; created_at: number }> }>('/api/me/login-events', { key }),
  ownerExtendKey: (key: string, value: string, hours: number) => request<{ ok: boolean }>('/api/owner/extend-key', { method: 'POST', key, body: { key: value, hours } }),
  ownerMessages: (key: string) => request<{ messages: RemoteMessage[] }>('/api/owner/messages', { key }),
  ownerReadMessage: (key: string, id: string) => request<{ ok: boolean }>('/api/owner/messages/read', { method: 'POST', key, body: { id } }),
  ownerLinkDiscord: (key: string, discordId: string) => request<{ ok: boolean }>('/api/owner/link-discord', { method: 'POST', key, body: { discordId } }),
  changePassword: (key: string, current: string, next: string) => request<{ ok: boolean }>('/api/account/password', { method: 'POST', key, body: { current, next } }),
  updateProfile: (key: string, name: string, email: string) => request<{ ok: boolean }>('/api/account/profile', { method: 'POST', key, body: { name, email } }),
  twoFactorStatus: (key: string) => request<{ enabled: boolean }>('/api/account/2fa', { key }),
  twoFactorSetup: (key: string) => request<{ secret: string; otpauth: string }>('/api/account/2fa/setup', { method: 'POST', key, body: {} }),
  twoFactorEnable: (key: string, code: string) => request<{ ok: boolean }>('/api/account/2fa/enable', { method: 'POST', key, body: { code } }),
  twoFactorDisable: (key: string, code: string) => request<{ ok: boolean }>('/api/account/2fa/disable', { method: 'POST', key, body: { code } }),
  ownerResetTwoFactor: (key: string, userId: string) => request<{ ok: boolean }>('/api/owner/users/reset-2fa', { method: 'POST', key, body: { userId } }),
  passkeyLoginOptions: () => request<{ challenge: string; rpId: string; timeout: number; userVerification: string; token: string }>('/api/auth/passkey/login/options', { method: 'POST', body: {} }),
  passkeyLogin: (input: { token: string; remember: boolean; response: Record<string, unknown> }) => request<{ apiKey: string; user: RemoteUser }>('/api/auth/passkey/login', { method: 'POST', body: input }),
  passkeyRegisterOptions: (key: string) => request<{ challenge: string; rp: { id: string; name: string }; user: { id: string; name: string; displayName: string }; pubKeyCredParams: Array<{ type: string; alg: number }>; timeout: number; attestation: string; authenticatorSelection: Record<string, unknown>; excludeCredentials: Array<{ type: string; id: string; transports?: string[] }>; token: string }>('/api/account/passkeys/register/options', { method: 'POST', key, body: {} }),
  passkeyRegister: (key: string, input: { token: string; name: string; response: Record<string, unknown> }) => request<{ ok: boolean }>('/api/account/passkeys/register', { method: 'POST', key, body: input }),
  passkeys: (key: string) => request<{ passkeys: Array<{ id: string; name: string; transports: string; created_at: number; last_used_at: number | null }> }>('/api/account/passkeys', { key }),
  deletePasskey: (key: string, id: string) => request<{ ok: boolean }>('/api/account/passkeys/delete', { method: 'POST', key, body: { id } }),
  billingSubscription: (key: string) => request<{ configured: boolean; available: string[]; subscription: { plan: string; status: string; current_period_end: number | null; cancel_at_period_end: number } | null; invoices: Array<{ id: string; plan: string; amount_minor: number; currency: string; status: string; period_start: number | null; period_end: number | null; hosted_invoice_url: string; created_at: number }> }>('/api/billing/subscription', { key }),
  billingCheckout: (key: string, plan: string) => request<{ url: string }>('/api/billing/checkout', { method: 'POST', key, body: { plan } }),
  ownerCreateUser: (key: string, name: string, email: string, password: string, role: string, plan: string) => request<{ user: RemoteUser }>('/api/owner/create-user', { method: 'POST', key, body: { name, email, password, role, plan } }),
  ownerUpdateUser: (key: string, userId: string, patch: { name?: string; email?: string; role?: string; plan?: string; planExpiresAt?: number | null }) => request<{ ok: boolean }>('/api/owner/update-user', { method: 'POST', key, body: { userId, ...patch } }),
  ownerResetPassword: (key: string, userId: string, password: string) => request<{ ok: boolean }>('/api/owner/reset-password', { method: 'POST', key, body: { userId, password } }),
  ownerDeleteUser: (key: string, userId: string) => request<{ ok: boolean }>('/api/owner/delete-user', { method: 'POST', key, body: { userId } }),
  ownerResetWorkspace: (key: string, userId: string) => request<{ ok: boolean }>('/api/owner/users/reset-workspace', { method: 'POST', key, body: { userId } }),
  ownerResetAllHwids: (key: string) => request<{ ok: boolean }>('/api/owner/reset-all-hwids', { method: 'POST', key, body: {} }),
  fetchUpdates: async () => (await request<{ updates: RemoteUpdate[] }>('/api/updates')).updates,
  createPurchaseRequest: (key: string, input: { plan: string; months: number; paymentRef: string; discordId: string }) => request<{ ok: boolean; id: string }>('/api/purchase-request', { method: 'POST', key, body: input }),
  myPurchaseRequests: (key: string) => request<{ requests: RemotePurchaseRequest[] }>('/api/purchase-requests', { key }),
  walletList: (key: string) => request<{ entries: WalletEntry[] }>('/api/wallet', { key }),
  walletAdd: (key: string, licenseKey: string, label = '') => request<{ ok: boolean; id: string }>('/api/wallet/add', { method: 'POST', key, body: { key: licenseKey, label } }),
  walletRemove: (key: string, id: string) => request<{ ok: boolean }>('/api/wallet/remove', { method: 'POST', key, body: { id } }),
  uploadPurchaseSlip: async (key: string, purchaseId: string, file: File) => {
    const form = new FormData()
    form.append('slip', file)
    const response = await fetch(`${base()}/api/purchase-request/${encodeURIComponent(purchaseId)}/slip`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'x-lc-request': '1' }, credentials: 'include', body: form })
    const data = await response.json().catch(() => null) as { ok?: boolean; verified?: boolean; reason?: string; error?: string } | null
    if (!response.ok) throw new ApiError(data?.error ?? data?.reason ?? `Slip upload failed (${response.status})`, 'http', response.status)
    return data ?? { ok: false }
  },
  ownerPurchaseRequests: (key: string) => request<{ requests: RemotePurchaseRequest[] }>('/api/owner/purchase-requests', { key }),
  ownerDecidePurchase: (key: string, id: string, decision: 'approve' | 'reject', months?: number) => request<{ ok: boolean }>('/api/owner/purchase-requests/decide', { method: 'POST', key, body: { id, decision, months } }),
  fetchBugReports: (key: string) => request<{ reports: RemoteBugReport[] }>('/api/bug-reports', { key }),
  resetHwid: (key: string, licenseKey: string) => request<{ ok: boolean; alreadyUnbound?: boolean }>('/api/key/reset-hwid', { method: 'POST', key, body: { key: licenseKey } }),
  kickKeySessions: (key: string, licenseKey: string, hwid = '') => request<{ ok: boolean; ended: number }>('/api/key/kick', { method: 'POST', key, body: { key: licenseKey, ...(hwid ? { hwid } : {}) } }),
  createTestKeys: (key: string, projectId: string, amount: number, hours: number | null) => request<{ keys: string[]; expiresAt: number | null }>('/api/key/test-generate', { method: 'POST', key, body: { projectId, amount, hours } }),
  migrateProject: (key: string, projectId: string, payload: { keys: Array<Record<string, unknown>>; scripts?: Array<Record<string, unknown>>; reissue: boolean }) => request<{ ok: boolean; inserted: number; skipped: number; scriptsCreated: number; mappings: Array<{ oldValue: string; newValue: string }> }>('/api/project/migrate', { method: 'POST', key, body: { projectId, ...payload } }),
  createAgency: (key: string, name: string) => request<{ ok: boolean; id: string }>('/api/agency', { method: 'POST', key, body: { name } }),
  agency: (key: string) => request<{ agency: { id: string; name: string }; clients: Array<{ id: string; user_id: string; label: string; user_name: string | null; user_plan: string | null; projectCount: number; activeKeys: number }>; invoices: Array<{ id: string; plan: string; months: number; status: string; payment_ref: string; created_at: number }> }>('/api/agency', { key }),
  agencyAddClient: (key: string, agencyId: string, userId: string, label = '') => request<{ ok: boolean; id: string }>('/api/agency/clients', { method: 'POST', key, body: { agencyId, userId, label } }),
  agencyRemoveClient: (key: string, agencyId: string, id: string) => request<{ ok: boolean }>('/api/agency/clients/remove', { method: 'POST', key, body: { agencyId, id } }),
  agencyInvoice: (key: string, agencyId: string, plan: string, months: number, clientUserIds: string[]) => request<{ ok: boolean; id: string; paymentRef: string }>('/api/agency/invoices', { method: 'POST', key, body: { agencyId, plan, months, clientUserIds } }),
  journeys: (key: string, projectId: string) => request<{ journeys: Array<{ id: string; project_id: string; name: string; trigger_type: string; message: string; enabled: number; created_at: number }> }>(`/api/journeys?projectId=${encodeURIComponent(projectId)}`, { key }),
  createJourney: (key: string, projectId: string, journey: { name: string; trigger: string; message: string }) => request<{ ok: boolean; id: string }>('/api/journeys', { method: 'POST', key, body: { projectId, ...journey } }),
  toggleJourney: (key: string, id: string, enabled: boolean) => request<{ ok: boolean }>('/api/journeys/toggle', { method: 'POST', key, body: { id, enabled } }),
  deleteJourney: (key: string, id: string) => request<{ ok: boolean }>('/api/journeys/delete', { method: 'POST', key, body: { id } }),
  keySessions: (key: string, licenseKey: string) => request<{ sessions: Array<{ id: string; script_id: string; hwid: string; ip: string; place_id: number; username: string; executor: string; started_at: number; last_seen_at: number; ended_at: number | null }> }>(`/api/key/sessions?key=${encodeURIComponent(licenseKey)}`, { key }),
  keyTimeline: (key: string, licenseKey: string) => request<{ events: Array<{ status: string; reason: string; hwid: string; ip: string; place_id: number; created_at: number }> }>(`/api/key/timeline?key=${encodeURIComponent(licenseKey)}`, { key }),
  analytics: (key: string, days = 30) => request<AnalyticsData>(`/api/analytics?days=${days}`, { key }),
  publicStore: (slug: string) => request<{ store: { id: string; slug: string; name: string; logo: string; currency: string; payments: { stripe: boolean; paypal: boolean; slip: boolean } }; products: RemoteStoreProduct[] }>(`/api/store/${encodeURIComponent(slug)}`),
  publicProduct: (slug: string, id: string) => request<{ store: { id: string; slug: string; name: string; logo: string; currency: string; payments: { stripe: boolean; paypal: boolean; slip: boolean } }; product: RemoteStoreProduct }>(`/api/store/${encodeURIComponent(slug)}/product/${encodeURIComponent(id)}`),
  createStoreOrder: (slug: string, input: { productId: string; quantity: number; form: Record<string, string>; method: string; couponCode?: string }) => request<{ ok: boolean; orderId: string; receiptToken: string; checkoutUrl?: string; approveUrl?: string; bankInfo?: string; delivered?: boolean }>(`/api/store/${encodeURIComponent(slug)}/orders`, { method: 'POST', body: input }),
  couponPreview: (slug: string, input: { productId: string; quantity: number; couponCode: string }) => request<{ ok: boolean; discountMinor: number; amountMinor: number; couponCode: string }>(`/api/store/${encodeURIComponent(slug)}/coupon-preview`, { method: 'POST', body: input }),
  storeCoupons: (key: string) => request<{ coupons: Coupon[] }>('/api/store/coupons', { key }),
  createCoupon: (key: string, input: { code: string; percentOff: number; fixedOffMinor: number; maxUses: number; minSpendMinor: number; expiresAt: number | null }) => request<{ ok: boolean; id: string }>('/api/store/coupons', { method: 'POST', key, body: input }),
  deleteCoupon: (key: string, id: string) => request<{ ok: boolean }>('/api/store/coupons/delete', { method: 'POST', key, body: { id } }),
  storeAnalytics: (key: string, days = 30) => request<StoreAnalytics>(`/api/store/analytics?days=${days}`, { key }),
  storeReceipt: (slug: string, orderId: string, token: string) => request<{ order: { id: string; status: string; method: string; amountMinor: number; currency: string; quantity: number; createdAt?: number; paidAt?: number | null; deliveredAt?: number | null }; delivered: string[] }>(`/api/store/${encodeURIComponent(slug)}/order/${encodeURIComponent(orderId)}?t=${encodeURIComponent(token)}`),
  captureStoreOrder: (slug: string, orderId: string, receiptToken: string) => request<{ ok: boolean; delivered?: boolean; receiptToken?: string }>(`/api/store/${encodeURIComponent(slug)}/order/${encodeURIComponent(orderId)}/capture`, { method: 'POST', headers: receiptToken ? { 'x-receipt-token': receiptToken } : {}, body: {} }),
  pendingStoreOrder: (slug: string) => request<{ orderId: string }>(`/api/store/${encodeURIComponent(slug)}/pending-order`),
  storeRecoverOrder: (slug: string, orderId: string, proof: string) => request<{ ok: boolean; orderId: string; receiptToken: string }>(`/api/store/${encodeURIComponent(slug)}/order-recover`, { method: 'POST', body: { orderId, proof } }),
  uploadStoreSlip: async (slug: string, orderId: string, receiptToken: string, file: File) => {
    const form = new FormData()
    form.append('slip', file)
    const response = await fetch(`${base()}/api/store/${encodeURIComponent(slug)}/order/${encodeURIComponent(orderId)}/slip`, { method: 'POST', headers: { 'x-receipt-token': receiptToken }, credentials: 'include', body: form })
    const data = await response.json().catch(() => null) as { ok?: boolean; review?: boolean; reason?: string; error?: string } | null
    if (!response.ok) throw new ApiError(data?.error ?? `Slip upload failed (${response.status})`, 'http', response.status)
    return data ?? { ok: false }
  },
  myStore: (key: string) => request<{ store: Record<string, unknown> | null; products?: Array<Record<string, unknown>>; payments?: unknown }>('/api/store/mine', { key }),
  createStore: (key: string, input: { slug: string; name: string; logo: string; currency: string }) => request<{ ok: boolean; id: string; slug: string }>('/api/store', { method: 'POST', key, body: input }),
  updateStore: (key: string, input: { name?: string; logo?: string; bankInfo?: string }) => request<{ ok: boolean }>('/api/store/update', { method: 'POST', key, body: input }),
  storePaymentSettings: (key: string, input: Record<string, string>) => request<{ ok: boolean }>('/api/store/payment-settings', { method: 'POST', key, body: input }),
  createStoreProduct: (key: string, input: Record<string, unknown>) => request<{ ok: boolean; id: string }>('/api/store/products', { method: 'POST', key, body: input }),
  deleteStoreProduct: (key: string, id: string) => request<{ ok: boolean }>('/api/store/products/delete', { method: 'POST', key, body: { id } }),
  updateStoreProduct: (key: string, input: Record<string, unknown>) => request<{ ok: boolean }>('/api/store/products/update', { method: 'POST', key, body: input }),
  duplicateStoreProduct: (key: string, id: string) => request<{ ok: boolean; id: string }>('/api/store/products/duplicate', { method: 'POST', key, body: { id } }),
  addStoreStock: (key: string, productId: string, codesText: string) => request<{ ok: boolean; added: number; skipped: number }>('/api/store/stock', { method: 'POST', key, body: { productId, codesText } }),
  storeOrders: (key: string) => request<{ orders: RemoteStoreOrder[] }>('/api/store/orders', { key }),
  setStoreOrderStatus: (key: string, id: string, action: string) => request<{ ok: boolean }>('/api/store/orders/status', { method: 'POST', key, body: { id, action } }),
  refundStoreOrder: (key: string, id: string, reason: string) => request<{ ok: boolean; frozenKeys: number }>('/api/store/orders/refund', { method: 'POST', key, body: { id, reason } }),
  storeOrderEvidence: (key: string, id: string) => request<{ evidence: Record<string, unknown> }>(`/api/store/orders/evidence?id=${encodeURIComponent(id)}`, { key }),
  ownerStores: (key: string) => request<{ stores: Array<Record<string, unknown>> }>('/api/owner/stores', { key }),
  ownerSetStoreStatus: (key: string, id: string, status: string, reason = '') => request<{ ok: boolean }>('/api/owner/stores/status', { method: 'POST', key, body: { id, status, reason } }),
  ownerRemoveProduct: (key: string, id: string, reason = '') => request<{ ok: boolean }>('/api/owner/products/remove', { method: 'POST', key, body: { id, reason } }),
  ownerModerationLog: (key: string) => request<{ log: Array<Record<string, unknown>> }>('/api/owner/moderation-log', { key }),
  setBugReportStatus: (key: string, id: string, status: 'open' | 'resolved') => request<{ ok: boolean }>('/api/bug-reports/status', { method: 'POST', key, body: { id, status } }),
  deleteBugReport: (key: string, id: string) => request<{ ok: boolean }>('/api/bug-reports/delete', { method: 'POST', key, body: { id } }),
  ownerPublishUpdate: (key: string, post: { title: string; body: string; image: string }) => request<{ ok: boolean; update: RemoteUpdate }>('/api/owner/updates', { method: 'POST', key, body: post }),
  ownerDeleteUpdate: (key: string, id: string) => request<{ ok: boolean }>('/api/owner/updates/delete', { method: 'POST', key, body: { id } }),
  keyLookup: (key: string, licenseKey: string) => request<{ ok: boolean; key: { masked: string; projectId: string; projectName: string; status: string; plan: string; tier: string; isTest: boolean; hwidBound: boolean; hwidMasked: string | null; expiresAt: number | null; executions: number; createdAt: number; originOrderId: string; firstUsedAt: number | null; lastUsedAt: number | null; lastStatus: string | null } }>('/api/key/lookup', { method: 'POST', key, body: { key: licenseKey } }),
  ownerSharingFlags: (key: string) => request<{ flags: Array<{ id: string; projectId: string; projectName: string; masked: string; status: string; hwidMasked: string | null; sharingScore: number; flagReason: string; flaggedAt: number; originOrderId: string }> }>('/api/owner/sharing-flags', { key }),
  ownerSharingAction: (key: string, keyId: string, action: 'ban' | 'reset' | 'clear') => request<{ ok: boolean }>('/api/owner/sharing-flags/action', { method: 'POST', key, body: { keyId, action } }),
  keyCheck: (key: string, scriptId: string, hwid = '') => request<{ status: string; auth_expire?: number; signature: string; token?: string; features?: string[]; entitlements?: string[]; config?: Record<string, string | number | boolean>; configVersion?: number; reason?: string; announcements?: string[]; scriptVersion?: string }>(`/api/key/check?key=${encodeURIComponent(key)}&scriptid=${encodeURIComponent(scriptId)}&hwid=${encodeURIComponent(hwid)}`),
  loaderUrl: (scriptId: string) => `${base() || (typeof window !== 'undefined' ? window.location.origin : '')}/l/${encodeURIComponent(scriptId)}`,
  bundleUrl: (projectId: string) => `${base() || (typeof window !== 'undefined' ? window.location.origin : '')}/l/${encodeURIComponent(projectId)}/all`,
  rewardUrl: (sessionId: string) => `${base()}/reward/${encodeURIComponent(sessionId)}`,
  placeIds: parsePlaceIds,
}
