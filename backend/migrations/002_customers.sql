CREATE TABLE customers (
    user_id uuid PRIMARY KEY REFERENCES users (id),
    lat double precision NOT NULL,
    lng double precision NOT NULL
);
