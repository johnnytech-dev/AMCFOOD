'use strict';
// Run with: npm test   (Node 22+)
// All amounts are Ugandan shillings (UGX, whole numbers).
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../public/js/catalog.js');

const salmon4 = { type: 'product', id: 'prod-sockeye-salmon', variantId: 'v1', qty: 1 };

test('prices in whole shillings and adds delivery under UGX 400,000', () => {
  const q = C.quote([{ ...salmon4, qty: 2 }]);
  assert.equal(q.currency, 'UGX');
  assert.equal(q.subtotal, 284000);
  assert.equal(q.shipping, 10000); // no zone yet: lowest fee
  assert.equal(q.total, 294000);
  for (const n of [q.subtotal, q.discount, q.shipping, q.total]) assert.ok(Number.isInteger(n));
});

test('delivery fee depends on the zone', () => {
  assert.equal(C.quote([salmon4], '', 'kampala').shipping, 10000);
  assert.equal(C.quote([salmon4], '', 'greater-kampala').shipping, 15000);
  assert.equal(C.quote([salmon4], '', 'upcountry').shipping, 35000);
  assert.equal(C.quote([salmon4], '', 'mars').shipping, 10000);
});

test('free delivery from UGX 400,000', () => {
  const q = C.quote([{ type: 'box', id: 'box-wild-salmon', subscribe: false, qty: 1 }], '', 'upcountry');
  assert.equal(q.subtotal, 473000);
  assert.equal(q.shipping, 0);
});

test('promo codes', () => {
  assert.equal(C.quote([salmon4], 'amc10').discount, 14200);
  assert.equal(C.quote([salmon4], 'AMC15').discount, 21300);
  const free = C.quote([salmon4], 'FREESHIP', 'upcountry');
  assert.equal(free.shipping, 0);
  assert.equal(free.discount, 0);
  assert.equal(C.quote([salmon4], 'NOPE').promo, null);
});

test('ignores client prices and rejects unknown lines', () => {
  const q = C.quote([
    { type: 'product', id: 'prod-sockeye-salmon', variantId: 'v9', qty: 1 },
    { type: 'product', id: 'nope', variantId: 'v1', qty: 1 },
    { type: 'addon', id: 'addon-herb-butter', qty: -3 },
    { type: 'addon', id: 'addon-herb-butter', qty: 1, price: 1 }
  ]);
  assert.equal(q.rejected.length, 3);
  assert.equal(q.subtotal, 30000);
});

test('custom boxes', () => {
  const portions = { 'prod-sockeye-salmon': 4, 'prod-pacific-halibut': 2 };
  // 214,000 à la carte, less 5% = 203,300, so the 300,000 minimum applies
  assert.equal(C.priceLine({ type: 'custom', size: 6, subscribe: false, portions, qty: 1 }).unitPrice, 300000);
  assert.equal(C.priceLine({ type: 'custom', size: 6, subscribe: true, portions, qty: 1 }).unitPrice, 270000);
  // 6 × 64,500 = 387,000, less 5% = 367,650, less 10% = 330,885
  assert.equal(C.customBoxPrice({ 'prod-chilean-seabass': 6 }, false), 367650);
  assert.equal(C.customBoxPrice({ 'prod-chilean-seabass': 6 }, true), 330885);
  assert.equal(C.priceLine({ type: 'custom', size: 12, subscribe: true, portions, qty: 1 }), null);
  assert.equal(C.priceLine({ type: 'custom', size: 6, portions: { 'prod-king-crab-legs': 6 }, qty: 1 }), null);
});

test('delivery estimates: dispatch Mon–Sat, no Sunday deliveries', () => {
  const monday = new Date(2026, 11, 14, 10);
  const friday = new Date(2026, 11, 18, 10);
  const saturday = new Date(2026, 11, 19, 10);
  assert.equal(C.estimateDelivery('kampala', monday).date, '2026-12-15');
  assert.equal(C.estimateDelivery('upcountry', monday).date, '2026-12-16');
  assert.equal(C.estimateDelivery('kampala', saturday).date, '2026-12-21');
  assert.equal(C.estimateDelivery('upcountry', friday).date, '2026-12-21');
  assert.equal(C.estimateDelivery('10001'), null);
  assert.equal(C.estimateDelivery(''), null);
});

test('Ugandan mobile numbers', () => {
  assert.equal(C.normalizePhone('0709 477 864'), '+256709477864');
  assert.equal(C.normalizePhone('+256 772 123456'), '+256772123456');
  assert.equal(C.normalizePhone('256-701-234567'), '+256701234567');
  assert.equal(C.normalizePhone('0412 345678'), null); // landline
  assert.equal(C.normalizePhone('12345'), null);
});

test('catalog data is consistent', () => {
  const ids = new Set(C.products.map((p) => p.id));
  assert.equal(ids.size, C.products.length);
  for (const r of C.recipes) assert.ok(ids.has(r.productId), r.id);
  for (const b of C.curatedBoxes) assert.ok(Math.abs(b.subscribePrice - b.price * 0.9) <= 1000, b.id);
  const prices = [...C.products.flatMap((p) => [p.pricePerPortion, ...p.variants.map((v) => v.price)]), ...C.curatedBoxes.map((b) => b.price), ...C.addons.map((a) => a.price)];
  for (const n of prices) assert.ok(Number.isInteger(n) && n >= 1000, `price ${n}`);
});

test('formatPhone shows Ugandan mobiles as +256 7XX XXX XXX', () => {
  const C = require('../public/js/catalog.js');
  assert.equal(C.formatPhone('+256770000111'), '+256 770 000 111');
  assert.equal(C.formatPhone('0770 000 111'), '+256 770 000 111');
  assert.equal(C.formatPhone('12345'), '12345');
  assert.equal(C.formatPhone(null), '');
});
