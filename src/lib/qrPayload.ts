const SESSION_ID_PATTERN = /^qr_[0-9a-f]{48}$/

export function parseQrSignInPayload(raw: string, origin = window.location.origin): string | null {
  const text = raw.trim()
  if (!text) return null
  let url: URL
  try {
    url = new URL(text, origin)
  } catch {
    return null
  }
  if (url.origin !== origin) return null
  if (url.pathname !== '/qr-login') return null
  const sessionId = url.searchParams.get('session') ?? ''
  if (!SESSION_ID_PATTERN.test(sessionId)) return null
  return sessionId
}

export function isQrSessionId(value: string): boolean {
  return SESSION_ID_PATTERN.test(value)
}
