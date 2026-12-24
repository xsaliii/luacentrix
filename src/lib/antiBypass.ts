export type TamperFindings = { strong: string[]; weak: string[] }

function isNativeFunction(fn: unknown): boolean {
  if (typeof fn !== 'function') return false
  try {
    return Function.prototype.toString.call(fn).includes('[native code]')
  } catch {
    return false
  }
}

export function detectTampering(): TamperFindings {
  const strong: string[] = []
  const weak: string[] = []
  const g = globalThis as unknown as Record<string, unknown>
  const inBrowser = typeof window !== 'undefined'
  if (inBrowser && typeof g.fetch === 'function' && !isNativeFunction(g.fetch)) strong.push('fetch')
  const xhr = g.XMLHttpRequest as { prototype?: Record<string, unknown> } | undefined
  if (inBrowser && xhr?.prototype) {
    if (typeof xhr.prototype.open === 'function' && !isNativeFunction(xhr.prototype.open)) strong.push('xhr-open')
    if (typeof xhr.prototype.send === 'function' && !isNativeFunction(xhr.prototype.send)) strong.push('xhr-send')
  }
  if (!isNativeFunction(Function.prototype.toString)) strong.push('function-tostring')
  if (!isNativeFunction(Array.prototype.push)) weak.push('array-push')
  if (!isNativeFunction(Array.prototype.forEach)) weak.push('array-foreach')
  if (typeof document !== 'undefined') {
    for (const script of Array.from(document.scripts)) {
      const src = script.getAttribute('src') ?? ''
      if (/(tampermonkey|violentmonkey|greasemonkey|firemonkey)/i.test(src)) { weak.push('manager-script'); break }
    }
  }
  return { strong, weak }
}

export function isTampered(findings: TamperFindings): boolean {
  return findings.strong.length > 0 || findings.weak.length >= 2
}

export function checkTimerAcceleration(expectedMs = 250): Promise<boolean> {
  return new Promise(resolve => {
    const start = performance.now()
    setTimeout(() => resolve(performance.now() - start < expectedMs * 0.4), expectedMs)
  })
}
