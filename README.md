# Tomato Live

The backend of a food delivery app. When food is ready, the nearest free rider gets the order within seconds, and the customer follows the rider live with an ETA.

- **Live:** https://tomato-production-e9209373.up.railway.app
- **API docs:** https://tomato-production-e9209373.up.railway.app/docs
- **How it works, and why:** [ARCHITECTURE.md](ARCHITECTURE.md)

Built with Node.js 22, Express 5, PostgreSQL 17, Redis 8, BullMQ, Zod and Gemini.

## What it does

| Feature | Endpoint |
|---|---|
| Accounts with four roles (customer, restaurant, rider, admin) and JWT | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` |
| Orders that are safe to retry, thanks to the `Idempotency-Key` header | `POST /api/orders`, `GET /api/orders/:id` |
| Status changes with fixed rules | `POST /api/orders/:id/status` |
| Rider locations, offline after 60 silent seconds | `POST /api/riders/:id/location` |
| Dispatch to the nearest free rider within 5 km, with 30 seconds to accept | `GET /api/riders/:id/offers`, `POST /api/riders/:id/offers/:offerId/accept` |
| Live tracking with ETA (Server-Sent Events) | `GET /api/orders/:id/track` |
| Signed payment webhook | `POST /api/payments/webhook` |
| Support answers from real order data, and delay reasons for ops | `POST /api/support/ask`, `GET /api/support/delays` |
| Rate limiting (bonus) | every endpoint except the payment webhook |

## Run it locally

You need Node.js 22 and Docker.

```bash
git clone https://github.com/siddhantpardhi/tomato.git
cd tomato/backend
cp .env.example .env
docker compose up -d
npm install
```

Fill in `JWT_SECRET`, `ADMIN_PASSWORD` and `PAYMENT_WEBHOOK_SECRET` in `.env`. `GEMINI_API_KEY` is optional. Then start the app:

```bash
npm run dev
```

It creates the database tables and the admin account by itself, and runs on http://localhost:3000.

| Command | What it does |
|---|---|
| `npm test` | Runs all tests against their own test database |
| `npm run simulate` | Creates 200 orders and 100 moving riders, and checks that no order goes to two riders |
| `npm run pay -- <order_id> <amount>` | Sends a signed payment event, like a payment provider |

`simulate` and `pay` use the local app. Set `BASE_URL` to use another one. They sign payments with the `PAYMENT_WEBHOOK_SECRET` from your `.env`, so it has to be the same one as on that server.

```bash
BASE_URL=https://tomato-production-e9209373.up.railway.app npm run simulate
```

## Try a whole order

Run this in `backend/`. It needs `jq`. The live messages appear in between, because the third step keeps running in the background.

**1. Create test users**

```bash
URL=https://tomato-production-e9209373.up.railway.app

ACTORS=$(curl -s $URL/api/eval/actors -H "Content-Type: application/json" \
  -d '{"riders":1,"restaurants":1,"customers":1,"near":{"lat":12.97,"lng":77.59},"rider_capacity":2}')
CUSTOMER=$(echo "$ACTORS" | jq -r '.customers[0].token')
RESTAURANT=$(echo "$ACTORS" | jq -r '.restaurants[0].token')
RESTAURANT_ID=$(echo "$ACTORS" | jq -r '.restaurants[0].id')
RIDER=$(echo "$ACTORS" | jq -r '.riders[0].token')
RIDER_ID=$(echo "$ACTORS" | jq -r '.riders[0].id')
```

**2. Place an order**

```bash
ORDER_ID=$(curl -s $URL/api/orders -H "Authorization: Bearer $CUSTOMER" \
  -H "Idempotency-Key: $(uuidgen)" -H "Content-Type: application/json" \
  -d "{\"restaurant_id\":\"$RESTAURANT_ID\",\"items\":[{\"name\":\"Dosa\",\"qty\":2}]}" | jq -r .id)
```

**3. Follow it live**

```bash
curl -sN $URL/api/orders/$ORDER_ID/track -H "Authorization: Bearer $CUSTOMER" &
```

**4. Pay, and let the restaurant finish the food**

```bash
BASE_URL=$URL npm run --silent pay -- $ORDER_ID 200

curl -s $URL/api/orders/$ORDER_ID/status -H "Authorization: Bearer $RESTAURANT" \
  -H "Content-Type: application/json" -d '{"status":"READY"}' && sleep 1
```

**5. Accept the offer and move, as the rider**

```bash
OFFER_ID=$(curl -s $URL/api/riders/$RIDER_ID/offers -H "Authorization: Bearer $RIDER" | jq -r '.offers[0].offer_id')
curl -s -X POST $URL/api/riders/$RIDER_ID/offers/$OFFER_ID/accept -H "Authorization: Bearer $RIDER"

curl -s $URL/api/riders/$RIDER_ID/location -H "Authorization: Bearer $RIDER" \
  -H "Content-Type: application/json" -d '{"lat":12.975,"lng":77.595}'
```

**6. Ask the support, then deliver**

```bash
curl -s $URL/api/support/ask -H "Authorization: Bearer $CUSTOMER" \
  -H "Content-Type: application/json" -d '{"question":"Where is my order?"}'

for STATUS in PICKED_UP DELIVERED; do
  curl -s $URL/api/orders/$ORDER_ID/status -H "Authorization: Bearer $RIDER" \
    -H "Content-Type: application/json" -d "{\"status\":\"$STATUS\"}"
done
```

## Order rules

```
PLACED ──payment──► ACCEPTED ──restaurant──► READY ──rider──► PICKED_UP ──rider──► DELIVERED
```

| Who | Can cancel |
|---|---|
| Customer | until the payment arrives |
| Restaurant or admin | until the rider picks the order up |

A change that isn't allowed gets a 409. The same change sent twice gets a 200 and changes nothing.

## Live tracking

`GET /api/orders/:id/track` stays open and sends one message for every change of the order and every new location of its rider. The first message is the current state. Send the token in the `Authorization` header, like everywhere else.

```
data: {"order_id":"...","status":"PICKED_UP","rider":{"lat":12.97,"lng":77.59},"eta_minutes":7.1}
```

- `rider` and `eta_minutes` are `null` while we don't know where a rider is.
- The current state is sent again every 15 seconds, so a lost message repairs itself.
- After `DELIVERED` or `CANCELLED`, the server closes the connection.
- After a lost connection, connect again. The first message brings the client up to date.

## Errors and limits

Every error has the same format:

```json
{ "error": { "code": "INVALID_FIELDS", "message": "Invalid fields: lat", "details": { "lat": "..." } } }
```

| Requests | Counted per | Limit |
|---|---|---|
| Register and login | IP address | 60 per minute |
| Support questions | user | 30 per minute |
| Everything else | user, or IP address without a login | 1,000 per 10 seconds |

Above the limit, the answer is a 429 with a `Retry-After` header.

## Test hooks

`POST /api/eval/actors` creates riders, restaurants and customers with their tokens. It only exists when `EVAL_HOOKS_ENABLED=true`. The payment webhook expects the header `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`.

## Known limits and next steps

- A rider can't give back an order they accepted.
- If a rider carries two orders, the ETA doesn't include the stop at the other customer.
- If a server crashes in the middle of a search, that order waits up to a minute for the next try.
- Refunds, a menu with a price for each dish, batching two orders on one route, and assignment that reacts to rush hours would come next.
