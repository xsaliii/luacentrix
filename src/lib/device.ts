export function deviceLabel(userAgent: string): string {
  const ua = userAgent || ''
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Macintosh|Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown device'
  return `${browser} on ${os}`
}

export function deviceKind(userAgent: string): 'phone' | 'tablet' | 'desktop' {
  const ua = userAgent || ''
  if (/iPad|Tablet/.test(ua)) return 'tablet'
  if (/iPhone|Android.*Mobile|Mobile/.test(ua)) return 'phone'
  return 'desktop'
}
