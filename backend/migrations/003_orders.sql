ALTER TABLE restaurants ADD COLUMN dish_price int NOT NULL DEFAULT 100 CHECK (dish_price > 0);

CREATE TABLE orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL REFERENCES customers (user_id),
    restaurant_id uuid NOT NULL REFERENCES restaurants (user_id),
    rider_id uuid REFERENCES riders (user_id),
    status text NOT NULL DEFAULT 'PLACED'
        CHECK (status IN ('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED')),
    items jsonb NOT NULL,
    total int NOT NULL,
    drop_lat double precision NOT NULL,
    drop_lng double precision NOT NULL,
    idempotency_key text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (customer_id, idempotency_key)
);
