/** Orders: filtered, sorted, paged list; detail with status steps, tracking, notes and a packing slip. */
import { esc, money, count, phone, dateTime, ago, day, statusLabel, STATUS_ACTIONS, STATUS_LABELS, paymentLabel } from '../format.js';
import { dataTable, pagination, statusBadge, emptyState, notice, formDialog, printHtml, icon } from '../ui.js';
import { orderLink, zoneName, customerCell, orderPhone, orderAddress, phoneLink, customerHref, itemsSummary, fmtDay } from './common.js';

const STATUS_OPTIONS = [['', 'All statuses'], ['open', 'Open (not yet delivered)'], ...Object.entries(STATUS_LABELS)];

function filtersHtml(q, ctx) {
  const opt = (v, label, cur) => `<option value="${esc(v)}"${String(cur || '') === v ? ' selected' : ''}>${esc(label)}</option>`;
  return `
    <form class="toolbar" id="order-filters" role="search" aria-label="Filter orders">
      <div class="field field--grow">
        <label class="field__label" for="f-q">Search</label>
        <input class="input input--sm" id="f-q" name="q" type="search" value="${esc(q.q || '')}" placeholder="Order, name, email, phone" data-fkey="f-q">
      </div>
      <div class="field">
        <label class="field__label" for="f-status">Status</label>
        <select class="select select--sm" id="f-status" name="status" data-fkey="f-status">${STATUS_OPTIONS.map(([v, l]) => opt(v, l, q.status)).join('')}</select>
      </div>
      <div class="field">
        <label class="field__label" for="f-zone">Delivery area</label>
        <select class="select select--sm" id="f-zone" name="zone" data-fkey="f-zone">${opt('', 'All areas', q.zone)}${(ctx.meta.zones || []).map((z) => opt(z.id, z.short, q.zone)).join('')}</select>
      </div>
      <div class="field">
        <label class="field__label" for="f-promo">Promo code</label>
        <input class="input input--sm" id="f-promo" name="promo" value="${esc(q.promo || '')}" placeholder="Any, none or a code" list="promo-options" data-fkey="f-promo" autocapitalize="characters">
        <datalist id="promo-options"><option value="any"></option><option value="none"></option></datalist>
      </div>
      <div class="field">
        <label class="field__label" for="f-dates">Placed</label>
        <select class="select select--sm" id="f-dates" name="dates" data-fkey="f-dates">${opt('', `In the date range (${ctx.rangeText})`, q.dates)}${opt('all', 'Any time', q.dates)}</select>
      </div>
      <button type="submit" class="btn btn--brand btn--sm">Apply</button>
      ${['q', 'status', 'zone', 'promo', 'dates'].some((k) => q[k]) ? '<button type="button" class="btn btn--ghost btn--sm" id="f-clear">Clear filters</button>' : ''}
    </form>`;
}

const list = {
  title: 'Orders',
  skeleton: 'table',
  usesRange: (ctx) => ctx.query.dates !== 'all',
  subtitle: (ctx) => (ctx.query.dates === 'all' ? 'All time' : ctx.rangeText),
  async load(ctx, signal) {
    const q = ctx.query;
    const p = new URLSearchParams({ page: q.page || '1', pageSize: '25' });
    for (const k of ['status', 'zone', 'q', 'sort', 'dir']) if (q[k]) p.set(k, q[k]);
    if (q.promo) p.set('promo', /^(any|none)$/i.test(q.promo) ? q.promo.toLowerCase() : q.promo.toUpperCase());
    if (q.dates !== 'all') for (const [k, v] of new URLSearchParams(ctx.rangeQuery)) p.set(k, v);
    const res = await ctx.api(`/orders?${p}`, { signal });
    return { rows: res.data, meta: res.meta };
  },
  render(d, ctx) {
    const filtered = ['q', 'status', 'zone', 'promo'].some((k) => ctx.query[k]);
    const table = d.rows.length
      ? dataTable({
        caption: 'Orders',
        rows: d.rows,
        sort: { key: d.meta.sort, dir: d.meta.dir },
        rowClass: (o) => (o.status === 'cancelled' || o.status === 'refunded' ? 'is-muted' : ''),
        columns: [
          { label: 'Order', sort: 'order_id', render: (o) => orderLink(o.order_id) },
          { label: 'Placed', sort: 'created_at', render: (o) => `<span class="nowrap">${esc(dateTime(o.created_at).replace(/ \d{4},/, ','))}</span>${Date.now() - Date.parse(o.created_at) < 7 * 864e5 ? `<span class="cell-sub">${esc(ago(o.created_at))}</span>` : ''}` },
          { label: 'Customer', sort: 'customer_name', render: customerCell },
          { label: 'Area', render: (o) => esc(zoneName(ctx.meta, o.customer_zip)).replace(/\//g, '/<wbr>') },
          { label: 'Arrives', sort: 'estimated_arrival', render: (o) => esc(fmtDay(o.estimated_arrival)) },
          { label: 'Status', sort: 'status', render: (o) => `${statusBadge(o.status)}${o.payment_status && o.payment_status !== 'simulated' ? `<span class="cell-sub">${esc(paymentLabel(o.payment_status))}</span>` : ''}` },
          { label: 'Total', num: true, sort: 'total', render: (o) => `<strong>${esc(money(o.total))}</strong>${o.promo_code ? `<span class="cell-sub">Code ${esc(o.promo_code)}</span>` : ''}` }
        ]
      })
      : emptyState(filtered
        ? { title: 'No orders match these filters', text: 'Try another search, or clear the filters.' }
        : { title: 'No data yet', text: ctx.query.dates === 'all' ? 'Orders appear here as soon as customers check out.' : 'No orders were placed in this date range. Choose “Any time” to see all orders.' });
    return `${filtersHtml(ctx.query, ctx)}${table}${pagination(d.meta)}`;
  },
  mount(root, d, ctx) {
    const form = root.querySelector('#order-filters');
    const apply = () => {
      const f = new FormData(form);
      ctx.setQuery({ q: f.get('q').trim(), status: f.get('status'), zone: f.get('zone'), promo: f.get('promo').trim(), dates: f.get('dates'), page: '' });
    };
    form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
    form.querySelectorAll('select').forEach((s) => s.addEventListener('change', apply));
    const clear = root.querySelector('#f-clear');
    if (clear) clear.addEventListener('click', () => ctx.setQuery({ q: '', status: '', zone: '', promo: '', dates: '', page: '' }));
  },
  announce: (d) => `${count(d.meta.total)} ${d.meta.total === 1 ? 'order' : 'orders'} found.`,
  csv(d) {
    const header = ['order_id', 'created_at', 'status', 'payment_status', 'customer_name', 'customer_email', 'customer_phone', 'customer_address', 'zone', 'estimated_arrival', 'carrier', 'tracking_number', 'items', 'promo_code', 'subtotal', 'discount', 'shipping', 'total'];
    return {
      filename: 'amc-orders',
      rows: [header, ...d.rows.map((o) => [o.order_id, o.created_at, o.status, o.payment_status || '', o.customer_name, o.customer_email, orderPhone(o), orderAddress(o), o.customer_zip, o.estimated_arrival, o.carrier, o.tracking_number,
        itemsSummary(o.items), o.promo_code, Number(o.subtotal), Number(o.discount), Number(o.shipping), Number(o.total)])]
    };
  }
};

// ── Detail ─────────────────────────────────────────────────────────────────
const AUDIT_TEXT = {
  'order.status': (e) => `Status changed from ${statusLabel(e.before && e.before.status)} to ${statusLabel(e.after && e.after.status)}${e.after && e.after.reason ? `: ${e.after.reason}` : ''}`,
  'order.tracking': (e) => `Tracking set to ${(e.after && e.after.tracking_number) || 'none'}${e.after && e.after.carrier ? ` (${e.after.carrier})` : ''}`
};

function timeline(d) {
  const events = [];
  for (const h of d.history) events.push({ at: h.changed_at, cls: '', text: `${statusLabel(h.status)}${h.note ? ` · ${h.note}` : ''}` });
  for (const n of d.notes) events.push({ at: n.created_at, cls: 'is-note', text: `Note: ${n.note}` });
  for (const a of d.audit) if (AUDIT_TEXT[a.action] && a.action !== 'order.status') events.push({ at: a.created_at, cls: '', text: AUDIT_TEXT[a.action](a) });
  if (!d.history.length) events.push({ at: d.order.created_at, cls: '', text: `Order placed (${statusLabel(d.order.status)})` });
  events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return `<ol class="a-timeline">${events.map((e) => `<li class="${e.cls}"><span class="a-timeline__when">${esc(dateTime(e.at))}</span><span class="a-timeline__text">${esc(e.text)}</span></li>`).join('')}</ol>`;
}

function packingSlip(d, meta) {
  const o = d.order;
  const items = Array.isArray(o.items) ? o.items : [];
  return `<div class="print-doc"><div class="page">
      <div class="meta"><div><h1>Packing slip · ${esc(o.order_id)}</h1><p>Placed ${esc(dateTime(o.created_at))} · Deliver ${esc(day(o.estimated_arrival || ''))} · ${esc(zoneName(meta, o.customer_zip))}</p></div><p><strong>AMC Foods</strong><br>Keep frozen</p></div>
      <h2>Deliver to</h2>
      <div class="addr"><strong>${esc(o.customer_name)}</strong><br>${esc(orderAddress(o))}<br>${esc(zoneName(meta, o.customer_zip))}<br>${esc(phone(orderPhone(o)))}</div>
      <h2>Items</h2>
      <table><thead><tr><th>Packed</th><th>Qty</th><th>Item</th><th>Details</th></tr></thead>
      <tbody>${items.map((l) => `<tr><td><span class="box"></span></td><td class="num">${esc(l.qty)}</td><td>${esc(l.name)}</td><td>${esc(l.detail)}</td></tr>`).join('')}</tbody></table>
      <h2>Cold-chain checklist</h2>
      <ul class="checklist">
        <li><span class="box"></span>Every item frozen solid when packed (−18 °C or colder)</li>
        <li><span class="box"></span>Insulated liner closed, dry ice or gel packs added: ______ kg</li>
        <li><span class="box"></span>Box sealed and labelled “Keep frozen”</li>
        <li><span class="box"></span>Packed by ____________ at ______ (time)</li>
        <li><span class="box"></span>Handed to ${esc(o.carrier || 'rider')} at ______ (time)</li>
        <li><span class="box"></span>Delivered at ______ (time) · Received by ____________</li>
      </ul>
      <p style="margin-top:12pt">Order total ${esc(money(o.total))}${o.tracking_number ? ` · Tracking ${esc(o.tracking_number)}` : ''}</p>
    </div></div>`;
}

const detail = {
  title: (d) => `Order ${d.order.order_id}`,
  skeleton: 'detail',
  usesRange: false,
  subtitle: (ctx, d) => (d ? `Placed ${dateTime(d.order.created_at)}` : ''),
  async load(ctx, signal) {
    return (await ctx.api(`/orders/${encodeURIComponent(ctx.params[0])}`, { signal })).data;
  },
  render(d, ctx) {
    const o = d.order;
    const items = Array.isArray(o.items) ? o.items : [];
    const tel = orderPhone(o);
    const canEdit = d.migrated;
    const forward = d.nextStatuses.filter((s) => s !== 'cancelled' && s !== 'refunded');
    const stop = d.nextStatuses.filter((s) => s === 'cancelled' || s === 'refunded');
    return `
      <a class="back-link" href="#/orders">${icon('chevron-left', 'icon--sm')}All orders</a>
      <section class="panel" aria-labelledby="status-title">
        <div class="order-head">
          <div class="order-head__meta"><h2 class="section-title" id="status-title">Status</h2>${statusBadge(o.status)}<span class="badge badge--pay-${o.payment_status === 'paid' ? 'paid' : o.payment_status === 'failed' ? 'failed' : 'other'}">${esc(paymentLabel(o.payment_status))}</span><span>Updated ${esc(ago(o.updated_at || o.created_at))}</span></div>
          <div class="actions">
            ${forward.map((s) => `<button type="button" class="btn btn--brand btn--sm" data-status="${esc(s)}" ${canEdit ? '' : 'disabled'}>${esc(STATUS_ACTIONS[s])}</button>`).join('')}
            ${stop.map((s) => `<button type="button" class="btn btn--ghost btn--sm" data-status="${esc(s)}" ${canEdit ? '' : 'disabled'}>${esc(STATUS_ACTIONS[s])}</button>`).join('')}
            <button type="button" class="btn btn--secondary btn--sm" id="print-slip">${icon('print', 'icon--sm')}Packing slip</button>
          </div>
        </div>
        ${!d.nextStatuses.length ? `<p class="small muted">This order is ${esc(statusLabel(o.status).toLowerCase())}; there are no further steps.</p>` : ''}
        ${canEdit ? '' : notice('Status changes, tracking and notes are turned on once the database migration has been run.', 'warn')}
      </section>

      <div class="grid">
        <section class="panel span-6" aria-labelledby="cust-title">
          <h2 class="panel__title" id="cust-title">Customer</h2>
          <dl class="dl">
            <dt>Name</dt><dd>${o.customer_email ? `<a href="${customerHref(String(o.customer_email).toLowerCase())}">${esc(o.customer_name)}</a>` : esc(o.customer_name)}</dd>
            <dt>Email</dt><dd>${o.customer_email ? `<a href="mailto:${esc(o.customer_email)}">${esc(o.customer_email)}</a>` : '—'}</dd>
            <dt>Phone</dt><dd>${tel ? phoneLink(tel) : '—'}</dd>
            <dt>Address</dt><dd>${esc(orderAddress(o))}</dd>
            <dt>Area</dt><dd>${esc(zoneName(ctx.meta, o.customer_zip))}</dd>
          </dl>
        </section>
        <section class="panel span-6" aria-labelledby="del-title">
          <h2 class="panel__title" id="del-title">Delivery</h2>
          <dl class="dl">
            <dt>Due</dt><dd>${esc(fmtDay(o.estimated_arrival))}</dd>
            <dt>Carrier</dt><dd>${esc(o.carrier || '—')}</dd>
            <dt>Tracking</dt><dd>${esc(o.tracking_number || '—')}</dd>
            ${o.delivered_at ? `<dt>Delivered</dt><dd>${esc(dateTime(o.delivered_at))}</dd>` : ''}
          </dl>
          <form class="form-row" id="tracking-form">
            <div class="field"><label class="field__label" for="t-number">Tracking number</label><input class="input input--sm" id="t-number" name="trackingNumber" maxlength="80" value="${esc(o.tracking_number || '')}" ${canEdit ? '' : 'disabled'}></div>
            <div class="field"><label class="field__label" for="t-carrier">Carrier or rider</label><input class="input input--sm" id="t-carrier" name="carrier" maxlength="80" value="${esc(o.carrier || '')}" ${canEdit ? '' : 'disabled'}></div>
            <button type="submit" class="btn btn--secondary btn--sm" ${canEdit ? '' : 'disabled'}>Save</button>
          </form>
        </section>

        <section class="panel panel--flush span-8" aria-labelledby="items-title">
          <div class="panel__head"><h2 class="panel__title" id="items-title">Items</h2></div>
          ${dataTable({
            caption: 'Items in this order',
            rows: items,
            empty: 'No items',
            columns: [
              { label: 'Qty', num: true, render: (l) => esc(l.qty) },
              { label: 'Item', render: (l) => `${esc(l.name)}<span class="cell-sub">${esc(l.detail)}</span>` },
              { label: 'Price', num: true, render: (l) => esc(money(l.unitPrice)) },
              { label: 'Line total', num: true, render: (l) => esc(money(l.lineTotal)) }
            ]
          })}
          <div style="padding:var(--sp-4)">
            <dl class="a-totals">
              <dt>Subtotal</dt><dd>${esc(money(o.subtotal))}</dd>
              <dt>Discount${o.promo_code ? ` (${esc(o.promo_code)})` : ''}</dt><dd>${Number(o.discount) ? `−${esc(money(o.discount))}` : esc(money(0))}</dd>
              <dt>Delivery</dt><dd>${Number(o.shipping) ? esc(money(o.shipping)) : 'Free'}</dd>
              <dt class="is-total">Total</dt><dd class="is-total">${esc(money(o.total))}</dd>
            </dl>
          </div>
        </section>

        <section class="panel span-4" aria-labelledby="tl-title">
          <h2 class="panel__title" id="tl-title">Timeline</h2>
          ${timeline(d)}
          <form id="note-form" class="field">
            <label class="field__label" for="note">Internal note</label>
            <textarea class="input" id="note" name="note" maxlength="2000" placeholder="Only staff see this" ${canEdit ? '' : 'disabled'}></textarea>
            <div><button type="submit" class="btn btn--secondary btn--sm" ${canEdit ? '' : 'disabled'}>Add note</button></div>
          </form>
        </section>
      </div>`;
  },
  mount(root, d, ctx) {
    const o = d.order;
    const patch = async (body, okText) => {
      try {
        await ctx.api(`/orders/${encodeURIComponent(o.order_id)}`, { method: 'PATCH', body });
        ctx.toast(okText);
        ctx.reload();
      } catch (err) {
        ctx.toast(err.message, 'error');
        if (err.status === 409) ctx.reload();
      }
    };
    root.querySelectorAll('[data-status]').forEach((btn) => btn.addEventListener('click', async () => {
      const to = btn.dataset.status;
      const stopping = to === 'cancelled' || to === 'refunded';
      const values = await formDialog({
        title: `${STATUS_ACTIONS[to]}?`,
        body: stopping
          ? `<p>Order <strong>${esc(o.order_id)}</strong> for ${esc(o.customer_name)} (${esc(money(o.total))}) will be marked <strong>${esc(statusLabel(to).toLowerCase())}</strong>. This can't be undone here.${to === 'refunded' ? ' Pay the refund itself the way the customer paid.' : ''}</p>`
          : `<p>Order <strong>${esc(o.order_id)}</strong> moves from <strong>${esc(statusLabel(o.status))}</strong> to <strong>${esc(statusLabel(to))}</strong>.</p>`,
        fieldsHtml: stopping
          ? `<div class="field"><label class="field__label" for="reason">Reason (required)</label><textarea class="input" id="reason" name="reason" maxlength="500" required></textarea></div>
             <label class="switch"><input type="checkbox" name="restock" ${o.status === 'shipped' || o.status === 'delivered' ? '' : 'checked'}>Put the packs back in stock</label>`
          : '',
        submitLabel: STATUS_ACTIONS[to],
        danger: stopping,
        validate: (v) => (stopping && (!v.reason || v.reason.length < 3) ? 'Please give a reason.' : null)
      });
      if (!values) return;
      await patch({ status: to, expectedStatus: o.status, reason: values.reason || undefined, restock: stopping ? !!values.restock : undefined }, `Order ${o.order_id} is now ${statusLabel(to).toLowerCase()}.`);
    }));
    root.querySelector('#tracking-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      patch({ trackingNumber: f.get('trackingNumber'), carrier: f.get('carrier') }, 'Tracking saved.');
    });
    root.querySelector('#note-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const note = new FormData(e.target).get('note').trim();
      if (!note) return ctx.toast('Write a note first.', 'error');
      patch({ note }, 'Note added.');
    });
    root.querySelector('#print-slip').addEventListener('click', () => printHtml(packingSlip(d, ctx.meta), `Packing slip ${o.order_id}`));
  },
  csv(d) {
    const o = d.order;
    return {
      filename: `amc-order-${o.order_id}`,
      rows: [['order_id', 'qty', 'item', 'detail', 'unit_price', 'line_total'], ...(o.items || []).map((l) => [o.order_id, l.qty, l.name, l.detail, l.unitPrice, l.lineTotal])]
    };
  }
};

list.detail = detail;
export default list;
