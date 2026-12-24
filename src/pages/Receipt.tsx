import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { IconArrowLeft, IconPrinter, IconReceipt } from '@tabler/icons-react'
import { hashToken } from '../lib/api-core'
import { useStore, type StoreOrder } from '../lib/store'
import { Badge, Button, EmptyState, ErrorText, Spinner, formatDate } from '../components/ui'
import { api, isApiConfigured } from '../lib/api'

function money(minor: number, currency: string): string {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, currencyDisplay: 'code' }).format(minor / 100) } catch { return `${(minor / 100).toFixed(2)} ${currency}` }
}

type ReceiptData = { orderId: string; storeName: string; status: string; method: string; amountMinor: number; currency: string; quantity: number; createdAt: number | null; paidAt: number | null; delivered: string[] }

export default function Receipt() {
  const { slug = '', id = '' } = useParams()
  const [params] = useSearchParams()
  const token = params.get('t') ?? ''
  const localOrders = useStore(state => state.storeOrders)
  const localStores = useStore(state => state.stores)
  const [remote, setRemote] = useState<ReceiptData | null>(null)
  const [loading, setLoading] = useState(isApiConfigured())
  const [error, setError] = useState('')

  useEffect(() => {
    document.title = `Receipt ${id.slice(0, 8).toUpperCase()} · LuaCentrix`
  }, [id])

  useEffect(() => {
    if (!isApiConfigured() || !token) { setLoading(false); return }
    let cancelled = false
    void (async () => {
      try {
        const [receipt, store] = await Promise.all([api.storeReceipt(slug, id, token), api.publicStore(slug).catch(() => null)])
        if (cancelled) return
        setRemote({
          orderId: receipt.order.id,
          storeName: store?.store?.name ?? slug,
          status: receipt.order.status,
          method: receipt.order.method,
          amountMinor: receipt.order.amountMinor,
          currency: receipt.order.currency,
          quantity: receipt.order.quantity,
          createdAt: receipt.order.createdAt ?? null,
          paidAt: receipt.order.paidAt ?? null,
          delivered: receipt.delivered,
        })
      } catch (cause) { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not load this receipt.') } finally { if (!cancelled) setLoading(false) }
    })()
    return () => { cancelled = true }
  }, [slug, id, token])

  const localStore = localStores.find(item => item.slug === slug) ?? null
  const localOrder: StoreOrder | null = localOrders.find(item => item.id === id && (!localStore || item.storeId === localStore.id)) ?? null
  const localValid = Boolean(localOrder) && (!token || hashToken(token) === localOrder!.receiptTokenHash)
  const data: ReceiptData | null = remote ?? (localOrder && localValid ? {
    orderId: localOrder.id,
    storeName: localStore?.name ?? slug,
    status: localOrder.status,
    method: localOrder.method,
    amountMinor: localOrder.amountMinor,
    currency: localOrder.currency,
    quantity: localOrder.quantity,
    createdAt: localOrder.createdAt,
    paidAt: localOrder.paidAt,
    delivered: localOrder.delivered,
  } : null)

  const print = () => window.print()

  if (loading) return <div className="receipt-page"><div className="receipt-loading" role="status"><Spinner size={18} /><span>Loading receipt…</span></div></div>
  if (!data) return <div className="receipt-page">
    <div className="receipt-toolbar no-print"><Link className="button button-secondary button-md" to={`/store/${slug}/order/${id}${token ? `?t=${encodeURIComponent(token)}` : ''}`}><IconArrowLeft size={16} aria-hidden="true" />Back to order</Link></div>
    <ErrorText message={error} />
    <EmptyState icon={<IconReceipt size={28} aria-hidden="true" />} title="Receipt unavailable" description={error || 'This receipt link is missing, expired, or does not match the order. Open the order page and use its receipt link.'}><Link className="button button-primary button-md" to={`/store/${slug}`}>Back to store</Link></EmptyState>
  </div>

  const issued = data.paidAt ?? data.createdAt ?? Date.now()
  const taxLabel = data.status === 'delivered' || data.status === 'paid' ? 'Paid' : data.status === 'cancelled' ? 'Cancelled' : 'Awaiting payment'
  return <div className="receipt-page">
    <div className="receipt-toolbar no-print">
      <Link className="button button-secondary button-md" to={`/store/${slug}/order/${id}${token ? `?t=${encodeURIComponent(token)}` : ''}`}><IconArrowLeft size={16} aria-hidden="true" />Back to order</Link>
      <Button variant="primary" onClick={print}><IconPrinter size={17} aria-hidden="true" />Print / Save as PDF</Button>
    </div>
    <article className="receipt-sheet" aria-label={`Receipt for order ${data.orderId.slice(0, 8)}`}>
      <header className="receipt-head">
        <div className="receipt-brand">
          <span className="receipt-brand-name">LuaCentrix<span aria-hidden="true">.</span></span>
          <span className="receipt-brand-sub">Storefront receipt</span>
        </div>
        <div className="receipt-meta">
          <h1>Receipt</h1>
          <dl>
            <div><dt>Receipt no.</dt><dd>#{data.orderId.slice(0, 8).toUpperCase()}</dd></div>
            <div><dt>Issued</dt><dd>{formatDate(issued)}</dd></div>
            <div><dt>Status</dt><dd><Badge tone={taxLabel === 'Paid' ? 'success' : taxLabel === 'Cancelled' ? 'danger' : 'warning'}>{taxLabel}</Badge></dd></div>
          </dl>
        </div>
      </header>

      <section className="receipt-parties" aria-label="Seller and payment details">
        <div>
          <span className="receipt-label">Seller</span>
          <strong>{data.storeName}</strong>
          <span>Storefront on LuaCentrix</span>
          <span className="receipt-mono">/store/{slug}</span>
        </div>
        <div>
          <span className="receipt-label">Payment</span>
          <strong>{data.method === 'free' ? 'Free claim' : data.method === 'slip' ? 'Bank transfer' : data.method === 'paypal' ? 'PayPal' : data.method === 'stripe' ? 'Card' : data.method || 'Manual'}</strong>
          <span>Order reference</span>
          <span className="receipt-mono">{data.orderId}</span>
        </div>
      </section>

      <table className="receipt-table">
        <caption className="sr-only">Items on this receipt</caption>
        <thead><tr><th scope="col">Description</th><th scope="col" className="receipt-num">Qty</th><th scope="col" className="receipt-num">Amount</th></tr></thead>
        <tbody>
          {data.delivered.length > 0
            ? data.delivered.map((code, index) => <tr key={index}><td><strong>Delivered item {index + 1}</strong><span className="receipt-code">{code}</span></td><td className="receipt-num">1</td><td className="receipt-num">{data.delivered.length === 1 ? money(data.amountMinor, data.currency) : '—'}</td></tr>)
            : <tr><td><strong>{data.method === 'free' ? 'Free claim' : 'Store purchase'}</strong><span className="receipt-muted">Order {data.orderId.slice(0, 8)}</span></td><td className="receipt-num">{data.quantity}</td><td className="receipt-num">{money(data.amountMinor, data.currency)}</td></tr>}
        </tbody>
        <tfoot>
          <tr><td colSpan={2}>Total {data.method === 'free' ? '(free)' : 'paid'}</td><td className="receipt-num receipt-total">{money(data.amountMinor, data.currency)}</td></tr>
        </tfoot>
      </table>

      {data.delivered.length > 0 && <section className="receipt-delivered" aria-label="Delivered items">
        <h2>Delivered items</h2>
        <p className="receipt-muted">Keep these safe. Each item is bound to the first device that uses it.</p>
        <ol>{data.delivered.map((code, index) => <li key={index}><span className="receipt-code">{code}</span></li>)}</ol>
      </section>}

      <footer className="receipt-footer">
        <p>Thank you for your purchase.</p>
        <p className="receipt-fine">This receipt was generated by LuaCentrix on {formatDate(Date.now())}. Questions about this order? Contact the seller from your order page or open a support ticket in your workspace.</p>
      </footer>
    </article>
  </div>
}
