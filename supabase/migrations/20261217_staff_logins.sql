-- ============================================================
-- AMC Foods: a login for each staff member
-- Run once in Supabase Dashboard → SQL Editor, after
-- 20261216_admin_dashboards.sql. Safe to run more than once.
--
-- Adds staff accounts (email + password, owner or staff), their
-- sign-in sessions, and an "actor" column so the activity log shows
-- who made each change. Passwords are stored only as scrypt hashes and
-- sessions only as SHA-256 hashes of their tokens: a copy of these
-- tables does not let anyone sign in.
--
-- The ADMIN_TOKEN from the server's environment keeps working as the
-- owner's master key: use it to sign in and add the first accounts.
--
-- Also adds shared rate limits (amc_rate_hit), so limits such as "10
-- orders a minute" hold across all of Vercel's server instances.
-- ============================================================

CREATE TABLE IF NOT EXISTS admin_users (
  id             BIGSERIAL PRIMARY KEY,
  email          TEXT NOT NULL CHECK (char_length(email) BETWEEN 3 AND 200),
  name           TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  role           TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner', 'staff')),
  password_hash  TEXT NOT NULL,
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at  TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_users_email_key ON admin_users (lower(email));

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES admin_users (id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at  TIMESTAMPTZ NOT NULL,
  ip          TEXT,
  user_agent  TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_user    ON admin_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions (expires_at);

-- Who made each change: the staff member's name and email, or
-- "Owner (admin password)", or "Flutterwave" for payments.
ALTER TABLE admin_audit_log ADD COLUMN IF NOT EXISTS actor TEXT;

-- Only the server (service role key) reads these tables.
ALTER TABLE admin_users    ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_sessions ENABLE ROW LEVEL SECURITY;

-- ── Shared rate limits ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS amc_rate_limits (
  key           TEXT PRIMARY KEY,
  window_start  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  hits          INTEGER NOT NULL DEFAULT 1
);
ALTER TABLE amc_rate_limits ENABLE ROW LEVEL SECURITY;

-- Count one request for p_key; TRUE while it is within p_max per window.
CREATE OR REPLACE FUNCTION amc_rate_hit(p_key TEXT, p_max INTEGER, p_window_seconds INTEGER)
RETURNS BOOLEAN LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_hits INTEGER;
  v_win  INTERVAL := make_interval(secs => GREATEST(p_window_seconds, 1));
BEGIN
  INSERT INTO amc_rate_limits AS r (key, window_start, hits) VALUES (left(p_key, 200), NOW(), 1)
  ON CONFLICT (key) DO UPDATE SET
    hits         = CASE WHEN r.window_start < NOW() - v_win THEN 1 ELSE r.hits + 1 END,
    window_start = CASE WHEN r.window_start < NOW() - v_win THEN NOW() ELSE r.window_start END
  RETURNING hits INTO v_hits;
  -- Now and then, forget old windows.
  IF random() < 0.01 THEN
    DELETE FROM amc_rate_limits WHERE window_start < NOW() - INTERVAL '1 day';
  END IF;
  RETURN v_hits <= p_max;
END $$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION amc_rate_hit(TEXT, INTEGER, INTEGER) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION amc_rate_hit(TEXT, INTEGER, INTEGER) FROM anon, authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION amc_rate_hit(TEXT, INTEGER, INTEGER) TO service_role;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
