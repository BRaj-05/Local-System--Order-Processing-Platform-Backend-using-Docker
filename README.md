# Order Processing Platform Backend

A backend-focused real-time order-processing project demonstrating APIs, security, payments, caching, messaging, and Docker.

> Based on [angelroma/kafka-redis-microservices](https://github.com/angelroma/kafka-redis-microservices), this version uses MongoDB, direct HTTP order processing, Redis, RabbitMQ, and Razorpay test payments. Kafka is not required.

## Features

- JWT authentication with scrypt password hashing
- RBAC: `CUSTOMER`, `SUPPORT`, and `ADMIN`
- Multi-product cart with server-controlled prices
- Razorpay checkout, HMAC/webhook verification, failure handling, and retry
- MongoDB users, orders, timelines, and notification history
- Redis caching, invalidation, Pub/Sub, and rate limiting
- RabbitMQ notification retries and dead-letter queue
- Mailpit local email inbox and Socket.IO live updates
- Docker Compose, health checks, request IDs, logs, and graceful shutdown

## Architecture

```text
React dashboard
      │ HTTP / Socket.IO
      ▼
API Gateway ───── MongoDB (users, orders, timelines)
      ├──── Razorpay (payment verification)
      ├──── Redis (cache, Pub/Sub, markers)
      ├──── Order Service (authenticated HTTP)
      └──── RabbitMQ → Notification Service → SMTP/Mailpit
```

MongoDB is the durable source of truth. Redis accelerates reads and distributes events; RabbitMQ protects notification delivery from temporary failures.

## Run locally

Requirements: Docker Desktop with the Linux engine and Node.js 22+.

```powershell
Copy-Item .env.example .env
# Fill .env with your own local values; never copy secrets from somebody else
cd backend
npm ci
npm run dev
```

In another terminal:

```powershell
cd frontend
npm ci
npm run dev
```

Open <http://localhost:3000>. API health is <http://localhost:4000/health>; Mailpit is <http://localhost:8025>; RabbitMQ management is <http://localhost:15673> (`app` / `app`). The backend launcher starts MongoDB, Redis, RabbitMQ, and Mailpit in Docker, then starts the three Node services. Do not start a second backend while one is running.

### Environment configuration

`.env.example` lists every supported variable. Set your own values for the following categories:

| Category | Variables | Purpose |
|---|---|---|
| Database | `MONGODB_URI` | MongoDB connection used by the gateway and services |
| Cache/events | `REDIS_URL` | Redis cache and Pub/Sub connection |
| Messaging | `RABBITMQ_URL` | Notification queue connection |
| Authentication | `JWT_SECRET`, `INTERNAL_SERVICE_TOKEN` | JWT signing and service-to-service authentication |
| Payments | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, optional `RAZORPAY_WEBHOOK_SECRET` | Razorpay test checkout and verification |
| Email | `SMTP_HOST`, `SMTP_PORT`, optional credentials | Mailpit locally or an SMTP provider |

Use long random values for secrets. Keep `.env` private and use test Razorpay keys locally. The frontend receives only the public Razorpay key ID; all secrets remain in the backend.

### Service responsibilities

| Service | Port | Responsibility |
|---|---:|---|
| API gateway | 4000 | Authentication, orders, payments, RBAC, cache, sockets |
| Order service | 4101 | Authenticated fulfillment and order-state transitions |
| Notification service | 4102 | RabbitMQ jobs, email retries, and delivery history |
| MongoDB | 27017 | Durable users and orders |
| Redis | 6379 | Short-lived cache and Pub/Sub |
| RabbitMQ | 5672 / 15673 | Durable notification queue and management UI |
| Mailpit | 1025 / 8025 | Local SMTP capture and email viewer |

### If something does not start

- Check Docker Desktop is running with the Linux engine enabled.
- Visit `http://localhost:4000/health`; it should return a healthy response.
- If a port is already in use, stop the earlier backend terminal before running `npm run dev` again.
- If the frontend says `Failed to fetch`, start the backend first and refresh the page.
- If an email is not visible, open Mailpit and inspect the notification-service terminal.
- If Docker data must be reset, stop the stack first. `docker compose down -v` deletes local database, Redis, RabbitMQ, and Mailpit volumes.

## Demo flow

1. Register with a password of at least 12 characters.
2. Add several products and create an order.
3. Complete Razorpay in **test mode**, or choose failure to test retry.
4. Watch `PAYMENT_PENDING` become `PENDING`, then `PROCESSED`.
5. Inspect email in Mailpit and delivery history in the dashboard.
6. Create an administrator from a registered account:

```powershell
node scripts/bootstrap-admin.cjs your-registered-email@example.com
```

## Checks

```powershell
Get-Content -Raw scripts/check-backend.cjs | docker compose exec -T api-gateway node -
docker compose exec mongo mongosh order-management --eval "db.orders.find().limit(5).toArray()"
docker compose exec redis redis-cli ping
```

## Security and deployment

Copy `.env.example` to `.env`; never commit `.env`, passwords, Razorpay secrets, JWT secrets, or service tokens. Razorpay key ID may reach the browser, but the key secret and webhook secret stay server-side. For deployment, replace local Docker services with managed MongoDB, Redis, RabbitMQ, and SMTP through environment variables. Configure CORS to the real frontend origin, enable HTTPS, rotate credentials, and use provider test mode until payment verification is proven. This repository is intentionally a local portfolio demonstration.

## Resume summary

> Built a Dockerized real-time order-processing platform with Node.js, Express, MongoDB, Redis, RabbitMQ, Socket.IO, and Razorpay. Implemented JWT/RBAC security, server-priced multi-product checkout, payment verification and retry, Redis caching and Pub/Sub updates, durable notification retries with a DLQ, and operational health/logging features.

## Trade-offs

- Fulfillment uses authenticated HTTP and simulated processing; production could add an outbox and workers.
- Redis entries expire and rebuild from MongoDB.
- RabbitMQ delivery is at-least-once with idempotent job IDs.
- Mailpit captures email locally and does not deliver real messages.
- MongoDB sharding is documented as a future scaling option, not enabled locally.

## License

MIT. See [LICENSE](LICENSE).
