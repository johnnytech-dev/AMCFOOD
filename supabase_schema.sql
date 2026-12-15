-- ============================================================
-- AMC Foods — Supabase schema
-- Run in Supabase Dashboard → SQL Editor. Safe to run more than once.
--
-- server.js talks to the database with the SERVICE ROLE key, which
-- bypasses row level security. So RLS is on and the public (anon)
-- role gets no policies at all: nobody can read customer data with
-- the public anon key.
-- ============================================================

-- ── Orders ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS orders (
  id                BIGSERIAL PRIMARY KEY,
  order_id          TEXT NOT NULL UNIQUE,
  tracking_number   TEXT,
  status            TEXT NOT NULL DEFAULT 'confirmed',
  carrier           TEXT,
  estimated_arrival TEXT,

  customer_name     TEXT,
  customer_email    TEXT,
  customer_address  TEXT,
  customer_zip      TEXT,

  -- Priced line items, as computed by the server
  items             JSONB NOT NULL DEFAULT '[]',
  frequency         TEXT,
  promo_code        TEXT,

  subtotal          NUMERIC(10, 2) NOT NULL DEFAULT 0,
  shipping          NUMERIC(10, 2) NOT NULL DEFAULT 0,
  discount          NUMERIC(10, 2) NOT NULL DEFAULT 0,
  total             NUMERIC(10, 2) NOT NULL DEFAULT 0,

  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Columns added after the first version of this schema
ALTER TABLE orders ADD COLUMN IF NOT EXISTS promo_code TEXT;
-- Uganda: phone number for delivery. customer_zip now holds the delivery
-- zone (kampala, greater-kampala, upcountry); amounts are whole UGX.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_phone TEXT;
-- UGX totals can pass NUMERIC(10,2)'s limit of 99,999,999.99
ALTER TABLE orders ALTER COLUMN subtotal TYPE NUMERIC(14, 2);
ALTER TABLE orders ALTER COLUMN shipping TYPE NUMERIC(14, 2);
ALTER TABLE orders ALTER COLUMN discount TYPE NUMERIC(14, 2);
ALTER TABLE orders ALTER COLUMN total    TYPE NUMERIC(14, 2);

CREATE INDEX IF NOT EXISTS idx_orders_email      ON orders (customer_email);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders (created_at DESC);

-- ── Newsletter subscribers ───────────────────────────────────
CREATE TABLE IF NOT EXISTS subscribers (
  id             BIGSERIAL PRIMARY KEY,
  email          TEXT NOT NULL UNIQUE,
  promo_sent     BOOLEAN NOT NULL DEFAULT FALSE,
  subscribed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Row level security ───────────────────────────────────────
ALTER TABLE orders      ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscribers ENABLE ROW LEVEL SECURITY;

-- Remove the old public policies. They let anyone holding the anon key
-- insert fake orders and read or overwrite the subscriber list.
DROP POLICY IF EXISTS "Allow anon insert orders"      ON orders;
DROP POLICY IF EXISTS "Allow anon insert subscribers" ON subscribers;
DROP POLICY IF EXISTS "Allow anon upsert subscribers" ON subscribers;
DROP POLICY IF EXISTS "Allow anon select subscribers" ON subscribers;

-- Quick check:
-- SELECT * FROM orders ORDER BY created_at DESC LIMIT 5;
-- SELECT * FROM subscribers ORDER BY subscribed_at DESC LIMIT 5;
