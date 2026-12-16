'use strict';
/**
 * Order confirmation emails, sent with Resend (https://resend.com).
 * Off until RESEND_API_KEY and EMAIL_FROM are set.
 *
 * Sent once per order: when a pay-on-delivery order is placed, or when an
 * online payment is confirmed. Resend's Idempotency-Key stops a repeat send
 * for the same order (the shopper's return and the webhook can both arrive).
 */
const API = 'https://api.resend.com/emails';
const TIMEOUT_MS = 8000;
const TZ = 'Africa/Kampala';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => `UGX ${Math.round(Number(n) || 0).toLocaleString('en-US')}`;

/** "Thursday, 17 Dec" in Kampala time, from "2026-12-17" or an ISO time. */
function arrivalText(date) {
  if (!date) return '';
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T12:00:00+03:00` : date);
  if (Number.isNaN(d.getTime())) return '';
  const part = (opts) => d.toLocaleDateString('en-GB', { timeZone: TZ, ...opts });
  return `${part({ weekday: 'long' })}, ${part({ day: 'numeric' })} ${part({ month: 'short' })}`;
}

const PAYMENT_TEXT = {
  paid: 'Paid online. Thank you.',
  cash_on_delivery: 'Pay on delivery, by cash or Mobile Money.'
};

/**
 * Subject, HTML and plain text for an order row (as saved in the orders table).
 * Every value from the customer is escaped.
 */
function orderEmail(order, { shopUrl = '', contactEmail = '', contactPhone = '' } = {}) {
  const lines = Array.isArray(order.items) ? order.items : [];
  const first = String(order.customer_name || '').trim().split(/\s+/)[0] || 'there';
  const arrival = arrivalText(order.estimated_arrival);
  const payment = PAYMENT_TEXT[order.payment_status] || '';
  const subject = `Your AMC Foods order ${order.order_id} is confirmed`;

  const rows = [
    ...lines.map((l) => [`${l.qty} × ${l.name}`, money(l.lineTotal ?? (l.unitPrice * l.qty))]),
    ['Subtotal', money(order.subtotal)],
    ...(Number(order.discount) ? [[`Discount${order.promo_code ? ` (${order.promo_code})` : ''}`, `− ${money(order.discount)}`]] : []),
    ['Delivery', Number(order.shipping) ? money(order.shipping) : 'Free']
  ];

  const text = [
    `Hi ${first},`,
    '',
    `Thank you for your order. We've confirmed it and will call you to arrange delivery.`,
    '',
    `Order number: ${order.order_id}`,
    arrival ? `Estimated arrival: ${arrival}` : '',
    `Delivering to: ${order.customer_address || ''}`,
    payment ? `Payment: ${payment}` : '',
    '',
    ...rows.map(([a, b]) => `${a}: ${b}`),
    `Total: ${money(order.total)}`,
    '',
    `Questions? Reply to this email${contactPhone ? ` or call ${contactPhone}` : ''}.`,
    shopUrl ? `AMC Foods · ${shopUrl}` : 'AMC Foods'
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');

  const cell = 'padding:6px 0;border-bottom:1px solid #ece7df';
  const html = `<!doctype html><html><body style="margin:0;background:#f6f2ec;font-family:Arial,Helvetica,sans-serif;color:#10232f">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f2ec;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:12px;padding:28px">
<tr><td>
<p style="margin:0 0 4px;font-size:14px;color:#5b6b73">AMC Foods</p>
<h1 style="margin:0 0 16px;font-size:22px">Your order is confirmed</h1>
<p style="margin:0 0 16px;font-size:15px;line-height:1.5">Hi ${esc(first)}, thank you for your order. We'll call you to arrange delivery.</p>
<p style="margin:0 0 4px;font-size:14px"><strong>Order number:</strong> ${esc(order.order_id)}</p>
${arrival ? `<p style="margin:0 0 4px;font-size:14px"><strong>Estimated arrival:</strong> ${esc(arrival)}</p>` : ''}
<p style="margin:0 0 4px;font-size:14px"><strong>Delivering to:</strong> ${esc(order.customer_address)}</p>
${payment ? `<p style="margin:0 0 16px;font-size:14px"><strong>Payment:</strong> ${esc(payment)}</p>` : '<p style="margin:0 0 16px"></p>'}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px">
${rows.map(([a, b]) => `<tr><td style="${cell}">${esc(a)}</td><td align="right" style="${cell};white-space:nowrap">${esc(b)}</td></tr>`).join('\n')}
<tr><td style="padding:10px 0;font-weight:bold;font-size:16px">Total</td><td align="right" style="padding:10px 0;font-weight:bold;font-size:16px;white-space:nowrap">${esc(money(order.total))}</td></tr>
</table>
<p style="margin:16px 0 0;font-size:13px;color:#5b6b73;line-height:1.5">Questions? Reply to this email${contactPhone ? ` or call ${esc(contactPhone)}` : ''}.${shopUrl ? `<br><a href="${esc(shopUrl)}" style="color:#10232f">${esc(shopUrl.replace(/^https?:\/\//, ''))}</a>` : ''}</p>
</td></tr></table></td></tr></table></body></html>`;

  return { subject, html, text };
}

function createMailer({ apiKey, from, replyTo, fetchImpl = globalThis.fetch, shopUrl, contactPhone } = {}) {
  const enabled = !!(apiKey && from);

  /** Send the confirmation for an order row. Resolves true when sent; never throws. */
  async function sendOrderConfirmation(order) {
    if (!enabled || !order || !order.customer_email) return false;
    const { subject, html, text } = orderEmail(order, { shopUrl, contactPhone });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetchImpl(API, {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `order-confirmation/${order.order_id}`
        },
        body: JSON.stringify({ from, to: [order.customer_email], subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}) })
      });
      if (!res.ok) {
        console.warn(`Confirmation email for ${order.order_id} failed: HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
        return false;
      }
      return true;
    } catch (err) {
      console.warn(`Confirmation email for ${order.order_id} failed:`, err.message);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  return { enabled, sendOrderConfirmation };
}

module.exports = { createMailer, orderEmail, arrivalText };
