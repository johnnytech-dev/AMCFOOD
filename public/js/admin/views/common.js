/** Helpers shared by several dashboards. */
import { esc, money, phone, telHref, day, bucketLabel, bucketTick } from '../format.js';

export const orderHref = (id) => `#/orders/${encodeURIComponent(id)}`;
export const orderLink = (id) => `<a class="nowrap" href="${orderHref(id)}">${esc(id)}</a>`;
export const customerHref = (key) => `#/customers/${encodeURIComponent(key)}`;

export function zoneName(meta, id) {
  const z = meta && meta.zones ? meta.zones.find((x) => x.id === id) : null;
  return z ? z.short : (id || '—');
}

/** Phone stored in its own column, or (before the migration) inside the address. */
export function orderPhone(o) {
  if (o.customer_phone) return o.customer_phone;
  const m = String(o.customer_address || '').match(/·\s*Tel\s*(\+?\d[\d\s]+)$/);
  return m ? m[1].trim() : '';
}
export const orderAddress = (o) => String(o.customer_address || '').replace(/\s*·\s*Tel\s*\+?\d[\d\s]+$/, '');

export function phoneLink(p) {
  if (!p) return '';
  const href = telHref(p);
  return href ? `<a href="${href}">${esc(phone(p))}</a>` : esc(p);
}

export function customerCell(o) {
  const p = orderPhone(o);
  return `${esc(o.customer_name || '—')}<span class="cell-sub nowrap">${p ? esc(phone(p)) : esc(o.customer_email || '')}</span>`;
}

export const itemsSummary = (items) => (Array.isArray(items) ? items : []).map((l) => `${l.qty} × ${l.name}`).join(', ');

/** Series rows from the API → chart points. */
export function seriesPoints(series, bucket, key, format) {
  return (series || []).map((r) => ({
    label: bucketLabel(r.bucket, bucket),
    tick: bucketTick(r.bucket, bucket),
    value: Number(r[key]) || 0,
    extra: format ? format(r) : undefined
  }));
}

/** One-sentence summary of a time series for screen readers. */
export function seriesSummary(points, fmt, what) {
  if (!points.length) return `No ${what} yet.`;
  const total = points.reduce((s, p) => s + p.value, 0);
  if (!total) return `No ${what} in this period.`;
  const best = points.reduce((a, b) => (b.value > a.value ? b : a));
  return `${points.length} ${points.length === 1 ? 'period' : 'periods'}, ${fmt(total)} in total. Highest: ${fmt(best.value)} on ${best.label}.`;
}

export const dash = (v) => (v === null || v === undefined || v === '' ? '—' : v);
export const fmtDay = (d) => (d ? day(String(d).slice(0, 10)) : '—');
export { money };
