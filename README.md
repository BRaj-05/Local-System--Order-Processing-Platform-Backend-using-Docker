# Real-Time Order Processing System

## Operations workspace and role access

The workspace has Overview, Orders, New order and Email logs pages. Administrators also get Team. Overview totals cover the full authorized order history. Order search supports product names and order IDs with paginated results. Open an order ID to see its line items and timestamped timeline.

Customers see their orders. Support can investigate all orders, add customer-visible notes and resume paid orders waiting in PENDING. Admins additionally manage roles. Role changes and logout invalidate existing account tokens. The API loads the current account for every protected request, so changing a browser role label cannot grant permissions.

To create your first administrator, register your account normally, then run this from the project root with the local MongoDB dependency running.

```powershell
node scripts/bootstrap-admin.cjs your-registered-email@example.com
```

Sign in again and open Team to assign SUPPORT access to another registered account. The bootstrap command only runs when no administrator exists. Administrator accounts are protected from role changes through the website. No administrator password or role is exposed through public registration.

Order transitions and staff notes are saved in the same order document as an embedded timeline, capped at 200 entries. Role history is saved on account documents. HTTP logs carry X-Request-ID, response code and duration, excluding request bodies and authorization headers.

Read [ARCHITECTURE.md](docs/ARCHITECTURE.md) for the permission matrix, HLD, LLD, MongoDB indexes, scaling and sharding trade-offs. The local database remains a standalone MongoDB container. Sharding is a documented migration decision for measured capacity needs.

## Cart checkout and payment retries

The catalog cards load prices from `GET /api/catalog`. Add several products, adjust their quantities and pay once for the cart. The gateway independently prices every item and stores the product, quantity and unit price snapshot on the order. Existing single-product orders remain readable.

A Razorpay checkout failure displays a persistent message with **Retry payment**. The browser asks the gateway to fetch the failed payment from Razorpay before saving `PAYMENT_FAILED`. A successful later capture can move that order to paid and fulfillment. Paid orders reject retry requests, and delayed failure events cannot overwrite a paid order. Retries reopen the original Razorpay order at its saved amount.

The recent-orders table lists every line item and offers payment retry/continuation on eligible orders. A closed checkout stays awaiting payment. Add both `payment.captured` and `payment.failed` to your Razorpay webhook subscriptions to receive payment outcomes when the browser is closed.

The frontend cart/failure interaction test uses a Checkout fixture. The backend integration check covers server pricing for multiple products, failed payment state, retrying the original order, ownership and late failure handling.

## Email notifications and website history

The dashboard includes **Email delivery logs**. Each signed-in customer can see their order emails, delivery status, attempt count and timestamped history. Filter by queued, retrying, sent or failed. The API paginates history at 20 records per page and checks the JWT owner on every read.

`npm run dev` from `backend` also starts Mailpit. Open http://localhost:8025 to read email delivered through the local SMTP server. Mailpit captures the messages locally. To deliver to external inboxes, add your SMTP provider's host, port, username, password and verified sender to `.env` using `.env.example`, then restart the backend. SMTP port 587 normally uses `SMTP_SECURE=false` with STARTTLS, while port 465 uses `true`.

Order status updates trigger a notification record in MongoDB and a durable RabbitMQ job. Nodemailer sends the email. A successful SMTP acceptance records `SENT`. Delivery failures retry twice, then record `FAILED` and go to the dead-letter queue. The worker scans completed orders every ten seconds to recover missed Redis broadcasts. Unique job IDs suppress duplicate records and already completed deliveries. A crash between SMTP acceptance and the MongoDB update can still result in another email on retry.

Repeat the SMTP failure check from the project root while the Docker backend is running.

```powershell
Get-Content -Raw scripts/check-email-failure.cjs | docker compose exec -T notification-service node -
```

The backend check also covers successful email submission, customer isolation for the notification API and duplicate confirmation handling. Payment provider responses in that check are fixtures.

## Local development with npm and Docker storage

Start Docker Desktop. From `backend`, run `npm run dev`. This command starts MongoDB, Redis and RabbitMQ in Docker, then starts the three Node.js services on your computer. Restart this command after changing backend files. Existing application containers are stopped to release their ports. The application secrets and Razorpay credentials are read from the project `.env`.

The launcher checks the Docker engine first. If it is offline, it asks Docker Desktop to start and waits up to two minutes for the engine to respond. If this times out, open Docker Desktop and resolve its startup message before retrying. Use the existing frontend at port 3000 instead of launching duplicate frontend servers on other ports.

In another terminal, open `frontend` and run `npm run dev`. Open http://localhost:3000. The public API is http://localhost:4000/health. The internal order service uses port 4101 and the notification service uses 4102.

During local development, React sends `/api`, `/health` and `/socket.io` requests through `frontend/src/setupProxy.js` to port 4000. Keep both backend and frontend terminals running. The full Docker frontend uses its configured `REACT_APP_API_URL`. If login reports that the backend is unavailable, check http://localhost:4000/health and the backend terminal.

MongoDB stores user and order documents in the existing `mongo_data` volume. Redis stores temporary order-list cache entries and notification duplicate markers in the `redis_data` volume with append-only persistence. A cached list still expires after 15 seconds. Redis live Pub/Sub messages are transient.

| Local connection | Address |
|---|---|
| MongoDB, including MongoDB Compass | `mongodb://127.0.0.1:27017/order-management` |
| Redis | `redis://127.0.0.1:6379` |
| RabbitMQ management | http://localhost:15673, demo user/password `app` |

From the project root, inspect storage with these commands.

```powershell
docker compose exec mongo mongosh order-management --eval "db.orders.find().limit(5).toArray()"
docker compose exec redis redis-cli ping
docker compose exec redis redis-cli --scan --pattern "orders:list:*"
```

Press Ctrl+C in the backend terminal to stop the Node processes. The dependency containers keep running and retain their volumes. Use `npm run stop` from `backend` to stop the Docker stack too. On a fresh checkout, run `npm ci` inside each of the three backend service folders and `frontend` before starting development.

To use the full Docker application again, run `npm run docker` from `backend` and open http://localhost:3001. Stop the locally running backend first to release port 4000.

An educational order-processing application with a React dashboard, a Node.js API gateway, MongoDB persistence, Razorpay checkout, direct HTTP order processing, Redis caching/live updates, and RabbitMQ-backed notification jobs.

## Project origin and scope

This portfolio project is based on [angelroma/kafka-redis-microservices](https://github.com/angelroma/kafka-redis-microservices), which is licensed under MIT (see [LICENSE](LICENSE)). This version adds a containerized stack, a separate notification service, RabbitMQ retry/DLQ handling, cache invalidation, user registration/login, owner-scoped orders and Razorpay test checkout. Review the code and be ready to explain your changes accurately.

The architecture diagram sometimes shared with the project shows MySQL, load balancers, payment, and warehouse services. This repository uses MongoDB and does not implement inventory or warehouse services. Razorpay Standard Checkout is integrated in test mode; email delivery uses SMTP with a local Mailpit inbox by default.

## Architecture and order lifecycle

```text
React dashboard --JWT/HTTP--> API Gateway --create Razorpay order--> Razorpay Checkout
      ^                            ^                                  |
      |                            +-- signed callback + payment fetch-+
      |                            +-- optional signed webhook --------+
      |                            +--> MongoDB (orders + users)
      |                            +--> HTTP + service token --> Order Service
      |                                                       |       |
      |                                                       |       +--> MongoDB status update
      |                                                       +--> Redis Pub/Sub
      |                                                               |
      +-- authenticated Socket.IO <-- Redis Pub/Sub <-- Notification Service
                                                          +--> RabbitMQ --> email worker
```

1. A user registers or signs in. The API hashes the password with Node's scrypt and returns a signed JWT that expires after two hours.
2. The signed-in user chooses a product. The server checks its own catalog and creates a `PAYMENT_PENDING` order. The browser cannot set a price or user ID.
3. Razorpay Checkout collects payment details. The browser sends Razorpay's returned IDs and signature to the API; the API verifies the HMAC and fetches the payment to confirm it is captured before changing the order to `PENDING`.
4. The gateway calls the internal order-service HTTP endpoint with a shared service token. The order service waits two seconds to simulate work, then changes the pending order to `PROCESSED` or `FAILED`. Set `FAIL_PRODUCT` to demonstrate failure.
5. The order service publishes the result through Redis Pub/Sub. The gateway sends live updates to authenticated Socket.IO clients, while the notification service sends a durable RabbitMQ job for email delivery. The dashboard also refreshes from the API every five seconds.

This direct HTTP design is easier to run than a broker, but the payment-verification request stays open during order processing and the gateway depends on the order service being available. If the process stops after MongoDB marks a payment paid but before the HTTP call completes, the user can retry confirmation; an optional Razorpay webhook can also retry it. Without that retry, a paid order could remain pending, so a production design should add a durable outbox or reconciliation. RabbitMQ notification delivery is at-least-once; the Redis marker reduces repeated simulated logs but does not guarantee exactly-once external side effects. The demo also lacks password reset, email verification, MFA, refresh/revocation, rate limiting, TLS deployment, and email bounce tracking.

## Requirements

- Docker Desktop with the Linux container engine running, plus Docker Compose v2.
- For the optional host-side smoke script: Node.js 22 or newer.
- No host-side MongoDB, Redis, RabbitMQ, or npm installation is required when running the full Compose stack. Compose builds the frontend and services and starts the infrastructure containers.

## Run with Docker

From the repository root:

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
# Generate two different random values; put one in JWT_SECRET and one in INTERNAL_SERVICE_TOKEN:
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
# Add Razorpay test Key ID and Key Secret to .env. Then start:
docker compose up --build -d
docker compose ps
```

Use Razorpay **test mode** keys only, and enable automatic capture in Razorpay settings for this demo. The Key ID is sent to the browser for Checkout; the Key Secret stays on the server. The browser callback is verified through the API, which also fetches the payment and checks `captured` state, amount, and currency. For an extra webhook path, expose the API on a public HTTPS development URL, add `/api/payments/webhook` in Razorpay Dashboard, subscribe to `payment.captured`, set `RAZORPAY_WEBHOOK_SECRET` in `.env`, then recreate the gateway. See Razorpay's [Standard Checkout integration](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/) and [webhook guide](https://razorpay.com/docs/webhooks/). The `.env` file is ignored by Git.

Open the dashboard at <http://localhost:3001>. The API is at <http://localhost:4000>; RabbitMQ management is at <http://localhost:15673> (demo credentials: `app` / `app`).

Register an account, choose a product, and complete Razorpay's test checkout. Server-side signature and payment-state verification changes the order from `PAYMENT_PENDING` to `PENDING`; then watch it move to `PROCESSED`. For logs and shutdown:

```sh
docker compose logs -f api-gateway order-service notification-service
docker compose down
```

Named volumes retain MongoDB and RabbitMQ data across a normal `down`. `docker compose down -v` deletes that data.
Compose probes each backend `/health` endpoint and waits for a healthy API gateway before starting the frontend.

## Repeat the backend check

Start the stack, then run this from the folder containing this README in PowerShell.

```powershell
Get-Content -Raw scripts/check-backend.cjs | docker compose exec -T api-gateway node -
Get-Content -Raw scripts/check-worker-failures.cjs | docker compose exec -T order-service node -
Get-Content -Raw scripts/check-notification-retries.cjs | docker compose exec -T notification-service node -
```

The check starts a temporary gateway process in the container, creates two disposable customers, and removes their records afterward. The test supplies Razorpay responses inside that process. MongoDB, Redis, Socket.IO, the order service and the RabbitMQ worker run normally. To check the external provider too, supply your own test credentials and complete Checkout in the dashboard.

## API and useful demonstrations

- `POST /api/auth/register` and `POST /api/auth/login` — email/password; password must be at least 12 characters.
- `GET /api/auth/me` — current user, requires `Authorization: Bearer <token>`.
- `POST /api/orders/checkout` — authenticated JSON body: `{"product":"Laptop","quantity":1}`; creates a server-priced Razorpay order.
- `POST /api/payments/verify` — verifies checkout HMAC and fetches captured payment details.
- `POST /api/payments/webhook` — optional raw-body HMAC verification for Razorpay `payment.captured` events.
- `GET /api/orders?status=ALL|PAYMENT_PENDING|PENDING|PROCESSED|FAILED` — up to 100 newest orders belonging to the signed-in user; invalid statuses return HTTP 400.
- `GET /health` — gateway health and whether Razorpay API keys are configured.
- `X-Cache` — Redis list-cache result on order-list responses.
- Set `FAIL_PRODUCT: "Laptop"` on `order-service` in Compose and recreate it to demonstrate a failed order. Set `NOTIFY_FAILURE_RATE: "1"` on `notification-service` to demonstrate retry and DLQ flow.
- Run `node scripts/smoke.js` with Razorpay test keys configured and the stack up to check registration, authenticated Razorpay order creation, owner-scoped orders, and a cache hit. Complete checkout to exercise payment verification and direct HTTP order processing.
- See [docs/PROJECT_GUIDE.md](docs/PROJECT_GUIDE.md) for the beginner walkthrough, architecture diagram, interview answer, and study questions.

## What this demonstrates on a resume

- Designed a containerized Node.js microservices demo using authenticated HTTP between services, MongoDB persistence, Redis cache/Pub/Sub, RabbitMQ work queues, and Socket.IO live updates.
- Added registration/login with scrypt password hashing, expiring signed JWTs, owner-scoped API reads and user-specific socket delivery.
- Integrated server-priced Razorpay Checkout and server-side signature/payment-state verification; only captured payments enter order processing.
- Implemented order transitions, cache version invalidation, cross-instance broadcasts, and RabbitMQ retries/DLQ for email notification jobs.

Use these bullets only for features you can explain and demonstrate. Discuss the payment webhook retry behavior, at-least-once delivery, JWT/local-storage limitations, and simulated notification boundary as known tradeoffs. For stronger evidence, run the smoke script and a paid test checkout on a Docker-enabled machine, then include a short dashboard/demo recording and architecture diagram in your portfolio.

## Main code areas

| Path | Responsibility |
|---|---|
| `backend/api-gateway/src/index.js` | Auth API, Razorpay verification, direct service call, Redis cache, Socket.IO |
| `backend/api-gateway/src/middleware/requireAuth.js` | JWT verification for protected routes |
| `backend/api-gateway/src/utils/passwords.js` | Password hashing and verification with scrypt |
| `backend/api-gateway/src/config/catalog.js` | Server-controlled product prices |
| `backend/order-service/src/index.js` | Authenticated internal HTTP endpoint, order state transition, Redis result event |
| `backend/notification-service/src/index.js` | Redis result subscriber, RabbitMQ jobs/retries/DLQ |
| `frontend/src/components/Dashboard/` | Live dashboard, order list, status chart |
| `frontend/src/components/MockOrderForm/` | Mock order creation form |
| `docker-compose.yml` | Application and infrastructure services |
| `scripts/smoke.js` | End-to-end order and cache smoke check |

## Stack

Node.js, Express, React, Material UI, Recharts, Mongoose/MongoDB, Razorpay, Redis, RabbitMQ, Socket.IO, Docker Compose.

## Current verification

The revised backend check passed role escalation rejection, customer isolation, support access, admin-only routes, token revocation after role change and logout, protected administrator accounts, full-history overview totals, literal search, pagination, staff notes, atomic payment/fulfillment timeline updates and recovery of paid PENDING orders. It also preserved multi-product pricing, payment failure/retry, concurrent callback/webhook handling, socket updates, Redis caching and email delivery history. Razorpay network calls are fixtures in these checks.

The existing cart/failure UI regression test and frontend production build passed. Run frontend tests with `npm test -- --watchAll=false --runInBand`. See [API.md](docs/API.md) for the route list and [ARCHITECTURE.md](docs/ARCHITECTURE.md) for the HLD/LLD and limitations.
#   L o c a l - S y s t e m - - O r d e r - P r o c e s s i n g - P l a t f o r m - B a c k e n d - u s i n g - D o c k e r  
 