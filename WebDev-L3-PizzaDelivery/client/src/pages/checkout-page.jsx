import { useState } from 'react'
import { apiRequest } from '../services/api.js'
import { AppLink, useAuth, useCart } from '../context/app-context.jsx'
import { Notice, PageHeading } from '../components/components.jsx'
import { normalizePhoneNumber } from '../utils/phone-number.js'

export default function CheckoutPage() {
  const { user } = useAuth(); const { items, clear } = useCart()
  const retryStorageKey = `pomodoro-checkout-retry:${user.id}`
  const pendingOrderStorageKey = `pomodoro-pending-order:${user.id}`
  const [address, setAddress] = useState({ fullName: user?.name || '', phone: '', street: '', city: '', additionalDetails: '' })
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [createdOrderId, setCreatedOrderId] = useState(() => sessionStorage.getItem(retryStorageKey) || ''); const [notice, setNotice] = useState('')
  const submit = async (event) => {
    event.preventDefault(); setError(''); setNotice('')
    if (!items.length) { setError('Your bag is empty. Add a pizza before checking out.'); return }
    for (const field of ['fullName', 'phone', 'street', 'city']) if (!address[field].trim()) { setError(`${field === 'fullName' ? 'Recipient name' : field[0].toUpperCase() + field.slice(1)} is required.`); return }
    const normalizedPhone = normalizePhoneNumber(address.phone)
    if (!normalizedPhone) { setError('Enter a valid phone number (7 to 15 digits, with optional + and spaces or hyphens).'); return }
    if (address.additionalDetails.length > 200) { setError('Delivery details must be 200 characters or fewer.'); return }
    setBusy(true)
    let submittedOrderId = createdOrderId
    try {
      let orderId = submittedOrderId
      if (!orderId) {
        const payload = await apiRequest('/orders', { method: 'POST', body: {
          items: items.map((item) => ({ ...item.selection, quantity: item.quantity })),
          deliveryAddress: Object.fromEntries(Object.entries(address).filter(([key, value]) => key !== 'additionalDetails' || value.trim()).map(([key, value]) => [key, key === 'phone' ? normalizedPhone : value.trim()])),
        } })
        orderId = payload.data?.order?._id
        if (!orderId) throw new Error('The backend did not return the created order id.')
        submittedOrderId = orderId
        setCreatedOrderId(orderId)
        sessionStorage.setItem(pendingOrderStorageKey, orderId)
        clear()
      }
      const checkout = await apiRequest(`/payments/xpay/checkout/${encodeURIComponent(orderId)}`, { method: 'POST' })
      const checkoutUrl = checkout.data?.checkoutUrl
      if (!checkoutUrl) throw new Error('The backend did not return the XPay checkout URL.')
      sessionStorage.removeItem(retryStorageKey)
      sessionStorage.setItem(pendingOrderStorageKey, orderId)
      window.location.assign(checkoutUrl)
    } catch (cause) {
      setError(cause.message)
      if (submittedOrderId) { setCreatedOrderId(submittedOrderId); sessionStorage.setItem(retryStorageKey, submittedOrderId); setNotice('Your order was created, but checkout could not be started. You can review the pending order and retry from its details.') }
    } finally { setBusy(false) }
  }
  if (!items.length && !createdOrderId) return <><PageHeading eyebrow="CHECKOUT" title="Your bag is empty." copy="Add a pizza before you check out." /><AppLink className="primary-action" to="/menu">Browse the menu ↗</AppLink></>
  return <><PageHeading eyebrow="NEARLY THERE" title="A few little details." copy="Delivery details are required to create your order." /><div className="checkout-columns"><form className="checkout-form-production" onSubmit={submit}><span className="eyebrow">01 · DELIVERY</span><h2>Where should we bring it?</h2>{user?.isEmailVerified === false && <Notice tone="warning">Your email must be verified before you can place an order. <AppLink to={`/verify-email?email=${encodeURIComponent(user.email)}`}>Open verification help</AppLink>.</Notice>}{error && <Notice tone="error">{error}</Notice>}{notice && <Notice>{notice}</Notice>}{!user?.isEmailVerified && <Notice tone="info">Order placement requires a verified customer account.</Notice>}<div className="form-grid"><label>Recipient name<input autoComplete="name" required maxLength="80" value={address.fullName} onChange={(event) => setAddress({ ...address, fullName: event.target.value })} /></label><label>Phone number<input autoComplete="tel" type="tel" inputMode="tel" pattern="\+?[0-9()\s-]{7,24}" title="Enter a valid phone number with 7 to 15 digits." required value={address.phone} onChange={(event) => setAddress({ ...address, phone: event.target.value })} /></label><label className="full-span">Street address<input autoComplete="street-address" required value={address.street} onChange={(event) => setAddress({ ...address, street: event.target.value })} placeholder="Building, street and apartment" /></label><label>City<input autoComplete="address-level2" required value={address.city} onChange={(event) => setAddress({ ...address, city: event.target.value })} /></label><label className="full-span">Delivery notes <small>Optional · max 200 characters</small><textarea maxLength="200" value={address.additionalDetails} onChange={(event) => setAddress({ ...address, additionalDetails: event.target.value })} placeholder="Gate code, landmark, or delivery instructions" /></label></div><div className="checkout-payment-note"><span className="xpay-mark">X</span><div><b>Secure hosted checkout with XPay</b><small>Test-mode checkout opens on XPay. The backend webhook confirms payment.</small></div></div><p className="checkout-warning">The order is created by the backend before checkout. Ingredient stock is reserved by the server. If checkout cannot start, the pending order can be reviewed below and may expire.</p><button className="primary-action" disabled={busy || user?.isEmailVerified === false}>{busy ? 'Creating order and checkout…' : createdOrderId ? 'Retry XPay checkout' : 'Place order and continue to XPay'} <b>↗</b></button>{createdOrderId && <p><AppLink className="inline-action" to={`/orders/${createdOrderId}`}>Review pending order →</AppLink></p>}</form><aside className="checkout-summary-production"><span className="eyebrow">IN YOUR BAG</span><h2>Order summary</h2>{items.map((item) => <div className="checkout-item" key={item.key}><span>{item.quantity} × {item.snapshot?.pizza || 'Custom pizza'} · {item.snapshot?.size || ''}</span></div>)}<Notice>Final prices and totals are recalculated from current backend data when the order is created.</Notice><p>Payment status is only updated after the signed XPay webhook is processed.</p></aside></div></>
}
