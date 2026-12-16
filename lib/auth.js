'use strict';
/**
 * Admin sign-in: a login per staff member, plus the ADMIN_TOKEN as the
 * owner's master key.
 *
 *   Authorization: Bearer <ADMIN_TOKEN>      → the owner (always works)
 *   Authorization: Bearer amcs_<random>      → a staff session from POST /api/admin/login
 *
 * Passwords are stored as scrypt hashes, session tokens as SHA-256 hashes,
 * so the database alone can't be used to sign in. Sessions last 12 hours.
 * Tables come from supabase/migrations/20261217_staff_logins.sql.
 */
const crypto = require('crypto');

const SESSION_HOURS = 12;
const SESSION_PREFIX = 'amcs_';
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const MIN_PASSWORD = 10;
const OWNER_BY_TOKEN = Object.freeze({ id: null, name: 'Owner (admin password)', email: null, role: 'owner', viaToken: true });

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const scrypt = (password, salt, { N, r, p, keylen } = SCRYPT) => new Promise((resolve, reject) => {
  crypto.scrypt(password, salt, keylen, { N, r, p, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key)));
});

/** "scrypt$N$r$p$salt$hash", salt and hash in base64. */
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password).normalize('NFKC'), salt);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const key = await scrypt(String(password).normalize('NFKC'), Buffer.from(saltB64, 'base64'), { N: Number(N), r: Number(r), p: Number(p), keylen: expected.length });
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

/** null when fine, else the problem in words. */
function passwordProblem(password) {
  const pw = String(password || '');
  if (pw.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (pw.length > 200) return 'Use at most 200 characters.';
  if (/^(.)\1+$/.test(pw)) return 'Use more than one repeated character.';
  return null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const cleanEmail = (e) => String(e || '').trim().toLowerCase().slice(0, 200);
const validEmail = (e) => EMAIL_RE.test(e);

/** How a staff member appears in the activity log. */
const actorName = (admin) => (!admin ? null : admin.viaToken ? admin.name : `${admin.name} <${admin.email}>`);

/**
 * Wrong-password limiter: after 5 failures for an email (or 20 from one IP)
 * within 15 minutes, further tries are refused until the window passes.
 */
function createLimiter({ perKey = 5, perIp = 20, windowMs = 15 * 60_000 } = {}) {
  const fails = new Map();
  const bump = (k) => {
    const now = Date.now();
    const e = fails.get(k);
    if (!e || now - e.start > windowMs) fails.set(k, { start: now, n: 1 });
    else e.n++;
    if (fails.size > 20000) fails.clear();
  };
  const count = (k) => {
    const e = fails.get(k);
    return e && Date.now() - e.start <= windowMs ? e.n : 0;
  };
  return {
    blocked: (email, ip) => count(`e:${email}`) >= perKey || count(`i:${ip}`) >= perIp,
    fail: (email, ip) => { bump(`e:${email}`); bump(`i:${ip}`); },
    clear: (email) => fails.delete(`e:${email}`)
  };
}

function createAuth({ getSupabase, adminToken }) {
  const limiter = createLimiter();
  // A hash to check against when the email is unknown, so a wrong email
  // takes as long as a wrong password and doesn't reveal who has an account.
  const dummyHash = hashPassword(crypto.randomBytes(16).toString('hex'));

  function isAdminToken(token) {
    if (!adminToken) return false;
    const a = Buffer.from(token);
    const b = Buffer.from(adminToken);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  /** The signed-in admin for a bearer token, or null. */
  async function identify(token) {
    if (!token) return null;
    if (isAdminToken(token)) return OWNER_BY_TOKEN;
    if (!token.startsWith(SESSION_PREFIX) || token.length > 100) return null;
    const db = getSupabase();
    if (!db) return null;
    const { data, error } = await db.from('admin_sessions')
      .select('expires_at, admin_users!inner(id, email, name, role, active)')
      .eq('token_hash', sha256(token)).maybeSingle();
    if (error || !data) return null;
    const u = data.admin_users;
    if (!u || !u.active || Date.parse(data.expires_at) <= Date.now()) return null;
    return { id: u.id, email: u.email, name: u.name, role: u.role, viaToken: false };
  }

  /** Express middleware for every /api/admin route except login. */
  async function requireAdmin(req, res, next) {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    let admin = null;
    try {
      admin = await identify(token);
    } catch (err) {
      console.error('Admin sign-in check failed:', err.message);
    }
    if (!admin) return res.status(401).json({ success: false, message: 'Unauthorized.' });
    req.admin = admin;
    next();
  }

  /** { token, user, expiresAt } or throws { status, message }. */
  async function login({ email, password, ip, userAgent }) {
    const db = getSupabase();
    if (!db) throw Object.assign(new Error('The database is not connected.'), { status: 503 });
    const e = cleanEmail(email);
    if (!validEmail(e) || !password) throw Object.assign(new Error('Enter your email and password.'), { status: 400 });
    if (limiter.blocked(e, ip)) throw Object.assign(new Error('Too many wrong passwords. Wait 15 minutes, or ask the owner to reset yours.'), { status: 429 });

    const { data: user, error } = await db.from('admin_users').select('*').ilike('email', e.replace(/([%_\\])/g, '\\$1')).maybeSingle();
    if (error && /admin_users/.test(error.message)) {
      throw Object.assign(new Error('Staff logins need the database update. Sign in with the admin password and run supabase/migrations/20261217_staff_logins.sql.'), { status: 503 });
    }
    const ok = await verifyPassword(String(password), user ? user.password_hash : await dummyHash);
    if (!user || !ok || !user.active) {
      limiter.fail(e, ip);
      throw Object.assign(new Error(user && ok && !user.active ? 'This account has been switched off. Ask the owner.' : 'That email and password do not match.'), { status: 401 });
    }
    limiter.clear(e);
    const token = SESSION_PREFIX + crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_HOURS * 3600_000).toISOString();
    const ins = await db.from('admin_sessions').insert([{
      token_hash: sha256(token), user_id: user.id, expires_at: expiresAt, ip, user_agent: String(userAgent || '').slice(0, 300)
    }]);
    if (ins.error) throw Object.assign(new Error(`Could not start the session: ${ins.error.message}`), { status: 500 });
    await db.from('admin_users').update({ last_login_at: new Date().toISOString() }).eq('id', user.id);
    // Tidy up: expired sessions are no use to anyone.
    db.from('admin_sessions').delete().lt('expires_at', new Date().toISOString()).then(() => {}, () => {});
    return { token, expiresAt, user: { id: user.id, email: user.email, name: user.name, role: user.role } };
  }

  async function logout(token) {
    const db = getSupabase();
    if (db && token && token.startsWith(SESSION_PREFIX)) await db.from('admin_sessions').delete().eq('token_hash', sha256(token));
  }

  /** End every session of a user (password reset, switched off), except the one given. */
  async function endSessions(userId, exceptToken) {
    const db = getSupabase();
    if (!db) return;
    let q = db.from('admin_sessions').delete().eq('user_id', userId);
    if (exceptToken) q = q.neq('token_hash', sha256(exceptToken));
    await q;
  }

  return { requireAdmin, identify, login, logout, endSessions };
}

module.exports = {
  createAuth, hashPassword, verifyPassword, passwordProblem, cleanEmail, validEmail, actorName, createLimiter,
  SESSION_PREFIX, MIN_PASSWORD
};
