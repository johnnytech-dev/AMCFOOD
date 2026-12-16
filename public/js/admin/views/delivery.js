/** Delivery: what to pack and deliver today, tomorrow and this week, by area; on-time rate and fees. */
import { esc, money, count, pct, phone, day, statusLabel } from '../format.js';
import { barList } from '../charts.js';
import { statTile, statusBadge, emptyState, printHtml, icon } from '../ui.js';
import { orderLink, orderPhone, orderAddress, phoneLink, itemsSummary } from './common.js';

const VIEWS = [['today', 'Today'], ['tomorrow', 'Tomorrow'], ['week', 'Next 7 days']];

function daysFor(d, which) {
  if (which === 'today') return d.days.slice(0, 1);
  if (which === 'tomorrow') return d.days.slice(1, 2);
  return d.days;
}

const zoneOrders = (z) => z.orders.length;
const dayOrders = (dd) => dd.zones.reduce((s, z) => s + z.orders.length, 0);

function runSheet(d, which) {
  const days = daysFor(d, which).filter((dd) => dayOrders(dd));
  if (!days.length) return '<div class="print-doc"><h1>Run sheet</h1><p>No deliveries.</p></div>';
  return `<div class="print-doc">${days.map((dd) => dd.zones.filter(zoneOrders).map((z) => `
      <div class="page">
        <div class="meta"><h1>Run sheet · ${esc(day(dd.date))}</h1><p><strong>${esc(z.label)}</strong><br>${z.orders.length} ${z.orders.length === 1 ? 'stop' : 'stops'}</p></div>
        <table>
          <thead><tr><th>#</th><th>Order</th><th>Customer and address</th><th>Items</th><th>Delivered at / signature</th></tr></thead>
          <tbody>${z.orders.map((o, i) => `<tr>
            <td class="num">${i + 1}</td>
            <td>${esc(o.order_id)}<br>${esc(statusLabel(o.status))}</td>
            <td><strong>${esc(o.customer_name)}</strong><br>${esc(orderAddress(o))}<br>${esc(phone(orderPhone(o)))}</td>
            <td>${esc(itemsSummary(o.items))}</td>
            <td style="width:28%"></td>
          </tr>`).join('')}</tbody>
        </table>
        <p style="margin-top:8pt">Keep boxes closed and out of the sun until handover. Check each box is still frozen solid.</p>
      </div>`).join('')).join('')}</div>`;
}

export default {
  title: 'Delivery',
  async load(ctx, signal) {
    const res = await ctx.api(`/delivery?${ctx.rangeQuery}`, { signal });
    return { ...res.data, meta: res.meta };
  },
  subtitle: (ctx) => `Plan from today · figures for ${ctx.rangeText.toLowerCase()}`,
  render(d, ctx) {
    const which = VIEWS.some(([v]) => v === ctx.query.view) ? ctx.query.view : 'today';
    const days = daysFor(d, which);
    const total = days.reduce((s, dd) => s + dayOrders(dd), 0);
    const dueToday = dayOrders(d.days[0]);
    const plan = total
      ? days.filter((dd) => dayOrders(dd)).map((dd) => `
        <section class="day-group" aria-labelledby="day-${dd.date}">
          <h2 class="section-title" id="day-${dd.date}">${esc(day(dd.date))}${dd.date === d.today ? ' · today' : ''} <span class="muted small">(${dayOrders(dd)} ${dayOrders(dd) === 1 ? 'order' : 'orders'})</span></h2>
          <div class="grid">${dd.zones.filter(zoneOrders).map((z) => `
            <div class="zone-card span-6">
              <div class="zone-card__head"><span>${esc(z.label)}</span><span class="num">${z.orders.length} ${z.orders.length === 1 ? 'stop' : 'stops'}</span></div>
              <ul class="run-list">${z.orders.map((o) => `
                <li>
                  <div>${orderLink(o.order_id)} · ${esc(o.customer_name)}<span class="cell-sub">${esc(orderAddress(o))}</span><span class="cell-sub">${phoneLink(orderPhone(o)) || '—'} · ${esc(itemsSummary(o.items))}</span></div>
                  <div>${statusBadge(o.status)}</div>
                </li>`).join('')}</ul>
            </div>`).join('')}
          </div>
        </section>`).join('')
      : emptyState({ title: which === 'today' ? 'Nothing to deliver today' : 'No deliveries planned', text: 'Open orders (pending, confirmed, packing or out for delivery) show up here on their delivery day.', compact: true });

    return `
      <section class="kpi-grid" aria-label="Delivery figures">
        ${statTile('Due today', count(dueToday))}
        ${statTile('Overdue', count(d.overdue.length), 'Open orders past their delivery day')}
        ${statTile('On time', pct(d.onTime.rate, 0), d.onTime.delivered ? `${d.onTime.onTime} of ${d.onTime.delivered} delivered orders in the range` : 'No delivered orders with a delivery time yet')}
        ${statTile('Delivery fees collected', money(d.fees), ctx.rangeText)}
      </section>

      ${d.overdue.length ? `<div class="alert alert--bad"><p class="alert__title">${icon('alert', 'icon--sm')}${d.overdue.length} overdue ${d.overdue.length === 1 ? 'order' : 'orders'}</p>
        <ul>${d.overdue.map((o) => `<li>${orderLink(o.order_id)} · ${esc(o.customer_name)} · was due ${esc(day(o.estimated_arrival))} · ${esc(statusLabel(o.status))}</li>`).join('')}</ul></div>` : ''}

      <div class="toolbar" style="justify-content:space-between;align-items:center">
        <div class="chips" role="group" aria-label="Show deliveries for">
          ${VIEWS.map(([v, l]) => `<button type="button" class="chip" data-view="${v}" aria-pressed="${v === which}" data-fkey="view-${v}">${esc(l)}</button>`).join('')}
        </div>
        <button type="button" class="btn btn--secondary btn--sm" id="print-run" ${total ? '' : 'disabled'}>${icon('print', 'icon--sm')}Print run sheet</button>
      </div>

      ${plan}

      <section class="panel">
        ${barList({
          title: `Orders by delivery area · ${ctx.rangeText}`,
          rows: d.zones.some((z) => z.orders) ? d.zones.map((z) => ({ label: z.label, sub: `Fees ${money(z.deliveryFees)} · sales ${money(z.revenue)}`, value: z.orders, display: `${count(z.orders)} ${z.orders === 1 ? 'order' : 'orders'}` })) : []
        })}
      </section>`;
  },
  mount(root, d, ctx) {
    root.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => ctx.setQuery({ view: b.dataset.view }, { replace: true })));
    const which = VIEWS.some(([v]) => v === ctx.query.view) ? ctx.query.view : 'today';
    root.querySelector('#print-run').addEventListener('click', () => printHtml(runSheet(d, which), `Run sheet ${d.today}`));
  },
  csv(d, ctx) {
    const which = VIEWS.some(([v]) => v === ctx.query.view) ? ctx.query.view : 'today';
    const rows = [['date', 'zone', 'order_id', 'status', 'customer_name', 'phone', 'address', 'items', 'total']];
    for (const dd of daysFor(d, which)) {
      for (const z of dd.zones) for (const o of z.orders) rows.push([dd.date, z.label, o.order_id, o.status, o.customer_name, orderPhone(o), orderAddress(o), itemsSummary(o.items), Number(o.total)]);
    }
    return { filename: `amc-deliveries-${which}`, rows };
  }
};
