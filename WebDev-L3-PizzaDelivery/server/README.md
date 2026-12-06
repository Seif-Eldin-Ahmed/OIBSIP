# Pizza Delivery API

Base URL: `http://localhost:5000/api`. Authentication uses JWT Bearer access tokens in the Authorization header. Admin routes require the admin role; customer routes require the customer role. Order creation also requires a verified email.

## Orders

| Method | Endpoint                                       | Access            | Purpose                                                                                                                                                                                                                                                              |
| ------ | ---------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/orders`                                      | Verified customer | Create an order and reserve ingredient stock transactionally. Body: `{ "items": [{ "pizzaId", "sizeId", "baseId", "sauceId", "cheeseId", "vegetableIds": [], "quantity": 1 }], "deliveryAddress": { "fullName", "phone", "street", "city", "additionalDetails?" } }` |
| GET    | `/orders/my-orders?page=1&limit=10`            | Customer          | Paginated order history                                                                                                                                                                                                                                              |
| GET    | `/orders/my-orders/:orderId`                   | Customer, owner   | Retrieve order details                                                                                                                                                                                                                                               |
| GET    | `/orders/my-orders/:orderId/tracking`          | Customer, owner   | Poll current status, label, and history                                                                                                                                                                                                                              |
| PATCH  | `/orders/my-orders/:orderId/cancel`            | Customer, owner   | Cancel a pending unpaid order                                                                                                                                                                                                                                        |
| GET    | `/orders/admin?status=pending&page=1&limit=10` | Admin             | Paginated order list, optionally filtered by status                                                                                                                                                                                                                  |
| GET    | `/orders/admin/:orderId`                       | Admin             | Retrieve an order                                                                                                                                                                                                                                                    |
| PATCH  | `/orders/admin/:orderId/status`                | Admin             | Body: `{ "orderStatus": "confirmed", "note": "optional" }`                                                                                                                                                                                                           |

Allowed lifecycle: `pending → confirmed → preparing → out_for_delivery → delivered`. Pending and confirmed orders may be cancelled; unpaid pending orders can expire. Tracking labels are `pending/confirmed: Order Received`, `preparing: In Kitchen`, `out_for_delivery: Sent to Delivery`, and `delivered: Completed` (terminal cancellation/expiration have their own labels).

## Inventory and alerts

Ingredient stock is reserved in the order creation transaction. Cancellation and expiration restore it in a transaction guarded by `inventoryReleased`, so competing release attempts cannot restore twice. Pending unpaid orders expire after 30 minutes by default; the worker runs every five minutes. Configure `ORDER_EXPIRATION_CRON` to change its schedule. MongoDB must support transactions (replica set or sharded cluster).

Low-stock checks run using `LOW_STOCK_CRON` (default `0 9 * * *`). Configure `ADMIN_EMAIL` and the mail transport variables consumed by `utils/emailService.js`. Alert flags are claimed before sending to avoid duplicate messages between application instances and are released if sending fails; they reset once stock rises above the threshold.

## Payments

XPay Checkout is implemented in Test Mode. Configure `XPAY_SECRET_KEY`, `XPAY_WEBHOOK_SECRET`, and `CLIENT_URL` on the server, then configure the XPay webhook to send `checkout.session.completed` and `checkout.session.async_payment_succeeded` events to `/api/payments/xpay/webhook`. Checkout creation is available at `POST /api/payments/xpay/checkout/:orderId` for verified customers. Payment status changes only after the server verifies provider payment data; a browser redirect alone does not confirm payment.

Admins can request provider-backed verification for an existing order through `POST /api/payments/xpay/reconcile/:orderId`. Reconciliation fails closed when provider payment or refund data is missing, inconsistent, or indicates any refund. Do not use this endpoint as a substitute for provider verification. The backend does not provide a refund operation.

Production does not permit admin progression of unpaid orders. For local development only, set `ALLOW_UNPAID_ORDER_PROCESSING=true` with `NODE_ENV` other than `production`; startup logs a warning and the API leaves payment status `pending`. Do not enable this setting in production.

## Other route groups

- `/health`: service health check.
- `/pizzas`: public list/detail; admin create/update/delete.
- `/pizza-builder`: pizza size and ingredient selection data.
- `/toppings`: admin-only inventory list, detail, creation, updates, stock adjustments, deactivation, and `/low-stock` listing.
- `/auth`: registration, login, verification, refresh, and logout endpoints.

Run the backend tests with `npm test` from this directory.

### Local DNS override

If Node.js cannot resolve MongoDB Atlas SRV records using the machine's default DNS configuration, local backend startup can use an optional DNS server list. Add `LOCAL_DNS_SERVERS=address1,address2` to your local server `.env` file, using DNS server IP addresses separated by commas. This setting is applied only when starting the backend directly with `node index.js` or `npm start`; it is ignored when `NODE_ENV=production` or when `VERCEL` is set. If the setting is absent, Node.js uses its default DNS configuration. Do not add this local setting to Vercel environment variables.
