'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../lib/payments.js');

const order = { order_id: 'AMC-123456', total: 445000, customer_email: 'a@b.co', customer_name: 'Ann', customer_phone: '+256770000001' };
const tx = (over = {}) => ({ id: 987, tx_ref: 'AMC-123456.ab12cd34', status: 'successful', currency: 'UGX', amount: 445000, ...over });

test('tx_ref carries the order number and is unique per attempt', () => {
  assert.equal(P.newTxRef('AMC-123456', 'ff00'), 'AMC-123456.ff00');
  assert.notEqual(P.newTxRef('AMC-123456'), P.newTxRef('AMC-123456'));
  assert.equal(P.orderIdFromTxRef('AMC-123456.ab12'), 'AMC-123456');
  assert.equal(P.orderIdFromTxRef('amc-123456.ab12'), 'AMC-123456');
  assert.equal(P.orderIdFromTxRef('hello.ab12'), null);
  assert.equal(P.orderIdFromTxRef(undefined), null);
});

test('checkPayment accepts only a matching, successful UGX payment', () => {
  assert.deepEqual(P.checkPayment(tx(), order), { paid: true });
  assert.deepEqual(P.checkPayment(tx({ amount: 450000 }), order), { paid: true }); // paid a little more
  assert.equal(P.checkPayment(tx({ amount: 444999 }), order).reason, 'amount');
  assert.equal(P.checkPayment(tx({ amount: 'abc' }), order).reason, 'amount');
  assert.equal(P.checkPayment(tx({ currency: 'USD' }), order).reason, 'currency');
  assert.equal(P.checkPayment(tx({ status: 'failed' }), order).reason, 'status failed');
  assert.equal(P.checkPayment(tx({ tx_ref: 'AMC-999999.ab' }), order).reason, 'reference');
  assert.equal(P.checkPayment(null, order).reason, 'missing');
});

test('webhook hash: exact match only, constant time', () => {
  assert.ok(P.validWebhookHash('s3cret-hash', 's3cret-hash'));
  assert.ok(!P.validWebhookHash('s3cret-hasH', 's3cret-hash'));
  assert.ok(!P.validWebhookHash('short', 's3cret-hash'));
  assert.ok(!P.validWebhookHash(undefined, 's3cret-hash'));
  assert.ok(!P.validWebhookHash('anything', ''));
});

test('payment request: whole shillings, card and Uganda mobile money', () => {
  const body = P.paymentRequest({ order, txRef: 'AMC-123456.x', redirectUrl: 'https://shop/api/payments/return' });
  assert.equal(body.amount, 445000);
  assert.equal(body.currency, 'UGX');
  assert.equal(body.payment_options, 'card, mobilemoneyuganda');
  assert.deepEqual(body.customer, { email: 'a@b.co', name: 'Ann', phonenumber: '+256770000001' });
  assert.equal(body.tx_ref, 'AMC-123456.x');
});

test('createPayments: off without a key; link and verify go to Flutterwave v3', async () => {
  assert.equal(P.createPayments({}).enabled, false);
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    const data = url.endsWith('/payments') ? { link: 'https://checkout.flutterwave.com/v3/hosted/pay/x' } : tx();
    return { ok: true, status: 200, json: async () => ({ status: 'success', data }) };
  };
  const p = P.createPayments({ secretKey: 'FLWSECK_TEST-x', secretHash: 'h', fetchImpl });
  assert.ok(p.enabled && p.webhookEnabled);
  const { link, txRef } = await p.createLink({ order, redirectUrl: 'https://shop/r' });
  assert.equal(link, 'https://checkout.flutterwave.com/v3/hosted/pay/x');
  assert.match(txRef, /^AMC-123456\.[0-9a-f]{8}$/);
  assert.equal(calls[0].url, 'https://api.flutterwave.com/v3/payments');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer FLWSECK_TEST-x');
  assert.equal((await p.verify(987)).status, 'successful');
  assert.equal(calls[1].url, 'https://api.flutterwave.com/v3/transactions/987/verify');
  await assert.rejects(() => p.verify('../x'), /Bad transaction id/);

  const failing = P.createPayments({ secretKey: 'k', fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ status: 'error', message: 'Invalid authorization key' }) }) });
  await assert.rejects(() => failing.createLink({ order, redirectUrl: 'x' }), /Invalid authorization key/);
});
