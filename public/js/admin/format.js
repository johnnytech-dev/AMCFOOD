/**
 * Formatting shared by every admin dashboard. Pure functions, no DOM, so
 * they run in Node too (test/admin-format.test.js).
 *
 * Money:  UGX 1,250,000 (whole shillings)
 * Time:   Africa/Kampala (UTC+3, no daylight saving)
 * Phones: +256 7XX XXX XXX
 */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Escape text for HTML. Use for EVERY value that came from a customer or the database. */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
const group = (n) => Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** UGX 1,250,000 (negative: −UGX 5,000). */
export function money(n) {
  const v = Math.round(num(n));
  return `${v < 0 ? '−' : ''}UGX ${group(v)}`;
}

/** Short money for chart axes: UGX 1.25M, UGX 450K, UGX 900. */
export function moneyShort(n) {
  const v = num(n);
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  const trim = (x) => x.toFixed(x < 10 ? 2 : x < 100 ? 1 : 0).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  if (a >= 1e9) return `${sign}UGX ${trim(a / 1e9)}B`;
  if (a >= 1e6) return `${sign}UGX ${trim(a / 1e6)}M`;
  if (a >= 1e3) return `${sign}UGX ${trim(a / 1e3)}K`;
  return `${sign}UGX ${group(a)}`;
}

/** 1,234 */
export const count = (n) => `${num(n) < 0 ? '−' : ''}${group(num(n))}`;

/** 0.1234 → "12.3%"; null → "—". */
export function pct(x, digits = 1) {
  if (x === null || x === undefined || !Number.isFinite(Number(x))) return '—';
  const v = Number(x) * 100;
  const s = v.toFixed(Math.abs(v) >= 100 ? 0 : digits).replace(/\.0+$/, '');
  return `${s}%`;
}

/** +256772123456 → "+256 772 123 456". Anything else is returned as typed. */
export function phone(p) {
  const digits = String(p || '').replace(/[^\d+]/g, '');
  const m = digits.match(/^(?:\+?256|0)(7\d{2})(\d{3})(\d{3})$/);
  return m ? `+256 ${m[1]} ${m[2]} ${m[3]}` : String(p || '');
}

/** tel: link target for a Ugandan number, or '' */
export function telHref(p) {
  const digits = String(p || '').replace(/[^\d+]/g, '');
  const m = digits.match(/^(?:\+?256|0)(7\d{8})$/);
  return m ? `tel:+256${m[1]}` : '';
}

// ── Dates in Kampala ───────────────────────────────────────────────────────
const OFFSET = 3 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Kampala calendar date 'YYYY-MM-DD' of an instant (default: now). */
export function kampalaDate(input = new Date()) {
  const t = input instanceof Date ? input.getTime() : Date.parse(input);
  return Number.isFinite(t) ? new Date(t + OFFSET).toISOString().slice(0, 10) : null;
}

export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

const parts = (date) => {
  const d = new Date(`${date}T00:00:00Z`);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay() };
};

/** '2026-12-16' → "Wed 16 Dec" (adds the year when it isn't this year). */
export function day(date, { weekday = true, today = kampalaDate() } = {}) {
  if (!date || !/^\d{4}-\d{2}-\d{2}/.test(date)) return '';
  const p = parts(date.slice(0, 10));
  const year = String(p.y) !== String(today).slice(0, 4) ? ` ${p.y}` : '';
  return `${weekday ? `${DAYS[p.dow]} ` : ''}${p.d} ${MONTHS[p.m]}${year}`;
}

/** Instant → "16 Dec 2026, 10:42" in Kampala time. */
export function dateTime(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const k = new Date(t + OFFSET);
  const hh = String(k.getUTCHours()).padStart(2, '0');
  const mm = String(k.getUTCMinutes()).padStart(2, '0');
  return `${k.getUTCDate()} ${MONTHS[k.getUTCMonth()]} ${k.getUTCFullYear()}, ${hh}:${mm}`;
}

/** Instant → "just now", "5 min ago", "3 h ago", "2 days ago", else the date. */
export function ago(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const s = Math.round((now - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 7 * 86400) {
    const d = Math.round(s / 86400);
    return `${d} ${d === 1 ? 'day' : 'days'} ago`;
  }
  return day(kampalaDate(new Date(t)), { weekday: false });
}

/** Label for a chart bucket. */
export function bucketLabel(key, bucket) {
  if (bucket === 'month') {
    const p = parts(key);
    return `${MONTHS[p.m]} ${p.y}`;
  }
  if (bucket === 'week') return `Week of ${day(key, { weekday: false })}`;
  return day(key);
}

/** Short axis label for a chart bucket. */
export function bucketTick(key, bucket) {
  const p = parts(key);
  if (bucket === 'month') return `${MONTHS[p.m]}${p.m === 0 ? ` ${String(p.y).slice(2)}` : ''}`;
  return `${p.d} ${MONTHS[p.m]}`;
}

// ── Date ranges (the top-bar picker) ───────────────────────────────────────
export const PRESETS = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: '90d', label: 'Last 90 days' },
  { id: 'month', label: 'This month' },
  { id: 'custom', label: 'Custom' }
];

/** The from/to dates a range selection covers (same rules as the server). */
export function resolveRange(sel, today = kampalaDate()) {
  const s = sel || {};
  if (s.preset === 'custom' && /^\d{4}-\d{2}-\d{2}$/.test(s.from || '') && /^\d{4}-\d{2}-\d{2}$/.test(s.to || '') && s.from <= s.to) {
    return { from: s.from, to: s.to };
  }
  const from = { today, '7d': addDays(today, -6), '90d': addDays(today, -89), month: `${today.slice(0, 8)}01` }[s.preset] || addDays(today, -29);
  return { from, to: today };
}

/** "Last 30 days", or "1 Dec – 16 Dec 2026" for custom. */
export function rangeLabel(sel, today = kampalaDate()) {
  const p = PRESETS.find((x) => x.id === (sel && sel.preset));
  if (p && p.id !== 'custom') return p.label;
  const r = resolveRange(sel, today);
  return r.from === r.to ? day(r.from, { today }) : `${day(r.from, { weekday: false, today })} – ${day(r.to, { weekday: false, today })}`;
}

/** Query string for a range selection: preset=30d or from=…&to=… */
export function rangeQuery(sel) {
  if (sel && sel.preset === 'custom') {
    const r = resolveRange(sel);
    return `from=${r.from}&to=${r.to}`;
  }
  return `preset=${encodeURIComponent((sel && sel.preset) || '30d')}`;
}

// ── Statuses ───────────────────────────────────────────────────────────────
export const STATUS_LABELS = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  packing: 'Packing',
  shipped: 'Out for delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refunded: 'Refunded'
};
export const statusLabel = (s) => STATUS_LABELS[s] || String(s || 'Unknown');

/** orders.payment_status in words. "simulated" is the database default from before payments. */
export const PAYMENT_LABELS = {
  paid: 'Paid online',
  pending: 'Awaiting payment',
  failed: 'Payment failed',
  cash_on_delivery: 'Pay on delivery',
  unpaid: 'Unpaid',
  refunded: 'Refunded',
  simulated: 'No payment taken'
};
export const paymentLabel = (s) => (s ? PAYMENT_LABELS[s] || String(s) : 'No payment taken');

/** Verb for the button that moves an order to a status. */
export const STATUS_ACTIONS = {
  confirmed: 'Confirm order',
  packing: 'Start packing',
  shipped: 'Mark out for delivery',
  delivered: 'Mark delivered',
  cancelled: 'Cancel order',
  refunded: 'Refund order'
};

// ── CSV ────────────────────────────────────────────────────────────────────
/**
 * One CSV cell. Text starting with = + - @ (or a tab or carriage return) is
 * prefixed with ' so spreadsheets don't run it as a formula. Numbers stay numbers.
 */
export function csvCell(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows (first row = header) → CSV text with CRLF line ends and a BOM for Excel. */
export const toCsv = (rows) => `﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}`;
