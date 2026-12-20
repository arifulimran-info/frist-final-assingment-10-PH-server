# CaterPro – Catering Service Management Platform (Server)

REST API for CaterPro, built with Express and MongoDB. It verifies BetterAuth JWTs, enforces role-based access (Admin, Catering Manager, Customer), calculates booking totals on the server, verifies Stripe payments on the backend, and powers the AI catering assistant.

Live Client Link: https://clientfinalassingment10.vercel.app
Live Server Link: https://serverfristfinalassingment10.vercel.app
Repo Client Link: https://github.com/arifulimran-info/final_assingment-10_PH_Client
Repo Server Link: https://github.com/arifulimran-info/frist-final-assingment-10-PH-server

Admin Email: admin@email.com
Admin Password: Aa123456789
Manager Email: manager@email.com
Manager Password: Aa123456789

## Key features
- JWT verification against the client's BetterAuth JWKS endpoint (`/api/auth/jwks`), plus fresh role and active-status lookup from MongoDB on every request
- Role middleware (`admin`, `manager`, `customer`) and ownership checks on every resource
- Server-side price calculation (`pricePerPerson × guestCount`); the client can never send a price
- Booking workflow: Pending → Confirmed → Preparation → In Progress → Completed (strict step order)
- Pay-after-service: Stripe Checkout opens only for Completed bookings; Paid is set only after server-side verification (verify endpoint and webhook); a unique database index blocks double payment
- Backend search, category/price filters, sorting and pagination for packages
- MongoDB aggregation pipelines for dashboard statistics (monthly revenue, status distribution, popular packages, bookings per manager, awaiting payment)
- Gemini-powered assistant that is grounded in live package data (prices are never invented)
- Notifications, reviews, categories CRUD, admin transaction monitoring

## npm packages used
`express`, `cors`, `dotenv`, `mongodb`, `jose`, `stripe`

## Setup
```bash
npm install
cp .env.example .env     # fill in the values
npm run dev              # http://localhost:5000
```

### Environment variables
| Variable | Purpose |
| --- | --- |
| `PORT` | Local port |
| `CLIENT_URL` | Allowed CORS origin(s), comma separated, no trailing slash. Also used for Stripe return URLs |
| `MONGODB_URI`, `MONGODB_DB` | MongoDB credentials (same database as the client) |
| `AUTH_URL` | URL of the Next.js client (must equal the client's `BETTER_AUTH_URL`) |
| `STRIPE_SECRET_KEY` | Stripe secret key |
| `STRIPE_WEBHOOK_SECRET` | Optional, for the `/api/payments/webhook` endpoint |
| `STRIPE_CURRENCY`, `BDT_PER_UNIT` | `bdt` by default. If your Stripe account cannot charge BDT, use `usd` and set the rate |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | AI assistant |
| `ADMIN_EMAIL`, `SEED_MANAGER_EMAIL` | Used by `npm run seed` |

### Creating the Admin account
1. Register normally on the website with the email you want as admin.
2. Put that email in `ADMIN_EMAIL` (and a second registered email in `SEED_MANAGER_EMAIL`).
3. Run `npm run seed`. It creates the categories, promotes the accounts and adds sample packages for the manager.

## API overview
| Area | Endpoints |
| --- | --- |
| Public | `GET /api/categories`, `/api/packages`, `/api/packages/featured`, `/api/packages/:id`, `/api/testimonials`, `POST /api/chat` |
| Customer | `POST /api/bookings`, `GET /api/bookings/my`, `/api/bookings/:id`, `PATCH /api/bookings/:id/cancel`, `GET /api/customer/stats`, `POST /api/payments/checkout`, `/api/payments/verify`, `GET /api/payments/my`, `POST /api/reviews` |
| Manager | `/api/manager/stats`, `/packages` (CRUD), `/bookings`, `/bookings/:id/respond`, `/events`, `/bookings/:id/progress`, `/payments`, `/business` |
| Admin | `/api/admin/stats`, `/managers`, `/customers`, `/users/:id/role`, `/packages`, `/categories`, `/bookings`, `/transactions` |
| Shared | `GET /api/notifications`, `PATCH /api/notifications/read` |

## Deployment (Vercel)
1. Import this repo into Vercel (framework preset: Other). `vercel.json` routes everything to the Express app.
2. Add all environment variables. Set `CLIENT_URL` and `AUTH_URL` to your deployed client URL.
3. Set `NEXT_PUBLIC_API_URL` in the client to this server's URL and redeploy the client.
4. For Stripe webhooks, add `https://<server>/api/payments/webhook` with events `checkout.session.completed`, `checkout.session.expired`, `charge.refunded`.
