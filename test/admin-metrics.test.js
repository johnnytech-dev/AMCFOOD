'use strict';
// Admin dashboard metrics: dates in Kampala time, KPIs, segments, subscriptions, delivery.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../lib/admin-metrics.js');
const C = require('../public/js/catalog.js');

// 2026-12-16 10:00 in Kampala (07:00 UTC), a Wednesday.
const NOW = new Date('2026-12-16T07:00:00Z');

const order = (over = {}) => ({
  order_id: 'AMC-1',
  status: 'confirmed',
  customer_name: 'A',
  customer_email: 'a@example.com',
  customer_zip: 'kampala',
  items: [],
  subtotal: 100000,
  discount: 0,
  shipping: 10000,
  total: 110000,
  created_at: '2026-12-15T09:00:00Z',
  ...over
});

test('Kampala dates: UTC+3, day starts at 21:00 UTC the evening before', () => {
  assert.equal(M.kampalaDate('2026-12-15T20:59:59Z'), '2026-12-15');
  assert.equal(M.kampalaDate('2026-12-15T21:00:00Z'), '2026-12-16');
  assert.equal(M.kampalaStart('2026-12-16').toISOString(), '2026-12-15T21:00:00.000Z');
  assert.equal(M.kampalaDate('nope'), null);
  assert.ok(M.isValidDate('2026-02-28'));
  assert.ok(!M.isValidDate('2026-02-30'));
  assert.ok(!M.isValidDate('16/12/2026'));
});

test('ranges: presets, custom, previous period of the same length', () => {
  const r = M.resolveRange({ preset: '7d' }, NOW);
  assert.equal(r.from, '2026-12-10');
  assert.equal(r.to, '2026-12-16');
  assert.equal(r.days, 7);
  assert.equal(r.prevFrom, '2026-12-03');
  assert.equal(r.prevTo, '2026-12-09');
  assert.equal(r.fromTs, '2026-12-09T21:00:00.000Z');
  assert.equal(r.toTs, '2026-12-16T21:00:00.000Z');
  assert.equal(r.prevToTs, r.fromTs);

  assert.equal(M.resolveRange({ preset: 'today' }, NOW).days, 1);
  assert.equal(M.resolveRange({ preset: 'month' }, NOW).from, '2026-12-01');
  assert.equal(M.resolveRange({}, NOW).days, 30);
  assert.equal(M.resolveRange({ preset: '90d' }, NOW).bucket, 'week');

  const c = M.resolveRange({ from: '2026-01-01', to: '2026-12-31' }, NOW);
  assert.equal(c.days, 365);
  assert.equal(c.bucket, 'month');
  // Bad or reversed input falls back to the default
  assert.equal(M.resolveRange({ from: '2026-12-10', to: '2026-12-01' }, NOW).days, 30);
  assert.equal(M.resolveRange({ from: "'; drop", to: '2026-12-01' }, NOW).days, 30);
});

test('buckets: day, Monday-start week, month, with no gaps', () => {
  assert.equal(M.bucketKey('2026-12-16', 'week'), '2026-12-14'); // Wednesday → Monday
  assert.equal(M.bucketKey('2026-12-13', 'week'), '2026-12-07'); // Sunday → previous Monday
  assert.equal(M.bucketKey('2026-12-16', 'month'), '2026-12-01');
  assert.deepEqual(M.bucketKeys('2026-12-30', '2027-01-02', 'day'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.deepEqual(M.bucketKeys('2026-11-15', '2027-01-10', 'month'), ['2026-11-01', '2026-12-01', '2027-01-01']);
  assert.equal(M.bucketKeys('2026-12-14', '2026-12-14', 'week').length, 1);
});

test('status flow only allows the next valid step', () => {
  assert.deepEqual(M.nextStatuses('confirmed'), ['packing', 'cancelled']);
  assert.ok(M.canTransition('pending', 'confirmed'));
  assert.ok(M.canTransition('shipped', 'delivered'));
  assert.ok(M.canTransition('delivered', 'refunded'));
  assert.ok(!M.canTransition('confirmed', 'delivered'));
  assert.ok(!M.canTransition('cancelled', 'confirmed'));
  assert.ok(!M.canTransition('nope', 'confirmed'));
  for (const s of M.STATUSES) assert.ok(Array.isArray(M.STATUS_FLOW[s]));
});

test('KPIs: cancelled and refunded orders are not revenue; new and repeat customers', () => {
  const range = M.resolveRange({ preset: '7d' }, NOW);
  const all = [
    order({ customer_email: 'old@example.com', created_at: '2026-11-01T09:00:00Z', total: 50000 }),
    order({ customer_email: 'OLD@example.com', created_at: '2026-12-14T09:00:00Z', total: 200000 }),
    order({ customer_email: 'new@example.com', created_at: '2026-12-15T09:00:00Z', total: 100000 }),
    order({ customer_email: 'gone@example.com', created_at: '2026-12-15T10:00:00Z', total: 999999, status: 'cancelled' })
  ];
  const cur = all.filter((o) => o.created_at >= range.fromTs && o.created_at < range.toTs);
  const k = M.periodKpis(cur, all, M.firstOrderTimes(all), range.fromTs, range.toTs);
  assert.equal(k.revenue, 300000);
  assert.equal(k.orders, 2);
  assert.equal(k.aov, 150000);
  assert.equal(k.customers, 2);
  assert.equal(k.newCustomers, 1); // old@ first ordered in November
  assert.equal(k.repeatRate, 0.5);

  const empty = M.periodKpis([], [], new Map(), range.fromTs, range.toTs);
  assert.deepEqual([empty.revenue, empty.orders, empty.aov, empty.repeatRate], [0, 0, 0, 0]);

  assert.deepEqual(M.change(150, 100), { delta: 50, pct: 0.5 });
  assert.deepEqual(M.change(5, 0), { delta: 5, pct: null });
});

test('sales series fills empty buckets and uses Kampala days', () => {
  const range = M.resolveRange({ preset: '7d' }, NOW);
  const s = M.salesSeries([
    order({ created_at: '2026-12-15T22:00:00Z', total: 1000 }), // 16 Dec in Kampala
    order({ created_at: '2026-12-10T08:00:00Z', total: 500 }),
    order({ created_at: '2026-12-10T09:00:00Z', total: 500, status: 'refunded' })
  ], range);
  assert.equal(s.length, 7);
  assert.deepEqual(s[0], { bucket: '2026-12-10', revenue: 500, orders: 1 });
  assert.deepEqual(s[6], { bucket: '2026-12-16', revenue: 1000, orders: 1 });
  assert.equal(s.reduce((a, r) => a + r.orders, 0), 2);
  assert.equal(M.salesSeries([], range).every((r) => r.revenue === 0), true);
});

test('status counts, zone sales, item sales', () => {
  const orders = [
    order({ status: 'pending', items: [{ name: 'X', qty: 2, lineTotal: 60000 }] }),
    order({ customer_zip: 'upcountry', shipping: 35000, items: [{ name: 'X', qty: 1, lineTotal: 30000 }, { name: 'Y', qty: 1, lineTotal: 90000 }] }),
    order({ status: 'cancelled', items: [{ name: 'Y', qty: 5, lineTotal: 1 }] })
  ];
  const sc = M.statusCounts(orders);
  assert.equal(sc.find((r) => r.status === 'pending').orders, 1);
  assert.equal(sc.find((r) => r.status === 'cancelled').orders, 1);
  const z = M.zoneSales(orders, C.DELIVERY_ZONES);
  assert.equal(z.find((r) => r.zone === 'kampala').orders, 1);
  assert.equal(z.find((r) => r.zone === 'upcountry').deliveryFees, 35000);
  assert.equal(z.find((r) => r.zone === 'greater-kampala').orders, 0);
  const items = M.itemSales(orders);
  assert.deepEqual(items.map((r) => [r.name, r.units, r.revenue]), [['X', 3, 90000], ['Y', 1, 90000]]);
});

test('product sales match stored ids, and old lines by name and pack', () => {
  const q = C.quote([{ type: 'product', id: 'prod-sockeye-salmon', variantId: 'v2', qty: 2 }]);
  const legacy = { name: 'Wild Alaskan Sockeye Salmon', detail: `${C.products[0].variants[0].packCount} ${C.products[0].unit} · ${C.products[0].variants[0].totalWeight} · Skin-on`, qty: 1, lineTotal: 142000 };
  const custom = C.quote([{ type: 'custom', size: 6, subscribe: false, portions: { 'prod-sockeye-salmon': 6 }, qty: 1 }]).lines[0];
  const rows = M.productSales([order({ items: [...q.lines, legacy, custom] })], C);
  const v1 = rows.find((r) => r.productId === 'prod-sockeye-salmon' && r.variantId === 'v1');
  const v2 = rows.find((r) => r.productId === 'prod-sockeye-salmon' && r.variantId === 'v2');
  assert.equal(v2.units, 2);
  assert.equal(v2.revenue, q.lines[0].lineTotal);
  assert.equal(v1.units, 1);
  assert.equal(v1.portionsInBoxes, 6);
  assert.equal(rows.length, C.products.reduce((n, p) => n + p.variants.length, 0));
});

test('customers: grouped by email, segments, subscriber flag', () => {
  const orders = [];
  for (let i = 0; i < 12; i++) orders.push(order({ customer_email: `c${i}@example.com`, total: 100000 + i, created_at: '2026-12-01T09:00:00Z' }));
  orders.push(order({ customer_email: 'c1@example.com', created_at: '2026-12-10T09:00:00Z', total: 50000 }));
  orders.push(order({ customer_email: 'lapsed@example.com', created_at: '2026-09-01T09:00:00Z', total: 1 }));
  orders.push(order({ customer_email: 'x@example.com', status: 'cancelled' }));
  const { customers, vipThreshold } = M.buildCustomers(orders, new Set(['c2@example.com']), NOW);
  assert.equal(customers.length, 13); // the cancelled-only customer is left out
  const by = Object.fromEntries(customers.map((c) => [c.email, c]));
  assert.equal(by['c1@example.com'].orders, 2);
  assert.equal(by['c1@example.com'].spend, 150001);
  assert.equal(by['c1@example.com'].segment, 'vip'); // top 2 of 13 (10% rounded up)
  assert.equal(by['c11@example.com'].segment, 'vip');
  assert.equal(vipThreshold, 100011);
  assert.equal(by['lapsed@example.com'].segment, 'lapsed');
  assert.equal(by['c3@example.com'].segment, 'new');
  assert.equal(by['c2@example.com'].subscriber, true);
  assert.equal(M.buildCustomers([], [], NOW).customers.length, 0);
});

test('promo usage and promo rows from the database', () => {
  const u = M.promoUsage([
    order({ promo_code: 'amc10', discount: 10000, total: 100000 }),
    order({ promo_code: 'AMC10', discount: 5000, total: 50000 }),
    order({ promo_code: 'AMC10', discount: 5000, status: 'cancelled' }),
    order({ promo_code: null })
  ]);
  assert.deepEqual(u, [{ code: 'AMC10', orders: 2, discount: 15000, revenue: 150000 }]);

  const row = { code: 'amc10', discount_type: 'percent', discount_value: 10, min_subtotal: 0, max_uses: null, times_used: 0, is_active: true };
  assert.deepEqual(M.promoFromRow(row, NOW), { minSubtotal: 0, firstOrderOnly: false, percent: 10, label: 'AMC10 · 10% off' });
  assert.equal(M.promoFromRow({ ...row, is_active: false }, NOW), null);
  assert.equal(M.promoFromRow({ ...row, expires_at: '2026-12-16T06:00:00Z' }, NOW), null);
  assert.equal(M.promoFromRow({ ...row, starts_at: '2026-12-17T00:00:00Z' }, NOW), null);
  assert.equal(M.promoFromRow({ ...row, max_uses: 3, times_used: 3 }, NOW), null);
  assert.equal(M.promoFromRow({ ...row, discount_value: 150 }, NOW), null);
  assert.equal(M.promoFromRow({ ...row, discount_type: 'fixed', discount_value: 20000 }, NOW).amount, 20000);
  assert.equal(M.promoFromRow({ ...row, discount_type: 'free_shipping' }, NOW).freeShipping, true);
});

test('quote() uses database promos, fixed amounts and minimum subtotals', () => {
  const line = { type: 'product', id: 'prod-sockeye-salmon', variantId: 'v1', qty: 1 }; // UGX 142,000
  const promos = {
    TENK: { label: 'TENK', amount: 10000 },
    BIG: { label: 'BIG', percent: 20, minSubtotal: 500000 }
  };
  assert.equal(C.quote([line], 'tenk', 'kampala', { promos }).discount, 10000);
  const big = C.quote([line], 'BIG', 'kampala', { promos });
  assert.equal(big.promo, null);
  assert.deepEqual(big.promoError, { code: 'BIG', minSubtotal: 500000 });
  // Database codes replace the built-in ones
  assert.equal(C.quote([line], 'AMC10', 'kampala', { promos }).promo, null);
  assert.equal(C.quote([line], 'toString', 'kampala', { promos }).promo, null);
  assert.equal(C.quote([line], 'AMC10').discount, 14200);
});

test('availability: sold-out variants and products cannot be ordered', () => {
  try {
    C.applyAvailability({ 'prod-sockeye-salmon': { soldOutVariants: ['v1'] }, 'prod-wild-cod': { inStock: false }, 'prod-ahi-tuna': { boxEligible: false } });
    assert.equal(C.priceLine({ type: 'product', id: 'prod-sockeye-salmon', variantId: 'v1', qty: 1 }), null);
    assert.ok(C.priceLine({ type: 'product', id: 'prod-sockeye-salmon', variantId: 'v2', qty: 1 }));
    assert.equal(C.priceLine({ type: 'product', id: 'prod-wild-cod', variantId: 'v2', qty: 1 }), null);
    assert.equal(C.findProduct('prod-wild-cod').boxBuilderEligible, false);
    assert.equal(C.findProduct('prod-ahi-tuna').boxBuilderEligible, false);
    assert.equal(C.priceLine({ type: 'custom', size: 6, portions: { 'prod-ahi-tuna': 6 }, qty: 1 }), null);
  } finally {
    C.applyAvailability({});
  }
  assert.ok(C.priceLine({ type: 'product', id: 'prod-wild-cod', variantId: 'v2', qty: 1 }));
  assert.equal(C.findProduct('prod-ahi-tuna').boxBuilderEligible, C.findProduct('prod-ahi-tuna').boxBuilderDefault);
});

test('subscriptions are derived from subscription lines', () => {
  const sub = C.quote([{ type: 'box', id: 'box-wild-salmon', subscribe: true, qty: 1 }]).lines[0];
  const custom = C.quote([{ type: 'custom', size: 6, subscribe: true, portions: { 'prod-sockeye-salmon': 6 }, qty: 1 }]).lines[0];
  const range = M.resolveRange({ preset: '30d' }, NOW);
  const r = M.deriveSubscriptions([
    order({ customer_email: 'a@example.com', items: [sub], created_at: '2026-12-10T09:00:00Z', estimated_arrival: '2026-12-11' }),
    order({ customer_email: 'b@example.com', items: [custom], created_at: '2026-10-01T09:00:00Z' }), // lapsed
    order({ customer_email: 'c@example.com', items: [sub], status: 'cancelled', created_at: '2026-12-12T09:00:00Z' }),
    order({ customer_email: 'd@example.com', items: [{ name: 'One-off', detail: 'One-time', qty: 1, lineTotal: 5 }] })
  ], C, range, NOW);
  assert.equal(r.rows.length, 3);
  assert.deepEqual(r.counts, { active: 1, paused: 0, cancelled: 1, lapsed: 1 });
  const a = r.rows.find((x) => x.email === 'a@example.com');
  assert.equal(a.nextDelivery, '2026-12-25');
  assert.equal(a.kind, 'curated');
  assert.equal(r.mrr, Math.round((sub.lineTotal * 26) / 12));
  assert.equal(r.upcoming.length, 1);
  assert.equal(r.rows.find((x) => x.email === 'b@example.com').size, 6);
  assert.equal(r.rows.find((x) => x.email === 'b@example.com').kind, 'custom');
  assert.deepEqual(r.mix, { curated: 1, custom: 0, sizes: { [String(C.curatedBoxes[0].portions)]: 1 } });
  assert.equal(M.deriveSubscriptions([], C, range, NOW).churn.rate, null);
});

test('delivery plan groups open orders by day and zone', () => {
  const p = M.deliveryPlan([
    order({ estimated_arrival: '2026-12-16', customer_zip: 'kampala' }),
    order({ estimated_arrival: '2026-12-17', customer_zip: 'upcountry', status: 'packing' }),
    order({ estimated_arrival: '2026-12-17', customer_zip: 'mars' }),
    order({ estimated_arrival: '2026-12-15' }), // overdue
    order({ estimated_arrival: '2026-12-16', status: 'delivered' }),
    order({ estimated_arrival: '2027-02-01' })
  ], C.DELIVERY_ZONES, NOW);
  assert.equal(p.today, '2026-12-16');
  assert.equal(p.days.length, 7);
  assert.equal(p.days[0].zones.find((z) => z.zone === 'kampala').orders.length, 1);
  assert.equal(p.days[1].zones.find((z) => z.zone === 'upcountry').orders.length, 1);
  assert.equal(p.days[1].zones.find((z) => z.zone === 'other').orders.length, 1);
  assert.equal(p.days[0].zones.some((z) => z.zone === 'other'), false);
  assert.equal(p.overdue.length, 1);

  const t = M.onTimeRate([
    order({ status: 'delivered', estimated_arrival: '2026-12-15', delivered_at: '2026-12-15T15:00:00Z' }),
    order({ status: 'delivered', estimated_arrival: '2026-12-15', delivered_at: '2026-12-15T22:00:00Z' }), // 16 Dec in Kampala
    order({ status: 'shipped', estimated_arrival: '2026-12-15' })
  ]);
  assert.deepEqual(t, { delivered: 2, onTime: 1, rate: 0.5 });
  assert.equal(M.onTimeRate([]).rate, null);
});

test('alerts: stuck orders, deliveries due today, low stock', () => {
  const a = M.alerts([
    order({ status: 'pending', created_at: '2026-12-14T09:00:00Z' }),
    order({ status: 'packing', created_at: '2026-12-16T06:00:00Z' }),
    order({ status: 'shipped', estimated_arrival: '2026-12-16' })
  ], [{ on_hand: 2, low_threshold: 5 }, { on_hand: null, low_threshold: 5 }, { on_hand: 9, low_threshold: 5 }], NOW);
  assert.equal(a.stuck.length, 1);
  assert.equal(a.dueToday.length, 1);
  assert.equal(a.lowStock.length, 1);
});

test('marketing: signups per bucket and conversion after signup', () => {
  const range = M.resolveRange({ preset: '7d' }, NOW);
  const m = M.marketing([
    { email: 'a@example.com', subscribed_at: '2026-12-10T09:00:00Z', promo_sent: true },
    { email: 'b@example.com', subscribed_at: '2026-12-12T09:00:00Z', promo_sent: false },
    { email: 'c@example.com', subscribed_at: '2026-01-01T09:00:00Z', promo_sent: false }
  ], [
    order({ customer_email: 'A@example.com', created_at: '2026-12-11T09:00:00Z' }),
    order({ customer_email: 'b@example.com', created_at: '2026-12-01T09:00:00Z' }) // before signing up
  ], range);
  assert.equal(m.total, 3);
  assert.equal(m.inPeriod, 2);
  assert.equal(m.promoSent, 1);
  assert.equal(m.converted, 1);
  assert.equal(m.series.length, 7);
  assert.equal(m.series[0].signups, 1);
  assert.equal(m.rows.find((r) => r.email === 'b@example.com').ordered, true);
  assert.equal(m.rows.find((r) => r.email === 'b@example.com').firstOrderAfterSignup, null);
  assert.equal(M.marketing([], [], range).conversionRate, null);
});

test('admin search text cannot break out of a PostgREST filter', () => {
  const { cleanQuery } = require('../lib/admin-api.js');
  assert.equal(cleanQuery('AMC-123456'), 'AMC-123456');
  assert.equal(cleanQuery('  aisha@example.com '), 'aisha@example.com');
  assert.equal(cleanQuery('a,b)or(status.eq.x'), 'a b or status.eq.x');
  assert.equal(cleanQuery('100%_"\\*'), '100');
  assert.equal(cleanQuery(42), '');
  assert.ok(cleanQuery('x'.repeat(500)).length <= 80);
});

test('churn counts subscriptions running at any point in the range', () => {
  const range = M.resolveRange({ preset: '30d' }, NOW);
  const r = M.churn([
    { start: '2026-10-01T00:00:00Z', end: null }, // running throughout
    { start: '2026-10-01T00:00:00Z', end: '2026-12-01T00:00:00Z' }, // ended in range
    { start: '2026-12-05T00:00:00Z', end: '2026-12-10T00:00:00Z' }, // started and ended in range
    { start: '2026-09-01T00:00:00Z', end: '2026-10-01T00:00:00Z' } // ended before
  ], range);
  assert.deepEqual(r, { ended: 2, base: 3 });
  assert.ok(r.ended <= r.base);
});

test('customers before the phone column: phone read from the address', () => {
  const { customers } = M.buildCustomers([order({ customer_address: 'Plot 4 · Tel +256770000001' })], [], NOW);
  assert.equal(customers[0].phone, '+256770000001');
});

test('stockShortfalls: sums packs across lines, ignores untracked stock', () => {
  const { stockShortfalls } = require('../lib/store.js');
  const lines = [
    { type: 'product', id: 'p1', variantId: 'v1', name: 'Cod', qty: 2 },
    { type: 'product', id: 'p1', variantId: 'v1', name: 'Cod', qty: 2 }, // same pack, other preparation
    { type: 'product', id: 'p2', variantId: 'v1', name: 'Tuna', qty: 9 },
    { type: 'product', id: 'p3', variantId: 'v2', name: 'Crab', qty: 1 },
    { type: 'box', id: 'b1', qty: 3 }
  ];
  const rows = [
    { product_id: 'p1', variant_id: 'v1', on_hand: 3 },
    { product_id: 'p2', variant_id: 'v1', on_hand: null },
    { product_id: 'p3', variant_id: 'v2', on_hand: 1 }
  ];
  assert.deepEqual(stockShortfalls(lines, rows).map((s) => [s.id, s.wanted, s.left]), [['p1', 4, 3]]);
  assert.deepEqual(stockShortfalls(lines, []), []);
  assert.deepEqual(stockShortfalls([], rows), []);
});

test('stock reservation errors: parse, missing function, message', () => {
  const S = require('../lib/store.js');
  const err = { code: 'P0001', message: 'AMC_STOCK_SHORT', details: '[{"id":"p1","variantId":"v1","wanted":5,"left":2}]' };
  const lines = [{ type: 'product', id: 'p1', variantId: 'v1', name: 'Cod', detail: '4 fillets · 700 g · Skinless', qty: 5 }];
  const short = S.enrichShortfalls(S.parseStockShort(err), lines);
  assert.deepEqual(short, [{ id: 'p1', variantId: 'v1', wanted: 5, left: 2, name: 'Cod', detail: '4 fillets · 700 g · Skinless' }]);
  assert.equal(S.shortfallMessage(short), 'Only 2 of Cod (4 fillets) left. Please lower the quantity and try again.');
  assert.equal(S.shortfallMessage([{ ...short[0], left: 0 }]), 'Cod (4 fillets) has just sold out. Please remove it and try again.');
  assert.equal(S.parseStockShort({ message: 'other error' }), null);
  assert.deepEqual(S.parseStockShort({ message: 'AMC_STOCK_SHORT', details: 'not json' }), []);
  assert.ok(S.isMissingFunction({ code: 'PGRST202', message: 'Could not find the function public.amc_reserve_stock' }));
  assert.ok(!S.isMissingFunction({ code: 'P0001', message: 'AMC_STOCK_SHORT' }));
});
