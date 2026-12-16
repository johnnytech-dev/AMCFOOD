'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isExpired, createExpiry } = require('../lib/expiry.js');
const { createRateLimiter, memoryCounter } = require('../lib/ratelimit.js');
const { orderEmail, arrivalText, createMailer } = require('../lib/email.js');

const H = 3600_000;
const NOW = Date.parse('2026-12-17T12:00:00Z');

test('isExpired: only online orders still unpaid after 24 hours', () => {
  const o = (over) => ({ status: 'pending', payment_status: 'pending', created_at: new Date(NOW - 25 * H).toISOString(), ...over });
  assert.ok(isExpired(o(), NOW));
  assert.ok(isExpired(o({ payment_status: 'failed' }), NOW));
  assert.ok(!isExpired(o({ created_at: new Date(NOW - 23 * H).toISOString() }), NOW));
  assert.ok(!isExpired(o({ payment_status: 'paid' }), NOW));
  assert.ok(!isExpired(o({ payment_status: 'cash_on_delivery' }), NOW));
  assert.ok(!isExpired(o({ status: 'confirmed' }), NOW));
  assert.ok(!isExpired(o({ created_at: 'nonsense' }), NOW));
  assert.ok(!isExpired(null, NOW));
});

/** Just enough of the Supabase client for expiry.js. */
function fakeDb(orders) {
  const calls = { released: [], audit: [] };
  const from = (table) => {
    const f = [];
    let patch = null;
    const q = {
      select: () => q,
      eq: (k, v) => { f.push((r) => r[k] === v); return q; },
      in: (k, vs) => { f.push((r) => vs.includes(r[k])); return q; },
      lt: (k, v) => { f.push((r) => r[k] < v); return q; },
      order: () => q,
      limit: () => q,
      update: (p) => { patch = p; return q; },
      insert: (rows) => { calls.audit.push(...rows); return Promise.resolve({ error: null }); },
      then: (resolve) => {
        const rows = orders.filter((r) => f.every((fn) => fn(r)));
        if (patch) rows.forEach((r) => Object.assign(r, patch));
        resolve({ data: rows.map((r) => ({ ...r })), error: null });
      }
    };
    return table === 'orders' || table === 'admin_audit_log' ? q : null;
  };
  return { from, rpc: async (name, args) => { calls.released.push(args.p_items); return { error: null }; }, calls };
}

test('expiry sweep cancels old unpaid orders, restocks, logs, and runs at most every 10 minutes', async () => {
  const old = new Date(Date.now() - 30 * H).toISOString();
  const orders = [
    { order_id: 'AMC-1', status: 'pending', payment_status: 'pending', created_at: old, items: [{ type: 'product', id: 'p', variantId: 'v1', qty: 2 }] },
    { order_id: 'AMC-2', status: 'pending', payment_status: 'pending', created_at: new Date().toISOString(), items: [] },
    { order_id: 'AMC-3', status: 'confirmed', payment_status: 'cash_on_delivery', created_at: old, items: [] }
  ];
  const db = fakeDb(orders);
  const expired = [];
  const ex = createExpiry({ getSupabase: () => db, onExpired: (o) => expired.push(o.order_id) });
  assert.equal(await ex.sweep(), 1);
  assert.deepEqual(orders.map((o) => o.status), ['cancelled', 'pending', 'confirmed']);
  assert.deepEqual(expired, ['AMC-1']);
  assert.deepEqual(db.calls.released, [[{ type: 'product', id: 'p', variantId: 'v1', qty: 2 }]]);
  assert.equal(db.calls.audit[0].actor, 'System');
  assert.equal(db.calls.audit[0].after.reason, 'Not paid within 24 hours');
  assert.equal(await ex.sweep(), 0, 'throttled');
  assert.equal(await createExpiry({ getSupabase: () => null }).sweep(), 0);
});

test('rate limit: memory counter per key and window', () => {
  const hit = memoryCounter();
  assert.ok(hit('a', 2, 60_000));
  assert.ok(hit('a', 2, 60_000));
  assert.ok(!hit('a', 2, 60_000));
  assert.ok(hit('b', 2, 60_000));
});

test('rate limit: uses the database when it can, falls back to memory', async () => {
  const quiet = () => {};
  let answer = { data: false, error: null };
  const db = { rpc: async () => answer };
  const rl = createRateLimiter({ getSupabase: () => db, log: quiet });
  assert.equal(await rl.hit('k', 5, 60_000), false, 'database says no');
  answer = { data: null, error: { code: 'PGRST202', message: 'Could not find the function amc_rate_hit' } };
  assert.equal(await rl.hit('k', 1, 60_000), true, 'missing function: memory');
  answer = { data: false, error: null };
  assert.equal(await rl.hit('k', 1, 60_000), false, 'still memory (2nd hit over 1)');

  const res = { code: 0, status(c) { this.code = c; return this; }, json() { return this; } };
  const mw = createRateLimiter({ getSupabase: () => ({ rpc: async () => ({ data: false, error: null }) }), log: quiet }).rateLimit(1, 60_000);
  let nexted = false;
  await mw({ ip: '1.1.1.1', path: '/x', baseUrl: '' }, res, () => { nexted = true; });
  assert.equal(res.code, 429);
  assert.ok(!nexted);
  const broken = createRateLimiter({ getSupabase: () => ({ rpc: async () => { throw new Error('down'); } }), log: quiet }).rateLimit(1, 60_000);
  await broken({ ip: '1', path: '/x' }, res, () => { nexted = true; });
  assert.ok(nexted, 'a database error never blocks a request');
});

const ORDER = {
  order_id: 'AMC-123456',
  customer_name: 'Grace <b>Nakato</b>',
  customer_email: 'grace@example.com',
  customer_address: 'Plot 2, Kololo <script>',
  estimated_arrival: '2026-12-17',
  payment_status: 'cash_on_delivery',
  promo_code: 'AMC10',
  items: [{ qty: 2, name: 'Wild Alaskan Sockeye Salmon', unitPrice: 142000, lineTotal: 284000 }],
  subtotal: 284000, discount: 28400, shipping: 0, total: 255600
};

test('order email: amounts, dates, escaping', () => {
  const e = orderEmail(ORDER, { shopUrl: 'https://amcfood.vercel.app', contactPhone: '+256 709 477 864' });
  assert.equal(e.subject, 'Your AMC Foods order AMC-123456 is confirmed');
  assert.match(e.text, /Hi Grace,/);
  assert.match(e.text, /2 × Wild Alaskan Sockeye Salmon: UGX 284,000/);
  assert.match(e.text, /Discount \(AMC10\): − UGX 28,400/);
  assert.match(e.text, /Delivery: Free/);
  assert.match(e.text, /Total: UGX 255,600/);
  assert.match(e.text, /Estimated arrival: Thursday, 17 Dec/);
  assert.match(e.text, /Pay on delivery/);
  assert.ok(!e.html.includes('<script>'));
  assert.ok(!e.html.includes('<b>Nakato'));
  assert.match(e.html, /Plot 2, Kololo &lt;script&gt;/);
  assert.equal(arrivalText(''), '');
  assert.equal(arrivalText('2026-12-31'), 'Thursday, 31 Dec');
});

test('mailer: off without a key; one idempotent request per order', async () => {
  assert.equal(await createMailer({}).sendOrderConfirmation(ORDER), false);
  const sent = [];
  const fetchImpl = async (url, opts) => { sent.push({ url, opts }); return { ok: true }; };
  const m = createMailer({ apiKey: 're_test', from: 'AMC Foods <orders@example.com>', replyTo: 'help@example.com', fetchImpl });
  assert.ok(m.enabled);
  assert.equal(await m.sendOrderConfirmation(ORDER), true);
  assert.equal(sent[0].url, 'https://api.resend.com/emails');
  assert.equal(sent[0].opts.headers['Idempotency-Key'], 'order-confirmation/AMC-123456');
  assert.equal(sent[0].opts.headers.Authorization, 'Bearer re_test');
  const body = JSON.parse(sent[0].opts.body);
  assert.deepEqual(body.to, ['grace@example.com']);
  assert.equal(body.reply_to, 'help@example.com');
  const failing = createMailer({ apiKey: 'k', from: 'f@x.co', fetchImpl: async () => ({ ok: false, status: 422, text: async () => 'bad' }) });
  const warn = console.warn;
  console.warn = () => {};
  try { assert.equal(await failing.sendOrderConfirmation(ORDER), false); } finally { console.warn = warn; }
});
