CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    role text NOT NULL CHECK (role IN ('customer', 'restaurant', 'rider', 'admin')),
    name text NOT NULL,
    email text NOT NULL UNIQUE,
    password_hash text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE riders (
    user_id uuid PRIMARY KEY REFERENCES users (id),
    capacity int NOT NULL DEFAULT 2 CHECK (capacity > 0),
    slots_used int NOT NULL DEFAULT 0,
    CHECK (slots_used BETWEEN 0 AND capacity)
);

CREATE TABLE restaurants (
    user_id uuid PRIMARY KEY REFERENCES users (id),
    lat double precision NOT NULL,
    lng double precision NOT NULL
);
