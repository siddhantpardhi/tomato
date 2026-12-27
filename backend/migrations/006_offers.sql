CREATE TABLE offers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id uuid NOT NULL REFERENCES orders (id),
    rider_id uuid NOT NULL REFERENCES riders (user_id),
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'EXPIRED', 'CLOSED')),
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX one_live_offer_per_order ON offers (order_id) WHERE status IN ('PENDING', 'ACCEPTED');
CREATE INDEX offers_of_an_order ON offers (order_id, rider_id);
CREATE INDEX open_offers_of_a_rider ON offers (rider_id) WHERE status = 'PENDING';
CREATE INDEX orders_waiting_for_a_rider ON orders (id) WHERE status = 'READY' AND rider_id IS NULL;
