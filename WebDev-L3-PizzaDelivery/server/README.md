# Pizza Delivery API

Base URL: `http://localhost:5000/api`. Authentication uses JWT Bearer access tokens in the Authorization header. The application has three roles:

- `customer`: normal customer functionality; order creation also requires a verified email.
- `admin`: full existing application admin permissions.
- `demoAdmin`: limited management permissions for orders and order status, pizzas/products, and inventory.

Backend order-management, pizza-management, and inventory routes allow both `admin` and `demoAdmin`. XPay payment reconciliation, `/auth/admin/me`, and unrelated admin-only operations remain restricted to `admin`.

## Orders

| Method | Endpoint                                       | Access            | Purpose                                                                                                                                                                                                                                                              |
| ------ | ---------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/orders`                                      | Verified customer | Create an order and reserve ingredient stock transactionally. Body: `{ "items": [{ "pizzaId", "sizeId", "baseId", "sauceId", "cheeseId", "vegetableIds": [], "quantity": 1 }], "deliveryAddress": { "fullName", "phone", "street", "city", "additionalDetails?" } }` |
| GET    | `/orders/my-orders?page=1&limit=10`            | Customer          | Paginated order history                                                                                                                                                                                                                                              |
| GET    | `/orders/my-orders/:orderId`                   | Customer, owner   | Retrieve order details                                                                                                                                                                                                                                               |
| GET    | `/orders/my-orders/:orderId/tracking`          | Customer, owner   | Poll current status, label, and history                                                                                                                                                                                                                              |
| PATCH  | `/orders/my-orders/:orderId/cancel`            | Customer, owner   | Cancel a pending unpaid order                                                                                                                                                                                                                                        |
| GET    | `/orders/admin?status=pending&page=1&limit=10` | Admin, demoAdmin   | Paginated order list, optionally filtered by status                                                                                                                                                                                                                  |
| GET    | `/orders/admin/:orderId`                       | Admin, demoAdmin   | Retrieve an order                                                                                                                                                                                                                                                    |
| PATCH  | `/orders/admin/:orderId/status`                | Admin, demoAdmin   | Body: `{ "orderStatus": "confirmed", "note": "optional" }`                                                                                                                                                                                                           |

Allowed lifecycle: `pending → confirmed → preparing → out_for_delivery → delivered`. Pending and confirmed orders may be cancelled; unpaid pending orders can expire. Tracking labels are `pending/confirmed: Order Received`, `preparing: In Kitchen`, `out_for_delivery: Sent to Delivery`, and `delivered: Completed` (terminal cancellation/expiration have their own labels).

## Inventory and alerts

Ingredient stock is reserved in the order creation transaction. Cancellation and expiration restore it in a transaction guarded by `inventoryReleased`, so competing release attempts cannot restore twice. Pending unpaid orders expire after 30 minutes by default; the worker runs every five minutes. Configure `ORDER_EXPIRATION_CRON` to change its schedule. MongoDB must support transactions (replica set or sharded cluster).

Low-stock checks run using `LOW_STOCK_CRON` (default `0 9 * * *`). Configure `ADMIN_EMAIL` and the mail transport variables consumed by `utils/emailService.js`. Alert flags are claimed before sending to avoid duplicate messages between application instances and are released if sending fails; they reset once stock rises above the threshold.

## Payments

XPay Checkout is implemented in Test Mode. Configure `XPAY_SECRET_KEY`, `XPAY_WEBHOOK_SECRET`, and `CLIENT_URL` on the server, then configure the XPay webhook to send `checkout.session.completed` and `checkout.session.async_payment_succeeded` events to `/api/payments/xpay/webhook`. Checkout creation is available at `POST /api/payments/xpay/checkout/:orderId` for verified customers. Payment status changes only after the server verifies provider payment data; a browser redirect alone does not confirm payment.

Only users with the `admin` role can request provider-backed verification for an existing order through `POST /api/payments/xpay/reconcile/:orderId`; `demoAdmin` is denied. Reconciliation fails closed when provider payment or refund data is missing, inconsistent, or indicates any refund. Do not use this endpoint as a substitute for provider verification. The backend does not provide a refund operation.

Production does not permit admin progression of unpaid orders. For local development only, set `ALLOW_UNPAID_ORDER_PROCESSING=true` with `NODE_ENV` other than `production`; startup logs a warning and the API leaves payment status `pending`. Do not enable this setting in production.

## Other route groups

- `/health`: service health check.
- `/pizzas`: public list/detail; admin create/update/delete.
- `/pizza-builder`: pizza size and ingredient selection data.
- `/toppings`: inventory list, detail, creation, updates, stock adjustments, deactivation, and `/low-stock` listing; these inventory routes allow `admin` and `demoAdmin`.
- `/auth`: registration, login, verification, refresh, and logout endpoints. `GET /auth/admin/me` is restricted to `admin`; `demoAdmin` can use the authenticated user's own profile endpoint at `GET /auth/me`.
- `/scheduler`: order-expiration and low-stock scheduler endpoints authenticate with the separate scheduler secret. Access is not granted by either application admin role.

Run the backend tests with `npm test` from this directory.

## Manually seeding the two demo accounts

The one-time `npm run seed:demo-accounts` command uses the existing `MONGODB_URI` and the `pizza_delivery` database. Before running it, set `DEMO_ACCOUNTS_EXPECTED_CLUSTER_HOST` for that terminal session to the hostname of the intended production Atlas cluster. In Atlas, open the cluster's **Connect** dialog and copy only the SRV hostname from the application connection string: the host portion after `@` and before the first `/`. Do not copy the scheme, credentials, database path, or query string, and do not share the value. The seed requires an SRV connection and compares this expected hostname with the connected MongoDB driver's SRV cluster identity and live topology.

For PowerShell, from this `server` directory, set the value without printing it:

```powershell
$env:DEMO_ACCOUNTS_EXPECTED_CLUSTER_HOST = '<your Atlas SRV cluster hostname>'
npm run seed:demo-accounts
```

Use the application's established local environment loading for `MONGODB_URI`; the seed refuses to proceed unless the URI database and the connected database are both `pizza_delivery`. Environment variables already present in the shell take precedence over values loaded from `.env`, so set this expected host from the same Atlas cluster used by the selected `MONGODB_URI`. The command asks for both passwords through hidden interactive input. It does not send email. The expected-host variable is required for this manual command only and must not be added to Vercel or production application configuration.

### Local DNS override

If Node.js cannot resolve MongoDB Atlas SRV records using the machine's default DNS configuration, local backend startup can use an optional DNS server list. Add `LOCAL_DNS_SERVERS=address1,address2` to your local server `.env` file, using DNS server IP addresses separated by commas. This setting is applied only when starting the backend directly with `node index.js` or `npm start`; it is ignored when `NODE_ENV=production` or when `VERCEL` is set. If the setting is absent, Node.js uses its default DNS configuration. Do not add this local setting to Vercel environment variables.
