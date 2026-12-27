# Architecture

Tomato Live is one Node.js app with clear modules. It can run as several servers at the same time, because everything they share is in PostgreSQL or Redis.

```mermaid
flowchart LR
    Clients["Customers, restaurants, riders"] -->|HTTP| API["Order API"]
    Clients -->|"pings every 5 s"| Locations["Location ingestion"]
    Tracking["Live tracking"] -->|SSE| Clients
    API --> Postgres[("PostgreSQL")]
    API -->|"READY orders"| Queue[("Redis: queue")]
    Queue --> Worker["Dispatch worker"]
    Worker --> Postgres
    Worker -->|"nearest riders"| Positions[("Redis: positions")]
    Locations --> Positions
    Locations -->|publish| PubSub[("Redis: pub/sub")]
    API -->|publish| PubSub
    PubSub --> Tracking
```

## How the code is structured

| Folder | What it does |
|---|---|
| `routes` | Lists the checks for each endpoint: login, role, input |
| `middlewares` | Those checks, rate limits, and one error format |
| `controllers` | Answer requests |
| `services` | Bigger steps that need several tables or no request at all: dispatch, tracking, support |
| `models` | The queries. Each table is changed in its own model |
| `queues` | The dispatch queue and its worker |
| `migrations` | The tables, created in order when the app starts |

**PostgreSQL holds everything that must not get lost:** orders, offers, payments and the status history. Dispatch needs transactions, row locks and unique indexes, and PostgreSQL has all three.

**Redis holds everything that is fast and can be rebuilt:** rider positions, the queue, live messages and rate limits. If Redis loses all its data, no order is lost.

## Dispatch

1. The restaurant sets an order to `READY`. The request only adds a job to the queue and answers.
2. The worker removes riders who have been silent for 60 seconds, and gets the riders within 5 km from Redis, nearest first.
3. It reserves a slot for the first rider who has one, and saves an offer that is valid for 30 seconds.
4. Every second, a sweep ends old offers, frees their slots, and queues every `READY` order that has no rider and no open offer. Riders who already had an offer for an order are asked last.

### How is double assignment prevented?

- Every step that touches an order **locks its row first and then checks again**. A second worker with the same order has to wait, sees the offer, and stops.
- As a safety net, a **unique index** allows only one open or accepted offer per order: `UNIQUE (order_id) WHERE status IN ('PENDING', 'ACCEPTED')`.
- A rider's slot is checked and taken in **one query**: `UPDATE riders SET slots_used = slots_used + 1 WHERE ... AND slots_used < capacity`. The table also refuses more than the capacity.
- Every transaction locks the order first and then at most one rider, so two of them can't block each other forever.

### What happens when a rider accepts after the timeout?

The query only accepts an offer that is still open and not past its 30 seconds. Otherwise the rider gets a 409, even if the sweep hasn't run yet. The order goes to the next rider within about a second.

### What if something crashes?

The sweep reads from PostgreSQL, not from the queue. So an order is found again when Redis is emptied, when a job is lost, or when a server stops between saving `READY` and adding the job.

## Location writes: how do they scale?

- A ping **replaces** the rider's last position in Redis. Nothing grows with the number of pings, and PostgreSQL isn't involved.
- Position and time are written in one round trip, together with the message for live tracking.
- Finding riders uses Redis's own search by distance, so we never compare all riders.
- Servers share nothing but Redis, so more servers handle more pings.
- One server on a laptop handled about 2,300 pings per second. With one ping every 5 seconds, that's more than 11,000 riders.

## Live tracking

**Server-Sent Events** instead of WebSockets: messages only go from the server to the customer, and it's a normal request with the same login and errors as the rest of the API.

**Pub/sub for tracking, but a queue for dispatch:** a lost position doesn't matter, because the next one comes 5 seconds later. A lost order would matter, so it waits in a queue.

- A rider's ping can reach one server while the customer is connected to another. Redis pub/sub passes it on. Each server only listens to orders and riders that someone is watching.
- Each connection is one loop that handles one message after the other, so an older status can never overwrite a newer one.
- Every 15 seconds the loop reads the order again. That repairs lost messages and keeps quiet connections open.
- **ETA** = distance × 1.3 (roads aren't straight) at 22 km/h. Before pickup, it's the way from the rider to the restaurant to the customer. Without a known position there is no ETA.

## Orders and payments

- An order is saved with its `Idempotency-Key`, and a unique rule makes retries safe, even at the same moment. The same key with a different order gets a 422.
- A status only changes from the statuses it may come from, in one query. Two changes at the same time can't both win.
- The webhook checks the signature over the body exactly as it was sent, and refuses signatures older than 5 minutes. Each event is saved once, so a repeated event changes nothing.

## Support answers without invented facts

1. Gemini can't read the database. It has to ask for our function `get_order`, which only returns orders of the logged-in customer.
2. Our code checks the answer. It must contain the real status, no other status, and no number that isn't in the facts.
3. If the check fails, or Gemini is slow or down, the customer gets a prepared sentence with the real data.

The reason for a delay comes from fixed rules, not from the model. Each step has a limit, and the step that went over it the most is the reason:

| Reason | Step | Limit |
|---|---|---|
| `WAITING_FOR_PAYMENT` | placed → paid | 10 min |
| `KITCHEN_SLOW` | paid → ready | 25 min |
| `NO_RIDER_FREE`, `RIDERS_DID_NOT_ACCEPT` | ready → accepted | 5 min |
| `SLOW_PICKUP` | accepted → picked up | 15 min |
| `SLOW_DELIVERY` | picked up → delivered | 30 min |

## What broke, and how it was fixed

- **Two orders could block each other.** If a rider's last slot was just taken, PostgreSQL kept that rider's row locked while we tried the next one. Now each attempt is its own short transaction.
- **A tracking connection could run forever.** If a customer disconnected during the very first query, we never noticed. Now we listen for the end of the connection before anything else.
- **Pings piled up in memory while Redis was down.** Now they fail immediately, and the rider's next ping works again.
- **A test found a planted bug in only 2 of 12 runs.** It sent 20 identical orders at once. Now it sends 20 orders 5 times each, and finds it every time.
- **Gemini's bigger models needed up to 40 seconds.** Now two fast models are tried for 8 seconds each, and then the prepared sentence is sent.

## How it was tested

- 237 automated tests, including races: 300 orders for 100 riders with two workers, and accepting while an offer expires or the restaurant cancels.
- Bugs were planted on purpose, to check that a test fails for each of them.
- **Two servers, 100 riders, 300 orders in 40 seconds**, while Redis was emptied and one server was killed: all 300 were delivered, none went to two riders. Half got their first offer within 12 ms, the slowest after 73 ms.
- **The simulator on the live link:** 200 of 200 orders were delivered, none went to two riders, and no rider had more than two at once.
- **200 customers watching at once:** all 2,400 messages arrived, half of them within 4 ms.

## Where AI helped

Most of the code, the tests and these documents were written with Claude Code. I chose the stack and the rules, decided between the options, and reviewed the changes. For example, I had the token removed from the tracking URL, had queries moved into the model of their own table, and decided that pings fail immediately while Redis is down instead of piling up in memory.
