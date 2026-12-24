import { useEffect, useRef } from 'react'

const TARGETS = 'button, a[href], select, summary, input, textarea, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="option"], [role="menuitem"], [role="slider"], .mobile-tab, .account-tab, .custom-checkbox, .multi-option, .file-upload, .storefront-card, .slide-pay, .feature-showcase, .feature-link, .storefront-slip-upload'

const IDLE_SIZE = 34
const FRAME_MAX_W = 400
const FRAME_MAX_H = 80
const MAGNET_STRENGTH = 0.28
const MAGNET_MAX_PULL = 16

export function MagneticCursor() {
  const outerRef = useRef<HTMLDivElement>(null)
  const ringRef = useRef<HTMLDivElement>(null)
  const dotRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (window.matchMedia('(pointer: coarse)').matches || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const outer = outerRef.current
    const ring = ringRef.current
    const dot = dotRef.current
    if (!outer || !ring || !dot) return

    let pointerX = -100
    let pointerY = -100
    let targetX = -100
    let targetY = -100
    let targetW = IDLE_SIZE
    let targetH = IDLE_SIZE
    let targetR = IDLE_SIZE / 2
    let ringX = -100
    let ringY = -100
    let ringW = IDLE_SIZE
    let ringH = IDLE_SIZE
    let ringR = IDLE_SIZE / 2
    let dotX = -100
    let dotY = -100
    let ringScale = 1
    let dotOpacity = 1
    let hovering = false
    let pressed = false
    let visible = false
    let frame = 0
    let lastTime = performance.now()
    let scrollQueued = false

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick)
      const dt = Math.min((now - lastTime) / 1000, 0.05)
      lastTime = now

      const ringAlpha = 1 - Math.exp(-20 * dt)
      const dotAlpha = 1 - Math.exp(-42 * dt)
      const morphAlpha = 1 - Math.exp(-18 * dt)

      ringX += (targetX - ringX) * ringAlpha
      ringY += (targetY - ringY) * ringAlpha
      ringW += (targetW - ringW) * morphAlpha
      ringH += (targetH - ringH) * morphAlpha
      ringR += (targetR - ringR) * morphAlpha
      dotX += (pointerX - dotX) * dotAlpha
      dotY += (pointerY - dotY) * dotAlpha

      const targetScale = pressed ? (hovering ? 0.96 : 0.85) : 1
      ringScale += (targetScale - ringScale) * morphAlpha

      const targetDotOpacity = hovering ? 0 : 1
      dotOpacity += (targetDotOpacity - dotOpacity) * morphAlpha

      outer.style.opacity = visible ? '1' : '0'
      ring.style.width = `${ringW}px`
      ring.style.height = `${ringH}px`
      ring.style.borderRadius = `${ringR}px`
      ring.style.transform = `translate3d(${ringX}px, ${ringY}px, 0) translate(-50%, -50%) scale(${ringScale})`
      dot.style.opacity = `${dotOpacity}`
      dot.style.transform = `translate3d(${dotX}px, ${dotY}px, 0) translate(-50%, -50%)`
    }
    frame = requestAnimationFrame(tick)

    const measureHit = (hit: Element, rawX: number, rawY: number, nearPad = 16) => {
      const uploadLabel = hit.closest('.file-upload, .storefront-slip-upload')
      const checkBox = hit.closest('.custom-checkbox')?.querySelector('.checkbox-box') ?? null
      const sliderBox = hit instanceof HTMLInputElement && hit.type === 'range' ? hit.closest('.custom-slider') : null
      const frameEl = checkBox ?? uploadLabel ?? sliderBox ?? hit
      const rect = frameEl.getBoundingClientRect()
      const hitRect = hit.getBoundingClientRect()
      const within = (r: DOMRect) => r.width > 0 && r.height > 0 && rawX >= r.left - nearPad && rawX <= r.right + nearPad && rawY >= r.top - nearPad && rawY <= r.bottom + nearPad
      if (!within(rect) && !within(hitRect)) return null
      const centerX = rect.left + rect.width / 2
      const centerY = rect.top + rect.height / 2
      const inputType = hit instanceof HTMLInputElement ? hit.type : ''
      const isRange = inputType === 'range'
      const isTextbox = (hit.tagName === 'INPUT' && inputType !== 'file' && !isRange) || hit.tagName === 'TEXTAREA'
      const productCard = hit.closest('.storefront-card')
      const docsCard = hit.closest('.docs-home-card, .docs-journey-step')
      const isSelect = hit.tagName === 'SELECT' || hit.classList.contains('select-trigger') || hit.getAttribute('aria-haspopup') === 'listbox'
      const isButtonLike = ((hit.tagName === 'BUTTON' && !hit.classList.contains('select-trigger')) || hit.tagName === 'A' || hit.classList.contains('slide-pay')) && rect.height <= FRAME_MAX_H
      const featureCard = hit.closest('.feature-showcase, .feature-link')
      const overviewCard = hit.closest('.stat-card, .project-list-item, .profile-card')
      if (checkBox || isTextbox || isSelect || uploadLabel || productCard || docsCard || featureCard || overviewCard || isRange || isButtonLike || (!isRange && rect.width <= FRAME_MAX_W && rect.height <= FRAME_MAX_H)) {
        const pad = 6
        const w = rect.width + pad * 2
        const h = rect.height + pad * 2
        const computedRadius = parseFloat(getComputedStyle(frameEl).borderRadius)
        const r = Number.isFinite(computedRadius) ? Math.min(computedRadius + pad * 0.5, Math.min(w, h) / 2) : 10
        return { hit, w, h, r, magX: centerX, magY: centerY }
      }
      const pullX = (centerX - rawX) * MAGNET_STRENGTH
      const pullY = (centerY - rawY) * MAGNET_STRENGTH
      const pullDist = Math.hypot(pullX, pullY)
      const pullScale = pullDist > MAGNET_MAX_PULL ? MAGNET_MAX_PULL / pullDist : 1
      const size = Math.min(64, Math.max(48, Math.min(rect.width, rect.height) + 18))
      return { hit, w: size, h: size, r: size / 2, magX: rawX + pullX * pullScale, magY: rawY + pullY * pullScale }
    }

    const resolveHit = (rawX: number, rawY: number, nearPad = 16) => {
      const element = document.elementFromPoint(rawX, rawY)
      if (!element) return null
      let hit = element.closest(TARGETS)
      if (!hit) {
        for (const stacked of document.elementsFromPoint(rawX, rawY)) {
          const stackedHit = stacked.closest(TARGETS)
          if (stackedHit && (stackedHit.contains(element) || element.contains(stackedHit))) { hit = stackedHit; break }
        }
      }
      return hit ? measureHit(hit, rawX, rawY, nearPad) : null
    }

    const onMove = (event: PointerEvent) => {
      const element = event.target as Element | null
      const rawX = event.clientX
      const rawY = event.clientY
      let magX = rawX
      let magY = rawY
      let nextW = IDLE_SIZE
      let nextH = IDLE_SIZE
      let nextR = IDLE_SIZE / 2
      hovering = false

      const measured = resolveHit(rawX, rawY)
      if (measured) {
        hovering = true
        nextW = measured.w
        nextH = measured.h
        nextR = measured.r
        magX = measured.magX
        magY = measured.magY
      }

      const overText = !hovering && element instanceof Element && !!element.closest('p, h1, h2, h3, h4, li, td, th, pre, code, blockquote')
      const overGraph = element instanceof Element && !!element.closest('.chart-wrap, .analytics-bars')

      if (!visible) {
        ringX = magX
        ringY = magY
        ringW = nextW
        ringH = nextH
        ringR = nextR
        dotX = rawX
        dotY = rawY
      }

      pointerX = rawX
      pointerY = rawY
      targetX = magX
      targetY = magY
      targetW = nextW
      targetH = nextH
      targetR = nextR
      visible = !overText && !overGraph
    }

    const onDown = () => {
      pressed = true
    }
    const onUp = () => {
      pressed = false
    }
    const onLeave = () => {
      visible = false
      hovering = false
      pressed = false
    }

    const onScroll = () => {
      if (scrollQueued || pointerX < 0) return
      scrollQueued = true
      requestAnimationFrame(() => {
        scrollQueued = false
        if (pointerX < 0) return
        const measured = resolveHit(pointerX, pointerY)
        if (measured) {
          hovering = true
          targetX = measured.magX
          targetY = measured.magY
          targetW = measured.w
          targetH = measured.h
          targetR = measured.r
          visible = true
        } else {
          hovering = false
          targetX = pointerX
          targetY = pointerY
          targetW = IDLE_SIZE
          targetH = IDLE_SIZE
          targetR = IDLE_SIZE / 2
          const underPointer = document.elementFromPoint(pointerX, pointerY)
          visible = !!underPointer && !underPointer.closest('p, h1, h2, h3, h4, li, td, th, pre, code, blockquote') && !underPointer.closest('.chart-wrap, .analytics-bars')
        }
      })
    }

    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('scroll', onScroll, { passive: true, capture: true })
    window.addEventListener('resize', onScroll, { passive: true })
    window.addEventListener('pointerdown', onDown, { passive: true })
    window.addEventListener('pointerup', onUp, { passive: true })
    window.addEventListener('pointercancel', onUp, { passive: true })
    window.addEventListener('blur', onLeave)
    document.documentElement.addEventListener('pointerleave', onLeave)

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('scroll', onScroll, { capture: true })
      window.removeEventListener('resize', onScroll)
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('blur', onLeave)
      document.documentElement.removeEventListener('pointerleave', onLeave)
    }
  }, [])

  return (
    <div ref={outerRef} className="magnetic-cursor" aria-hidden="true">
      <div ref={ringRef} className="magnetic-cursor-ring" />
      <div ref={dotRef} className="magnetic-cursor-dot" />
    </div>
  )
}
