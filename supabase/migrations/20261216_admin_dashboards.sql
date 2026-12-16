-- ============================================================
-- AMC Foods: admin dashboards
-- Run once in Supabase Dashboard → SQL Editor. Safe to run more than once.
--
-- Adds the audit log, stock, order notes and the reporting functions
-- the admin dashboards use. Until this has been run, the admin still
-- works read-only: the server computes reports from the orders table
-- itself, and every change (status, stock, promos, reviews) is refused.
--
-- server.js uses the SERVICE ROLE key, which bypasses row level
-- security. New tables get RLS with no policies, and the functions
-- can only be called with the service role key.
--
-- Report definitions (the same as lib/admin-metrics.js):
--   * revenue and order counts leave out cancelled and refunded orders
--   * a customer is the lower-cased email, else the phone number
--   * days are calendar days in Africa/Kampala
-- ============================================================

-- ── Orders: columns the admin needs ─────────────────────────
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_phone  TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_number TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivered_at    TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Money columns wide enough for UGX (from supabase_schema.sql). Skipped,
-- with a notice, if a view depends on them or they are already wide enough.
DO $$
DECLARE c TEXT;
BEGIN
  FOREACH c IN ARRAY ARRAY['subtotal', 'shipping', 'discount', 'total'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = c
                 AND numeric_precision IS NOT NULL AND numeric_precision < 14) THEN
      BEGIN
        EXECUTE format('ALTER TABLE orders ALTER COLUMN %I TYPE NUMERIC(14, 2)', c);
      EXCEPTION WHEN others THEN
        RAISE NOTICE 'Could not widen orders.%: %', c, SQLERRM;
      END;
    END IF;
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_orders_created_at  ON orders (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status      ON orders (status);
CREATE INDEX IF NOT EXISTS idx_orders_zone        ON orders (customer_zip);
CREATE INDEX IF NOT EXISTS idx_orders_promo       ON orders (promo_code) WHERE promo_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_email_lower ON orders (lower(customer_email));
CREATE INDEX IF NOT EXISTS idx_orders_arrival     ON orders (estimated_arrival);

-- ── Order status history (exists in most AMC databases) ────
CREATE TABLE IF NOT EXISTS order_status_history (
  id          BIGSERIAL PRIMARY KEY,
  order_id    BIGINT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  status      TEXT NOT NULL,
  note        TEXT,
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_order_status_history_order ON order_status_history (order_id, changed_at);

-- ── Internal order notes ────────────────────────────────────
CREATE TABLE IF NOT EXISTS admin_order_notes (
  id          BIGSERIAL PRIMARY KEY,
  order_id    TEXT NOT NULL REFERENCES orders (order_id) ON DELETE CASCADE,
  note        TEXT NOT NULL CHECK (char_length(note) BETWEEN 1 AND 2000),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_admin_order_notes_order ON admin_order_notes (order_id, created_at);

-- ── Audit log: every change made in the admin ───────────────
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id          BIGSERIAL PRIMARY KEY,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  action      TEXT NOT NULL,          -- e.g. order.status, product.stock, promo.create
  target      TEXT,                   -- e.g. AMC-123456, prod-wild-cod/v1, AMC10
  before      JSONB,
  after       JSONB,
  ip          TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_log_created ON admin_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_log_action  ON admin_audit_log (action);

-- ── Stock per product variant ───────────────────────────────
-- on_hand NULL means "not tracked" (never sells out). 0 = sold out.
CREATE TABLE IF NOT EXISTS product_stock (
  product_id     TEXT NOT NULL,
  variant_id     TEXT NOT NULL,
  on_hand        INTEGER CHECK (on_hand IS NULL OR on_hand >= 0),
  low_threshold  INTEGER NOT NULL DEFAULT 5 CHECK (low_threshold >= 0),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (product_id, variant_id)
);

-- Per product: switch it off, or out of the box builder.
-- box_builder_eligible NULL means "use the catalog default".
CREATE TABLE IF NOT EXISTS product_settings (
  product_id            TEXT PRIMARY KEY,
  in_stock              BOOLEAN NOT NULL DEFAULT TRUE,
  box_builder_eligible  BOOLEAN,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Promo codes (exists in most AMC databases) ──────────────
CREATE TABLE IF NOT EXISTS promo_codes (
  code              TEXT PRIMARY KEY,
  description       TEXT,
  discount_type     TEXT NOT NULL,
  discount_value    NUMERIC NOT NULL DEFAULT 0,
  min_subtotal      NUMERIC NOT NULL DEFAULT 0,
  max_uses          INTEGER,
  times_used        INTEGER NOT NULL DEFAULT 0,
  first_order_only  BOOLEAN NOT NULL DEFAULT FALSE,
  starts_at         TIMESTAMPTZ,
  expires_at        TIMESTAMPTZ,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE
);
ALTER TABLE promo_codes ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE promo_codes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Allowed discount types: percent, fixed (UGX off), free_shipping.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT con.conname FROM pg_constraint con
           JOIN pg_class rel ON rel.oid = con.conrelid
           JOIN pg_namespace ns ON ns.oid = rel.relnamespace
           WHERE ns.nspname = 'public' AND rel.relname = 'promo_codes' AND con.contype = 'c'
             AND pg_get_constraintdef(con.oid) ILIKE '%discount_type%'
             AND con.conname <> 'promo_codes_discount_type_chk'
  LOOP
    EXECUTE format('ALTER TABLE promo_codes DROP CONSTRAINT %I', r.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'promo_codes_discount_type_chk') THEN
    ALTER TABLE promo_codes ADD CONSTRAINT promo_codes_discount_type_chk
      CHECK (discount_type IN ('percent', 'fixed', 'free_shipping')) NOT VALID;
  END IF;
END $$;

-- ── Product reviews (exists in most AMC databases) ──────────
CREATE TABLE IF NOT EXISTS product_reviews (
  id           BIGSERIAL PRIMARY KEY,
  product_id   TEXT NOT NULL,
  customer_id  BIGINT,
  order_id     BIGINT,
  rating       INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title        TEXT,
  body         TEXT,
  is_approved  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Hidden reviews are kept but never shown; pending = not approved and not hidden.
ALTER TABLE product_reviews ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMPTZ;

-- ── Row level security: on, with no public policies ─────────
ALTER TABLE admin_audit_log      ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_order_notes    ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_stock        ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_settings     ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE promo_codes          ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_reviews      ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- Reporting functions
-- ============================================================

-- Customer identity: lower-cased email, else the phone number without spaces.
CREATE OR REPLACE FUNCTION admin_customer_key(p_email TEXT, p_phone TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT COALESCE(NULLIF(lower(btrim(COALESCE(p_email, ''))), ''),
                  NULLIF(regexp_replace(COALESCE(p_phone, ''), '\s', '', 'g'), ''));
$$;

-- KPIs for orders created in [p_from, p_to).
CREATE OR REPLACE FUNCTION admin_kpis(p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS JSONB LANGUAGE sql STABLE SET search_path = public AS $$
  WITH o AS (
    SELECT admin_customer_key(customer_email, customer_phone) AS k, total, created_at
    FROM orders
    WHERE status NOT IN ('cancelled', 'refunded') AND created_at < p_to
  ),
  cur AS (SELECT * FROM o WHERE created_at >= p_from),
  buyers AS (SELECT DISTINCT k FROM cur WHERE k IS NOT NULL),
  per_buyer AS (SELECT o.k, count(*) AS n FROM o JOIN buyers USING (k) GROUP BY o.k),
  firsts AS (SELECT k, min(created_at) AS first_at FROM o WHERE k IS NOT NULL GROUP BY k)
  SELECT jsonb_build_object(
    'revenue',      (SELECT COALESCE(sum(total), 0) FROM cur),
    'orders',       (SELECT count(*) FROM cur),
    'aov',          (SELECT COALESCE(round(sum(total) / NULLIF(count(*), 0)), 0) FROM cur),
    'customers',    (SELECT count(*) FROM buyers),
    'newCustomers', (SELECT count(*) FROM firsts WHERE first_at >= p_from),
    'repeatRate',   (SELECT COALESCE((count(*) FILTER (WHERE n > 1))::NUMERIC / NULLIF(count(*), 0), 0) FROM per_buyer)
  );
$$;

-- Revenue and orders per Kampala day, Monday-start week or month, every bucket present.
CREATE OR REPLACE FUNCTION admin_sales_series(p_from DATE, p_to DATE, p_bucket TEXT)
RETURNS TABLE (bucket DATE, revenue NUMERIC, orders BIGINT)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH u AS (SELECT CASE WHEN p_bucket IN ('week', 'month') THEN p_bucket ELSE 'day' END AS unit),
  keys AS (
    SELECT generate_series(date_trunc(u.unit, p_from::TIMESTAMP),
                           date_trunc(u.unit, p_to::TIMESTAMP),
                           ('1 ' || u.unit)::INTERVAL)::DATE AS bucket
    FROM u
  ),
  o AS (
    SELECT date_trunc((SELECT unit FROM u), created_at AT TIME ZONE 'Africa/Kampala')::DATE AS bucket, total
    FROM orders
    WHERE status NOT IN ('cancelled', 'refunded')
      AND created_at >= (p_from::TIMESTAMP AT TIME ZONE 'Africa/Kampala')
      AND created_at <  ((p_to + 1)::TIMESTAMP AT TIME ZONE 'Africa/Kampala')
  )
  SELECT k.bucket, COALESCE(sum(o.total), 0), count(o.total)
  FROM keys k LEFT JOIN o USING (bucket)
  GROUP BY k.bucket
  ORDER BY k.bucket;
$$;

-- Orders per status (all statuses), and revenue and delivery fees per zone.
CREATE OR REPLACE FUNCTION admin_breakdowns(p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS JSONB LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'statusCounts', COALESCE((
      SELECT jsonb_object_agg(status, n) FROM (
        SELECT status, count(*) AS n FROM orders
        WHERE created_at >= p_from AND created_at < p_to GROUP BY status) s), '{}'::JSONB),
    'zones', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('zone', zone, 'orders', n, 'revenue', revenue, 'deliveryFees', fees)) FROM (
        SELECT customer_zip AS zone, count(*) AS n, sum(total) AS revenue, sum(shipping) AS fees FROM orders
        WHERE created_at >= p_from AND created_at < p_to AND status NOT IN ('cancelled', 'refunded')
        GROUP BY customer_zip) z), '[]'::JSONB)
  );
$$;

-- Order lines grouped for sales reports (see lineGroups() in lib/admin-metrics.js).
-- kind 'portion' rows count each product's portions inside custom boxes.
CREATE OR REPLACE FUNCTION admin_line_sales(p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS TABLE (kind TEXT, product_id TEXT, variant_id TEXT, name TEXT, detail TEXT, units NUMERIC, revenue NUMERIC, orders BIGINT)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH l AS (
    SELECT li
    FROM orders o
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o.items) = 'array' THEN o.items ELSE '[]'::JSONB END) AS li
    WHERE o.created_at >= p_from AND o.created_at < p_to
      AND o.status NOT IN ('cancelled', 'refunded')
      AND jsonb_typeof(li) = 'object'
  ),
  n AS (
    SELECT li,
           li ->> 'type' AS kind,
           CASE WHEN jsonb_typeof(li -> 'qty') = 'number' THEN (li ->> 'qty')::NUMERIC ELSE 0 END AS qty,
           CASE WHEN jsonb_typeof(li -> 'lineTotal') = 'number' THEN (li ->> 'lineTotal')::NUMERIC ELSE 0 END AS line_total
    FROM l
  )
  SELECT kind, li ->> 'id', li ->> 'variantId', COALESCE(li ->> 'name', 'Unknown'),
         CASE WHEN kind IS NULL THEN li ->> 'detail' END,
         sum(qty), sum(line_total), count(*)
  FROM n
  GROUP BY 1, 2, 3, 4, 5
  UNION ALL
  SELECT 'portion', p.key, NULL, NULL, NULL,
         sum(CASE WHEN jsonb_typeof(p.value) = 'number' THEN (p.value #>> '{}')::NUMERIC ELSE 0 END * n.qty), 0, count(*)
  FROM n
  CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(n.li -> 'portions') = 'object' THEN n.li -> 'portions' ELSE '{}'::JSONB END) AS p
  WHERE n.kind = 'custom'
  GROUP BY p.key;
$$;

-- Promo usage: orders, discount given and order revenue per code.
CREATE OR REPLACE FUNCTION admin_promo_usage(p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS TABLE (code TEXT, orders BIGINT, discount NUMERIC, revenue NUMERIC)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT upper(promo_code), count(*), COALESCE(sum(discount), 0), COALESCE(sum(total), 0)
  FROM orders
  WHERE promo_code IS NOT NULL AND promo_code <> ''
    AND status NOT IN ('cancelled', 'refunded')
    AND created_at >= p_from AND created_at < p_to
  GROUP BY upper(promo_code)
  ORDER BY 4 DESC;
$$;

-- Customers from orders, with segments, one page at a time.
-- Segments: vip (top 10% by spend), lapsed (no order in 60 days), repeat, new.
-- p_sort: spend | orders | last | first | name.
CREATE OR REPLACE FUNCTION admin_customers(
  p_q TEXT DEFAULT NULL, p_segment TEXT DEFAULT NULL, p_sort TEXT DEFAULT 'spend',
  p_desc BOOLEAN DEFAULT TRUE, p_limit INTEGER DEFAULT 25, p_offset INTEGER DEFAULT 0,
  p_key TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE sql STABLE SET search_path = public AS $$
  WITH o AS (
    SELECT *, admin_customer_key(customer_email, customer_phone) AS k,
           status NOT IN ('cancelled', 'refunded') AS counts
    FROM orders
  ),
  latest AS (
    SELECT DISTINCT ON (k) k, customer_name, lower(customer_email) AS email, customer_phone, customer_zip
    FROM o WHERE k IS NOT NULL ORDER BY k, created_at DESC
  ),
  agg AS (
    SELECT k,
           count(*) FILTER (WHERE counts) AS orders,
           count(*) FILTER (WHERE NOT counts) AS cancelled,
           COALESCE(sum(total) FILTER (WHERE counts), 0) AS spend,
           min(created_at) FILTER (WHERE counts) AS first_order,
           max(created_at) FILTER (WHERE counts) AS last_order
    FROM o WHERE k IS NOT NULL GROUP BY k
  ),
  c AS (
    SELECT a.*, l.customer_name AS name, COALESCE(l.email, '') AS email, l.customer_phone AS phone, l.customer_zip AS zone,
           EXISTS (SELECT 1 FROM subscribers s WHERE lower(s.email) = l.email) AS subscriber
    FROM agg a JOIN latest l USING (k)
    WHERE a.orders > 0
  ),
  vip AS (
    SELECT spend FROM c ORDER BY spend DESC
    OFFSET GREATEST(ceil((SELECT count(*) FROM c) * 0.1)::INTEGER, 1) - 1 LIMIT 1
  ),
  seg AS (
    SELECT c.*,
           CASE WHEN (SELECT spend FROM vip) IS NOT NULL AND c.spend >= (SELECT spend FROM vip) AND c.spend > 0 THEN 'vip'
                WHEN c.last_order < now() - INTERVAL '60 days' THEN 'lapsed'
                WHEN c.orders > 1 THEN 'repeat'
                ELSE 'new' END AS segment
    FROM c
  ),
  f AS (
    SELECT * FROM seg
    WHERE (p_segment IS NULL OR segment = p_segment)
      AND (p_key IS NULL OR k = p_key)
      AND (p_q IS NULL OR name ILIKE '%' || p_q || '%' OR email ILIKE '%' || p_q || '%' OR phone ILIKE '%' || p_q || '%')
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM f),
    'vipThreshold', (SELECT spend FROM vip),
    'segments', COALESCE((SELECT jsonb_object_agg(segment, n) FROM (SELECT segment, count(*) AS n FROM seg GROUP BY segment) x), '{}'::JSONB),
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'key', k, 'name', name, 'email', email, 'phone', phone, 'zone', zone,
        'orders', orders, 'cancelled', cancelled, 'spend', spend,
        'firstOrder', first_order, 'lastOrder', last_order,
        'subscriber', subscriber, 'segment', segment))
      FROM (
        SELECT * FROM f
        ORDER BY
          CASE WHEN p_desc THEN CASE p_sort WHEN 'orders' THEN orders::NUMERIC WHEN 'name' THEN NULL WHEN 'last' THEN NULL WHEN 'first' THEN NULL ELSE spend END END DESC NULLS LAST,
          CASE WHEN NOT p_desc THEN CASE p_sort WHEN 'orders' THEN orders::NUMERIC WHEN 'name' THEN NULL WHEN 'last' THEN NULL WHEN 'first' THEN NULL ELSE spend END END ASC NULLS LAST,
          CASE WHEN p_desc THEN CASE p_sort WHEN 'last' THEN last_order WHEN 'first' THEN first_order END END DESC NULLS LAST,
          CASE WHEN NOT p_desc THEN CASE p_sort WHEN 'last' THEN last_order WHEN 'first' THEN first_order END END ASC NULLS LAST,
          CASE WHEN p_desc AND p_sort = 'name' THEN lower(name) END DESC NULLS LAST,
          CASE WHEN NOT p_desc AND p_sort = 'name' THEN lower(name) END ASC NULLS LAST,
          k
        LIMIT GREATEST(LEAST(p_limit, 500), 1) OFFSET GREATEST(p_offset, 0)
      ) r), '[]'::JSONB)
  );
$$;

-- ============================================================
-- Write helper used by checkout. (promo_codes.times_used and
-- order_status_history are kept up to date by the existing
-- triggers on orders in AMC databases.)
-- ============================================================

-- Take ordered packs out of tracked stock (never below 0).
CREATE OR REPLACE FUNCTION amc_decrement_stock(p_items JSONB)
RETURNS VOID LANGUAGE sql SET search_path = public AS $$
  UPDATE product_stock s
  SET on_hand = GREATEST(s.on_hand - x.qty, 0), updated_at = NOW()
  FROM (
    SELECT li ->> 'id' AS pid, li ->> 'variantId' AS vid, sum((li ->> 'qty')::INTEGER) AS qty
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::JSONB END) AS li
    WHERE li ->> 'type' = 'product' AND jsonb_typeof(li -> 'qty') = 'number'
    GROUP BY 1, 2
  ) x
  WHERE s.product_id = x.pid AND s.variant_id = x.vid AND s.on_hand IS NOT NULL;
$$;

-- Only the server (service role) may call these functions.
DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'admin_customer_key(text, text)',
    'admin_kpis(timestamptz, timestamptz)',
    'admin_sales_series(date, date, text)',
    'admin_breakdowns(timestamptz, timestamptz)',
    'admin_line_sales(timestamptz, timestamptz)',
    'admin_promo_usage(timestamptz, timestamptz)',
    'admin_customers(text, text, text, boolean, integer, integer, text)',
    'amc_decrement_stock(jsonb)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END IF;
  END LOOP;
END $$;

-- Tell the API about the new tables and functions straight away.
NOTIFY pgrst, 'reload schema';

-- Quick check:
-- SELECT admin_kpis(now() - interval '30 days', now());
-- SELECT * FROM admin_audit_log ORDER BY created_at DESC LIMIT 20;
