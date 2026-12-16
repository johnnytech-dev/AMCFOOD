/** Subscriptions: counts, monthly recurring revenue, churn, next deliveries and box mix. */
import { esc, money, count, pct, day, kampalaDate } from '../format.js';
import { barList } from '../charts.js';
import { statTile, dataTable, notice, emptyState } from '../ui.js';
import { customerHref } from './common.js';

const STATUS = { active: 'Active', paused: 'Paused', cancelled: 'Cancelled', lapsed: 'Lapsed' };
const statusText = (s) => `<span class="badge badge--${s === 'active' ? 'delivered' : s === 'paused' ? 'pending' : 'cancelled'}">${esc(STATUS[s] || s)}</span>`;

export default {
  title: 'Subscriptions',
  async load(ctx, signal) {
    const res = await ctx.api(`/subscriptions?${ctx.rangeQuery}`, { signal });
    return { ...res.data, meta: res.meta };
  },
  render(d, ctx) {
    const derived = d.meta.source === 'orders';
    const sizes = Object.entries(d.mix.sizes || {}).sort((a, b) => Number(a[0]) - Number(b[0]));
    return `
      ${derived ? notice('There is no subscription table in use yet, so these figures are <strong>worked out from orders</strong> with a subscription box (“every 2 weeks”). A subscription counts as active while its latest order is less than 4 weeks old; after that it is <em>lapsed</em>. Pausing isn\'t possible yet, so paused is always 0.') : ''}
      <section class="kpi-grid" aria-label="Subscription figures">
        ${statTile('Active', count(d.counts.active))}
        ${statTile('Paused', count(d.counts.paused))}
        ${statTile(derived ? 'Cancelled or lapsed' : 'Cancelled', count(d.counts.cancelled + (d.counts.lapsed || 0)), derived ? `${count(d.counts.cancelled)} cancelled, ${count(d.counts.lapsed)} lapsed` : '')}
        ${statTile('Monthly recurring revenue', money(d.mrr), 'Active subscriptions × deliveries per month')}
        ${statTile('Churn', pct(d.churn.rate), d.churn.base ? `${d.churn.ended} of ${d.churn.base} ended · ${ctx.rangeText}` : 'No subscriptions at the start of the range')}
      </section>

      <div class="grid">
        <section class="panel panel--flush span-8" aria-labelledby="next-title">
          <div class="panel__head"><h2 class="panel__title" id="next-title">Next deliveries (14 days)</h2></div>
          ${d.upcoming.length ? dataTable({
            caption: 'Subscription deliveries in the next 14 days',
            rows: d.upcoming,
            columns: [
              { label: 'Date', render: (r) => esc(day(r.nextDelivery)) },
              { label: 'Customer', render: (r) => (r.email ? `<a href="${customerHref(r.email.toLowerCase())}">${esc(r.customer || r.email)}</a>` : esc(r.customer)) },
              { label: 'Box', render: (r) => esc(r.box) },
              { label: 'Per delivery', num: true, render: (r) => esc(money(r.perDelivery)) }
            ]
          }) : emptyState({ title: 'No subscription deliveries in the next 14 days', compact: true })}
        </section>
        <section class="panel span-4">
          ${barList({ title: 'Box mix (active)', rows: d.counts.active ? [
            { label: 'Curated boxes', value: d.mix.curated, display: count(d.mix.curated) },
            { label: 'Custom boxes', value: d.mix.custom, display: count(d.mix.custom) }
          ] : [] })}
          ${barList({ title: 'By size', rows: d.counts.active ? sizes.map(([s, n]) => ({ label: s === 'unknown' ? 'Unknown size' : `${s} portions`, value: n, display: count(n) })) : [] })}
        </section>
      </div>

      <section class="panel panel--flush" aria-labelledby="all-subs">
        <div class="panel__head"><h2 class="panel__title" id="all-subs">All subscriptions</h2></div>
        ${dataTable({
          caption: 'All subscriptions',
          rows: [...d.rows].sort((a, b) => (a.status === b.status ? 0 : a.status === 'active' ? -1 : 1)),
          empty: 'No subscriptions yet',
          columns: [
            { label: 'Customer', render: (r) => (r.email ? `<a href="${customerHref(r.email.toLowerCase())}">${esc(r.customer || r.email)}</a>` : esc(r.customer)) },
            { label: 'Box', render: (r) => `${esc(r.box)}<span class="cell-sub">${esc(r.kind === 'custom' ? 'Custom' : 'Curated')}${r.size ? ` · ${r.size} portions` : ''}</span>` },
            { label: 'Status', render: (r) => statusText(r.status) },
            { label: 'Started', render: (r) => esc(day(kampalaDate(r.started), { weekday: false })) },
            { label: 'Next delivery', render: (r) => esc(r.nextDelivery ? day(r.nextDelivery) : '—') },
            { label: 'Per month', num: true, render: (r) => esc(money(r.monthly)) }
          ]
        })}
      </section>`;
  },
  csv(d) {
    return {
      filename: 'amc-subscriptions',
      rows: [['customer', 'email', 'box', 'kind', 'size', 'status', 'started', 'next_delivery', 'per_delivery_ugx', 'per_month_ugx'],
        ...d.rows.map((r) => [r.customer, r.email, r.box, r.kind, r.size, r.status, r.started, r.nextDelivery, r.perDelivery, r.monthly])]
    };
  }
};
