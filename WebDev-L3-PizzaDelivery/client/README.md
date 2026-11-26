# Pomodoro Pizza Delivery — Client

Production React frontend built with the repository’s existing Vite setup. The approved Design A2 visual system is used for production pages. The interactive mock previews remain available at `/preview/design-a` and `/preview/design-a2`.

## Run locally

From this directory:

```sh
npm install
npm run dev
```

The development server runs at `http://localhost:5173` by default. Build and preview the production bundle with:

```sh
npm run build
npm run preview
```

Lint with `npm run lint`.

## Frontend environment

Copy `.env.example` to `.env` when the API is not at its local default:

```env
VITE_API_BASE_URL=http://localhost:5000/api
```

The frontend never contains provider credentials. Access tokens remain in memory; refresh uses the backend’s HTTP-only cookie with credentialed requests.

## Backend prerequisites

Run the existing API separately from `server/`. The backend must allow the frontend origin in `CLIENT_URL`/CORS and have its database and mail transport configured. The existing XPay test integration requires server-side `XPAY_SECRET_KEY`, `XPAY_WEBHOOK_SECRET`, and `CLIENT_URL`; configure the test-mode key and webhook at the provider. Other backend settings include `MONGODB_URI`, `JWT_SECRET`, optional `JWT_EXPIRES_IN`, refresh token duration, and the email transport variables documented in the server code. Never put these server values in `client/.env`.

Customer order creation requires verified email. Payment status is read from the order API and changes only after backend verification of XPay provider data through a webhook or Admin reconciliation. The return screen retrieves the order using its id saved in the same browser session; the backend does not expose a lookup by checkout session id. A checkout redirect is not proof of payment.

The API does not currently offer dashboard analytics, customer address books, refunds, or a direct payment-status-by-session endpoint. Admin dashboard therefore uses live order and low-stock records rather than invented statistics.
