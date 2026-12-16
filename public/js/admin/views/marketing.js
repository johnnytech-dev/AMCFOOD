/** Marketing: newsletter signups over time, conversion to a first order, promo-sent status, export. */
import { esc, count, pct, dateTime } from '../format.js';
import { columnChart } from '../charts.js';
import { statTile, dataTable, emptyState, yesNo } from '../ui.js';
import { customerHref, seriesPoints, seriesSummary } from './common.js';

export default {
  title: 'Marketing',
  async load(ctx, signal) {
    const res = await ctx.api(`/marketing?${ctx.rangeQuery}`, { signal });
    return { ...res.data, meta: res.meta };
  },
  render(d, ctx) {
    const bucket = d.meta.range.bucket;
    const pts = seriesPoints(d.series, bucket, 'signups');
    const filter = ctx.query.show || '';
    let rows = d.rows;
    if (filter === 'not-sent') rows = rows.filter((r) => !r.promo_sent);
    if (filter === 'no-order') rows = rows.filter((r) => !r.ordered);
    return `
      <section class="kpi-grid" aria-label="Newsletter figures">
        ${statTile('Subscribers', count(d.total), 'All time')}
        ${statTile('New signups', count(d.inPeriod), ctx.rangeText)}
        ${statTile('Signed up, then ordered', pct(d.conversionRate), d.total ? `${count(d.converted)} of ${count(d.total)} subscribers` : '')}
        ${statTile('Welcome code sent', count(d.promoSent), d.total ? `${count(d.total - d.promoSent)} still to send` : '')}
      </section>
      <section class="panel">
        ${columnChart({ title: `Newsletter signups per ${bucket}`, points: pts, format: (v) => `${count(v)} ${v === 1 ? 'signup' : 'signups'}`, axisFormat: count, integer: true, yLabel: 'Signups', xLabel: bucket === 'day' ? 'Day' : 'Period', summary: seriesSummary(pts, count, 'signups') })}
      </section>
      <div class="chips" role="group" aria-label="Show subscribers">
        ${[['', 'All'], ['not-sent', 'Code not sent'], ['no-order', 'Never ordered']].map(([v, l]) => `<button type="button" class="chip" data-show="${v}" aria-pressed="${v === filter}" data-fkey="show-${v || 'all'}">${esc(l)}</button>`).join('')}
      </div>
      ${d.total ? dataTable({
        caption: 'Newsletter subscribers, newest first',
        rows,
        empty: 'No subscribers match',
        columns: [
          { label: 'Email', render: (r) => (r.ordered ? `<a href="${customerHref(String(r.email).toLowerCase())}">${esc(r.email)}</a>` : esc(r.email)) },
          { label: 'Subscribed', render: (r) => esc(dateTime(r.subscribed_at)) },
          { label: 'Welcome code sent', render: (r) => yesNo(r.promo_sent) },
          { label: 'Ordered after signing up', render: (r) => (r.firstOrderAfterSignup ? esc(dateTime(r.firstOrderAfterSignup)) : (r.ordered ? '<span class="muted">Only before</span>' : '<span class="muted">No</span>')) }
        ]
      }) : emptyState({ title: 'No data yet', text: 'People who sign up for the newsletter on the shop appear here.' })}`;
  },
  mount(root, d, ctx) {
    root.querySelectorAll('[data-show]').forEach((b) => b.addEventListener('click', () => ctx.setQuery({ show: b.dataset.show }, { replace: true })));
  },
  csv(d, ctx) {
    const filter = ctx.query.show || '';
    let rows = d.rows;
    if (filter === 'not-sent') rows = rows.filter((r) => !r.promo_sent);
    if (filter === 'no-order') rows = rows.filter((r) => !r.ordered);
    // Columns most email tools import directly.
    return {
      filename: 'amc-newsletter',
      rows: [['email', 'subscribed_at', 'welcome_code_sent', 'has_ordered'], ...rows.map((r) => [r.email, r.subscribed_at, r.promo_sent ? 'yes' : 'no', r.ordered ? 'yes' : 'no'])]
    };
  }
};
