CREATE TABLE order_status_changes (
    order_id uuid NOT NULL REFERENCES orders (id),
    status text NOT NULL,
    changed_by uuid REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (order_id, status)
);
