/** Overview: KPIs against the previous period, sales over time, mix, latest orders, alerts. */
import { esc, money, moneyShort, count, pct, ago, statusLabel } from '../format.js';
import { lineChart, columnChart, barList } from '../charts.js';
import { kpiCard, dataTable, statusBadge, emptyState, icon } from '../ui.js';
import { orderLink, zoneName, customerCell, seriesPoints, seriesSummary, fmtDay } from './common.js';

const compareText = (ctx) => (ctx.range.preset === 'today' ? 'yesterday' : 'previous period');

function alertsPanel(a, ctx) {
  const blocks = [];
  if (a.stuck.length) {
    blocks.push(`<div class="alert alert--bad">
      <p class="alert__title">${icon('alert', 'icon--sm')}${a.stuck.length} ${a.stuck.length === 1 ? 'order' : 'orders'} waiting more than 24 hours</p>
      <ul>${a.stuck.slice(0, 6).map((o) => `<li>${orderLink(o.order_id)} · ${esc(statusLabel(o.status))} since ${esc(ago(o.since))}</li>`).join('')}</ul>
      ${a.stuck.length > 6 ? `<a href="#/orders?status=pending&dates=all">See all</a>` : ''}
    </div>`);
  }
  if (a.dueToday.length) {
    blocks.push(`<div class="alert alert--info">
      <p class="alert__title">${icon('truck', 'icon--sm')}${a.dueToday.length} ${a.dueToday.length === 1 ? 'delivery' : 'deliveries'} due today</p>
      <ul>${a.dueToday.slice(0, 6).map((o) => `<li>${orderLink(o.order_id)} · ${esc(zoneName(ctx.meta, o.customer_zip))} · ${esc(statusLabel(o.status))}</li>`).join('')}</ul>
      <a href="#/delivery">Open the delivery plan</a>
    </div>`);
  }
  if (a.lowStock.length) {
    blocks.push(`<div class="alert alert--warn">
      <p class="alert__title">${icon('box', 'icon--sm')}${a.lowStock.length} pack ${a.lowStock.length === 1 ? 'size' : 'sizes'} low on stock</p>
      <ul>${a.lowStock.slice(0, 6).map((s) => `<li>${esc(s.name)} (${esc(s.variant)}): <strong>${count(s.onHand)}</strong> left</li>`).join('')}</ul>
      <a href="#/products?stock=low">Update stock</a>
    </div>`);
  }
  return `<section class="panel span-4" aria-labelledby="alerts-title">
      <div class="panel__head"><h2 class="panel__title" id="alerts-title">Needs attention</h2></div>
      ${blocks.length ? `<div class="alert-list">${blocks.join('')}</div>` : `<p class="empty-inline inline-icon">${icon('check', 'icon--sm')} Nothing needs attention right now.</p>`}
      ${!ctx.migrated ? '<p class="small muted">Low-stock alerts start once the migration has been run and stock is entered.</p>' : ''}
    </section>`;
}

export default {
  title: 'Overview',
  async load(ctx, signal) {
    const res = await ctx.api(`/metrics/overview?${ctx.rangeQuery}`, { signal });
    return { ...res.data, meta: res.meta };
  },
  render(d, ctx) {
    const k = d.kpis;
    const bucket = d.meta.range.bucket;
    const cmp = compareText(ctx);
    const revenuePts = seriesPoints(d.series, bucket, 'revenue', (r) => [{ label: 'Orders', value: count(r.orders) }]);
    const orderPts = seriesPoints(d.series, bucket, 'orders', (r) => [{ label: 'Revenue', value: money(r.revenue) }]);
    const aovSpark = d.series.map((r) => (r.orders ? r.revenue / r.orders : 0));
    const per = bucket === 'day' ? 'day' : bucket;
    const nothing = !k.orders.cur && !k.orders.prev && !d.latest.length;

    const statusTotal = d.statusCounts.reduce((s, r) => s + r.orders, 0);
    return `
      <section aria-label="Key figures" class="kpi-grid">
        ${kpiCard({ label: 'Revenue', kpi: k.revenue, format: money, spark: d.series.map((r) => r.revenue), compare: cmp })}
        ${kpiCard({ label: 'Orders', kpi: k.orders, format: count, spark: d.series.map((r) => r.orders), compare: cmp })}
        ${kpiCard({ label: 'Average order', kpi: k.aov, format: money, spark: aovSpark, compare: cmp })}
        ${kpiCard({ label: 'New customers', kpi: k.newCustomers, format: count, compare: cmp })}
        ${kpiCard({ label: 'Repeat customers', kpi: k.repeatRate, format: (v) => pct(v), compare: cmp, hint: 'Share of buyers with 2+ orders' })}
        ${kpiCard({ label: 'Active subscriptions', kpi: k.activeSubscriptions, format: count, compare: cmp, hint: 'Worked out from orders' })}
        ${kpiCard({ label: 'Newsletter signups', kpi: k.signups, format: count, compare: cmp })}
      </section>

      ${nothing ? emptyState({ title: 'No orders yet', text: 'Orders appear here as soon as customers check out. Try a longer date range if you expected some.' }) : ''}

      <div class="grid">
        <section class="panel span-8" aria-label="Revenue over time">
          ${lineChart({ title: `Revenue per ${per}`, points: revenuePts, format: money, axisFormat: moneyShort, yLabel: 'Revenue', xLabel: bucket === 'day' ? 'Day' : bucket === 'week' ? 'Week' : 'Month', summary: seriesSummary(revenuePts, money, 'revenue'), height: 240 })}
        </section>
        ${alertsPanel(d.alerts, ctx)}

        <section class="panel span-6" aria-label="Orders over time">
          ${columnChart({ title: `Orders per ${per}`, points: orderPts, format: (v) => `${count(v)} ${v === 1 ? 'order' : 'orders'}`, axisFormat: count, integer: true, yLabel: 'Orders', xLabel: bucket === 'day' ? 'Day' : 'Period', summary: seriesSummary(orderPts, count, 'orders') })}
        </section>
        <section class="panel span-6">
          ${barList({
            title: 'Orders by status',
            summary: statusTotal ? d.statusCounts.filter((r) => r.orders).map((r) => `${statusLabel(r.status)}: ${r.orders}`).join(', ') : 'No orders in this period.',
            rows: statusTotal ? d.statusCounts.map((r) => ({ label: statusLabel(r.status), value: r.orders, display: `${count(r.orders)} · ${pct(r.orders / statusTotal, 0)}`, href: `#/orders?status=${r.status}` })) : []
          })}
        </section>

        <section class="panel span-6">
          ${barList({
            title: 'Top 5 sellers by revenue',
            rows: d.topProducts.map((p) => ({ label: p.name, sub: `${count(p.units)} sold`, value: p.revenue, display: money(p.revenue) })),
            summary: d.topProducts.length ? `Best seller: ${d.topProducts[0].name}, ${money(d.topProducts[0].revenue)}.` : ''
          })}
        </section>
        <section class="panel span-6">
          ${barList({
            title: 'Sales by delivery area',
            rows: d.zones.some((z) => z.orders) ? d.zones.map((z) => ({ label: z.label, sub: `${count(z.orders)} ${z.orders === 1 ? 'order' : 'orders'} · delivery fees ${money(z.deliveryFees)}`, value: z.revenue, display: money(z.revenue) })) : []
          })}
        </section>

        <section class="panel panel--flush span-12" aria-labelledby="latest-title">
          <div class="panel__head"><h2 class="panel__title" id="latest-title">Latest orders</h2><a class="panel__link" href="#/orders?dates=all">All orders</a></div>
          ${dataTable({
            caption: 'Latest 10 orders, newest first',
            rows: d.latest,
            empty: 'No orders yet',
            columns: [
              { label: 'Order', render: (o) => orderLink(o.order_id) },
              { label: 'Placed', render: (o) => esc(ago(o.created_at)) },
              { label: 'Customer', render: customerCell },
              { label: 'Area', render: (o) => esc(zoneName(ctx.meta, o.customer_zip)) },
              { label: 'Arrives', render: (o) => esc(fmtDay(o.estimated_arrival)) },
              { label: 'Status', render: (o) => statusBadge(o.status) },
              { label: 'Total', num: true, render: (o) => `<strong>${esc(money(o.total))}</strong>` }
            ]
          })}
        </section>
      </div>`;
  },
  csv(d) {
    const rows = [['bucket', 'revenue_ugx', 'orders']];
    for (const r of d.series) rows.push([r.bucket, Math.round(r.revenue), r.orders]);
    rows.push([]);
    rows.push(['kpi', 'current', 'previous']);
    for (const [k, v] of Object.entries(d.kpis)) rows.push([k, v.cur, v.prev]);
    return { filename: 'amc-overview', rows };
  }
};
