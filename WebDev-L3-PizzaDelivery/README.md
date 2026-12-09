<p align="center">
  <img src="screenshots/01-homepage.png" alt="pomodoroNEAPOLITAN customer homepage" width="900" />
</p>

<h1 align="center">pomodoroNEAPOLITAN, DELIVERED</h1>

<p align="center"><strong>Neapolitan-style pizza, made to order and delivered with care.</strong></p>

<p align="center">A full-stack pizza ordering and delivery management platform with separate customer and restaurant Admin experiences.</p>

<p align="center">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=20232A&style=flat-square" />
  <img alt="Vite 8" src="https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white&style=flat-square" />
  <img alt="JavaScript" src="https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=20232A&style=flat-square" />
  <img alt="Node.js 20.19+ or 22.12+" src="https://img.shields.io/badge/Node.js-20.19%2B%20%7C%2022.12%2B-339933?logo=nodedotjs&logoColor=white&style=flat-square" />
  <img alt="Express 5" src="https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white&style=flat-square" />
  <img alt="MongoDB" src="https://img.shields.io/badge/MongoDB-Mongoose-47A248?logo=mongodb&logoColor=white&style=flat-square" />
  <img alt="XPay Test Mode" src="https://img.shields.io/badge/XPay-Test_Mode-6C4AB6?style=flat-square" />
</p>

## Contents

| Product | Development | Operations |
| --- | --- | --- |
| [Overview](#overview) · [Features](#features) · [Admin Demo](#admin-demo-mode) · [Live demo and credentials](#live-website-demo--test-credentials) · [Screenshots](#screenshots) | [Technology stack](#technology-stack) · [Project structure](#project-structure) · [Prerequisites](#prerequisites) · [Installation](#installation-and-setup) | [Environment variables](#environment-variables) · [Scheduled jobs](#scheduled-jobs) · [API overview](#api-overview) · [Payment integration](#payment-integration) · [Testing](#testing) · [Security notes](#security-notes) · [Future improvements](#future-improvements) · [License](#license) |

## Overview

pomodoroNEAPOLITAN, DELIVERED brings together a customer storefront and an operational Admin dashboard. Customers can browse the menu, customize pizzas, manage a cart, place orders, pay through XPay's hosted Test Mode checkout, and follow order status. Restaurant administrators can manage orders, menu items, and ingredient inventory.

The frontend is a React application built with Vite. The Express API uses MongoDB through Mongoose for accounts, catalog data, inventory, orders, and payment state.

## Features

### Customer experience

- Browse available pizzas and view item details.
- Build a custom pizza from available sizes and ingredients, with server-calculated pricing.
- Maintain a cart and submit delivery details at checkout.
- Register, sign in, verify email, and use password recovery flows.
- Review order history and order details, track status updates, and cancel eligible orders.
- Use account pages protected by customer-role checks.

### Admin dashboard

- Review orders and update their allowed lifecycle status.
- Create, edit, and remove menu pizzas.
- Browse and filter ingredient inventory, adjust stock, set low-stock thresholds, and deactivate or permanently delete ingredients.
- Receive scheduled low-stock email alerts when mail settings are configured.

The project also includes a separate, read-only [Admin Demo Mode](#admin-demo-mode).

### Payment and order lifecycle

- Create an order with server-side price validation and transactional ingredient-stock reservation.
- Redirect customers to XPay's hosted Test Mode checkout.
- Confirm payment from verified provider webhook events; a return redirect alone does not mark an order paid.
- Provide an Admin-authenticated backend API for provider-backed payment reconciliation; this is not currently an action in the Admin frontend.
- Expire pending unpaid orders on a schedule and restore reserved stock when eligible orders are cancelled or expire.
- Track orders through pending, confirmed, preparing, out for delivery, and delivered states.

## Admin Demo Mode

### Overview

Admin Demo is publicly accessible without an Admin login. It uses fictional sample data stored in the client and is separate from the authenticated Admin dashboard.

### Available Pages

- `/admin-demo` — Admin overview.
- `/admin-demo/orders` — Sample orders.
- `/admin-demo/orders/:id` — Sample order details.
- `/admin-demo/pizzas` — Sample pizza catalog.
- `/admin-demo/inventory` — Sample inventory.

### Read-only Behavior

The Demo serves fictional client-side fixtures for read requests and rejects write requests. Demo actions do not modify production data, and these client-side routes do not add backend API endpoints.

### Screenshots

Admin Demo screenshots are included in the [Screenshots](#screenshots) gallery.

## Live Website Demo & Test Credentials

**🌐 Live website:** [pomodoro-neapolitan.vercel.app](https://pomodoro-neapolitan.vercel.app)

### Demo accounts

| Account | Email | Password |
| --- | --- | --- |
| **Demo Customer** | `demo-customer@pizza-delivery.com` | `demo-customer-ps-1235` |
| **Demo Admin** | `demo-admin@pizza-delivery.com` | `demo-admin-ps-1235` |

The Demo Admin account has restricted administrative permissions and is intended only for testing the available demo features.

### XPay test card

> **Test Mode only:** These details work in XPay Test Mode and do not represent a real payment card.

| Field | Value |
| --- | --- |
| Card number | `5123 4500 0000 0008` |
| Expiry date | `01/39` |
| CVC | `100` |
| Payment mode | **Test Mode** |

## Technology stack

| Area                | Technologies                                             |
| ------------------- | -------------------------------------------------------- |
| Frontend            | React 19, Vite 8, JavaScript, CSS                        |
| Backend             | Node.js, Express 5                                       |
| Database            | MongoDB, Mongoose                                        |
| Authentication      | JSON Web Tokens, HTTP-only refresh cookies, bcryptjs     |
| Payments            | XPay hosted checkout and webhook integration (Test Mode) |
| Supporting services | Nodemailer, node-cron                                    |
| Image assets        | Optimized WebP pizza images                              |

## Screenshots

Explore the customer ordering flow, restaurant dashboard, and read-only Admin Demo.

<table>
  <tr>
    <td align="center"><a href="screenshots/01-homepage.png"><img src="screenshots/01-homepage.png" alt="Customer homepage" width="420" /></a><br /><strong>Customer homepage</strong><br />Browse the pizza menu.</td>
    <td align="center"><a href="screenshots/02-pizza-builder.png"><img src="screenshots/02-pizza-builder.png" alt="Pizza builder" width="420" /></a><br /><strong>Pizza builder</strong><br />Customize a pizza.</td>
  </tr>
  <tr>
    <td align="center"><a href="screenshots/03-cart-checkout.png"><img src="screenshots/03-cart-checkout.png" alt="Cart and checkout" width="420" /></a><br /><strong>Cart and checkout</strong><br />Review an order before checkout.</td>
    <td align="center"><a href="screenshots/04-order-details.png"><img src="screenshots/04-order-details.png" alt="Customer order details" width="420" /></a><br /><strong>Order tracking</strong><br />View order details and status.</td>
  </tr>
  <tr>
    <td align="center"><a href="screenshots/05-admin-dashboard.png"><img src="screenshots/05-admin-dashboard.png" alt="Admin dashboard" width="420" /></a><br /><strong>Admin dashboard</strong><br />Review restaurant operations.</td>
    <td align="center"><a href="screenshots/06-admin-inventory.png"><img src="screenshots/06-admin-inventory.png" alt="Admin inventory" width="420" /></a><br /><strong>Inventory management</strong><br />Manage ingredient stock.</td>
  </tr>
  <tr>
    <td align="center"><a href="screenshots/07-admin-demo-overview.png"><img src="screenshots/07-admin-demo-overview.png" alt="Admin Demo dashboard" width="420" /></a><br /><strong>Admin Demo dashboard</strong><br />Explore sample operational data.</td>
    <td align="center"><a href="screenshots/08-admin-demo-inventory.png"><img src="screenshots/08-admin-demo-inventory.png" alt="Admin Demo inventory" width="420" /></a><br /><strong>Admin Demo inventory</strong><br />Browse sample inventory.</td>
  </tr>
</table>

## Project structure

```text
.
|-- screenshots/
|   |-- 01-homepage.png
|   |-- 02-pizza-builder.png
|   |-- 03-cart-checkout.png
|   |-- 04-order-details.png
|   |-- 05-admin-dashboard.png
|   `-- 06-admin-inventory.png
|-- README.md
|-- client/
|   |-- public/images/pizzas/   # Optimized WebP pizza images
|   |-- src/
|   |   |-- assets/
|   |   |-- components/         # Shared UI components
|   |   |-- context/            # Auth, cart, and navigation state
|   |   |-- layouts/            # App shell and navigation
|   |   |-- pages/              # Customer, Admin, preview screens; Admin Demo reuses Admin pages
|   |   |   `-- preview/
|   |   |-- services/           # API client and Admin Demo sample data (admin-demo-data.js)
|   |   |-- styles/             # Application styles
|   |   `-- utils/
|   |-- test/
|   |-- .env.example
|   `-- package.json
`-- server/
    |-- api/
    |-- config/                 # Database connection
    |-- controllers/            # API handlers
    |-- integration-tests/
    |-- middleware/             # Auth, rate limits, and errors
    |-- models/                 # Mongoose models
    |-- routes/                 # Express route groups
    |-- seed/                   # Data and Admin seed utilities
    |-- services/               # XPay and scheduled services
    |-- test/                   # Node test runner suites
    |-- utils/
    `-- package.json
```

## Prerequisites

- Node.js `^20.19.0` or `>=22.12.0` and npm, as required by the installed Vite version.
- A MongoDB deployment. Order placement and stock updates use transactions, so MongoDB must support transactions (for example, a replica set or sharded cluster).
- XPay Test Mode credentials and webhook configuration for exercising online checkout.
- SMTP credentials if using verification, password-reset, or low-stock alert email flows.

## Installation and setup

1. Clone the repository and enter the project directory:

   ```sh
   git clone https://github.com/Seif-Eldin-Ahmed/OIBSIP
   cd OIBSIP/WebDev-L3-PizzaDelivery
   ```

2. Install dependencies in both applications:

   ```sh
   cd server
   npm install
   cd ../client
   npm install
   cd ..
   ```

3. Configure the backend by creating `server/.env` with the variables listed under [Environment variables](#environment-variables). Set `MONGODB_URI`, authentication secrets, the client origin, and the email/payment settings needed for the flows you will use. Keep this file private.

4. Configure the frontend. `client/.env.example` documents the optional API base URL. The default is `http://localhost:5000/api`; copy the example if you need to set or change it:

   From the project directory, enter `client` first. On macOS or Linux, copy the example and return with:

   ```sh
   cd client
   cp .env.example .env
   cd ..
   ```

   In PowerShell on Windows, use:

   ```powershell
   Set-Location client
   Copy-Item .env.example .env
   Set-Location ..
   ```

   Set `VITE_API_BASE_URL` to the API root, including `/api` (for example, `http://localhost:5000/api`). The frontend does not need provider credentials.

5. Start the API in one terminal:

   ```sh
   cd server
   npm run dev
   ```

6. Start Vite in a second terminal:

   ```sh
   cd client
   npm run dev
   ```

   Vite serves the frontend at `http://localhost:5173` by default; the API listens on port `5000` unless `PORT` is set. The server's CORS origin is configured through `CLIENT_URL`.

The backend also provides `npm run seed` and `npm run seed:admin` for its seed utilities. Review the corresponding scripts and set their required environment before running them.

## Environment variables

Create `server/.env` locally; there is no checked-in backend environment example. These are the variable names read by the server code. Use your own local values and never commit credentials.

| Variable                        | Purpose                                                                                                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PORT`                          | API listening port; defaults to `5000`.                                                                                                                                        |
| `NODE_ENV`                      | Runtime mode; affects secure cookies and production order-payment rules.                                                                                                       |
| `MONGODB_URI`                   | MongoDB connection string.                                                                                                                                                     |
| `CLIENT_URL`                    | Allowed frontend CORS origin and frontend return URL base for XPay. Defaults to `http://localhost:5173` for CORS.                                                              |
| `JWT_SECRET`                    | Secret used to sign and verify access tokens.                                                                                                                                  |
| `JWT_EXPIRES_IN`                | Optional access-token lifetime; defaults to `15m`.                                                                                                                             |
| `REFRESH_TOKEN_EXPIRES_DAYS`    | Optional refresh-token lifetime in days; defaults to `7`.                                                                                                                      |
| `EMAIL_HOST`                    | SMTP host.                                                                                                                                                                     |
| `EMAIL_PORT`                    | SMTP port.                                                                                                                                                                     |
| `EMAIL_USER`                    | SMTP username and test-email recipient.                                                                                                                                        |
| `EMAIL_PASS`                    | SMTP password.                                                                                                                                                                 |
| `EMAIL_FROM`                    | Sender address used by the email service.                                                                                                                                      |
| `ADMIN_NAME`                    | Name for the initial Admin account created by `npm run seed:admin`.                                                                                                            |
| `ADMIN_EMAIL`                   | Email for the initial Admin account created by `npm run seed:admin`; also the recipient for scheduled low-stock alerts.                                                        |
| `ADMIN_PASSWORD`                | Password for the initial Admin account created by `npm run seed:admin`.                                                                                                        |
| `XPAY_SECRET_KEY`               | Server-side XPay Test Mode API key.                                                                                                                                            |
| `XPAY_WEBHOOK_SECRET`           | Secret used to verify XPay webhook signatures.                                                                                                                                 |
| `VERCEL_OIDC_TOKEN`             | Vercel-provided server-side OIDC credential used by the Blob SDK; do not set it as a `VITE_` variable or share it. |
| `BLOB_STORE_ID`                 | ID of the connected Vercel Blob store used with OIDC. |
| `BLOB_WEBHOOK_PUBLIC_KEY`       | Server-side public key used to verify signed Blob upload-completion callbacks. |
| `VERCEL_BLOB_CALLBACK_URL`      | Optional local-only public HTTPS tunnel origin for Blob completion callbacks. The backend appends `/api/pizzas/images/upload`. Do not set this in the browser. |
| `LOW_STOCK_CRON`                | Optional schedule for the local Node.js low-stock scheduler; defaults to `0 9 * * *` in the Node process timezone. It does not configure the GitHub Actions schedule.          |
| `ORDER_EXPIRATION_CRON`         | Optional schedule for the local Node.js order-expiration scheduler; defaults to `*/5 * * * *` in the Node process timezone. It does not configure the GitHub Actions schedule. |
| `SCHEDULER_SECRET`              | Secret bearer credential required by protected scheduled-job endpoints. Configure the same secret in the backend environment and the GitHub Actions `SCHEDULER_SECRET` secret. |
| `ALLOW_UNPAID_ORDER_PROCESSING` | Development-only opt-in for Admin progression of unpaid orders; honored only when `NODE_ENV` is not `production`.                                                              |

Frontend configuration:

| Variable            | Purpose                                                                                                                                            |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_API_BASE_URL` | API root used by the frontend. `client/.env.example` sets `http://localhost:5000/api`; the code uses the same value when this variable is omitted. |

Vite exposes `VITE_` variables to browser code. Do not place secrets in frontend environment variables.

Pizza image uploads use Vercel Blob presigned client uploads. The Express API issues a short-lived token scoped to one randomized `pizza-images/` pathname, JPEG/PNG/WebP, and 5 MB, using Vercel OIDC (`VERCEL_OIDC_TOKEN` and `BLOB_STORE_ID`); completion callbacks are verified with `BLOB_WEBHOOK_PUBLIC_KEY`. No read-write Blob token is required. Locally, link this project with the Vercel CLI and pull the Preview variables into the separate ignored file `server/.env.vercel.local` (for example, run `vercel env pull server/.env.vercel.local --environment=preview` from the linked project root); the Express entry point loads it after `server/.env` without replacing existing values. Confirm the pulled environment provides the OIDC token, Blob store ID, and webhook public key. Local completion verification and cleanup also require a public HTTPS tunnel forwarding to the local API and `VERCEL_BLOB_CALLBACK_URL` set to the tunnel origin. The callback URL is the tunnel origin plus `/api/pizzas/images/upload`; Vercel deployments use their Preview or Production hostname with that same API path. Never put these credentials in frontend variables or share them.

## Scheduled jobs

The repository includes two GitHub Actions workflows that call protected backend endpoints: [`.github/workflows/low-stock.yml`](../.github/workflows/low-stock.yml) and [`.github/workflows/order-expiration.yml`](../.github/workflows/order-expiration.yml). They are the scheduled-job mechanism for the Vercel deployment. Although the backend also defines `node-cron` schedulers for a standalone Node.js process, Vercel imports the Express app without running the `startServer()` entry point that starts those in-process schedulers. GitHub Actions therefore trigger the backend jobs over HTTP instead of relying on a continuously running process.

| Job                      | Endpoint                               | GitHub Actions schedule           | Backend behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------ | -------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Low-stock check          | `POST /api/scheduler/low-stock`        | `0 6 * * *` and `0 7 * * *` (UTC) | The backend checks the current time in `Africa/Cairo` and runs only for the trigger matching 09:00 Cairo time. The two UTC triggers account for Cairo's UTC+3 and UTC+2 offsets; the other trigger is skipped. Manual workflow dispatch is also restricted to the 09:00 Cairo hour. A database claim keyed to the Cairo calendar date prevents duplicate daily runs. When ingredients are at or below their thresholds, the backend sends an alert to `ADMIN_EMAIL`; it avoids repeat alerts until stock rises above the threshold. |
| Pending-order expiration | `POST /api/scheduler/order-expiration` | `*/5 * * * *` (UTC)               | The endpoint finds pending, unpaid orders whose expiration time has passed (orders expire 30 minutes after creation by default), restores reserved inventory transactionally, and marks eligible orders expired. It also retries eligible XPay session cancellations for cancelled or expired unpaid orders.                                                                                                                                                                                                                        |

Both workflows can also be started manually with `workflow_dispatch`. They require these GitHub Actions repository secrets:

- `VERCEL_BACKEND_URL`: backend origin; the workflow appends the appropriate `/api/scheduler/...` path.
- `SCHEDULER_SECRET`: must match the backend `SCHEDULER_SECRET` environment variable. The workflows send it as a Bearer credential; the backend rejects scheduled-job requests if it is missing or invalid.

The backend also needs its normal database configuration. Low-stock emails additionally require `ADMIN_EMAIL` and the SMTP variables listed above. The local `LOW_STOCK_CRON` and `ORDER_EXPIRATION_CRON` settings affect only the standalone Node.js schedulers, not the GitHub Actions schedules.

## API overview

The API is mounted under `/api`. Route groups and their verified prefixes are:

| Prefix               | Purpose                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/health`        | Service health check.                                                                                                                                   |
| `/api/auth`          | Customer registration, email verification, customer/Admin login, token refresh, logout, current-user lookup, and password recovery.                     |
| `/api/pizzas`        | Public pizza catalog and Admin menu management.                                                                                                         |
| `/api/pizza-builder` | Builder options and pizza price calculation.                                                                                                            |
| `/api/orders`        | Customer order creation, history, detail, tracking and eligible cancellation; Admin order listing, detail, and status updates.                          |
| `/api/toppings`      | Ingredient catalog and Admin inventory operations, including stock and low-stock listing.                                                               |
| `/api/payments`      | XPay checkout creation and webhook processing; also includes an Admin-authenticated reconciliation API that is not exposed as an Admin frontend action. |

See `server/routes/` for the implemented route definitions and access middleware.

## Payment integration

The current integration creates XPay hosted checkout sessions in **Test Mode**. Configure a Test Mode `XPAY_SECRET_KEY`, `XPAY_WEBHOOK_SECRET`, and `CLIENT_URL` on the backend, then configure XPay to deliver the supported checkout completion and asynchronous-success events to `/api/payments/xpay/webhook`. The browser redirect is not proof of payment; the server verifies provider data before recording payment. This repository documents a Test Mode integration and does not claim support for live payment processing.

The backend also provides `POST /api/payments/xpay/reconcile/:orderId` for an authenticated Admin. This API retrieves and verifies the order's existing XPay session on the server, then reconciles payment and order state under the existing payment lifecycle and inventory safeguards. It is an API capability only; there is currently no reconciliation action in the Admin frontend. It does not create a new checkout session. The Admin route still enforces authentication and authorization.

## Testing

Run backend tests with Node's built-in test runner:

```sh
cd server
npm test
```

The backend tests cover order and payment lifecycles, XPay service and reconciliation behavior, inventory cases, and order-status filtering. The client has a test file in `client/test/`, but `client/package.json` does not currently define a test script.

Available frontend quality commands:

```sh
cd client
npm run lint
npm run build
```

There are no separate backend lint or build scripts in `server/package.json`.

## Security notes

- Keep `server/.env` and all credentials out of version control. Use placeholders in documentation and rotate any credential that is accidentally exposed.
- Keep XPay and JWT secrets on the server. The browser only receives the configured API base URL.
- Access tokens are held in frontend memory; refresh tokens are handled through an HTTP-only cookie.
- The backend applies authentication and role checks to customer and Admin operations. Customer order access is scoped to the order owner, and Admin routes require the Admin role.
- Email verification is required before a customer can place an order. The backend also applies rate limits to authentication and verification routes.
- Do not enable `ALLOW_UNPAID_ORDER_PROCESSING` in production.

## Future improvements

- Add customer address-book management for frequently used delivery locations.
- Add a supported refund workflow and related Admin tools.
- Add operational dashboard analytics through explicit backend metrics endpoints.
- Add a client test script and automated frontend test coverage.

## License

No license has been specified in the repository.
