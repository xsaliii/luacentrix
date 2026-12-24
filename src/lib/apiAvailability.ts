import { getApiBase, isApiConfigured } from './api'

export type AvailabilityReason = 'timeout' | 'network' | 'blocked' | 'http'
export type AvailabilityResult = { state: 'ready' | 'unavailable' | 'unconfigured'; reason?: AvailabilityReason }

export async function probeApi(fetcher: typeof fetch = fetch, timeoutMs = 5000): Promise<AvailabilityResult> {
  if (!isApiConfigured()) return { state: 'unavailable', reason: 'network' }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetcher(`${getApiBase()}/api/health`, { signal: controller.signal })
    if (!response.ok) return { state: 'unavailable', reason: 'http' }
    const data = await response.json().catch(() => null) as { ok?: boolean; discordConfigured?: boolean } | null
    if (!data || data.ok !== true) return { state: 'unavailable', reason: 'blocked' }
    return data.discordConfigured === false ? { state: 'unconfigured' } : { state: 'ready' }
  } catch {
    return { state: 'unavailable', reason: controller.signal.aborted ? 'timeout' : 'network' }
  } finally {
    clearTimeout(timer)
  }
}
