CREATE TABLE payment_events (
    id text PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES orders (id),
    amount int NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
