/** Customers: built from orders and grouped by email (or phone), with segments and order history. */
import { esc, money, count, dateTime, ago, day, kampalaDate } from '../format.js';
import { dataTable, pagination, segmentBadge, yesNo, emptyState, statTile, statusBadge, icon } from '../ui.js';
import { customerHref, zoneName, phoneLink, orderLink, orderPhone, fmtDay } from './common.js';

const SEGMENTS = [['', 'All'], ['new', 'New'], ['repeat', 'Repeat'], ['vip', 'VIP'], ['lapsed', 'Lapsed']];
const SEGMENT_HELP = 'VIP: top 10% by lifetime spend. Lapsed: no order in 60 days. Repeat: 2 or more orders. New: one order.';
const shortDate = (iso) => (iso ? day(kampalaDate(iso), { weekday: false }) : '—');

const list = {
  title: 'Customers',
  skeleton: 'table',
  usesRange: false,
  subtitle: () => 'All time · from orders',
  async load(ctx, signal) {
    const q = ctx.query;
    const p = new URLSearchParams({ page: q.page || '1', pageSize: '25' });
    for (const k of ['q', 'segment', 'sort', 'dir']) if (q[k]) p.set(k, q[k]);
    const res = await ctx.api(`/customers?${p}`, { signal });
    return { rows: res.data, meta: res.meta };
  },
  render(d, ctx) {
    const seg = ctx.query.segment || '';
    const segs = d.meta.segments || {};
    const all = Object.values(segs).reduce((s, n) => s + n, 0);
    return `
      <form class="toolbar" id="cust-search" role="search" aria-label="Find customers">
        <div class="field field--grow"><label class="field__label" for="c-q">Search</label>
          <input class="input input--sm" id="c-q" name="q" type="search" value="${esc(ctx.query.q || '')}" placeholder="Name, email or phone" data-fkey="c-q"></div>
        <button type="submit" class="btn btn--brand btn--sm">Search</button>
      </form>
      <div class="chips" role="group" aria-label="Segment">
        ${SEGMENTS.map(([v, l]) => `<button type="button" class="chip" data-segment="${v}" aria-pressed="${v === seg}" data-fkey="seg-${v || 'all'}">${esc(l)} <span class="num">${count(v ? segs[v] || 0 : all)}</span></button>`).join('')}
      </div>
      <p class="small muted">${esc(SEGMENT_HELP)}${d.meta.vipThreshold ? ` VIP now starts at ${esc(money(d.meta.vipThreshold))}.` : ''}</p>
      ${d.rows.length ? dataTable({
        caption: 'Customers',
        rows: d.rows,
        sort: { key: d.meta.sort, dir: d.meta.dir },
        columns: [
          { label: 'Customer', sort: 'name', render: (c) => `<a href="${customerHref(c.key)}">${esc(c.name || c.email || c.key)}</a><span class="cell-sub">${esc(c.email)}</span>` },
          { label: 'Phone', render: (c) => phoneLink(c.phone) || '—' },
          { label: 'Area', render: (c) => esc(zoneName(ctx.meta, c.zone)) },
          { label: 'Orders', num: true, sort: 'orders', render: (c) => count(c.orders) },
          { label: 'Lifetime spend', num: true, sort: 'spend', render: (c) => `<strong>${esc(money(c.spend))}</strong>` },
          { label: 'First order', sort: 'first', render: (c) => esc(shortDate(c.firstOrder)) },
          { label: 'Last order', sort: 'last', render: (c) => `${esc(shortDate(c.lastOrder))}<span class="cell-sub">${esc(ago(c.lastOrder))}</span>` },
          { label: 'Newsletter', render: (c) => yesNo(c.subscriber) },
          { label: 'Segment', render: (c) => segmentBadge(c.segment) }
        ]
      }) : emptyState(ctx.query.q || seg ? { title: 'No customers match', text: 'Try another search or segment.' } : { title: 'No data yet', text: 'Customers appear here after their first order.' })}
      ${pagination(d.meta)}`;
  },
  mount(root, d, ctx) {
    root.querySelector('#cust-search').addEventListener('submit', (e) => {
      e.preventDefault();
      ctx.setQuery({ q: new FormData(e.target).get('q').trim(), page: '' });
    });
    root.querySelectorAll('[data-segment]').forEach((b) => b.addEventListener('click', () => ctx.setQuery({ segment: b.dataset.segment, page: '' })));
  },
  announce: (d) => `${count(d.meta.total)} ${d.meta.total === 1 ? 'customer' : 'customers'}.`,
  csv(d) {
    return {
      filename: 'amc-customers',
      rows: [['name', 'email', 'phone', 'zone', 'orders', 'cancelled_or_refunded', 'lifetime_spend_ugx', 'first_order', 'last_order', 'newsletter', 'segment'],
        ...d.rows.map((c) => [c.name, c.email, c.phone, c.zone, c.orders, c.cancelled, c.spend, c.firstOrder, c.lastOrder, c.subscriber ? 'yes' : 'no', c.segment])]
    };
  }
};

const detail = {
  title: (d) => d.customer.name || d.customer.email || 'Customer',
  skeleton: 'detail',
  usesRange: false,
  subtitle: (ctx, d) => (d ? `Customer since ${shortDate(d.customer.firstOrder)}` : ''),
  async load(ctx, signal) {
    return (await ctx.api(`/customers/${encodeURIComponent(ctx.params[0])}`, { signal })).data;
  },
  render(d, ctx) {
    const c = d.customer;
    const phoneNo = c.phone || (d.orders[0] && orderPhone(d.orders[0]));
    return `
      <a class="back-link" href="#/customers">${icon('chevron-left', 'icon--sm')}All customers</a>
      <section class="kpi-grid" aria-label="Customer figures">
        ${statTile('Orders', count(c.orders), c.cancelled ? `${c.cancelled} cancelled or refunded` : '')}
        ${statTile('Lifetime spend', money(c.spend))}
        ${statTile('Average order', money(c.orders ? c.spend / c.orders : 0))}
        ${statTile('Last order', shortDate(c.lastOrder), ago(c.lastOrder))}
      </section>
      <section class="panel" aria-labelledby="contact-title">
        <div class="panel__head"><h2 class="panel__title" id="contact-title">Contact</h2>${segmentBadge(c.segment)}</div>
        <dl class="dl">
          <dt>Email</dt><dd>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '—'}</dd>
          <dt>Phone</dt><dd>${phoneLink(phoneNo) || '—'}</dd>
          <dt>Area</dt><dd>${esc(zoneName(ctx.meta, c.zone))}</dd>
          <dt>Newsletter</dt><dd>${yesNo(c.subscriber)}</dd>
          <dt>First order</dt><dd>${esc(c.firstOrder ? dateTime(c.firstOrder) : '—')}</dd>
        </dl>
      </section>
      <section class="panel panel--flush" aria-labelledby="hist-title">
        <div class="panel__head"><h2 class="panel__title" id="hist-title">Order history</h2></div>
        ${dataTable({
          caption: 'Order history, newest first',
          rows: d.orders,
          columns: [
            { label: 'Order', render: (o) => orderLink(o.order_id) },
            { label: 'Placed', render: (o) => esc(dateTime(o.created_at)) },
            { label: 'Arrives', render: (o) => esc(fmtDay(o.estimated_arrival)) },
            { label: 'Items', render: (o) => esc((o.items || []).map((l) => `${l.qty} × ${l.name}`).join(', ')) },
            { label: 'Status', render: (o) => statusBadge(o.status) },
            { label: 'Total', num: true, render: (o) => `<strong>${esc(money(o.total))}</strong>` }
          ]
        })}
      </section>`;
  },
  csv(d) {
    return {
      filename: `amc-customer-${(d.customer.email || 'orders').replace(/[^a-z0-9]+/gi, '-')}`,
      rows: [['order_id', 'created_at', 'status', 'total_ugx'], ...d.orders.map((o) => [o.order_id, o.created_at, o.status, Number(o.total)])]
    };
  }
};

list.detail = detail;
export default list;
