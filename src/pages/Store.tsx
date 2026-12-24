import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { IconCheck, IconCopy, IconPlus, IconShoppingBag, IconTrash } from '@tabler/icons-react'
import { PLANS, storeCanCreate, useStore, type StoreField, type StoreProduct } from '../lib/store'
import { Badge, Button, Card, CardHeader, Checkbox, EmptyState, ErrorText, Field, IconButton, LinkButton, Modal, ModalCancel, PageHeader, Select, TextArea, TextInput, downloadFile, errorMessage, formatDate, formatNumber, useNotify, useWorkspace } from '../components/ui'
import { api, isApiConfigured, type Coupon, type StockCodeItem, type StoreAnalytics } from '../lib/api'

const currencyOptions = ['THB', 'USD', 'EUR', 'GBP'].map(value => ({ value, label: value }))
const typeOptions = [
  { value: 'license', label: 'License key (auto-generated)' },
  { value: 'code', label: 'Stock codes (manual codes)' },
  { value: 'service', label: 'Service (fulfilled by you)' },
]

function readImage(file: File | undefined, fail: (message: string) => void, done: (value: string) => void) {
  if (!file) return
  if (!file.type.startsWith('image/')) { fail('Choose an image file.'); return }
  if (file.size > 260000) { fail('Image is too large. Use an image under 260 KB.'); return }
  const reader = new FileReader()
  reader.onload = () => done(String(reader.result))
  reader.onerror = () => fail('Could not read that file.')
  reader.readAsDataURL(file)
}

function money(minor: number, currency: string): string {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100)
}

function OrderDetailModal({ order, product, apiKey, connected, onClose, onRefund }: { order: import('../lib/store').StoreOrder; product?: StoreProduct; apiKey: string; connected: boolean; onClose: () => void; onRefund: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('')
  const [ack, setAck] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const refundable = order.status === 'delivered' || order.status === 'paid'
  const submit = async () => {
    setError('')
    if (reason.trim().length < 5) { setError('Write a short reason for the refund.'); return }
    setBusy(true)
    try { await onRefund(reason.trim()) } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  return <Modal title={`Order ${order.id.slice(0, 8)}`} description="Full order details, buyer answers, and refund controls." onClose={onClose} wide>
    <div className="form-stack">
      <dl className="profile-details">
        <div><dt>Product</dt><dd>{product?.title ?? order.productId}</dd></div>
        <div><dt>Status</dt><dd><Badge tone={order.status === 'delivered' ? 'success' : order.status === 'cancelled' || order.status === 'refunded' ? 'danger' : 'warning'}>{order.status}</Badge></dd></div>
        <div><dt>Amount</dt><dd>{money(order.amountMinor, order.currency)} · qty {order.quantity}</dd></div>
        <div><dt>Payment method</dt><dd>{order.method}</dd></div>
        <div><dt>Created</dt><dd>{formatDate(order.createdAt)}</dd></div>
        <div><dt>Paid</dt><dd>{order.paidAt ? formatDate(order.paidAt) : 'Not yet'}</dd></div>
        <div><dt>Delivered</dt><dd>{order.deliveredAt ? formatDate(order.deliveredAt) : 'Not yet'}</dd></div>
      </dl>
      {Object.keys(order.form).length > 0 && <div><h3>Buyer answers</h3><dl className="profile-details">{Object.entries(order.form).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value || '—'}</dd></div>)}</dl></div>}
      {order.delivered.length > 0 && <div><h3>Delivered items</h3><pre className="docs-code" tabIndex={0}><code>{order.delivered.join('\n')}</code></pre></div>}
      {refundable && (connected ? <div className="order-refund-box"><h3>Refund this order</h3><p className="small muted">The buyer&apos;s delivered license keys are frozen on the server immediately and the action is recorded in the audit log.</p><TextInput label="Refund reason" required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} placeholder="e.g. Buyer reported the key never worked" /><Checkbox checked={ack} onChange={setAck} label="I understand the delivered keys will be frozen" /><ErrorText message={error} /><div className="modal-actions"><Button variant="danger" disabled={!ack || busy} loading={busy} onClick={() => void submit()}>Refund order</Button></div></div> : <p className="small muted">Connect the server API to refund this order.</p>)}
      <div className="modal-actions"><ModalCancel /></div>
    </div>
  </Modal>
}

function ProductEditModal({ product, onClose, onSave }: { product: StoreProduct; onClose: () => void; onSave: (patch: { title: string; description: string; priceMinor: number }) => Promise<void> }) {
  const [title, setTitle] = useState(product.title)
  const [description, setDescription] = useState(product.description)
  const [price, setPrice] = useState((product.priceMinor / 100).toFixed(2))
  const [free, setFree] = useState(product.priceMinor === 0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    const priceMinor = free ? 0 : Math.round(Number(price) * 100)
    if (!Number.isFinite(priceMinor) || priceMinor < 0) { setError('Enter a valid price.'); return }
    setBusy(true)
    try { await onSave({ title: title.trim(), description: description.trim(), priceMinor }) } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  return <Modal title={`Edit ${product.title}`} description="Changes apply to the storefront immediately." onClose={onClose}>
    <form onSubmit={event => void submit(event)}><div className="form-stack">
      <TextInput label="Title" required maxLength={120} value={title} onChange={event => setTitle(event.target.value)} />
      <TextArea label="Description" rows={3} maxLength={2000} value={description} onChange={event => setDescription(event.target.value)} />
      <Checkbox checked={free} onChange={setFree} label="Free product — price 0.00" />
      <TextInput label={`Price (${product.currency})`} required={!free} disabled={free} inputMode="decimal" value={free ? '0.00' : price} onChange={event => setPrice(event.target.value)} />
      <ErrorText message={error} />
      <div className="modal-actions"><ModalCancel /><Button type="submit" variant="primary" loading={busy}>Save changes</Button></div>
    </div></form>
  </Modal>
}

function CouponsCard({ apiKey, connected }: { apiKey: string; connected: boolean }) {
  const notify = useNotify()
  const [coupons, setCoupons] = useState<Coupon[]>([])
  const [code, setCode] = useState('')
  const [kind, setKind] = useState<'percent' | 'fixed'>('percent')
  const [value, setValue] = useState('')
  const [maxUses, setMaxUses] = useState('')
  const [minSpend, setMinSpend] = useState('')
  const [expiresDays, setExpiresDays] = useState('')
  const load = async () => {
    if (!connected) return
    try { setCoupons((await api.storeCoupons(apiKey)).coupons) } catch (cause) { notify(errorMessage(cause), true) }
  }
  useEffect(() => { void load() }, [connected, apiKey])
  const create = async () => {
    try {
      const amount = Number(value)
      if (!code.trim() || !Number.isFinite(amount) || amount <= 0) throw new Error('Enter a code and a discount value')
      await api.createCoupon(apiKey, {
        code: code.trim().toUpperCase(),
        percentOff: kind === 'percent' ? Math.floor(amount) : 0,
        fixedOffMinor: kind === 'fixed' ? Math.round(amount * 100) : 0,
        maxUses: Math.floor(Number(maxUses) || 0),
        minSpendMinor: Math.round((Number(minSpend) || 0) * 100),
        expiresAt: expiresDays ? Date.now() + Math.floor(Number(expiresDays)) * 86400000 : null,
      })
      setCode('')
      setValue('')
      notify('Coupon created.')
      await load()
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  return <Card><CardHeader><div className="title-with-icon"><IconPlus size={19} aria-hidden="true" /><h2>Coupons</h2><span className="count-pill">{coupons.length}</span></div></CardHeader>
    {!connected ? <p className="muted small" role="status">Connect the server API to manage coupons.</p> : <div className="form-stack">
      <div className="form-two-columns">
        <TextInput label="Code" maxLength={32} value={code} onChange={event => setCode(event.target.value.toUpperCase())} placeholder="LAUNCH20" />
        <Field label="Discount type"><Select value={kind} onChange={value => setKind(value as 'percent' | 'fixed')} options={[{ value: 'percent', label: 'Percent off' }, { value: 'fixed', label: 'Fixed amount off' }]} label="Discount type" /></Field>
      </div>
      <div className="form-two-columns">
        <TextInput label={kind === 'percent' ? 'Percent off (%)' : 'Amount off (store currency)'} inputMode="decimal" value={value} onChange={event => setValue(event.target.value)} placeholder={kind === 'percent' ? '20' : '50.00'} />
        <TextInput label="Max uses (blank = unlimited)" inputMode="numeric" value={maxUses} onChange={event => setMaxUses(event.target.value)} />
      </div>
      <div className="form-two-columns">
        <TextInput label="Minimum spend (blank = none)" inputMode="decimal" value={minSpend} onChange={event => setMinSpend(event.target.value)} />
        <TextInput label="Expires in days (blank = never)" inputMode="numeric" value={expiresDays} onChange={event => setExpiresDays(event.target.value)} />
      </div>
      <div className="modal-actions"><Button type="button" variant="primary" disabled={!connected} onClick={() => void create()}><IconPlus size={15} aria-hidden="true" />Create coupon</Button></div>
      {coupons.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Coupons"><table className="data-table"><thead><tr><th scope="col">Code</th><th scope="col">Discount</th><th scope="col">Used</th><th scope="col">Expires</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
        {coupons.map(coupon => <tr key={coupon.id}><td><code className="owner-key-value">{coupon.code}</code></td><td data-label="Discount">{coupon.percent_off ? `${coupon.percent_off}% off` : `${money(coupon.fixed_off_minor, 'THB')} off`}{coupon.min_spend_minor > 0 ? <span className="cell-subtext">min {money(coupon.min_spend_minor, 'THB')}</span> : null}</td><td data-label="Used">{coupon.used_count}{coupon.max_uses > 0 ? ` / ${coupon.max_uses}` : ''}</td><td data-label="Expires">{coupon.expires_at ? formatDate(coupon.expires_at) : 'Never'}</td><td><div className="row-actions"><Button size="sm" onClick={async () => { try { await api.deleteCoupon(apiKey, coupon.id); notify('Coupon deleted.'); await load() } catch (cause) { notify(errorMessage(cause), true) } }}>Delete</Button></div></td></tr>)}
      </tbody></table></div>}
    </div>}
  </Card>
}

function AnalyticsCard({ apiKey, connected, currency }: { apiKey: string; connected: boolean; currency: string }) {
  const notify = useNotify()
  const [data, setData] = useState<StoreAnalytics | null>(null)
  const load = async () => {
    if (!connected) return
    try { setData(await api.storeAnalytics(apiKey)) } catch (cause) { notify(errorMessage(cause), true) }
  }
  useEffect(() => { void load() }, [connected, apiKey])
  const maxRevenue = Math.max(1, ...data?.byDay.map(day => day.revenueMinor) ?? [1])
  return <Card><CardHeader><div className="title-with-icon"><IconCheck size={19} aria-hidden="true" /><h2>Sales analytics — 30 days</h2><Button size="sm" onClick={() => void load()}>Refresh</Button></div></CardHeader>
    {!connected ? <p className="muted small" role="status">Connect the server API to see sales analytics.</p> : !data ? <p className="muted small" role="status">Loading analytics…</p> : <div className="form-stack">
      <div className="stock-summary" role="list" aria-label="Sales totals">
        <span role="listitem"><strong>{money(data.totals.revenueMinor, currency)}</strong> revenue</span>
        <span role="listitem"><strong>{data.totals.paidOrders}</strong> paid orders</span>
        <span role="listitem"><strong>{data.totals.freeClaims}</strong> free claims</span>
        <span role="listitem"><strong>{money(data.totals.averageOrderMinor, currency)}</strong> avg order</span>
      </div>
      {data.lowStock.length > 0 && <p className="field-hint" role="alert">Low stock: {data.lowStock.map(item => `${item.title} (${item.available} left)`).join(', ')}</p>}
      <div className="analytics-chart" role="img" aria-label="Daily revenue chart">
        {data.byDay.map(day => <span key={day.day} className="analytics-bar-wrap"><span className="analytics-bar" style={{ height: `${Math.max(3, Math.round(day.revenueMinor / maxRevenue * 100))}%` }} title={`${day.day}: ${money(day.revenueMinor, currency)}`} /></span>)}
      </div>
      {data.byProduct.length > 0 && <><h3>Top products</h3><div className="table-scroll" tabIndex={0} role="region" aria-label="Top products"><table className="data-table"><thead><tr><th scope="col">Product</th><th scope="col">Orders</th><th scope="col">Revenue</th></tr></thead><tbody>
        {data.byProduct.map(product => <tr key={product.productId}><td><strong>{product.title}</strong></td><td data-label="Orders">{product.orders}</td><td data-label="Revenue">{money(product.revenueMinor, currency)}</td></tr>)}
      </tbody></table></div></>}
      <span className="field-hint">{data.byMethod.map(item => `${item.method}: ${item.count}`).join(' · ') || 'No orders in the last 30 days yet.'}</span>
    </div>}
  </Card>
}

export function Store() {
  const { store, user, projects } = useWorkspace()
  const createStore = useStore(state => state.createStore)
  const updateStore = useStore(state => state.updateStore)
  const setStorePaymentSettings = useStore(state => state.setStorePaymentSettings)
  const createStoreProduct = useStore(state => state.createStoreProduct)
  const deleteStoreProduct = useStore(state => state.deleteStoreProduct)
  const addStoreStock = useStore(state => state.addStoreStock)
  const updateStoreProduct = useStore(state => state.updateStoreProduct)
  const [editingProduct, setEditingProduct] = useState<StoreProduct | null>(null)
  const [detailOrder, setDetailOrder] = useState<import('../lib/store').StoreOrder | null>(null)
  const markStoreOrderRefunded = useStore(state => state.markStoreOrderRefunded)
  const confirmStoreOrder = useStore(state => state.confirmStoreOrder)
  const cancelStoreOrder = useStore(state => state.cancelStoreOrder)
  const deliverServiceOrder = useStore(state => state.deliverServiceOrder)
  const sessionMode = useStore(state => state.sessionMode)
  const notify = useNotify()
  const [slug, setSlug] = useState('')
  const [name, setName] = useState('')
  const [logo, setLogo] = useState('')
  const [currency, setCurrency] = useState('THB')
  const [bankInfo, setBankInfo] = useState('')
  const [payments, setPayments] = useState({ stripeSecret: '', stripeWebhookSecret: '', paypalClientId: '', paypalSecret: '', paypalWebhookId: '', slipokKey: '' })
  const [productTitle, setProductTitle] = useState('')
  const [productType, setProductType] = useState<'license' | 'code' | 'service'>('license')
  const [productPrice, setProductPrice] = useState('')
  const [productDescription, setProductDescription] = useState('')
  const [productImage, setProductImage] = useState('')
  const [productProject, setProductProject] = useState('')
  const [productTier, setProductTier] = useState<'free' | 'premium'>('free')
  const [productDuration, setProductDuration] = useState('')
  const [fields, setFields] = useState<StoreField[]>([])
  const [stockProductId, setStockProductId] = useState('')
  const [stockText, setStockText] = useState('')
  const [error, setError] = useState('')
  const [productFree, setProductFree] = useState(false)
  const [productDropStart, setProductDropStart] = useState('')
  const [productDropEnd, setProductDropEnd] = useState('')
  const [stockCodes, setStockCodes] = useState<StockCodeItem[]>([])
  const [stockCounts, setStockCounts] = useState({ available: 0, reserved: 0, sold: 0, disabled: 0 })
  const [stockThreshold, setStockThreshold] = useState('5')
  const [stockBusy, setStockBusy] = useState(false)
  const effectiveStockProductId = stockProductId || store.storeProducts.find(item => item.type === 'code')?.id || ''
  useEffect(() => {
    if (!isApiConfigured() || sessionMode !== 'api' || !user?.apiKey || !effectiveStockProductId) return
    let cancelled = false
    setStockBusy(true)
    api.storeStockList(user.apiKey, effectiveStockProductId).then(result => {
      if (cancelled) return
      setStockCodes(result.codes)
      setStockCounts(result.counts)
      setStockThreshold(String(result.threshold))
    }).catch(() => {}).finally(() => { if (!cancelled) setStockBusy(false) })
    return () => { cancelled = true }
  }, [sessionMode, user?.apiKey, effectiveStockProductId])
  if (!user) return null
  const mine = store.stores.find(item => item.ownerId === user.id) ?? null
  const myProducts = mine ? store.storeProducts.filter(item => item.storeId === mine.id && item.active) : []
  const myOrders = mine ? store.storeOrders.filter(item => item.storeId === mine.id) : []
  const syncApi = (call: (key: string) => Promise<unknown>) => {
    if (isApiConfigured() && sessionMode === 'api' && user.apiKey) void call(user.apiKey).catch(() => {})
  }
  const run = (action: () => void, message: string) => { try { action(); notify(message) } catch (cause) { notify(errorMessage(cause), true) } }
  const downloadEvidence = async (order: typeof myOrders[number]) => {
    try {
      let evidence: unknown
      if (isApiConfigured() && sessionMode === 'api' && user.apiKey) {
        evidence = (await api.storeOrderEvidence(user.apiKey, order.id)).evidence
      } else {
        evidence = { generatedAt: Date.now(), order: { id: order.id, storeId: order.storeId, productId: order.productId, quantity: order.quantity, amountMinor: order.amountMinor, currency: order.currency, method: order.method, status: order.status, createdAt: order.createdAt }, delivery: { count: order.delivered.length, maskedCodes: order.delivered.map(code => code.length > 8 ? `${code.slice(0, 4)}…${code.slice(-2)}` : '••••') } }
      }
      downloadFile(JSON.stringify(evidence, null, 2), `evidence-${order.id.slice(0, 8)}.json`, 'application/json')
      notify('Evidence packet downloaded.')
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  const submitStore = (event: FormEvent) => {
    event.preventDefault()
    try {
      createStore({ slug: slug.trim(), name: name.trim(), logo, currency })
      syncApi(key => api.createStore(key, { slug: slug.trim(), name: name.trim(), logo, currency }))
      notify('Store created. Add your first product below.')
    } catch (cause) { setError(errorMessage(cause)) }
  }
  const submitProfile = (event: FormEvent) => {
    event.preventDefault()
    run(() => updateStore({ name, logo, bankInfo: bankInfo.trim() }), 'Store profile saved.')
    syncApi(key => api.updateStore(key, { name, logo, bankInfo: bankInfo.trim() }))
  }
  const submitPayments = (event: FormEvent) => {
    event.preventDefault()
    run(() => setStorePaymentSettings(payments), 'Payment settings saved.')
    syncApi(key => api.storePaymentSettings(key, payments))
  }
  const submitProduct = (event: FormEvent) => {
    event.preventDefault()
    const priceMinor = productFree ? 0 : Math.round(Number(productPrice) * 100)
    run(() => {
      if (!Number.isFinite(priceMinor) || priceMinor < 0) throw new Error('Enter a valid price')
      createStoreProduct({
        projectId: productType === 'license' ? (productProject || projects[0]?.id || '') : '',
        type: productType,
        title: productTitle.trim(),
        description: productDescription.trim(),
        priceMinor,
        image: productImage,
        fields,
        tier: productTier,
        durationHours: productDuration ? Number(productDuration) : null,
      })
      setProductTitle('')
      setProductDescription('')
      setProductImage('')
      setProductFree(false)
      setProductPrice('')
    }, productFree ? 'Free product created.' : 'Product created.')
    syncApi(key => api.createStoreProduct(key, { projectId: productProject || projects[0]?.id || '', type: productType, title: productTitle.trim(), description: productDescription.trim(), priceMinor, image: productImage, fields, tier: productTier, durationHours: productDuration ? Number(productDuration) : null, dropStartAt: productDropStart ? new Date(productDropStart).getTime() : null, dropEndAt: productDropEnd ? new Date(productDropEnd).getTime() : null }))
  }
  const submitStock = async (event: FormEvent) => {
    event.preventDefault()
    const target = stockProductId || myProducts.find(item => item.type === 'code')?.id || ''
    if (!target) { notify('Choose a code product first.', true); return }
    const lines = stockText.split(/\r?\n|,/).map(line => line.trim()).filter(Boolean)
    const unique = [...new Set(lines)]
    run(() => { addStoreStock(target, unique.join('\n')); setStockText('') }, 'Stock added.')
    if (isApiConfigured() && sessionMode === 'api' && user.apiKey) {
      try {
        const result = await api.addStoreStock(user.apiKey, target, unique.join('\n'))
        notify(`Stock added: ${result.added} new, ${result.skipped} duplicates skipped.`)
        const list = await api.storeStockList(user.apiKey, target)
        setStockCodes(list.codes)
        setStockCounts(list.counts)
      } catch (cause) { notify(errorMessage(cause), true) }
    }
  }
  const manageStock = async (code: StockCodeItem, action: 'disable' | 'enable' | 'delete') => {
    if (!isApiConfigured() || sessionMode !== 'api' || !user.apiKey) return
    try {
      await api.storeStockManage(user.apiKey, code.id, action)
      notify(action === 'delete' ? 'Stock code deleted.' : action === 'disable' ? 'Stock code disabled.' : 'Stock code enabled.')
      const list = await api.storeStockList(user.apiKey, effectiveStockProductId)
      setStockCodes(list.codes)
      setStockCounts(list.counts)
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  const saveThreshold = async () => {
    if (!isApiConfigured() || sessionMode !== 'api' || !user.apiKey || !effectiveStockProductId) return
    try {
      await api.storeSetThreshold(user.apiKey, effectiveStockProductId, Number(stockThreshold) || 0)
      notify('Low-stock warning threshold saved.')
    } catch (cause) { notify(errorMessage(cause), true) }
  }
  const revenueMinor = myOrders.filter(item => item.status === 'paid' || item.status === 'delivered').reduce((sum, item) => sum + item.amountMinor, 0)
  const deliveredOrders = myOrders.filter(item => item.status === 'delivered').length
  const pendingOrders = myOrders.filter(item => item.status === 'pending' || item.status === 'review').length
  const lowStockProducts = myProducts.filter(item => item.type === 'code' && store.storeStock.filter(stock => stock.productId === item.id && stock.claimedOrderId === null).length <= 3)
  const exportOrdersCsv = () => {
    const escape = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value)
    const lines = ['order_id,status,method,product,quantity,amount,currency,created_at', ...myOrders.map(item => {
      const product = store.storeProducts.find(entry => entry.id === item.productId)
      return [item.id, item.status, item.method, product?.title ?? item.productId, String(item.quantity), (item.amountMinor / 100).toFixed(2), item.currency, new Date(item.createdAt).toISOString()].map(escape).join(',')
    })]
    downloadFile(lines.join('\n'), 'store-orders.csv', 'text/csv')
    notify('Orders exported as CSV.')
  }
  const publicUrl = mine ? `${window.location.origin}/store/${mine.slug}` : ''
  const copyPublic = async () => { try { await navigator.clipboard.writeText(publicUrl); notify('Store link copied.') } catch { notify('Clipboard access failed. Copy the link manually.', true) } }
  if (!storeCanCreate(user)) return <>
    <PageHeader eyebrow="STOREFRONT" title="Store" description="Sell license keys, stock codes, and services from your own store page." />
    <Card><EmptyState icon={<IconShoppingBag size={26} aria-hidden="true" />} title="Stores need the Intermediate or Advance plan" description="Upgrade your plan to create a storefront at /store/your-name and connect your own Stripe, PayPal, or Thai bank slip payments."><LinkButton to="/app/account?tab=plans" variant="primary">View plans</LinkButton></EmptyState></Card>
  </>
  return <div className="store-page">
    <PageHeader eyebrow="STOREFRONT" title="Store" description="Your public shop on LuaCentrix. Customers pay you directly with your own payment keys."><Badge tone="neutral">{user.plan}</Badge></PageHeader>
    <section className="store-hero" aria-label="Store summary">
      <div className="store-hero-main">
        <span className="store-hero-icon">{(mine?.logo || logo) ? <img src={mine?.logo || logo} alt="" /> : <IconShoppingBag size={26} aria-hidden="true" />}</span>
        <div className="store-hero-copy">
          <h2>{mine ? mine.name : 'Your storefront'}</h2>
          <p>{mine ? publicUrl : 'Create your public shop, then add products customers can buy with your own payment keys.'}</p>
        </div>
        {mine && <Badge tone={mine.status === 'active' ? 'success' : 'danger'}>{mine.status}</Badge>}
      </div>
      <div className="store-stats">
        <div className="store-stat"><span>Products</span><strong>{myProducts.length}</strong></div>
        <div className="store-stat"><span>Orders</span><strong>{myOrders.length}</strong></div>
        <div className="store-stat"><span>Plan</span><strong>{user.plan}</strong></div>
      </div>
    </section>
    {mine && <Card><CardHeader><div className="title-with-icon"><IconShoppingBag size={19} aria-hidden="true" /><h2>Sales</h2></div><Button size="sm" type="button" onClick={exportOrdersCsv} disabled={myOrders.length === 0}><IconCopy size={14} aria-hidden="true" />Export orders CSV</Button></CardHeader>
      <div className="store-stats">
        <div className="store-stat"><span>Revenue (paid)</span><strong>{money(revenueMinor, mine.currency)}</strong></div>
        <div className="store-stat"><span>Delivered</span><strong>{formatNumber(deliveredOrders)}</strong></div>
        <div className="store-stat"><span>Pending review</span><strong>{formatNumber(pendingOrders)}</strong></div>
      </div>
      {pendingOrders > 0 && <p className="field-hint" role="status">{pendingOrders} order{pendingOrders === 1 ? '' : 's'} waiting for payment review or delivery below.</p>}
      {lowStockProducts.length > 0 && <p className="field-hint" role="alert">Low stock (3 or fewer codes left): {lowStockProducts.map(item => item.title).join(', ')}. Add more stock codes before they run out.</p>}
    </Card>}
    <ErrorText message={error} />
    {!mine ? <Card><CardHeader><div className="title-with-icon"><IconShoppingBag size={19} aria-hidden="true" /><h2>Create your store</h2></div></CardHeader>
      <form onSubmit={submitStore}><div className="form-stack">
        <TextInput label="Store name" required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder="My Shop" />
        <Field label="Store address" hint={`Your public link will be /store/${slug.trim().toLowerCase() || 'your-name'}`}><TextInput aria-label="Store slug" required maxLength={32} value={slug} onChange={event => setSlug(event.target.value.toLowerCase())} placeholder="my-shop" /></Field>
        <Field label="Currency"><Select value={currency} onChange={setCurrency} options={currencyOptions} label="Currency" /></Field>
        <Field label="Logo (optional)" hint="Under 260 KB. Shown in your store header."><input type="file" accept="image/*" onChange={event => { readImage(event.target.files?.[0], setError, setLogo); event.target.value = '' }} /></Field>
        {logo && <img className="update-attach-preview store-logo-preview" src={logo} alt="Store logo preview" />}
      </div><div className="modal-actions"><Button type="submit" variant="primary"><IconPlus size={17} aria-hidden="true" />Create store</Button></div></form>
    </Card> : <>
      <Card><CardHeader><div className="title-with-icon"><IconShoppingBag size={19} aria-hidden="true" /><h2>{mine.name}</h2><Badge tone={mine.status === 'active' ? 'success' : 'danger'}>{mine.status}</Badge></div><Button size="sm" onClick={() => void copyPublic()}><IconCopy size={15} aria-hidden="true" />Copy store link</Button></CardHeader>
        <form onSubmit={submitProfile}><div className="form-stack">
          <TextInput label="Store name" required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder={mine.name} />
          <TextInput label="Public link" readOnly copyable mono value={publicUrl} />
          <Field label="Logo" hint="Replace the logo, or leave blank to keep the current one. Under 260 KB."><input type="file" accept="image/*" onChange={event => { readImage(event.target.files?.[0], setError, setLogo); event.target.value = '' }} /></Field>
          {(logo || mine.logo) && <img className="update-attach-preview store-logo-preview" src={logo || mine.logo} alt="Store logo" />}
          <TextArea label="Bank account for transfers" hint="Shown to buyers in the bank-transfer instructions, e.g. Bangkok Bank — 123-4-56789-0 — Your Name" rows={2} maxLength={500} value={bankInfo} onChange={event => setBankInfo(event.target.value)} placeholder={mine.bankInfo || 'Bank name — account number — account name'} />
        </div><div className="modal-actions"><Button type="submit" variant="primary"><IconCheck size={16} aria-hidden="true" />Save profile</Button></div></form>
      </Card>

      <Card><CardHeader><div><div className="title-with-icon"><IconShoppingBag size={19} aria-hidden="true" /><h2>Payments</h2></div><p>Keys are encrypted on the server and never shown again. Leave a field blank to keep it, clear it from the workspace settings.</p></div></CardHeader>
        <form onSubmit={submitPayments}><div className="form-stack">
          <TextInput label="Stripe secret key" type="password" autoComplete="off" maxLength={512} value={payments.stripeSecret} onChange={event => setPayments(current => ({ ...current, stripeSecret: event.target.value }))} placeholder={mine.stripeSecret ? 'Saved — paste to replace' : 'sk_live_…'} />
          <TextInput label="Stripe webhook secret" type="password" autoComplete="off" maxLength={512} value={payments.stripeWebhookSecret} onChange={event => setPayments(current => ({ ...current, stripeWebhookSecret: event.target.value }))} placeholder={mine.stripeWebhookSecret ? 'Saved — paste to replace' : 'whsec_…'} />
          <div className="form-two-columns">
            <TextInput label="PayPal client ID" maxLength={200} value={payments.paypalClientId} onChange={event => setPayments(current => ({ ...current, paypalClientId: event.target.value }))} placeholder={mine.paypalClientId || 'PayPal client id'} />
            <TextInput label="PayPal webhook ID" maxLength={200} value={payments.paypalWebhookId} onChange={event => setPayments(current => ({ ...current, paypalWebhookId: event.target.value }))} placeholder={mine.paypalWebhookId || 'PayPal webhook id'} />
          </div>
          <TextInput label="PayPal secret" type="password" autoComplete="off" maxLength={512} value={payments.paypalSecret} onChange={event => setPayments(current => ({ ...current, paypalSecret: event.target.value }))} placeholder={mine.paypalSecret ? 'Saved — paste to replace' : 'PayPal secret'} />
          <TextInput label="SlipOK API key (Thai slip check)" type="password" autoComplete="off" maxLength={512} value={payments.slipokKey} onChange={event => setPayments(current => ({ ...current, slipokKey: event.target.value }))} placeholder={mine.slipokKey ? 'Saved — paste to replace' : 'SlipOK API key'} />
          <div className="modal-actions"><Button type="submit" variant="primary">Save payment settings</Button></div>
        </div></form>
      </Card>

      <Card><CardHeader><div className="title-with-icon"><IconPlus size={19} aria-hidden="true" /><h2>Products</h2><span className="count-pill">{myProducts.length}</span></div></CardHeader>
        {myProducts.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Your products"><table className="data-table"><thead><tr><th scope="col">Product</th><th scope="col">Type</th><th scope="col">Price</th><th scope="col">Stock</th><th scope="col">Sold</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
          {myProducts.map(product => <tr key={product.id}><td><strong>{product.title}</strong><span className="cell-subtext">{product.description.slice(0, 60)}</span></td><td data-label="Type">{product.type}</td><td data-label="Price">{product.priceMinor === 0 ? <span className="free-badge">FREE</span> : money(product.priceMinor, product.currency)}</td><td data-label="Stock">{product.type === 'code' ? store.storeStock.filter(item => item.productId === product.id && item.claimedOrderId === null).length : '—'}</td><td data-label="Sold">{product.soldCount}</td><td><div className="row-actions"><Button size="sm" onClick={() => setEditingProduct(product)}>Edit</Button><Button size="sm" onClick={() => { run(() => createStoreProduct({ projectId: product.projectId, type: product.type, title: `${product.title} (copy)`, description: product.description, priceMinor: product.priceMinor, image: product.image, fields: product.fields, tier: product.tier, durationHours: product.durationHours }), 'Product duplicated.'); syncApi(key => api.duplicateStoreProduct(key, product.id)) }}>Duplicate</Button><IconButton label={`Remove ${product.title}`} onClick={() => run(() => deleteStoreProduct(product.id), 'Product removed.')}><IconTrash size={17} aria-hidden="true" /></IconButton></div></td></tr>)}
        </tbody></table></div>}
        <form onSubmit={submitProduct}><div className="form-stack">
          <div className="form-two-columns">
            <TextInput label="Title" required maxLength={120} value={productTitle} onChange={event => setProductTitle(event.target.value)} placeholder="30-day license key" />
            <Field label="Type"><Select value={productType} onChange={value => setProductType(value as StoreProduct['type'])} options={typeOptions} label="Product type" /></Field>
          </div>
          <TextArea label="Description" rows={3} maxLength={2000} value={productDescription} onChange={event => setProductDescription(event.target.value)} placeholder="What the buyer gets, and how delivery works." />
          <Checkbox checked={productFree} onChange={value => setProductFree(value)} label="Free product — price $0.00, instant claim, no payment method needed" />
          <div className="form-two-columns">
            <TextInput label="Drop starts (optional)" type="datetime-local" value={productDropStart} onChange={event => setProductDropStart(event.target.value)} />
            <TextInput label="Drop ends (optional)" type="datetime-local" value={productDropEnd} onChange={event => setProductDropEnd(event.target.value)} />
          </div>
          <span className="field-hint">Scheduled drop: the product becomes purchasable only inside this window.</span>
          <div className="form-two-columns">
            <TextInput label={`Price (${mine.currency})`} required={!productFree} disabled={productFree} inputMode="decimal" value={productFree ? '0.00' : productPrice} onChange={event => setProductPrice(event.target.value)} placeholder="99.00" />
            <Field label="Image (optional)"><input type="file" accept="image/*" onChange={event => { readImage(event.target.files?.[0], setError, setProductImage); event.target.value = '' }} /></Field>
          </div>
          {productImage && <img className="update-attach-preview" src={productImage} alt="Product preview" />}
          {productType === 'license' && <div className="form-two-columns">
            <Field label="Project"><Select value={productProject || projects[0]?.id || ''} onChange={setProductProject} options={projects.map(item => ({ value: item.id, label: item.name }))} label="Project" /></Field>
            <Field label="Key tier"><Select value={productTier} onChange={value => setProductTier(value as 'free' | 'premium')} options={[{ value: 'free', label: 'Free key' }, { value: 'premium', label: 'Premium key' }]} label="Key tier" /></Field>
          </div>}
          {productType === 'license' && <TextInput label="Key duration (hours, blank = lifetime)" inputMode="decimal" maxLength={12} value={productDuration} onChange={event => setProductDuration(event.target.value)} placeholder="720" />}
          <div className="field"><span className="field-label" id="product-fields-label">Buyer form fields</span>
            {fields.map((field, index) => <div className="form-two-columns" key={index}>
              <TextInput label="Field key" maxLength={32} value={field.key} onChange={event => setFields(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, key: event.target.value } : item))} placeholder="roblox_username" />
              <TextInput label="Label shown to buyer" maxLength={60} value={field.label} onChange={event => setFields(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, label: event.target.value } : item))} placeholder="Roblox username" />
            </div>)}
            <div className="update-format-actions">
              <Button type="button" size="sm" disabled={fields.length >= 6} onClick={() => setFields(current => [...current, { key: '', label: '', required: true }])}><IconPlus size={14} aria-hidden="true" />Add field</Button>
              {fields.length > 0 && <Button type="button" size="sm" onClick={() => setFields(current => current.slice(0, -1))}>Remove last</Button>}
            </div>
            <span className="field-hint">Optional fields the buyer fills in at checkout (username, notes…). Never ask buyers for passwords.</span>
          </div>
          <div className="modal-actions"><Button type="submit" variant="primary"><IconPlus size={17} aria-hidden="true" />Add product</Button></div>
        </div></form>
      </Card>

      {myProducts.some(item => item.type === 'code') && <Card><CardHeader><div className="title-with-icon"><IconShoppingBag size={19} aria-hidden="true" /><h2>Stock codes</h2><span className="count-pill">{stockCounts.available} available</span></div></CardHeader>
        <div className="stock-summary" role="list" aria-label="Stock summary">
          <span role="listitem"><strong>{stockCounts.available}</strong> available</span>
          <span role="listitem"><strong>{stockCounts.sold}</strong> sold</span>
          <span role="listitem"><strong>{stockCounts.disabled}</strong> disabled</span>
        </div>
        <form onSubmit={submitStock}><div className="form-stack">
          <Field label="Code product"><Select value={effectiveStockProductId} onChange={setStockProductId} options={myProducts.filter(item => item.type === 'code').map(item => ({ value: item.id, label: item.title }))} label="Code product" /></Field>
          <div className="form-two-columns">
            <TextArea label="Codes (one per line or comma)" required rows={6} maxLength={200000} value={stockText} onChange={event => setStockText(event.target.value)} placeholder={'CODE-XXXX-1111\nCODE-XXXX-2222'} hint="Duplicates are skipped automatically. Each code is delivered to exactly one buyer and never reused." />
            <div className="form-stack">
              <TextInput label="Low-stock warning at (codes left)" inputMode="numeric" maxLength={6} value={stockThreshold} onChange={event => setStockThreshold(event.target.value)} />
              <div className="modal-actions"><Button type="button" onClick={() => void saveThreshold()}>Save threshold</Button></div>
              <span className="field-hint">{stockText.trim() ? `${new Set(stockText.split(/\r?\n|,/).map(line => line.trim()).filter(Boolean)).size} unique codes ready` : 'Paste codes to see a duplicate preview.'}</span>
            </div>
          </div>
          <div className="modal-actions"><Button type="submit" variant="primary" loading={stockBusy}>Add stock</Button></div>
        </div></form>
        {stockCodes.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Stock codes list"><table className="data-table stock-table"><thead><tr><th scope="col">Code</th><th scope="col">Status</th><th scope="col">Added</th><th scope="col">Claimed</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
          {stockCodes.slice(0, 100).map(code => <tr key={code.id}>
            <td><code className="owner-key-value">{code.masked}</code></td>
            <td data-label="Status"><Badge tone={code.status === 'available' ? 'success' : code.status === 'sold' ? 'neutral' : 'danger'}>{code.status}</Badge></td>
            <td data-label="Added">{formatDate(code.createdAt)}</td>
            <td data-label="Claimed">{code.claimedAt ? formatDate(code.claimedAt) : '—'}</td>
            <td><div className="row-actions">{code.status === 'available' && <><Button size="sm" onClick={() => void manageStock(code, 'disable')}>Disable</Button><Button size="sm" onClick={() => void manageStock(code, 'delete')}>Delete</Button></>}{code.status === 'disabled' && <Button size="sm" onClick={() => void manageStock(code, 'enable')}>Enable</Button>}</div></td>
          </tr>)}
        </tbody></table></div>}
      </Card>}

      <CouponsCard apiKey={user.apiKey} connected={isApiConfigured() && sessionMode === 'api' && Boolean(user.apiKey)} />
      <AnalyticsCard apiKey={user.apiKey} connected={isApiConfigured() && sessionMode === 'api' && Boolean(user.apiKey)} currency={mine.currency} />

      <Card><CardHeader><div className="title-with-icon"><IconShoppingBag size={19} aria-hidden="true" /><h2>Orders &amp; customers</h2><span className="count-pill">{myOrders.length}</span></div></CardHeader>
        {myOrders.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Store orders"><table className="data-table"><thead><tr><th scope="col">Order</th><th scope="col">Product</th><th scope="col">Customer</th><th scope="col">Amount</th><th scope="col">Status</th><th scope="col" className="align-right">Actions</th></tr></thead><tbody>
          {myOrders.map(order => {
            const product = store.storeProducts.find(item => item.id === order.productId)
            return <tr key={order.id}>
              <td><code className="owner-key-value">{order.id.slice(0, 8)}…</code><span className="cell-subtext">{formatDate(order.createdAt)} · {order.method}</span></td>
              <td data-label="Product"><strong>{product?.title ?? 'Product'}</strong><span className="cell-subtext">Qty {order.quantity}</span></td>
              <td data-label="Customer">{Object.entries(order.form).map(([key, value]) => <span className="cell-subtext" key={key}>{key}: {value || '—'}</span>)}</td>
              <td data-label="Amount">{money(order.amountMinor, order.currency)}</td>
              <td data-label="Status"><Badge tone={order.status === 'delivered' ? 'success' : order.status === 'cancelled' || order.status === 'refunded' ? 'danger' : 'warning'}>{order.status}</Badge>{order.delivered.length > 0 && <span className="cell-subtext">Delivered: {order.delivered.join(', ')}</span>}</td>
              <td><div className="row-actions">
                {(order.status === 'pending' || order.status === 'review') && <><Button size="sm" variant="primary" onClick={() => run(() => confirmStoreOrder(order.id), 'Payment confirmed and order delivered.')}>Confirm paid</Button><Button size="sm" onClick={() => run(() => cancelStoreOrder(order.id), 'Order cancelled.')}>Cancel</Button></>}
                {product?.type === 'service' && (order.status === 'paid') && <Button size="sm" variant="primary" onClick={() => run(() => deliverServiceOrder(order.id), 'Service marked delivered.')}>Mark delivered</Button>}
                <Button size="sm" onClick={() => void downloadEvidence(order)}>Evidence</Button>
                <Button size="sm" onClick={() => setDetailOrder(order)}>Details</Button>
              </div></td>
            </tr>
          })}
        </tbody></table></div> : <EmptyState icon={<IconShoppingBag size={24} aria-hidden="true" />} title="No orders yet" description="Orders from your storefront appear here with the customer details you need to fulfill them." />}
      </Card>
    </>}
    {detailOrder && <OrderDetailModal order={detailOrder} product={store.storeProducts.find(item => item.id === detailOrder.productId)} apiKey={user.apiKey} connected={isApiConfigured() && sessionMode === 'api' && Boolean(user.apiKey)} onClose={() => setDetailOrder(null)} onRefund={async reason => {
      markStoreOrderRefunded(detailOrder.id)
      if (isApiConfigured() && sessionMode === 'api' && user.apiKey) {
        const result = await api.refundStoreOrder(user.apiKey, detailOrder.id, reason)
        notify(`Order refunded. ${result.frozenKeys} key${result.frozenKeys === 1 ? '' : 's'} frozen.`)
      } else notify('Order refunded.')
      setDetailOrder(null)
    }} />}
    {editingProduct && <ProductEditModal product={editingProduct} onClose={() => setEditingProduct(null)} onSave={async patch => {
      updateStoreProduct(editingProduct.id, patch)
      if (isApiConfigured() && sessionMode === 'api' && user.apiKey) await api.updateStoreProduct(user.apiKey, { id: editingProduct.id, ...patch })
      notify('Product updated.')
      setEditingProduct(null)
    }} />}
  </div>
}
