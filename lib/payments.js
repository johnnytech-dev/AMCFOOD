'use strict';
/**
 * Online payments with Flutterwave hosted checkout (v3 API): cards and
 * MTN / Airtel Mobile Money in UGX.
 *
 *   1. Checkout saves the order as pending and asks Flutterwave for a
 *      payment link (POST /v3/payments). The shopper pays on Flutterwave.
 *   2. Flutterwave sends the shopper back to /api/payments/return and also
 *      calls /api/payments/webhook. Neither is trusted on its own: both look
 *      the transaction up again (GET /v3/transactions/{id}/verify) and only
 *      mark the order paid when status, currency, amount and reference match.
 *
 * Switched off unless FLW_SECRET_KEY is set. Docs:
 *   https://developer.flutterwave.com/docs/collections-inflow/flutterwave-standard
 *   https://developer.flutterwave.com/docs/transaction-verification
 *   https://developer.flutterwave.com/docs/webhooks
 */
const crypto = require('crypto');

const DEFAULT_API = 'https://api.flutterwave.com/v3';
const ORDER_ID_RE = /^AMC-[A-Z0-9-]{1,24}$/;

/**
 * A fresh reference for each payment attempt: "<orderId>.<random>".
 * Flutterwave needs tx_ref unique per transaction, and a shopper may retry.
 */
function newTxRef(orderId, random = crypto.randomBytes(4).toString('hex')) {
  return `${orderId}.${random}`;
}

/** The order number inside a tx_ref, or null. */
function orderIdFromTxRef(txRef) {
  const id = String(txRef || '').split('.')[0].toUpperCase();
  return ORDER_ID_RE.test(id) ? id : null;
}

/**
 * Does a verified Flutterwave transaction pay for this order?
 * tx: data from GET /v3/transactions/{id}/verify. order: the orders row.
 * Returns { paid: true } or { paid: false, reason }.
 */
function checkPayment(tx, order) {
  if (!tx || !order) return { paid: false, reason: 'missing' };
  if (orderIdFromTxRef(tx.tx_ref) !== String(order.order_id).toUpperCase()) return { paid: false, reason: 'reference' };
  if (tx.status !== 'successful') return { paid: false, reason: `status ${tx.status || 'unknown'}` };
  if (String(tx.currency).toUpperCase() !== 'UGX') return { paid: false, reason: 'currency' };
  // Docs: accept when the amount paid is at least the amount expected.
  if (!(Number(tx.amount) >= Number(order.total))) return { paid: false, reason: 'amount' };
  return { paid: true };
}

/** Constant-time check of the webhook's verif-hash header against our secret hash. */
function validWebhookHash(header, secretHash) {
  if (!secretHash || typeof header !== 'string') return false;
  const a = Buffer.from(header);
  const b = Buffer.from(secretHash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Body for POST /v3/payments. */
function paymentRequest({ order, txRef, redirectUrl, title = 'AMC Foods' }) {
  return {
    tx_ref: txRef,
    amount: Math.round(Number(order.total)),
    currency: 'UGX',
    redirect_url: redirectUrl,
    payment_options: 'card, mobilemoneyuganda',
    customer: {
      email: order.customer_email,
      name: order.customer_name,
      phonenumber: order.customer_phone || undefined
    },
    customizations: { title, description: `Order ${order.order_id}` },
    meta: { order_id: order.order_id }
  };
}

function createPayments({ secretKey, secretHash, fetchImpl = globalThis.fetch, apiBase = DEFAULT_API } = {}) {
  const enabled = !!secretKey;
  const API = String(apiBase || DEFAULT_API).replace(/\/+$/, '');

  async function call(method, path, body) {
    const res = await fetchImpl(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000)
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.status !== 'success') {
      throw new Error((data && data.message) || `Flutterwave answered ${res.status}`);
    }
    return data.data;
  }

  /** Hosted payment link for an order row. */
  async function createLink({ order, redirectUrl }) {
    const txRef = newTxRef(order.order_id);
    const data = await call('POST', '/payments', paymentRequest({ order, txRef, redirectUrl }));
    if (!data || !data.link) throw new Error('Flutterwave returned no payment link');
    return { link: data.link, txRef };
  }

  /** Look a transaction up by its Flutterwave id. */
  async function verify(transactionId) {
    if (!/^\d{1,20}$/.test(String(transactionId))) throw new Error('Bad transaction id');
    return call('GET', `/transactions/${transactionId}/verify`);
  }

  return {
    enabled,
    webhookEnabled: enabled && !!secretHash,
    createLink,
    verify,
    validWebhook: (header) => validWebhookHash(header, secretHash)
  };
}

module.exports = { createPayments, newTxRef, orderIdFromTxRef, checkPayment, validWebhookHash, paymentRequest };
