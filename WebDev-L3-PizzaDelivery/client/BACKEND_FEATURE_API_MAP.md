# Backend feature and API map (Phase 1 audit)

Audited from `server/README.md`, `server/index.js`, route/controller files, middleware, models, and lifecycle/payment services. Base URL is `http://localhost:5000/api` by default. All successful JSON responses use `success: true`; errors are `{ success: false, status, message }`. Protected requests use `Authorization: Bearer <accessToken>`. Refresh tokens are HTTP-only cookies scoped to `/api/auth`; browser requests that refresh/logout need credentials enabled and the configured client origin must be allowed by CORS.

## Customer and catalog capabilities

| Capability | API contract | Access and notes |
|---|---|---|
| Health | `GET /health/` | Public; `{ success, message }`. |
| Register | `POST /auth/register` `{ name, email, password }` | Public customer registration; sends verification email; does not log in. Password model minimum is 8 characters. |
| Verify email | `GET /auth/verify-email?token=…` | Public; token comes from email; verification token expires after 24 hours. |
| Resend verification | `POST /auth/resend-verification` `{ email }` | Public; errors for missing, unknown, or already-verified email. |
| Customer login | `POST /auth/login` `{ email, password }` | Verified customers only; returns `{ success, message, accessToken, user }`, and sets refresh cookie. |
| Admin login | `POST /auth/admin/login` `{ email, password }` | Verified admins only; same response shape. No public admin registration. |
| Refresh session | `POST /auth/refresh` | Refresh cookie required; rotates cookie and returns access token/user. Requires `credentials: include`. |
| Logout | `POST /auth/logout` | Revokes refresh cookie if present and clears it; requires credentials. |
| Current user | `GET /auth/me`; admin equivalent `GET /auth/admin/me` | Bearer token; admin endpoint requires admin role. Returns `{ success, user }`. |
| Password reset | `POST /auth/forgot-password` `{ email }`; `POST /auth/reset-password` `{ token, password }` | Public. Reset link expires in one hour; successful reset revokes refresh sessions. |
| List pizzas | `GET /pizzas?isAvailable=true&minPrice=&maxPrice=&sort=&page=&limit=` | Public. Sort options: `price_asc`, `price_desc`, `name_asc`, `name_desc`, `newest`, `oldest`; paginated `{ results, pagination, data: [...] }`. |
| Pizza detail | `GET /pizzas/:id` | Public; `{ success, data: pizza }`. Pizza has name, description, basePrice, image URL, isAvailable. |
| Builder options | `GET /pizza-builder/options` | Public; returns `{ data: { pizzas, sizes, bases, sauces, cheeses, vegetables } }`. Builder options only include available, in-stock ingredients. |
| Price calculation | `POST /pizza-builder/calculate` `{ pizzaId, sizeId, baseId, sauceId, cheeseId, vegetableIds: [] }` | Public. Backend validates ids/categories/availability/stock and returns ingredient breakdown and `pricing.finalPrice`. |
| Create order | `POST /orders` `{ items: [{ pizzaId, sizeId, baseId, sauceId, cheeseId, vegetableIds: [], quantity }], deliveryAddress: { fullName, phone, street, city, additionalDetails? } }` | Verified customer with Bearer token. Transaction validates current prices/availability, reserves inventory, sets payment pending and order pending. Response `{ data: { order } }`. No client-supplied price. |
| Customer order history | `GET /orders/my-orders?page=1&limit=10` | Customer Bearer; paginated `{ data: { orders }, pagination, results }`. |
| Customer order detail | `GET /orders/my-orders/:orderId` | Customer owner only; `{ data: { order } }`. |
| Tracking | `GET /orders/my-orders/:orderId/tracking` | Customer owner only; `{ data: { tracking: { orderId, status, statusLabel, updatedAt, statusHistory } } }`. |
| Customer cancellation | `PATCH /orders/my-orders/:orderId/cancel` | Customer owner; only pending and unpaid orders can be cancelled; restores reserved stock transactionally. |

## Admin and lifecycle capabilities

| Capability | API contract | Access and notes |
|---|---|---|
| Admin order list | `GET /orders/admin?status=&page=1&limit=10` | Admin Bearer; optional status filter; paginated, includes populated customer name/email. |
| Admin order detail | `GET /orders/admin/:orderId` | Admin Bearer; `{ data: { order } }`. |
| Change order status | `PATCH /orders/admin/:orderId/status` `{ orderStatus, note? }` | Admin Bearer. Enforced transitions: pending→confirmed/cancelled; confirmed→preparing/cancelled; preparing→out_for_delivery; out_for_delivery→delivered. Paid orders cannot be cancelled/expired without refund. Unpaid order progression is blocked unless development-only `ALLOW_UNPAID_ORDER_PROCESSING=true` outside production. |
| Pizza administration | `POST /pizzas`, `PATCH /pizzas/:id`, `DELETE /pizzas/:id` | Admin Bearer. Create/update use pizza model fields; delete is actual deletion. |
| Inventory list | `GET /toppings?category=&isAvailable=&lowStock=true&page=&limit=` | Admin Bearer; categories `base`, `sauce`, `cheese`, `vegetable`; paginated `{ data: { toppings }, pagination }`. |
| Inventory detail/create/update | `GET /toppings/:id`, `POST /toppings`, `PATCH /toppings/:id` | Admin Bearer. Create accepts name/category/description/price/stock/lowStockThreshold/isAvailable. Update excludes stock; stock has its own endpoint. |
| Stock adjustment | `PATCH /toppings/:id/stock` `{ stock: nonNegativeInteger }` | Admin Bearer. |
| Low stock | `GET /toppings/low-stock?page=&limit=` | Admin Bearer; returns toppings at/below threshold. Daily scheduler emails admin; threshold flag resets after replenishment. |
| Deactivate ingredient | `DELETE /toppings/:id` | Admin Bearer; sets `isAvailable: false`, does not delete. |

## Payments, inventory, and limits

- XPay test-mode checkout is implemented: `POST /payments/xpay/checkout/:orderId` requires verified customer Bearer and returns `{ data: { orderId, sessionId, checkoutUrl } }`. Client should redirect to the returned hosted URL. Backend checks order ownership, pending payment/order state, reserved inventory and expiry, and reuses an existing checkout session.
- XPay webhook `POST /payments/xpay/webhook` is public to the provider and validates the raw body signature. Only a verified successful webhook marks payment paid and can confirm a still-valid, reserved pending order. The frontend return URL is `/payment/return?session_id=…`; the return itself must never imply payment success. There is no payment-status lookup endpoint by session id in the current API; order detail/tracking exposes current backend state.
- Unpaid pending orders expire after 30 minutes by default; worker runs every five minutes. Cancellation/expiration restores reserved ingredients once (`inventoryReleased` guard); MongoDB transactions require replica set or sharded cluster.
- No customer profile/address book, dashboard statistics endpoint, admin analytics endpoint, refund operation, or customer payment-status endpoint was found. Admin order status is guarded by payment conditions. Statistics shown in the preview are explicitly illustrative only.
- The project prompt’s expectation that email verification and XPay are test-mode integrations is broadly present, but the server README has a stale sentence saying payment integration is pending and mentions Razorpay. Actual current routes/controllers/services implement XPay. Verify deployed environment configuration before integration; server code requires an XPay `sk_test_` key and client URL, but secrets stay server-side.

## Preview assumptions and integration risks

- Preview sample pizzas, customers, orders, statuses, metrics, and inventory are fictional visual data. Preview actions only change local presentation or show an explanatory message; they do not call the backend.
- The backend’s `createOrder` response uses authoritative computed prices and currently sets `deliveryFee` to zero, while preview delivery totals are illustrative. The final integrated UI must render backend pricing rather than reuse preview totals.
- Auth refresh depends on the cross-origin HTTP-only cookie and CORS credentials. Use same-site/local origins or deploy a compatible cookie/CORS setup; do not store refresh tokens in JavaScript.
- XPay checkout cannot be considered complete from a browser redirect alone. Use order detail/tracking after return and wait for webhook-driven state. The existing API has no dedicated payment-return verification endpoint.
- `GET /orders/my-orders/:id/tracking` supplies status history; there is no websocket/push API, so polling is required for live-ish tracking.
- Error middleware exposes a generic message for server errors and `{ success:false, status, message }` for API failures. Use actual returned messages for validation/auth failures.

## Frontend structure inspected

`client/` already contains Vite + React 19 with dependencies installed; the implementation preserves that setup and keeps all frontend deliverables under `client/`. `server/` was inspected read-only and was not edited.
