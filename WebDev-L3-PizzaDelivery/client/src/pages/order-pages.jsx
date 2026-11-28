import { useEffect, useState } from 'react'
import { apiRequest } from '../services/api.js'
import { AppLink, useAuth, useNavigation } from '../context/app-context.jsx'
import { EmptyState, ErrorMessage, Loading, Notice, PageHeading, Price, StatusPill } from '../components/components.jsx'
import { filterOrdersByStatus } from '../utils/order-status.js'
import { SidebarIcon } from '../layouts/Sidebar.jsx'

const statusLabels = ['pending', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled', 'expired']

function useOrders({ admin = false, status = '', page = 1, limit = 10 } = {}) {
  const endpoint = admin ? '/orders/admin' : '/orders/my-orders'
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (status) query.set('status', status)
  const [state, setState] = useState({ loading: true, error: '', orders: [], pagination: null, key: '' })
  const [refresh, setRefresh] = useState(0)
  const queryString = query.toString()
  const requestKey = `${endpoint}?${queryString}`
  useEffect(() => { let live = true; apiRequest(requestKey, { auth: true }).then((payload) => { if (live) setState({ loading: false, error: '', orders: payload.data?.orders || [], pagination: payload.pagination, key: requestKey }) }).catch((error) => { if (live) setState({ loading: false, error: error.message, orders: [], pagination: null, key: requestKey }) }); return () => { live = false } }, [requestKey, refresh])
  return { ...state, loading: state.loading || state.key !== requestKey, error: state.key === requestKey ? state.error : '', orders: state.key === requestKey ? state.orders : [], pagination: state.key === requestKey ? state.pagination : null, reload: () => setRefresh((n) => n + 1) }
}

function OrderCard({ order, admin = false }) {
  const href = admin ? `/admin/orders/${order._id}` : `/orders/${order._id}`
  const person = admin && order.user ? order.user.name : null
  return <AppLink className="order-card-link" to={href}><article className="order-card"><div className="order-card-top"><div><span className="order-code">ORDER {String(order._id).slice(-8).toUpperCase()}</span>{person && <small className="order-customer">{person}</small>}</div><StatusPill status={order.orderStatus} /></div><div className="order-card-items">{(order.items || []).map((item, index) => <div key={`${item.pizza?.pizzaId || item.pizza?.name}-${index}`}><span>{item.quantity} × {item.pizza?.name || 'Pizza'} · {item.size?.name || 'Size'}</span><b><Price value={item.subtotal} /></b></div>)}</div><div className="order-card-bottom"><span>{new Date(order.createdAt).toLocaleString()}</span><strong><Price value={order.pricing?.totalPrice} /></strong></div><div className="order-card-payment"><span>Payment</span><span className={`payment-state payment-${order.payment?.status || 'pending'}`}>{order.payment?.status || 'pending'}{order.payment?.method && order.payment.method !== 'pending' ? ` · ${order.payment.method}` : ''}</span></div></article></AppLink>
}

export function CustomerDashboardPage() {
  const { user } = useAuth()
  const { orders, loading, error, reload } = useOrders({ limit: 3 })
  return <><PageHeading eyebrow="YOUR POMODORO · CUSTOMER" title={`Good to see you, ${user?.name?.split(' ')[0] || 'there'}.`} copy="Pick up where you left off, or find something new." /><div className="dashboard-shortcuts"><AppLink to="/menu"><span>◉</span><b>Browse the menu</b><small>Find your next favorite</small><i>↗</i></AppLink><AppLink to="/builder"><span>✳</span><b>Build your own</b><small>Make it just your way</small><i>↗</i></AppLink><AppLink to="/orders"><span>▤</span><b>Order history</b><small>See all your orders</small><i>↗</i></AppLink></div><div className="section-heading-row"><div><span className="eyebrow">RECENT ACTIVITY</span><h2>Your latest orders</h2></div><AppLink className="inline-action" to="/orders">View all orders →</AppLink></div>{loading ? <Loading label="Loading your orders…" /> : error ? <ErrorMessage error={error} onRetry={reload} /> : orders.length ? <OrderList orders={orders} /> : <EmptyState title="No orders yet." copy="Your first Pomodoro is a few clicks away." action={<AppLink className="primary-action" to="/menu">Explore the menu ↗</AppLink>} />}</>
}

export function CustomerOrdersPage() {
  const [status, setStatus] = useState(''); const [page, setPage] = useState(1)
  const data = useOrders({ status, page })
  const visibleOrders = filterOrdersByStatus(data.orders, status)
  const responseIncludedOtherStatuses = visibleOrders.length !== data.orders.length
  const displayedCount = status && responseIncludedOtherStatuses
    ? visibleOrders.length
    : data.pagination?.totalResults ?? '—'
  return <><PageHeading eyebrow="THE GOOD TIMES ARCHIVE" title="Your orders." copy="Order history and current delivery status, straight from the kitchen." /><div className="catalog-controls"><label>Order status<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }}><option value="">All statuses</option>{statusLabels.map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select></label><span className="result-count">{displayedCount} ORDERS</span></div>{data.loading ? <Loading label="Loading your order history…" /> : data.error ? <ErrorMessage error={data.error} onRetry={data.reload} /> : visibleOrders.length ? <><OrderList orders={visibleOrders} /><OrderPagination pagination={data.pagination} setPage={setPage} /></> : <EmptyState title="No orders to show." copy="Try another status filter, or find something delicious from the menu." action={<AppLink className="primary-action" to="/menu">Browse pizzas ↗</AppLink>} />}</>
}

function OrderList({ orders, admin = false }) { return <div className="order-list">{orders.map((order) => <OrderCard key={order._id} order={order} admin={admin} />)}</div> }
function OrderPagination({ pagination, setPage }) { if (!pagination || pagination.totalPages <= 1) return null; return <div className="pagination"><span>Page {pagination.page} of {pagination.totalPages}</span><div><button disabled={pagination.page <= 1} onClick={() => setPage(pagination.page - 1)}>← Previous</button><button disabled={pagination.page >= pagination.totalPages} onClick={() => setPage(pagination.page + 1)}>Next →</button></div></div> }

function useOrder(orderId, admin = false) {
  const [state, setState] = useState({ loading: true, error: '', order: null, tracking: null })
  const [tick, setTick] = useState(0)
  const endpoint = admin ? `/orders/admin/${encodeURIComponent(orderId)}` : `/orders/my-orders/${encodeURIComponent(orderId)}`
  useEffect(() => { let live = true; let timer; apiRequest(endpoint).then(async (payload) => {
    let tracking = null
    if (!admin) { try { tracking = (await apiRequest(`/orders/my-orders/${encodeURIComponent(orderId)}/tracking`)).data?.tracking || null } catch { /* order detail remains available if tracking lookup fails */ } }
    const order = payload.data?.order
    if (live) {
      setState({ loading: false, error: '', order, tracking })
      if (!admin && order && !['delivered', 'cancelled', 'expired'].includes(order.orderStatus)) timer = window.setTimeout(() => setTick((n) => n + 1), 15000)
    }
  }).catch((error) => { if (live) setState({ loading: false, error: error.message, order: null, tracking: null }) }); return () => { live = false; window.clearTimeout(timer) } }, [endpoint, orderId, tick, admin])
  return { ...state, reload: () => setTick((n) => n + 1) }
}

const nextStatuses = { pending: ['confirmed', 'cancelled'], confirmed: ['preparing', 'cancelled'], preparing: ['out_for_delivery'], out_for_delivery: ['delivered'], delivered: [], cancelled: [], expired: [] }

export function CustomerOrderDetailPage({ orderId }) {
  const data = useOrder(orderId)
  const { user } = useAuth()
  const [busy, setBusy] = useState(false); const [checkoutBusy, setCheckoutBusy] = useState(false); const [message, setMessage] = useState(''); const [error, setError] = useState('')
  const [currentTime, setCurrentTime] = useState(0)
  useEffect(() => {
    const updateCurrentTime = () => setCurrentTime(Date.now())
    updateCurrentTime()
    const interval = window.setInterval(updateCurrentTime, 15000)
    return () => window.clearInterval(interval)
  }, [])
  const cancel = async () => { if (!window.confirm('Cancel this pending order? The backend will restore reserved stock.')) return; setBusy(true); setError(''); setMessage(''); try { const payload = await apiRequest(`/orders/my-orders/${encodeURIComponent(orderId)}/cancel`, { method: 'PATCH' }); setMessage(payload.message || 'Order cancelled.'); data.reload() } catch (cause) { setError(cause.message) } finally { setBusy(false) } }
  const retryCheckout = async () => {
    setCheckoutBusy(true); setError(''); setMessage('')
    try {
      const checkout = await apiRequest(`/payments/xpay/checkout/${encodeURIComponent(orderId)}`, { method: 'POST' })
      const checkoutUrl = checkout.data?.checkoutUrl
      let checkoutTarget
      try { checkoutTarget = new URL(checkoutUrl) } catch { throw new Error('The server did not return a valid XPay checkout URL.') }
      if (checkoutTarget.protocol !== 'https:') throw new Error('The server did not return a secure XPay checkout URL.')
      try {
        sessionStorage.setItem(`pomodoro-pending-order:${user.id}`, order._id)
      } catch {
        throw new Error('Could not save this order for the payment return. Please enable session storage and try again.')
      }
      window.location.assign(checkoutTarget.href)
    } catch (cause) {
      setError(cause.message || 'Unable to start XPay checkout. Please try again.')
    } finally { setCheckoutBusy(false) }
  }
  if (data.loading) return <Loading label="Retrieving your order…" />
  if (data.error) return <ErrorMessage error={data.error} onRetry={data.reload} />
  const order = data.order
  if (!order) return <EmptyState title="Order not found." copy="This order may have been removed, or it may not belong to your account." action={<AppLink className="inline-action" to="/orders">Back to your orders</AppLink>} />
  const canCancel = order.orderStatus === 'pending' && order.payment?.status !== 'paid'
  const expiresAt = new Date(order.expiresAt).getTime()
  const canRetryCheckout = order.orderStatus === 'pending'
    && order.payment?.status === 'pending'
    && !order.payment?.xpayCheckoutUrl
    && !order.payment?.xpayPaymentId
    && order.inventoryReleased === false
    && Number.isFinite(expiresAt)
    && currentTime > 0
    && expiresAt > currentTime
  return <><AppLink className="back-link" to="/orders">← Back to orders</AppLink><PageHeading eyebrow={`ORDER ${String(order._id).slice(-8).toUpperCase()} · ${new Date(order.createdAt).toLocaleString()}`} title="Order details" copy="Status and payment are always read from the backend." action={<StatusPill status={order.orderStatus} />} />{message && <Notice tone="success">{message}</Notice>}{error && <Notice tone="error">{error}</Notice>}<div className="order-detail-grid"><section className="detail-panel"><span className="eyebrow">IN THIS ORDER</span>{order.items?.map((item, index) => <div className="order-detail-item" key={index}><div><h2>{item.quantity} × {item.pizza?.name}</h2><p>{item.size?.name} · {item.base?.name} · {item.sauce?.name} · {item.cheese?.name || 'No Cheese'}{item.vegetables?.length ? ` · ${item.vegetables.map((v) => v.name).join(', ')}` : ''}</p></div><b><Price value={item.subtotal} /></b></div>)}<div className="server-pricing"><div><span>Subtotal</span><b><Price value={order.pricing?.subtotal} /></b></div><div><span>Delivery</span><b><Price value={order.pricing?.deliveryFee} /></b></div><div className="grand-total"><span>Total</span><b><Price value={order.pricing?.totalPrice} /></b></div></div></section><aside className="detail-panel order-meta"><span className="eyebrow">DELIVERY</span><b>{order.deliveryAddress?.fullName}</b><span>{order.deliveryAddress?.street}</span><span>{order.deliveryAddress?.city}</span><span>{order.deliveryAddress?.phone}</span>{order.deliveryAddress?.additionalDetails && <small>{order.deliveryAddress.additionalDetails}</small>}<hr /><span className="eyebrow">PAYMENT</span><p className={`payment-state payment-${order.payment?.status}`}>{order.payment?.status || 'pending'}{order.payment?.method && order.payment.method !== 'pending' ? ` · ${order.payment.method}` : ''}</p>{order.expiresAt && order.orderStatus === 'pending' && <small>Pending orders may expire at {new Date(order.expiresAt).toLocaleTimeString()}.</small>}{canRetryCheckout && <button className="primary-action" disabled={busy || checkoutBusy} onClick={retryCheckout}>{checkoutBusy ? 'Starting checkout…' : 'Retry XPay Checkout'}</button>}{canCancel && <button className="outline-danger" disabled={busy || checkoutBusy} onClick={cancel}>{busy ? 'Cancelling…' : 'Cancel pending order'}</button>}</aside></div><section className="tracking-panel"><div className="section-heading-row"><div><span className="eyebrow">ORDER TRACKING</span><h2>{data.tracking?.statusLabel || order.orderStatus}</h2></div><button className="quiet-button" onClick={data.reload}>Refresh status</button></div><div className="tracking-history">{(data.tracking?.statusHistory || order.statusHistory || []).map((entry, index) => <div className="history-entry" key={`${entry.status}-${entry.changedAt}-${index}`}><span className="history-dot" /><div><b>{entry.status.replaceAll('_', ' ')}</b><small>{new Date(entry.changedAt).toLocaleString()}{entry.note ? ` · ${entry.note}` : ''}</small></div></div>)}</div></section></>
}

export function PaymentReturnPage() {
  const query = new URLSearchParams(window.location.search)
  const sessionId = query.get('session_id')
  const { user } = useAuth()
  const orderId = sessionStorage.getItem(`pomodoro-pending-order:${user.id}`)
  const { navigate } = useNavigation()
  const [state, setState] = useState(() => ({ loading: Boolean(orderId), error: '', order: null, checks: 0 }))
  useEffect(() => {
    if (!orderId) return undefined
    let live = true; let timer
    const loadOrder = async (count = 0) => {
      try {
        const payload = await apiRequest(`/orders/my-orders/${encodeURIComponent(orderId)}`)
        const order = payload.data?.order
        if (!live) return
        setState({ loading: false, error: '', order, checks: count })
        if (count < 10 && order?.payment?.status === 'pending' && order?.orderStatus === 'pending') timer = window.setTimeout(() => loadOrder(count + 1), 5000)
      } catch (error) { if (live) setState({ loading: false, error: error.message, order: null, checks: count }) }
    }
    loadOrder()
    return () => { live = false; window.clearTimeout(timer) }
  }, [orderId])
  if (state.loading) return <div className="narrow-page"><PageHeading eyebrow="PAYMENT RETURN" title="Checking your order." copy="We’re retrieving the latest payment and order status from the backend." /><Loading label="Checking status…" /></div>
  const matchingOrder = state.order && (!sessionId || state.order.payment?.xpayPaymentId === sessionId)
  return <section className="narrow-page"><PageHeading eyebrow="PAYMENT RETURN" title={matchingOrder ? 'Your order status.' : 'Welcome back.'} copy="A redirect from checkout is not payment confirmation. The backend webhook updates payment status." />{state.error && <Notice tone="error">Could not retrieve this order: {state.error}</Notice>}{matchingOrder ? <><div className="payment-return-card"><div className="payment-result-row"><span>Order status</span><StatusPill status={state.order.orderStatus} /></div><div className="payment-result-row"><span>Payment status</span><b className={`payment-state payment-${state.order.payment?.status}`}>{state.order.payment?.status || 'pending'}</b></div><div className="payment-result-row"><span>Order total</span><b><Price value={state.order.pricing?.totalPrice} /></b></div>{state.order.payment?.status === 'pending' && state.checks >= 10 && <Notice>Your payment is still pending in the backend. You can check again from order details.</Notice>}</div><button className="primary-action" onClick={() => navigate(`/orders/${state.order._id}`)}>View order details ↗</button></> : !state.error && <Notice tone="warning">{sessionId ? 'We could not match this checkout session with the latest order saved in this browser.' : 'The return did not include a checkout session id.'} Your order state has not been inferred from this redirect. Check your order history for the latest backend status.</Notice>}<p><AppLink className="inline-action" to="/orders">Go to my orders →</AppLink></p></section>
}

export function PaymentCancelPage() {
  return (
    <section className="narrow-page">
      <PageHeading
        eyebrow="CHECKOUT"
        title="Payment cancelled."
        copy="Your checkout was cancelled. No successful payment was confirmed."
      />
      <Notice tone="warning">
        You can return to the menu to keep browsing or check your cart and try
        again.
      </Notice>
      <p>
        <AppLink className="primary-action" to="/menu">
          Back to the menu
        </AppLink>
      </p>
      <p>
        <AppLink className="inline-action" to="/cart">
          Return to your cart
        </AppLink>
      </p>
    </section>
  );
}

export function AdminOverviewPage() {
  const orders = useOrders({ admin: true, limit: 5 })
  const [stock, setStock] = useState({ loading: true, error: '', toppings: [] }); const [refresh, setRefresh] = useState(0)
  useEffect(() => { let live = true; apiRequest('/toppings/low-stock?page=1&limit=100').then((payload) => { if (live) setStock({ loading: false, error: '', toppings: payload.data?.toppings || [] }) }).catch((error) => { if (live) setStock({ loading: false, error: error.message, toppings: [] }) }); return () => { live = false } }, [refresh])
  return <><PageHeading eyebrow="RESTAURANT TOOLS · ADMIN" title="The kitchen is humming." copy="Recent orders and ingredient alerts from the backend." /><div className="admin-overview-actions"><AppLink to="/admin/orders"><span><SidebarIcon name="arrow" /></span><b>Manage orders</b><small>Review and update order status</small></AppLink><AppLink to="/admin/pizzas"><span><SidebarIcon name="pizza" /></span><b>Manage pizzas</b><small>Keep the menu up to date</small></AppLink><AppLink to="/admin/inventory"><span><SidebarIcon name="inventory" /></span><b>Inventory</b><small>Check current stock and alerts</small></AppLink></div><section className="admin-section"><div className="section-heading-row"><div><span className="eyebrow">LATEST ORDERS</span><h2>Order activity</h2></div><AppLink className="inline-action" to="/admin/orders">View all →</AppLink></div>{orders.loading ? <Loading label="Loading recent orders…" /> : orders.error ? <ErrorMessage error={orders.error} onRetry={orders.reload} /> : orders.orders.length ? <OrderList orders={orders.orders} admin /> : <EmptyState title="No orders yet." copy="Orders will appear here when customers place them." />}</section><section className="admin-section"><div className="section-heading-row"><div><span className="eyebrow">INVENTORY ALERTS</span><h2>Needs a top-up</h2></div><AppLink className="inline-action" to="/admin/inventory">Manage stock →</AppLink></div>{stock.loading ? <Loading label="Checking ingredient stock…" /> : stock.error ? <ErrorMessage error={stock.error} onRetry={() => setRefresh((n) => n + 1)} /> : stock.toppings.length ? <div className="low-stock-list">{stock.toppings.slice(0, 5).map((item) => <div key={item._id}><b>{item.name}</b><span>{item.category}</span><strong>{item.stock} left <small>· threshold {item.lowStockThreshold}</small></strong></div>)}</div> : <Notice tone="success">No ingredients are currently below their low-stock thresholds.</Notice>}</section><Notice>The backend does not expose dashboard statistics. This overview shows live order and low-stock records instead.</Notice></>
}

export function AdminOrdersPage() {
  const [status, setStatus] = useState(''); const [page, setPage] = useState(1); const data = useOrders({ admin: true, status, page })
  return <><PageHeading eyebrow="RESTAURANT TOOLS · ADMIN" title="Manage orders." copy="Review customer orders and open a record to update its lifecycle status." /><div className="catalog-controls"><label>Order status<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }}><option value="">All statuses</option>{statusLabels.map((value) => <option value={value} key={value}>{value.replaceAll('_', ' ')}</option>)}</select></label></div>{data.loading ? <Loading label="Loading orders…" /> : data.error ? <ErrorMessage error={data.error} onRetry={data.reload} /> : data.orders.length ? <><OrderList orders={data.orders} admin /><OrderPagination pagination={data.pagination} setPage={setPage} /></> : <EmptyState title="No orders match this filter." copy="Choose another status to view more orders." />}</>
}

export function AdminOrderDetailPage({ orderId }) {
  const data = useOrder(orderId, true); const { user } = useAuth(); const [status, setStatus] = useState(''); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [success, setSuccess] = useState(''); const [reconcileBusy, setReconcileBusy] = useState(false); const [reconcileError, setReconcileError] = useState(''); const [reconcileResult, setReconcileResult] = useState(null)
  const suggestedStatus = nextStatuses[data.order?.orderStatus]?.[0] || ''
  const chosenStatus = status || suggestedStatus
  const update = async (event) => { event.preventDefault(); if (!chosenStatus) return; setBusy(true); setError(''); setSuccess(''); try { const payload = await apiRequest(`/orders/admin/${encodeURIComponent(orderId)}/status`, { method: 'PATCH', body: { orderStatus: chosenStatus, ...(note.trim() ? { note: note.trim() } : {}) } }); setSuccess(payload.message || 'Order status updated.'); setNote(''); setStatus(''); data.reload() } catch (cause) { setError(cause.message) } finally { setBusy(false) } }
  const reconcilePayment = async () => {
    if (!window.confirm('Reconcile this XPay payment? The backend will retrieve the existing XPay session and may update payment, order, and inventory state transactionally.')) return
    setReconcileBusy(true); setReconcileError(''); setReconcileResult(null)
    try {
      const payload = await apiRequest('/payments/xpay/reconcile/6b0adf2669de0d0815ce5680', { method: 'POST' })
      setReconcileResult({
        success: payload.success,
        message: payload.message,
        data: {
          paymentStatus: payload.data?.paymentStatus,
          orderStatus: payload.data?.orderStatus,
          alreadyPaid: payload.data?.alreadyPaid,
          reconciled: payload.data?.reconciled,
          requiresReview: payload.data?.requiresReview,
        },
      })
      data.reload()
    } catch (cause) {
      setReconcileError(cause.message || 'XPay payment reconciliation failed.')
    } finally { setReconcileBusy(false) }
  }
  if (data.loading) return <Loading label="Opening order…" />
  if (data.error) return <ErrorMessage error={data.error} onRetry={data.reload} />
  const order = data.order
  if (!order) return <EmptyState title="Order not found." copy="This order may no longer be available." />
  const isTargetAdmin = user?.role === 'admin' && String(order._id) === '6b0adf2669de0d0815ce5680'
  const canReconcileThisOrder = isTargetAdmin && order.payment?.method === 'XPay' && ['pending', 'failed'].includes(order.payment?.status)
  const allowed = nextStatuses[order.orderStatus] || []
  const reconciliationOutcome = reconcileResult?.success !== true
    ? null
    : reconcileResult.data?.requiresReview === true
      ? {
          title: 'Payment verified \u2014 Administrative review required',
          explanation: reconcileResult.data?.alreadyPaid === true
            ? `Payment was already recorded before this request. Administrative review is required. Current order status: ${reconcileResult.data?.orderStatus || 'unknown'}.`
            : `Payment was verified and recorded, but the order requires administrative review. Current order status: ${reconcileResult.data?.orderStatus || 'unknown'}.`,
        }
      : reconcileResult.data?.requiresReview !== false
        ? {
            title: 'Payment verified',
            explanation: `Payment status: ${reconcileResult.data?.paymentStatus || 'unknown'}. Current order status: ${reconcileResult.data?.orderStatus || 'unknown'}. Review status is unknown; check the reconciliation response.`,
          }
        : reconcileResult.data?.alreadyPaid === true
          ? {
              title: 'Payment was already reconciled',
              explanation: `No new payment recording was needed. Current order status: ${reconcileResult.data?.orderStatus || 'unknown'}. No administrative review is required.`,
          }
        : reconcileResult.data?.orderStatus === 'confirmed'
          ? {
              title: 'Payment reconciled \u2014 Order confirmed',
              explanation: 'The payment was recorded and the order is confirmed. No administrative review is required.',
            }
          : {
              title: 'Payment verified',
              explanation: `Payment status: ${reconcileResult.data?.paymentStatus || 'unknown'}. Current order status: ${reconcileResult.data?.orderStatus || 'unknown'}. No administrative review is required.`,
            }
  return <><AppLink className="back-link" to="/admin/orders">← Back to order management</AppLink><PageHeading eyebrow={`CUSTOMER ORDER · ${String(order._id).slice(-8).toUpperCase()}`} title={order.user?.name || 'Order details'} copy={order.user?.email || ''} action={<StatusPill status={order.orderStatus} />} />{success && <Notice tone="success">{success}</Notice>}{error && <Notice tone="error">{error}</Notice>}{isTargetAdmin && (canReconcileThisOrder || reconcileResult) && <section className="detail-panel"><span className="eyebrow">TEMPORARY PAYMENT RECOVERY</span><h2>XPay payment reconciliation</h2><p>Use this action only to verify the existing XPay payment for this order.</p>{canReconcileThisOrder && reconcileResult?.success !== true && <button className="primary-action" type="button" disabled={reconcileBusy} onClick={reconcilePayment}>{reconcileBusy ? 'Reconciling XPay payment...' : 'Reconcile XPay Payment'}</button>}{reconcileError && <Notice tone="error">{reconcileError}</Notice>}{reconcileResult && <div aria-live="polite">{reconciliationOutcome && <><h3>{reconciliationOutcome.title}</h3><p>{reconciliationOutcome.explanation}</p></>}<h4>Reconciliation response details</h4><dl><dt>Request succeeded</dt><dd>{String(reconcileResult.success)}</dd><dt>Message</dt><dd>{reconcileResult.message || 'Not provided'}</dd><dt>Payment status</dt><dd>{reconcileResult.data.paymentStatus || 'Not provided'}</dd><dt>Order status</dt><dd>{reconcileResult.data.orderStatus || 'Not provided'}</dd><dt>Already paid</dt><dd>{String(reconcileResult.data.alreadyPaid)}</dd><dt>Reconciled</dt><dd>{String(reconcileResult.data.reconciled)}</dd><dt>Requires review</dt><dd>{String(reconcileResult.data.requiresReview)}</dd></dl></div>}</section>}<div className="admin-detail-columns"><section className="detail-panel"><span className="eyebrow">ORDER ITEMS</span>{order.items?.map((item, index) => <div className="order-detail-item" key={index}><div><h2>{item.quantity} × {item.pizza?.name}</h2><p>{item.size?.name} · {item.base?.name} · {item.sauce?.name} · {item.cheese?.name || 'No Cheese'}{item.vegetables?.length ? ` · ${item.vegetables.map((v) => v.name).join(', ')}` : ''}</p></div><b><Price value={item.subtotal} /></b></div>)}<div className="server-pricing"><div><span>Subtotal</span><b><Price value={order.pricing?.subtotal} /></b></div><div><span>Delivery</span><b><Price value={order.pricing?.deliveryFee} /></b></div><div className="grand-total"><span>Total</span><b><Price value={order.pricing?.totalPrice} /></b></div></div><p className="payment-state">Payment: {order.payment?.status || 'pending'}{order.payment?.method ? ` · ${order.payment.method}` : ''}</p></section><aside className="detail-panel"><span className="eyebrow">DELIVERY ADDRESS</span><b>{order.deliveryAddress?.fullName}</b><span>{order.deliveryAddress?.street}, {order.deliveryAddress?.city}</span><span>{order.deliveryAddress?.phone}</span>{order.deliveryAddress?.additionalDetails && <p>{order.deliveryAddress.additionalDetails}</p>}<hr /><span className="eyebrow">UPDATE STATUS</span>{allowed.length ? <form className="simple-form compact-form" onSubmit={update}><label>Next status<select value={chosenStatus} onChange={(event) => setStatus(event.target.value)}>{allowed.map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select></label><label>Internal note <small>Optional · up to 200 characters</small><textarea maxLength="200" value={note} onChange={(event) => setNote(event.target.value)} /></label><button className="primary-action" disabled={busy}>{busy ? 'Updating…' : 'Save status'} ↗</button><small className="small-muted">The backend enforces payment and lifecycle rules; a rejected change will show its server message.</small></form> : <Notice>This order is in a terminal status.</Notice>}</aside></div></>
}
