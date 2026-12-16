-- ============================================================
-- AMC Foods: take stock at checkout in one locked step
-- Run once in Supabase Dashboard → SQL Editor, after
-- 20261216_admin_dashboards.sql. Safe to run more than once.
--
-- Before this, checkout checked stock and took it in two steps, so two
-- orders placed at the same instant could both get the last pack.
-- amc_reserve_stock() checks and takes every pack of an order at once:
-- the UPDATE locks each stock row, so the second order waits, then sees
-- what is left. If any pack is short, nothing is taken and the call fails
-- with AMC_STOCK_SHORT and the shortfalls in the error details.
--
-- Until this has been run, the server keeps working the old way.
-- ============================================================

CREATE OR REPLACE FUNCTION amc_reserve_stock(p_items JSONB)
RETURNS VOID LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  r      RECORD;
  v_left INTEGER;
  short  JSONB := '[]'::JSONB;
BEGIN
  -- Fixed order (product, pack) so two orders never lock rows in opposite order.
  FOR r IN
    SELECT li ->> 'id' AS pid, li ->> 'variantId' AS vid, sum((li ->> 'qty')::INTEGER) AS qty
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::JSONB END) AS li
    WHERE li ->> 'type' = 'product' AND jsonb_typeof(li -> 'qty') = 'number'
    GROUP BY 1, 2
    ORDER BY 1, 2
  LOOP
    UPDATE product_stock
    SET on_hand = on_hand - r.qty, updated_at = NOW()
    WHERE product_id = r.pid AND variant_id = r.vid
      AND on_hand IS NOT NULL AND on_hand >= r.qty;
    IF NOT FOUND THEN
      -- Not tracked (no row, or on_hand NULL) is fine; tracked and short is not.
      SELECT on_hand INTO v_left FROM product_stock
      WHERE product_id = r.pid AND variant_id = r.vid AND on_hand IS NOT NULL;
      IF FOUND THEN
        short := short || jsonb_build_array(jsonb_build_object('id', r.pid, 'variantId', r.vid, 'wanted', r.qty, 'left', v_left));
      END IF;
    END IF;
  END LOOP;

  IF jsonb_array_length(short) > 0 THEN
    -- Raising undoes every UPDATE above: all packs or none.
    RAISE EXCEPTION 'AMC_STOCK_SHORT' USING ERRCODE = 'P0001', DETAIL = short::TEXT;
  END IF;
END $$;

-- Put packs back, e.g. when saving the order fails after stock was taken.
CREATE OR REPLACE FUNCTION amc_release_stock(p_items JSONB)
RETURNS VOID LANGUAGE sql SET search_path = public AS $$
  UPDATE product_stock s
  SET on_hand = s.on_hand + x.qty, updated_at = NOW()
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
  FOREACH f IN ARRAY ARRAY['amc_reserve_stock(jsonb)', 'amc_release_stock(jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
