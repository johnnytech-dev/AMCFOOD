'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../lib/auth.js');

test('passwords: scrypt hash, verify, never the plain text', async () => {
  const h = await A.hashPassword('correct horse battery');
  assert.match(h, /^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.ok(!h.includes('correct'));
  assert.ok(await A.verifyPassword('correct horse battery', h));
  assert.ok(!(await A.verifyPassword('correct horse batterY', h)));
  assert.notEqual(await A.hashPassword('same password'), await A.hashPassword('same password')); // salted
  assert.ok(!(await A.verifyPassword('x', 'not-a-hash')));
  assert.ok(!(await A.verifyPassword('x', null)));
});

test('password rules', () => {
  assert.equal(A.passwordProblem('short'), 'Use at least 10 characters.');
  assert.equal(A.passwordProblem('aaaaaaaaaaaa'), 'Use more than one repeated character.');
  assert.equal(A.passwordProblem('x'.repeat(201)).startsWith('Use at most'), true);
  assert.equal(A.passwordProblem('fresh-fish-2026'), null);
});

test('emails and actor names', () => {
  assert.equal(A.cleanEmail('  Grace@Example.COM '), 'grace@example.com');
  assert.ok(A.validEmail('grace@example.com'));
  assert.ok(!A.validEmail('grace@'));
  assert.equal(A.actorName({ name: 'Grace', email: 'grace@example.com' }), 'Grace <grace@example.com>');
  assert.equal(A.actorName({ viaToken: true, name: 'Owner (admin password)' }), 'Owner (admin password)');
  assert.equal(A.actorName(null), null);
});

test('wrong-password limiter: 5 per email, 20 per IP, reset on success', () => {
  const L = A.createLimiter();
  for (let i = 0; i < 4; i++) L.fail('a@x.co', '1.1.1.1');
  assert.ok(!L.blocked('a@x.co', '1.1.1.1'));
  L.fail('a@x.co', '1.1.1.1');
  assert.ok(L.blocked('a@x.co', '9.9.9.9'), 'email blocked from any IP');
  assert.ok(!L.blocked('b@x.co', '1.1.1.1'), 'other emails still fine from that IP');
  L.clear('a@x.co');
  assert.ok(!L.blocked('a@x.co', '2.2.2.2'));
  for (let i = 0; i < 20; i++) L.fail(`u${i}@x.co`, '3.3.3.3');
  assert.ok(L.blocked('new@x.co', '3.3.3.3'), 'IP blocked after 20 failures');
});

/** Minimal stand-in for the Supabase client: just what auth.js calls. */
function fakeDb({ users = [], sessions = [] } = {}) {
  const tables = { admin_users: users, admin_sessions: sessions };
  const query = (name) => {
    const filters = [];
    let op = 'select';
    let payload = null;
    const rows = () => tables[name].filter((r) => filters.every((f) => f(r)));
    const q = {
      select: () => q,
      eq: (k, v) => { filters.push((r) => r[k] === v); return q; },
      neq: (k, v) => { filters.push((r) => r[k] !== v); return q; },
      lt: (k, v) => { filters.push((r) => r[k] < v); return q; },
      ilike: (k, v) => { filters.push((r) => String(r[k]).toLowerCase() === v.replace(/\\/g, '').toLowerCase()); return q; },
      insert: (rs) => { op = 'insert'; payload = rs; return q; },
      update: (p) => { op = 'update'; payload = p; return q; },
      delete: () => { op = 'delete'; return q; },
      maybeSingle: async () => {
        const r = rows()[0];
        if (!r) return { data: null, error: null };
        if (name === 'admin_sessions') {
          const u = users.find((x) => x.id === r.user_id);
          return { data: { ...r, admin_users: u }, error: null };
        }
        return { data: r, error: null };
      },
      then: (resolve, reject) => {
        try {
          if (op === 'insert') tables[name].push(...payload);
          if (op === 'update') rows().forEach((r) => Object.assign(r, payload));
          if (op === 'delete') { const gone = new Set(rows()); tables[name] = tables[name].filter((r) => !gone.has(r)); }
          resolve({ data: null, error: null });
        } catch (e) { reject(e); }
      }
    };
    return q;
  };
  return { from: query, tables };
}

test('login → session token → identify; logout ends it', async () => {
  const hash = await A.hashPassword('fresh-fish-2026');
  const db = fakeDb({ users: [{ id: 7, email: 'grace@example.com', name: 'Grace', role: 'staff', active: true, password_hash: hash }] });
  const auth = A.createAuth({ getSupabase: () => db, adminToken: 'master-token-123' });

  await assert.rejects(() => auth.login({ email: 'grace@example.com', password: 'wrong-password', ip: '1' }), (e) => e.status === 401);
  await assert.rejects(() => auth.login({ email: 'nobody@example.com', password: 'fresh-fish-2026', ip: '1' }), (e) => e.status === 401 && /do not match/.test(e.message));
  const s = await auth.login({ email: 'Grace@Example.com', password: 'fresh-fish-2026', ip: '1', userAgent: 'test' });
  assert.match(s.token, /^amcs_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(s.user, { id: 7, email: 'grace@example.com', name: 'Grace', role: 'staff' });
  assert.ok(!db.tables.admin_sessions.some((r) => r.token_hash === s.token), 'only the hash is stored');

  assert.deepEqual(await auth.identify(s.token), { id: 7, email: 'grace@example.com', name: 'Grace', role: 'staff', viaToken: false });
  assert.equal((await auth.identify('master-token-123')).role, 'owner');
  assert.equal(await auth.identify('master-token-12'), null);
  assert.equal(await auth.identify('amcs_made-up'), null);
  assert.equal(await auth.identify(''), null);

  db.tables.admin_users[0].active = false;
  assert.equal(await auth.identify(s.token), null, 'switched-off account loses access at once');
  db.tables.admin_users[0].active = true;

  await auth.logout(s.token);
  assert.equal(await auth.identify(s.token), null);
});

test('expired sessions are refused; endSessions keeps the current one', async () => {
  const db = fakeDb({ users: [{ id: 1, email: 'o@x.co', name: 'O', role: 'owner', active: true, password_hash: await A.hashPassword('fresh-fish-2026') }] });
  const auth = A.createAuth({ getSupabase: () => db, adminToken: '' });
  const s1 = await auth.login({ email: 'o@x.co', password: 'fresh-fish-2026', ip: '1' });
  const s2 = await auth.login({ email: 'o@x.co', password: 'fresh-fish-2026', ip: '1' });
  await auth.endSessions(1, s2.token);
  assert.equal(await auth.identify(s1.token), null);
  assert.ok(await auth.identify(s2.token));
  db.tables.admin_sessions.forEach((r) => { r.expires_at = new Date(Date.now() - 1000).toISOString(); });
  assert.equal(await auth.identify(s2.token), null);
  assert.equal(await auth.identify('anything'), null, 'empty ADMIN_TOKEN never matches');
});

test('requireAdmin sets req.admin or answers 401', async () => {
  const auth = A.createAuth({ getSupabase: () => null, adminToken: 'master-token-123' });
  const run = (header) => new Promise((resolve) => {
    const req = { get: () => header };
    const res = { status: (c) => ({ json: () => resolve({ status: c }) }) };
    auth.requireAdmin(req, res, () => resolve({ admin: req.admin }));
  });
  assert.equal((await run('Bearer master-token-123')).admin.viaToken, true);
  assert.equal((await run('Bearer nope')).status, 401);
  assert.equal((await run('')).status, 401);
  assert.equal((await run('master-token-123')).status, 401, 'needs the Bearer prefix');
});
