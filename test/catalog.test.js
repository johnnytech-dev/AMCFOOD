'use strict';
// Run with: npm test   (Node 18+)
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../public/js/catalog.js');

const salmon4 = { type: 'product', id: 'prod-sockeye-salmon', variantId: 'v1', qty: 1 };

test('prices product lines and adds shipping under $100', () => {
  const q = C.quote([{ ...salmon4, qty: 2 }]);
  assert.equal(q.subtotal, 65.98);
  assert.equal(q.shipping, 18.5);
  assert.equal(q.total, 84.48);
});

test('free shipping from $100', () => {
  const q = C.quote([{ type: 'box', id: 'box-wild-salmon', subscribe: false, qty: 1 }]);
  assert.equal(q.subtotal, 109.99);
  assert.equal(q.shipping, 0);
});

test('promo codes', () => {
  assert.equal(C.quote([salmon4], 'amc10').discount, 3.3);
  assert.equal(C.quote([salmon4], 'AMC15').discount, 4.95);
  const free = C.quote([salmon4], 'FREESHIP');
  assert.equal(free.shipping, 0);
  assert.equal(free.discount, 0);
  assert.equal(C.quote([salmon4], 'NOPE').promo, null);
});

test('ignores client prices and rejects unknown lines', () => {
  const q = C.quote([
    { type: 'product', id: 'prod-sockeye-salmon', variantId: 'v9', qty: 1 },
    { type: 'product', id: 'nope', variantId: 'v1', qty: 1 },
    { type: 'addon', id: 'addon-herb-butter', qty: -3 },
    { type: 'addon', id: 'addon-herb-butter', qty: 1, price: 0.01 }
  ]);
  assert.equal(q.rejected.length, 3);
  assert.equal(q.subtotal, 6.99);
});

test('custom boxes', () => {
  const portions = { 'prod-sockeye-salmon': 4, 'prod-pacific-halibut': 2 };
  assert.equal(C.priceLine({ type: 'custom', size: 6, subscribe: false, portions, qty: 1 }).unitPrice, 69.99);
  assert.equal(C.priceLine({ type: 'custom', size: 6, subscribe: true, portions, qty: 1 }).unitPrice, 62.99);
  assert.equal(C.priceLine({ type: 'custom', size: 12, subscribe: true, portions, qty: 1 }), null);
  assert.equal(C.priceLine({ type: 'custom', size: 6, portions: { 'prod-king-crab-legs': 6 }, qty: 1 }), null);
});

test('delivery estimates ship Mon–Thu only', () => {
  const monday = new Date(2026, 11, 14, 10);
  const thursday = new Date(2026, 11, 17, 10);
  assert.equal(C.estimateDelivery('10001', monday).date, '2026-12-16');
  assert.equal(C.estimateDelivery('90210', monday).date, '2026-12-17');
  assert.equal(C.estimateDelivery('10001', thursday).date, '2026-12-22');
  assert.equal(C.estimateDelivery('123'), null);
});

test('catalog data is consistent', () => {
  const ids = new Set(C.products.map((p) => p.id));
  assert.equal(ids.size, C.products.length);
  for (const r of C.recipes) assert.ok(ids.has(r.productId), r.id);
  for (const b of C.curatedBoxes) assert.ok(Math.abs(b.subscribePrice - b.price * 0.9) < 0.02, b.id);
});
