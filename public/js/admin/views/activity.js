/** Activity log: every change made in the admin, newest first. */
import { esc, dateTime, ago, statusLabel, money } from '../format.js';
import { pagination, emptyState } from '../ui.js';
import { orderHref } from './common.js';

const TYPES = [['', 'All changes'], ['order', 'Orders'], ['product', 'Products & stock'], ['payment', 'Payments'], ['promo', 'Promotions'], ['review', 'Reviews'], ['staff', 'Staff accounts']];

const LABELS = {
  'order.status': 'Order status',
  'order.tracking': 'Tracking',
  'order.note': 'Order note',
  'product.stock': 'Stock',
  'product.settings': 'Product switches',
  'promo.create': 'New promo code',
  'promo.update': 'Promo code edited',
  'promo.deactivate': 'Promo code turned off',
  'review.approve': 'Review approved',
  'review.hide': 'Review hidden',
  'review.restore': 'Review back in queue',
  'payment.paid': 'Payment received',
  'payment.mismatch': 'Payment needs checking',
  'staff.create': 'Staff account added',
  'staff.update': 'Staff account changed',
  'staff.password': 'Password changed'
};
const ROLES = { owner: 'Owner', staff: 'Staff' };

const show = (v) => {
  if (v === null || v === undefined || v === '') return 'empty';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  return String(v);
};

/** Plain-language summary of a change. All values are escaped by the caller. */
function describe(e) {
  const b = e.before || {};
  const a = e.after || {};
  switch (e.action) {
    case 'order.status': return `${statusLabel(b.status)} → ${statusLabel(a.status)}${a.reason ? ` · “${a.reason}”` : ''}${a.restocked ? ' · packs put back in stock' : ''}`;
    case 'payment.paid': return `${money(a.amount)} via Flutterwave (transaction ${a.transaction_id})${a.status ? `, order ${statusLabel(b.status)} → ${statusLabel(a.status)}` : ''}`;
    case 'payment.mismatch': return `Flutterwave reports ${a.currency || ''} ${a.amount} (transaction ${a.transaction_id}), which doesn't match the order (${a.reason}). Check it in the Flutterwave dashboard before sending.`;
    case 'staff.create': return `${a.name}, ${ROLES[a.role] || a.role}`;
    case 'staff.password': return a.changedBy === 'self' ? 'Changed their own password' : 'New password set by an owner';
    case 'staff.update': {
      const parts = [];
      if ('name' in a) parts.push(`name ${show(b.name)} → ${show(a.name)}`);
      if ('role' in a) parts.push(`role ${ROLES[b.role] || show(b.role)} → ${ROLES[a.role] || show(a.role)}`);
      if ('active' in a) parts.push(a.active ? 'switched back on' : 'switched off');
      if (a.passwordReset) parts.push('new password set');
      return parts.join(', ') || 'No change';
    }
    case 'order.tracking': return `Tracking ${show(a.tracking_number)}, carrier ${show(a.carrier)}`;
    case 'order.note': return `“${a.note || ''}”`;
    case 'product.stock': return `On hand ${show(b.on_hand)} → ${show(a.on_hand)}, low at ${show(b.low_threshold)} → ${show(a.low_threshold)}`;
    case 'product.settings': return `On sale ${show(b.in_stock ?? true)} → ${show(a.in_stock)}, box builder ${show(b.box_builder_eligible ?? 'default')} → ${show(a.box_builder_eligible ?? 'default')}`;
    case 'promo.create': return `${a.discount_type === 'percent' ? `${a.discount_value}% off` : a.discount_type === 'fixed' ? `${money(a.discount_value)} off` : 'Free delivery'}`;
    default: {
      // Only what changed (the record id and unchanged fields are left out).
      const keys = Object.keys(a).filter((k) => k !== 'id' && JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null));
      return keys.length ? keys.map((k) => `${k.replace(/_/g, ' ')}: ${show(b[k])} → ${show(a[k])}`).join(', ') : '';
    }
  }
}

function targetLink(e) {
  if (!e.target) return '';
  if (e.action.startsWith('order.') || e.action.startsWith('payment.')) return `<a href="${orderHref(e.target)}">${esc(e.target)}</a>`;
  if (e.action.startsWith('promo.')) return `<a href="#/promotions">${esc(e.target)}</a>`;
  if (e.action.startsWith('product.')) return `<a href="#/products">${esc(e.target)}</a>`;
  return esc(e.target);
}

export default {
  title: 'Activity log',
  skeleton: 'table',
  async load(ctx, signal) {
    const q = ctx.query;
    const p = new URLSearchParams({ page: q.page || '1', pageSize: '50' });
    if (q.action) p.set('action', q.action);
    if (q.q) p.set('q', q.q);
    if (q.dates !== 'all') for (const [k, v] of new URLSearchParams(ctx.rangeQuery)) p.set(k, v);
    const res = await ctx.api(`/audit?${p}`, { signal });
    return { rows: res.data, meta: res.meta };
  },
  usesRange: (ctx) => ctx.query.dates !== 'all',
  subtitle: (ctx) => (ctx.query.dates === 'all' ? 'All time' : ctx.rangeText),
  render(d, ctx) {
    if (!d.meta.available) {
      return emptyState({ title: 'The activity log starts after the migration', text: 'Run <code>supabase/migrations/20261216_admin_dashboards.sql</code> in the Supabase SQL Editor. From then on every change made here (order status, tracking, notes, stock, promo codes, reviews) is recorded with the time and the before and after values.' });
    }
    const q = ctx.query;
    return `
      <form class="toolbar" id="audit-filters" aria-label="Filter the activity log">
        <div class="field"><label class="field__label" for="a-type">Type</label>
          <select class="select select--sm" id="a-type" name="action" data-fkey="a-type">${TYPES.map(([v, l]) => `<option value="${v}"${(q.action || '') === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <div class="field field--grow"><label class="field__label" for="a-q">Order, code or product</label>
          <input class="input input--sm" id="a-q" name="q" type="search" value="${esc(q.q || '')}" data-fkey="a-q"></div>
        <div class="field"><label class="field__label" for="a-dates">When</label>
          <select class="select select--sm" id="a-dates" name="dates" data-fkey="a-dates"><option value="">In the date range</option><option value="all"${q.dates === 'all' ? ' selected' : ''}>Any time</option></select></div>
        <button type="submit" class="btn btn--brand btn--sm">Apply</button>
      </form>
      ${d.rows.length ? `<section class="panel"><ol class="a-timeline">${d.rows.map((e) => `
        <li>
          <span class="a-timeline__when">${esc(dateTime(e.created_at))} · ${esc(ago(e.created_at))}</span>
          <span><strong>${esc(LABELS[e.action] || e.action)}</strong>${e.target ? ` · ${targetLink(e)}` : ''}</span>
          <span class="a-timeline__text">${esc(describe(e))}</span>
          ${e.actor ? `<span class="a-timeline__who">By ${esc(e.actor)}</span>` : ''}
        </li>`).join('')}</ol></section>` : emptyState({ title: 'No data yet', text: 'No changes match. Changes made in the admin appear here.' })}
      ${pagination(d.meta)}`;
  },
  mount(root, d, ctx) {
    const form = root.querySelector('#audit-filters');
    if (!form) return;
    const apply = () => {
      const f = new FormData(form);
      ctx.setQuery({ action: f.get('action'), q: f.get('q').trim(), dates: f.get('dates'), page: '' });
    };
    form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
    form.querySelectorAll('select').forEach((s) => s.addEventListener('change', apply));
  },
  csv(d) {
    return {
      filename: 'amc-activity',
      rows: [['when', 'who', 'action', 'target', 'before', 'after', 'ip'], ...d.rows.map((e) => [e.created_at, e.actor || '', e.action, e.target, JSON.stringify(e.before), JSON.stringify(e.after), e.ip])]
    };
  }
};
