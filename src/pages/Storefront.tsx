import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { IconArrowLeft, IconArrowRight, IconBolt, IconCheck, IconClock, IconCopy, IconCreditCard, IconLock, IconMinus, IconPlus, IconReceipt, IconRefresh, IconSearch, IconShieldCheck, IconShoppingBag, IconUpload, IconX } from '@tabler/icons-react'
import PublicShell from '../components/PublicShell'
import { hashToken } from '../lib/api-core'
import { useStore, type StoreOrder, type StoreProduct, type StoreProfile } from '../lib/store'
import { Badge, Button, Card, EmptyState, ErrorText, TextInput, errorMessage, formatDate, formatNumber, useNotify } from '../components/ui'
import { api, isApiConfigured, type RemoteStoreProduct } from '../lib/api'

type ViewProduct = { id: string; type: string; title: string; description: string; priceMinor: number; currency: string; image: string; fields: Array<{ key: string; label: string; required?: boolean }>; soldCount: number; stock: number | null; dropStart?: number | null; dropEnd?: number | null; dropState?: string }
type ViewStore = { slug: string; name: string; logo: string; currency: string; payments: { stripe: boolean; paypal: boolean; slip: boolean } }

function money(minor: number, currency: string): string {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100)
}

function typeLabel(type: string): string {
  return type === 'license' ? 'License key' : type === 'code' ? 'Stock code' : 'Service'
}

function StoreHeader({ store, productCount }: { store: ViewStore; productCount: number }) {
  return <div className="storefront-head">
    {store.logo ? <img className="storefront-logo" src={store.logo} alt="" /> : <span className="storefront-logo-fallback" aria-hidden="true">{store.name.slice(0, 1).toUpperCase()}</span>}
    <div className="storefront-head-copy">
      <p className="section-kicker">Store</p>
      <h1>{store.name}</h1>
      <div className="storefront-head-meta">
        <span className="storefront-chip"><span className="status-dot" />Open</span>
        <span className="storefront-chip">{productCount} product{productCount === 1 ? '' : 's'}</span>
      </div>
    </div>
  </div>
}

function StorefrontSkeleton() {
  return <div className="storefront-shell" aria-busy="true" aria-label="Loading store">
    <div className="storefront-head"><span className="storefront-logo-fallback storefront-skeleton-box" /><div className="storefront-head-copy"><span className="storefront-skeleton-line storefront-skeleton-kicker" /><span className="storefront-skeleton-line storefront-skeleton-title" /></div></div>
    <div className="storefront-grid">{[0, 1, 2, 3, 4, 5].map(index => <div className="card storefront-card storefront-skeleton-card" key={index}><span className="storefront-skeleton-media" /><div className="storefront-card-body"><span className="storefront-skeleton-line" /><span className="storefront-skeleton-line storefront-skeleton-short" /><span className="storefront-skeleton-line storefront-skeleton-short" /></div></div>)}</div>
  </div>
}

function useLocalStore(slug: string): { store: StoreProfile | null; products: StoreProduct[] } {
  const stores = useStore(state => state.stores)
  const storeProducts = useStore(state => state.storeProducts)
  const storeStock = useStore(state => state.storeStock)
  const found = stores.find(item => item.slug === slug && item.status === 'active') ?? null
  const products = found ? storeProducts.filter(item => item.storeId === found.id && item.active) : []
  return { store: found, products }
}

export function StorefrontHome() {
  const { slug = '' } = useParams()
  const local = useLocalStore(slug)
  const [remote, setRemote] = useState<{ store: ViewStore; products: RemoteStoreProduct[] } | null>(null)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState('')
  useEffect(() => {
    if (!isApiConfigured()) return
    let cancelled = false
    api.publicStore(slug).then(result => { if (!cancelled) setRemote(result as typeof remote) }).catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true }
  }, [slug])
  const store: ViewStore | null = remote?.store ?? (local.store ? { slug: local.store.slug, name: local.store.name, logo: local.store.logo, currency: local.store.currency, payments: { stripe: !!local.store.stripeSecret, paypal: !!local.store.paypalClientId, slip: !!local.store.slipokKey && !!local.store.bankInfo } } : null)
  const products: ViewProduct[] = remote ? remote.products : local.products.map(product => ({ id: product.id, type: product.type, title: product.title, description: product.description, priceMinor: product.priceMinor, currency: product.currency, image: product.image, fields: product.fields, soldCount: product.soldCount, stock: product.type === 'code' ? useStore.getState().storeStock.filter(item => item.productId === product.id && item.claimedOrderId === null).length : null }))
  const visible = products.filter(product => product.title.toLowerCase().includes(query.toLowerCase()))
  const loading = isApiConfigured() && !remote && !failed && !store
  if (!store && loading) return <PublicShell><StorefrontSkeleton /></PublicShell>
  if (!store) return <PublicShell><Card><EmptyState icon={<IconShoppingBag size={28} aria-hidden="true" />} title={failed ? 'Store unavailable' : 'Store not found'} description={failed && isApiConfigured() ? 'This store could not be loaded from the server.' : 'The store you are looking for does not exist or is not open.'}><LinkButtonBack /></EmptyState></Card></PublicShell>
  return <PublicShell>
    <div className="storefront-shell">
      <StoreHeader store={store} productCount={products.length} />
      <div className="storefront-toolbar">
        <div className="storefront-search">
          <IconSearch size={17} className="storefront-search-icon" aria-hidden="true" />
          <TextInput aria-label="Search products" placeholder="Search products…" value={query} onChange={event => setQuery(event.target.value)} />
          {query && <button type="button" className="storefront-search-clear" aria-label="Clear search" onClick={() => setQuery('')}><IconX size={15} aria-hidden="true" /></button>}
        </div>
        <span className="small muted" aria-live="polite">{visible.length} product{visible.length === 1 ? '' : 's'}</span>
      </div>
      {visible.length ? <div className="storefront-grid">
        {visible.map(product => {
          const soldOut = product.type === 'code' && product.stock === 0
          const lowStock = !soldOut && product.stock !== null && product.stock <= 5
          const media = <span className="storefront-card-media">
            {product.image ? <img className="storefront-card-image" src={product.image} alt={product.title} loading="lazy" decoding="async" /> : <span className="storefront-card-placeholder" aria-hidden="true"><IconShoppingBag size={30} /></span>}
            <span className={`storefront-card-badge${soldOut || product.dropState === 'ended' ? ' is-soldout' : ''}`}>{product.dropState === 'scheduled' ? 'Coming soon' : product.dropState === 'ended' ? 'Drop ended' : soldOut ? 'Sold out' : lowStock ? `Only ${product.stock} left` : typeLabel(product.type)}</span>
          </span>
          const body = <span className="storefront-card-body">
            <h2>{product.title}</h2>
            <span className="storefront-card-pricerow">{product.priceMinor === 0 ? <span className="free-badge">FREE</span> : <span className="storefront-price">{money(product.priceMinor, product.currency)}</span>}<span className="small muted">{formatNumber(product.soldCount)} sold</span></span>
            <span className={soldOut ? 'button button-secondary button-md storefront-card-cta is-disabled' : 'button button-primary button-md storefront-card-cta'}>{soldOut ? 'Sold out' : <><span>{product.priceMinor === 0 ? 'Claim free' : 'View product'}</span><IconArrowRight size={16} className="storefront-card-arrow" aria-hidden="true" /></>}</span>
          </span>
          return soldOut
            ? <article key={product.id} className="card storefront-card is-soldout" aria-disabled="true">{media}{body}</article>
            : <Link key={product.id} className="card storefront-card" to={`/store/${slug}/product/${product.id}`} aria-label={`View ${product.title}`}>{media}{body}</Link>
        })}
      </div> : query ? <EmptyState icon={<IconSearch size={28} aria-hidden="true" />} title="No products match your search" description="Try a different search term."><Button type="button" onClick={() => setQuery('')}>Clear search</Button></EmptyState> : <EmptyState icon={<IconShoppingBag size={28} aria-hidden="true" />} title="No products yet" description="This store has not listed anything yet. Check back soon." />}
    </div>
  </PublicShell>
}

function LinkButtonBack() {
  return <Link className="button button-primary button-md" to="/"><span className="button-content">Back to LuaCentrix</span></Link>
}

function SlideToPay({ label, disabled = false, state = 'idle', onConfirm }: { label: string; disabled?: boolean; state?: 'idle' | 'processing' | 'success' | 'error'; onConfirm: () => void }) {
  const trackRef = useRef<HTMLDivElement>(null)
  const progressRef = useRef(0)
  const [progress, setProgress] = useState(0)
  const [dragging, setDragging] = useState(false)
  const setP = (value: number) => { progressRef.current = value; setProgress(value) }
  const update = (clientX: number) => {
    const el = trackRef.current
    if (!el) return 0
    const r = el.getBoundingClientRect()
    const max = Math.max(1, r.width - 56)
    const next = Math.min(1, Math.max(0, (clientX - r.left - 28) / max))
    setP(next)
    return next
  }
  const confirm = () => { setP(1); onConfirm() }
  const onDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || state !== 'idle') return
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
    update(event.clientX)
  }
  const onMove = (event: ReactPointerEvent<HTMLDivElement>) => { if (dragging && !disabled) update(event.clientX) }
  const onUp = () => {
    if (!dragging) return
    setDragging(false)
    if (disabled || state !== 'idle') { setP(0); return }
    if (progressRef.current >= 0.92) confirm()
    else setP(0)
  }
  const onKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (disabled || state !== 'idle') return
    const next = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? Math.min(1, progressRef.current + 0.1)
      : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? Math.max(0, progressRef.current - 0.1)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? 1
      : null
    if (next === null) return
    event.preventDefault()
    if (next >= 1) confirm()
    else setP(next)
  }
  const pct = Math.round(progress * 100)
  return <div ref={trackRef} className={`slide-pay${dragging ? ' is-dragging' : ''}${disabled ? ' is-disabled' : ''}${state === 'processing' ? ' is-processing' : ''}${state === 'success' ? ' is-success' : ''}${state === 'error' ? ' is-error' : ''}`} style={{ '--slide': progress } as React.CSSProperties} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
    <div className="slide-pay-fill" aria-hidden="true" />
    <span className="slide-pay-label" aria-hidden="true">{label}</span>
    <span className="slide-pay-label slide-pay-label-fill" aria-hidden="true">{label}</span>
    <div className="slide-pay-thumb" role="slider" tabIndex={disabled || state !== 'idle' ? -1 : 0} aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${pct}%`} aria-disabled={disabled || state !== 'idle' || undefined} onKeyDown={onKey}>
      {state === 'processing' ? <span className="slide-pay-spinner" aria-hidden="true" /> : state === 'success' ? <IconCheck size={22} aria-hidden="true" /> : state === 'error' ? <IconX size={20} aria-hidden="true" /> : disabled ? <IconLock size={18} aria-hidden="true" /> : <span className="slide-pay-chevrons" aria-hidden="true"><IconArrowRight size={18} /><IconArrowRight size={18} /></span>}
    </div>
  </div>
}

export function StorefrontProduct() {
  const { slug = '', id = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const local = useLocalStore(slug)
  const placeStoreOrder = useStore(state => state.placeStoreOrder)
  const [remote, setRemote] = useState<{ store: ViewStore; product: RemoteStoreProduct } | null>(null)
  const [quantity, setQuantity] = useState(1)
  const [form, setForm] = useState<Record<string, string>>({})
  const [method, setMethod] = useState<'stripe' | 'paypal' | 'slip'>('stripe')
  const [error, setError] = useState('')
  const [couponCode, setCouponCode] = useState('')
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discountMinor: number; amountMinor: number } | null>(null)
  const [couponBusy, setCouponBusy] = useState(false)
  const [payState, setPayState] = useState<'idle' | 'processing' | 'success' | 'error'>('idle')
  const [slideReset, setSlideReset] = useState(0)
  const [failed, setFailed] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const notify = useNotify()
  useEffect(() => {
    if (!isApiConfigured()) return
    let cancelled = false
    api.publicProduct(slug, id).then(result => { if (!cancelled) setRemote(result as typeof remote) }).catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true }
  }, [slug, id])
  useEffect(() => {
    const paypalToken = params.get('token')
    if (!paypalToken || !isApiConfigured()) return
    let cancelled = false
    void (async () => {
      try {
        const pending = await api.pendingStoreOrder(slug)
        const captured = await api.captureStoreOrder(slug, pending.orderId, '')
        if (!cancelled && captured.receiptToken) navigate(`/store/${slug}/order/${pending.orderId}?t=${encodeURIComponent(captured.receiptToken)}`)
      } catch {}
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])
  const localProduct = local.products.find(item => item.id === id) ?? null
  const product: ViewProduct | null = remote?.product ?? (localProduct ? { id: localProduct.id, type: localProduct.type, title: localProduct.title, description: localProduct.description, priceMinor: localProduct.priceMinor, currency: localProduct.currency, image: localProduct.image, fields: localProduct.fields, soldCount: localProduct.soldCount, stock: localProduct.type === 'code' ? useStore.getState().storeStock.filter(item => item.productId === localProduct.id && item.claimedOrderId === null).length : null } : null)
  const store: ViewStore | null = remote?.store ?? (local.store ? { slug: local.store.slug, name: local.store.name, logo: local.store.logo, currency: local.store.currency, payments: { stripe: !!local.store.stripeSecret, paypal: !!local.store.paypalClientId, slip: !!local.store.slipokKey && !!local.store.bankInfo } } : null)
  const loadingProduct = isApiConfigured() && !remote && !failed && !product
  if (!store || !product) return loadingProduct ? <PublicShell><div className="storefront-shell" aria-busy="true" aria-label="Loading product"><div className="storefront-detail"><span className="storefront-skeleton-media storefront-skeleton-detail-media" /><div className="storefront-detail-info"><span className="storefront-skeleton-line storefront-skeleton-title" /><span className="storefront-skeleton-line" /><span className="storefront-skeleton-line storefront-skeleton-short" /><span className="storefront-skeleton-line" /></div></div></div></PublicShell> : <PublicShell><Card><EmptyState icon={<IconShoppingBag size={28} aria-hidden="true" />} title="Product not found" description="This product does not exist or is no longer available."><LinkButtonBack /></EmptyState></Card></PublicShell>
  const isFree = product.priceMinor === 0
  const dropState = product.dropState ?? 'live'
  const effectiveMinor = appliedCoupon ? appliedCoupon.amountMinor : product.priceMinor * quantity
  const methods = (['stripe', 'paypal', 'slip'] as const).filter(item => store.payments[item])
  const activeMethod = isFree ? 'free' : methods.includes(method) ? method : methods[0] ?? 'slip'
  const soldOut = product.type === 'code' && product.stock === 0
  const failPay = (cause: unknown) => {
    setError(errorMessage(cause))
    setPayState('error')
    window.setTimeout(() => { setPayState('idle'); setSlideReset(reset => reset + 1) }, 540)
  }
  const applyCoupon = async () => {
    if (!couponCode.trim() || couponBusy) return
    setCouponBusy(true)
    setError('')
    try {
      const preview = await api.couponPreview(slug, { productId: product.id, quantity: isFree ? 1 : quantity, couponCode: couponCode.trim() })
      setAppliedCoupon({ code: preview.couponCode, discountMinor: preview.discountMinor, amountMinor: preview.amountMinor })
      notify(`Coupon applied — you save ${money(preview.discountMinor, product.currency)}.`)
    } catch (cause) { setAppliedCoupon(null); setError(errorMessage(cause)) } finally { setCouponBusy(false) }
  }
  const runSubmit = async () => {
    if (payState !== 'idle') return
    setError('')
    setPayState('processing')
    try {
      if (isApiConfigured()) {
        const order = await api.createStoreOrder(slug, { productId: product.id, quantity: isFree ? 1 : quantity, form, method: activeMethod, couponCode: appliedCoupon?.code })
        if (order.checkoutUrl) { window.location.href = order.checkoutUrl; return }
        if (order.approveUrl) {
          window.location.href = order.approveUrl
          return
        }
        setPayState('success')
        await new Promise(resolve => window.setTimeout(resolve, 850))
        navigate(`/store/${slug}/order/${order.orderId}?t=${encodeURIComponent(order.receiptToken)}${activeMethod === 'slip' ? '&slip=1' : ''}`)
        return
      }
      const order = placeStoreOrder({ slug, productId: product.id, quantity: isFree ? 1 : quantity, form, method: activeMethod })
      setPayState('success')
      await new Promise(resolve => window.setTimeout(resolve, 850))
      navigate(`/store/${slug}/order/${order.orderId}?t=${encodeURIComponent(order.receiptToken)}`)
    } catch (cause) { failPay(cause) }
  }
  const submit = (event: FormEvent) => { event.preventDefault(); void runSubmit() }
  const confirmSlide = () => {
    if (!formRef.current?.reportValidity()) {
      setPayState('error')
      window.setTimeout(() => { setPayState('idle'); setSlideReset(reset => reset + 1) }, 540)
      return
    }
    void runSubmit()
  }
  return <PublicShell>
    <div className="storefront-shell">
      <nav className="storefront-crumb" aria-label="Breadcrumb">
        <Link to={`/store/${slug}`}>{store.name}</Link><span aria-hidden="true">/</span><span aria-current="page">{product.title}</span>
      </nav>
      <div className="storefront-detail">
        <div className="storefront-detail-media">
          {product.image ? <img src={product.image} alt={product.title} decoding="async" /> : <span className="storefront-card-placeholder storefront-detail-placeholder" aria-hidden="true"><IconShoppingBag size={48} /></span>}
          <span className={`storefront-card-badge storefront-media-badge${soldOut ? ' is-soldout' : ''}`}>{soldOut ? 'Sold out' : typeLabel(product.type)}</span>
        </div>
        <form ref={formRef} onSubmit={submit} className="storefront-detail-info">
          <p className="section-kicker">{typeLabel(product.type)}</p>
          <h1>{product.title}</h1>
          <div className="storefront-price-row">
            {isFree ? <span className="free-badge free-badge-lg">FREE</span> : <p className="storefront-price storefront-price-lg">{money(product.priceMinor, product.currency)}</p>}
            {product.stock !== null && <span className={`storefront-stock-pill${soldOut ? ' is-soldout' : ''}`}>{soldOut ? 'Sold out' : product.stock <= 5 ? `Only ${product.stock} left` : 'In stock'}</span>}
          </div>
          {product.description && <p className="storefront-description">{product.description}</p>}
          <div className="storefront-trust">
            <span><IconBolt size={16} aria-hidden="true" />{isFree ? 'Instant delivery — no payment needed' : product.type === 'license' ? 'Instant delivery after payment' : 'Delivered after payment confirmation'}</span>
            <span><IconLock size={16} aria-hidden="true" />Bound to your device</span>
            <span><IconShieldCheck size={16} aria-hidden="true" />{formatNumber(product.soldCount)} sold</span>
          </div>
          {product.fields.map(field => <TextInput key={field.key} label={field.label} required={field.required} maxLength={500} value={form[field.key] ?? ''} onChange={event => setForm(current => ({ ...current, [field.key]: event.target.value }))} placeholder={field.label} />)}
          {!isFree && <div className="field storefront-qty-field"><span className="field-label" id="store-qty-label">Quantity</span>
            <div className="storefront-qty-row">
              <div className="storefront-qty" role="group" aria-labelledby="store-qty-label">
                <Button type="button" onClick={() => setQuantity(current => Math.max(1, current - 1))} aria-label="Decrease quantity"><IconMinus size={16} aria-hidden="true" /></Button>
                <input aria-label="Quantity" inputMode="numeric" value={quantity} onChange={event => setQuantity(Math.max(1, Math.min(10, Math.floor(Number(event.target.value)) || 1)))} />
                <Button type="button" onClick={() => setQuantity(current => Math.min(10, current + 1))} aria-label="Increase quantity"><IconPlus size={16} aria-hidden="true" /></Button>
              </div>
              <span className="storefront-qty-total">Total <strong>{money(effectiveMinor, product.currency)}</strong>{appliedCoupon && <span className="cell-subtext"> incl. −{money(appliedCoupon.discountMinor, product.currency)} coupon</span>}</span>
            </div>
          </div>}
          {isFree && <p className="store-pay-notice" role="status"><IconBolt size={16} aria-hidden="true" />Free claim — 1 per person per day, delivered instantly.</p>}
          {dropState === 'scheduled' && <p className="store-pay-notice" role="status"><IconClock size={16} aria-hidden="true" />This drop starts {product.dropStart ? formatDate(product.dropStart) : 'soon'} — come back then to buy.</p>}
          {dropState === 'ended' && <p className="store-pay-notice" role="status"><IconLock size={16} aria-hidden="true" />This drop has ended.</p>}
          {!isFree && isApiConfigured() && dropState === 'live' && <div className="field"><span className="field-label" id="store-coupon-label">Coupon code (optional)</span>
            <div className="storefront-coupon-row">
              <TextInput aria-label="Coupon code" placeholder="SAVE20" value={couponCode} onChange={event => { setCouponCode(event.target.value.toUpperCase()); setAppliedCoupon(null) }} />
              <Button type="button" onClick={() => void applyCoupon()} loading={couponBusy} disabled={!couponCode.trim()}>Apply</Button>
            </div>
            {appliedCoupon && <span className="field-hint">Coupon {appliedCoupon.code} applied — you save {money(appliedCoupon.discountMinor, product.currency)}.</span>}
          </div>}
          {!isFree && methods.length === 0 && <p className="store-pay-notice" role="status"><IconLock size={16} aria-hidden="true" />Payments aren&apos;t set up for this store yet. Check back soon.</p>}
          {!isFree && methods.length > 0 && <div className="field"><span className="field-label" id="store-pay-label">Payment method</span>
            <div className="store-pay-methods" role="radiogroup" aria-labelledby="store-pay-label" style={{ '--pay-index': String(methods.indexOf(activeMethod as typeof method)), '--pay-count': methods.length } as React.CSSProperties}>
              <span className="store-pay-indicator" aria-hidden="true" />
              {methods.map(item => <button key={item} type="button" role="radio" aria-checked={activeMethod === item} className={activeMethod === item ? 'store-pay-option active' : 'store-pay-option'} onClick={() => setMethod(item)}><IconCreditCard size={16} aria-hidden="true" />{item === 'stripe' ? 'Card (Stripe)' : item === 'paypal' ? 'PayPal' : 'Bank transfer'}</button>)}
            </div>
            <span className="field-hint">{activeMethod === 'slip' ? 'Pay by Thai bank transfer, then upload your slip on the next page for automatic verification.' : 'You will be sent to a secure payment page. This store never sees your card details.'}</span>
          </div>}
          <ErrorText message={error} />
          {soldOut ? <p className="store-pay-notice" role="status"><IconLock size={16} aria-hidden="true" />This product is sold out.</p> : <div className="storefront-buy"><SlideToPay key={slideReset} state={payState} label={payState === 'processing' ? 'Processing…' : payState === 'success' ? (isFree ? 'Claimed' : activeMethod === 'slip' ? 'Order created' : 'Payment successful') : isFree ? 'Slide to claim — FREE' : dropState === 'scheduled' ? 'Not started yet' : dropState === 'ended' ? 'Drop ended' : `Slide to pay — ${money(effectiveMinor, product.currency)}`} disabled={payState === 'processing' || payState === 'success' || dropState !== 'live' || (!isFree && methods.length === 0)} onConfirm={confirmSlide} /><p className="storefront-buy-hint">{isFree ? 'No payment method needed · delivered on the next page' : activeMethod === 'slip' ? 'You’ll upload your transfer slip on the next step.' : methods.length === 0 ? 'This store can’t accept payment yet.' : 'Secure checkout · delivered on the confirmation page'}</p></div>}
        </form>
      </div>
    </div>
  </PublicShell>
}

export function StorefrontOrder() {
  const { slug = '', id = '' } = useParams()
  const [params] = useSearchParams()
  const token = params.get('t') ?? ''
  const localOrders = useStore(state => state.storeOrders)
  const localStores = useStore(state => state.stores)
  const [remote, setRemote] = useState<{ status: string; delivered: string[]; amountMinor: number; currency: string } | null>(null)
  const [slipFile, setSlipFile] = useState<File | null>(null)
  const [slipPreview, setSlipPreview] = useState('')
  const [slipMessage, setSlipMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [celebrate, setCelebrate] = useState(false)
  const [recoverProof, setRecoverProof] = useState('')
  const [recovering, setRecovering] = useState(false)
  const notify = useNotify()
  useEffect(() => () => { if (slipPreview) URL.revokeObjectURL(slipPreview) }, [slipPreview])
  useEffect(() => {
    if (!isApiConfigured() || !token) return
    let cancelled = false
    api.storeReceipt(slug, id, token).then(result => { if (!cancelled) setRemote({ status: result.order.status, delivered: result.delivered, amountMinor: result.order.amountMinor, currency: result.order.currency }) }).catch(() => {})
    return () => { cancelled = true }
  }, [slug, id, token])
  const currentUser = useStore(state => state.users.find(item => item.id === state.currentUserId) ?? null)
  const localStore = localStores.find(item => item.slug === slug) ?? null
  const localOrder: StoreOrder | null = localOrders.find(item => item.id === id && (!localStore || item.storeId === localStore.id)) ?? null
  const localTokenValid = !localOrder || !token || hashToken(token) === localOrder.receiptTokenHash
  const status = remote?.status ?? (localTokenValid ? localOrder?.status : undefined) ?? 'pending'
  const delivered = remote?.delivered ?? localOrder?.delivered ?? []
  const amount = remote ? money(remote.amountMinor, remote.currency) : localOrder ? money(localOrder.amountMinor, localOrder.currency) : ''
  const method = remote ? undefined : localOrder?.method
  const celebratedRef = useRef(false)
  useEffect(() => {
    if (status !== 'delivered' || celebratedRef.current) return
    celebratedRef.current = true
    setCelebrate(true)
  }, [status, id])
  const selectSlip = (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) { setError('Choose an image file for your payment slip.'); return }
    setError('')
    setSlipFile(file)
    setSlipPreview(URL.createObjectURL(file))
  }
  const refreshReceipt = async () => {
    if (!isApiConfigured() || !token) { window.location.reload(); return }
    setBusy(true)
    try {
      const refreshed = await api.storeReceipt(slug, id, token)
      setRemote({ status: refreshed.order.status, delivered: refreshed.delivered, amountMinor: refreshed.order.amountMinor, currency: refreshed.order.currency })
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  const submitSlip = async (event: FormEvent) => {
    event.preventDefault()
    if (!slipFile) { setError('Choose your payment slip image first.'); return }
    setBusy(true)
    setError('')
    try {
      const result = await api.uploadStoreSlip(slug, id, token, slipFile)
      if (result.ok) { setSlipMessage('Slip verified — your order is being delivered.'); notify('Payment verified.') }
      else { setSlipMessage(result.reason ? `We could not verify this slip automatically (${result.reason}). The store owner will review it manually.` : 'Your slip is with the store owner for manual review.'); notify('Slip received for review.') }
      const refreshed = await api.storeReceipt(slug, id, token).catch(() => null)
      if (refreshed) setRemote({ status: refreshed.order.status, delivered: refreshed.delivered, amountMinor: refreshed.order.amountMinor, currency: refreshed.order.currency })
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  const copyDelivered = async (value: string) => { try { await navigator.clipboard.writeText(value); notify('Copied.') } catch { notify('Clipboard unavailable.', true) } }
  return <PublicShell>
    <div className="storefront-shell">
      <nav className="storefront-crumb" aria-label="Breadcrumb">
        <Link to={`/store/${slug}`}>{localStore?.name ?? slug}</Link><span aria-hidden="true">/</span><span aria-current="page">Order {id.slice(0, 8)}</span>
      </nav>
      <Card className="storefront-order-card">
        <div className={`order-hero${status === 'delivered' ? ' order-success' : ''}${celebrate ? ' is-animated' : ''}`}>
          {status === 'delivered' ? <span className="success-ring" aria-hidden="true"><svg viewBox="0 0 76 76"><circle className="ring-circle" cx="38" cy="38" r="26" /><path className="ring-check" d="M27 39 L35 47 L50 29" /></svg></span> : <span className={`order-status-icon${status === 'cancelled' ? ' is-danger' : ''}`} aria-hidden="true">{status === 'cancelled' ? <IconX size={26} /> : <IconClock size={26} />}</span>}
          <div className="order-hero-copy">
            <h1>Order {id.slice(0, 8)}</h1>
            <p className="muted">Status: <Badge tone={status === 'delivered' ? 'success' : status === 'cancelled' || status === 'refunded' ? 'danger' : 'warning'}>{status}</Badge>{amount && <> · Total {amount}</>}{method && <> · {method}</>}</p>
            <p className="small muted">{status === 'delivered' ? 'Payment complete — your delivery is ready below.' : status === 'cancelled' ? 'This order was cancelled.' : status === 'refunded' ? 'This order was refunded and its delivered keys were frozen.' : 'We’re waiting for your payment to complete.'}</p>
          </div>
          {status !== 'delivered' && status !== 'cancelled' && <Button type="button" size="sm" onClick={() => void refreshReceipt()} loading={busy} loadingText="Refreshing…"><IconRefresh size={15} aria-hidden="true" />Refresh</Button>}
        </div>
        {token && (status === 'delivered' || status === 'paid') && <p className="order-receipt-link"><Link className="button button-secondary button-md" to={`/store/${slug}/order/${id}/receipt?t=${encodeURIComponent(token)}`}><IconReceipt size={16} aria-hidden="true" />Download receipt (PDF)</Link></p>}
        {delivered.length > 0 && <div className={`form-stack order-delivered${celebrate ? ' is-animated' : ''}`}>
          <h2>Your delivery</h2>
          {delivered.map((value, index) => <div key={index} className="docs-code-wrap"><div className="docs-code-label"><span>{localOrder?.method && localOrders.find(item => item.id === id) ? 'License key' : 'Your code'}</span><IconCopyButton onCopy={() => void copyDelivered(value)} /></div><pre className="docs-code" tabIndex={0}><code>{value}</code></pre></div>)}
          <p className="small muted">Keep this page open or save your key now — it is tied to the first device that uses it.</p>
        </div>}
        {!token && isApiConfigured() && <form className="form-stack" onSubmit={async event => {
          event.preventDefault()
          setRecovering(true)
          setError('')
          try {
            const recovered = await api.storeRecoverOrder(slug, id, recoverProof.trim())
            window.location.replace(`/store/${slug}/order/${recovered.orderId}?t=${encodeURIComponent(recovered.receiptToken)}`)
          } catch (cause) { setError(errorMessage(cause)) } finally { setRecovering(false) }
        }}>
          <h2>Recover your receipt</h2>
          <p className="small muted">Enter the email, Discord username, or Roblox username you used at checkout for this order. We will issue a fresh receipt link.</p>
          <TextInput label="Checkout detail" required maxLength={500} value={recoverProof} onChange={event => setRecoverProof(event.target.value)} placeholder="you@example.com or your Discord/Roblox username" />
          <ErrorText message={error} />
          <div className="modal-actions"><Button type="submit" variant="primary" loading={recovering}><IconRefresh size={15} aria-hidden="true" />Recover order</Button></div>
        </form>}
        {status !== 'delivered' && method === 'slip' && isApiConfigured() && <form onSubmit={submitSlip} className="form-stack">
          <h2>Upload your payment slip</h2>
          {localStore?.bankInfo && <p className="small muted">Transfer to: {localStore.bankInfo}</p>}
          <label className="storefront-slip-upload">
            <IconUpload size={22} aria-hidden="true" />
            <span className="storefront-slip-text">{slipFile ? slipFile.name : 'Choose your payment slip image'}</span>
            <span className="field-hint">{slipFile ? 'Tap to choose a different image' : 'PNG or JPG screenshot of your transfer'}</span>
            <input type="file" accept="image/*" aria-label="Payment slip image" onChange={event => { selectSlip(event.target.files?.[0]); event.target.value = '' }} />
          </label>
          {slipPreview && <img className="storefront-slip-preview" src={slipPreview} alt="Payment slip preview" />}
          <ErrorText message={error} />
          {slipMessage && <p role="status">{slipMessage}</p>}
          <div className="modal-actions"><Button type="submit" variant="primary" disabled={busy || !slipFile}><IconUpload size={16} aria-hidden="true" />{busy ? 'Verifying…' : 'Submit slip'}</Button></div>
        </form>}
        {currentUser && status !== 'closed' && <p><Link className="text-link" to={`/app/support?subject=${encodeURIComponent(`Problem with order ${id.slice(0, 8)}`)}&category=store&orderId=${encodeURIComponent(id)}&storeSlug=${encodeURIComponent(slug)}`}>Problem with this order? Open a support ticket for the seller</Link></p>}
        <p><Link className="text-link" to={`/store/${slug}`}><IconArrowLeft size={15} aria-hidden="true" />Back to store</Link></p>
      </Card>
    </div>
  </PublicShell>
}

function IconCopyButton({ onCopy }: { onCopy: () => void }) {
  return <button type="button" className="icon-button" aria-label="Copy code" onClick={onCopy}><IconCopy size={15} aria-hidden="true" /></button>
}
