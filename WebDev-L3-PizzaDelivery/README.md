# pomodoroNEAPOLITAN, DELIVERED

### Neapolitan-style pizza, made to order and delivered with care.

A full-stack pizza ordering and delivery management platform with separate customer and restaurant Admin experiences.

## Table of contents

- [Overview](#overview)
- [Features](#features)
- [Technology stack](#technology-stack)
- [Screenshots](#screenshots)
- [Project structure](#project-structure)
- [Prerequisites](#prerequisites)
- [Installation and setup](#installation-and-setup)
- [Environment variables](#environment-variables)
- [API overview](#api-overview)
- [Payment integration](#payment-integration)
- [Testing](#testing)
- [Security notes](#security-notes)
- [Future improvements](#future-improvements)
- [License](#license)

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

### Payment and order lifecycle

- Create an order with server-side price validation and transactional ingredient-stock reservation.
- Redirect customers to XPay's hosted Test Mode checkout.
- Confirm payment from verified provider webhook events; a return redirect alone does not mark an order paid.
- Let Admins request provider-backed payment reconciliation.
- Expire pending unpaid orders on a schedule and restore reserved stock when eligible orders are cancelled or expire.
- Track orders through pending, confirmed, preparing, out for delivery, and delivered states.

## Technology stack

| Area | Technologies |
| --- | --- |
| Frontend | React 19, Vite 8, JavaScript, CSS |
| Backend | Node.js, Express 5 |
| Database | MongoDB, Mongoose |
| Authentication | JSON Web Tokens, HTTP-only refresh cookies, bcryptjs |
| Payments | XPay hosted checkout and webhook integration (Test Mode) |
| Supporting services | Nodemailer, node-cron |
| Image assets | Optimized WebP pizza images |

## Screenshots

Screenshots are not currently included in the repository. Add reviewed application screenshots here when available.

## Project structure

```text
.
├── client/
│   ├── public/images/pizzas/   # Optimized WebP pizza images
│   ├── src/
│   │   ├── components/         # Shared UI components
│   │   ├── context/            # Auth, cart, and navigation state
│   │   ├── layouts/            # App shell and navigation
│   │   ├── pages/              # Customer, Admin, and preview screens
│   │   ├── services/           # API client
│   │   └── styles/             # Application styles
│   ├── .env.example
│   └── package.json
└── server/
    ├── config/                 # Database connection
    ├── controllers/            # API handlers
    ├── middleware/             # Auth, rate limits, and errors
    ├── models/                 # Mongoose models
    ├── routes/                 # Express route groups
    ├── seed/                   # Data and Admin seed utilities
    ├── services/               # XPay and scheduled services
    ├── test/                   # Node test runner suites
    └── package.json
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

   ```sh
   cd client
   cp .env.example .env
   cd ..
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

| Variable | Purpose |
| --- | --- |
| `PORT` | API listening port; defaults to `5000`. |
| `NODE_ENV` | Runtime mode; affects secure cookies and production order-payment rules. |
| `MONGODB_URI` | MongoDB connection string. |
| `CLIENT_URL` | Allowed frontend CORS origin and frontend return URL base for XPay. Defaults to `http://localhost:5173` for CORS. |
| `JWT_SECRET` | Secret used to sign and verify access tokens. |
| `JWT_EXPIRES_IN` | Optional access-token lifetime; defaults to `15m`. |
| `REFRESH_TOKEN_EXPIRES_DAYS` | Optional refresh-token lifetime in days; defaults to `7`. |
| `EMAIL_HOST` | SMTP host. |
| `EMAIL_PORT` | SMTP port. |
| `EMAIL_USER` | SMTP username and test-email recipient. |
| `EMAIL_PASS` | SMTP password. |
| `EMAIL_FROM` | Sender address used by the email service. |
| `ADMIN_NAME` | Name for the initial Admin account created by `npm run seed:admin`. |
| `ADMIN_EMAIL` | Email for the initial Admin account created by `npm run seed:admin`; also the recipient for scheduled low-stock alerts. |
| `ADMIN_PASSWORD` | Password for the initial Admin account created by `npm run seed:admin`. |
| `XPAY_SECRET_KEY` | Server-side XPay Test Mode API key. |
| `XPAY_WEBHOOK_SECRET` | Secret used to verify XPay webhook signatures. |
| `LOW_STOCK_CRON` | Optional cron schedule for low-stock checks; defaults to `0 9 * * *`. |
| `ORDER_EXPIRATION_CRON` | Optional cron schedule for pending-order expiry checks; defaults to `*/5 * * * *`. |
| `ALLOW_UNPAID_ORDER_PROCESSING` | Development-only opt-in for Admin progression of unpaid orders; honored only when `NODE_ENV` is not `production`. |

Frontend configuration:

| Variable | Purpose |
| --- | --- |
| `VITE_API_BASE_URL` | API root used by the frontend. `client/.env.example` sets `http://localhost:5000/api`; the code uses the same value when this variable is omitted. |

Vite exposes `VITE_` variables to browser code. Do not place secrets in frontend environment variables.

## API overview

The API is mounted under `/api`. Route groups and their verified prefixes are:

| Prefix | Purpose |
| --- | --- |
| `/api/health` | Service health check. |
| `/api/auth` | Customer registration, email verification, customer/Admin login, token refresh, logout, current-user lookup, and password recovery. |
| `/api/pizzas` | Public pizza catalog and Admin menu management. |
| `/api/pizza-builder` | Builder options and pizza price calculation. |
| `/api/orders` | Customer order creation, history, detail, tracking and eligible cancellation; Admin order listing, detail, and status updates. |
| `/api/toppings` | Ingredient catalog and Admin inventory operations, including stock and low-stock listing. |
| `/api/payments` | XPay checkout creation, provider webhook processing, and Admin payment reconciliation. |

See `server/routes/` for the implemented route definitions and access middleware.

## Payment integration

The current integration creates an XPay hosted checkout session in **Test Mode**. Configure a Test Mode `XPAY_SECRET_KEY`, webhook signing secret, and `CLIENT_URL` on the backend, then configure XPay to deliver the supported checkout completion and asynchronous-success events to `/api/payments/xpay/webhook`.

The server verifies provider data before recording a successful payment. The browser redirect is not proof of payment. Admin reconciliation also checks provider data. This setup is for development and test transactions; it is not production payment processing. Obtain and configure the provider's production credentials and production webhook settings before accepting live payments.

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
