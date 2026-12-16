/** Promotions: usage per code, and create, edit, deactivate and schedule codes. */
import { esc, money, count, dateTime } from '../format.js';
import { barList } from '../charts.js';
import { dataTable, notice, formDialog, icon } from '../ui.js';

const STATE = { live: 'Live', scheduled: 'Scheduled', expired: 'Expired', inactive: 'Off', 'used up': 'Used up', unknown: 'Not in table' };
const stateBadge = (s) => `<span class="badge badge--${esc(String(s).replace(' ', '-'))}">${esc(STATE[s] || s)}</span>`;

function offer(p) {
  if (p.discount_type === 'percent') return `${Number(p.discount_value)}% off`;
  if (p.discount_type === 'fixed') return `${money(p.discount_value)} off`;
  if (p.discount_type === 'free_shipping') return 'Free delivery';
  return '—';
}

/** <input type="datetime-local"> value in Kampala time for an ISO instant, and back. */
const toLocalInput = (iso) => (iso ? new Date(Date.parse(iso) + 3 * 3600e3).toISOString().slice(0, 16) : '');
const fromLocalInput = (v) => (v ? new Date(`${v}:00+03:00`).toISOString() : null);

function promoForm(p = {}) {
  const editing = !!p.code;
  const type = p.discount_type || 'percent';
  return `
    <div class="field-grid">
      <div class="field"><label class="field__label" for="p-code">Code</label>
        <input class="input" id="p-code" name="code" value="${esc(p.code || '')}" ${editing ? 'readonly' : 'required'} maxlength="24" pattern="[A-Za-z0-9_-]{3,24}" autocapitalize="characters" aria-describedby="p-code-help">
        <p class="field__help" id="p-code-help">3 to 24 letters, numbers, - or _</p></div>
      <div class="field"><label class="field__label" for="p-type">Discount</label>
        <select class="select" id="p-type" name="discountType">
          <option value="percent"${type === 'percent' ? ' selected' : ''}>Percent off</option>
          <option value="fixed"${type === 'fixed' ? ' selected' : ''}>Amount off (UGX)</option>
          <option value="free_shipping"${type === 'free_shipping' ? ' selected' : ''}>Free delivery</option>
        </select></div>
      <div class="field"><label class="field__label" for="p-value">Value</label>
        <input class="input" id="p-value" name="discountValue" type="number" min="0" step="1" inputmode="numeric" value="${p.discount_value ?? ''}" aria-describedby="p-value-help">
        <p class="field__help" id="p-value-help">Percent (1–100) or shillings. Ignored for free delivery.</p></div>
      <div class="field"><label class="field__label" for="p-min">Minimum order (UGX)</label>
        <input class="input" id="p-min" name="minSubtotal" type="number" min="0" step="1000" inputmode="numeric" value="${p.min_subtotal ? Number(p.min_subtotal) : ''}"></div>
      <div class="field"><label class="field__label" for="p-max">Maximum uses</label>
        <input class="input" id="p-max" name="maxUses" type="number" min="1" step="1" inputmode="numeric" value="${p.max_uses ?? ''}" placeholder="No limit"></div>
      <div class="field"><label class="field__label" for="p-start">Starts (Kampala time)</label>
        <input class="input" id="p-start" name="startsAt" type="datetime-local" value="${toLocalInput(p.starts_at)}"></div>
      <div class="field"><label class="field__label" for="p-end">Expires (Kampala time)</label>
        <input class="input" id="p-end" name="expiresAt" type="datetime-local" value="${toLocalInput(p.expires_at)}"></div>
    </div>
    <div class="field"><label class="field__label" for="p-desc">Description (staff only)</label>
      <input class="input" id="p-desc" name="description" maxlength="200" value="${esc(p.description || '')}"></div>
    <label class="switch"><input type="checkbox" name="firstOrderOnly" ${p.first_order_only ? 'checked' : ''}>First order only</label>
    <label class="switch"><input type="checkbox" name="isActive" ${p.is_active === false ? '' : 'checked'}>Active</label>`;
}

function validate(v) {
  if (!/^[A-Za-z0-9_-]{3,24}$/.test(v.code)) return 'Codes are 3 to 24 letters, numbers, - or _.';
  if (v.discountType !== 'free_shipping') {
    const n = Number(v.discountValue);
    if (!Number.isInteger(n) || n < 1) return 'Enter a whole number for the discount.';
    if (v.discountType === 'percent' && n > 100) return 'A percentage can be at most 100.';
  }
  if (v.startsAt && v.expiresAt && v.expiresAt <= v.startsAt) return 'The expiry must be after the start.';
  return null;
}

const toBody = (v) => ({
  code: v.code.toUpperCase(),
  discountType: v.discountType,
  discountValue: v.discountType === 'free_shipping' ? 0 : Number(v.discountValue),
  minSubtotal: v.minSubtotal === '' ? 0 : Number(v.minSubtotal),
  maxUses: v.maxUses === '' ? null : Number(v.maxUses),
  startsAt: fromLocalInput(v.startsAt),
  expiresAt: fromLocalInput(v.expiresAt),
  description: v.description,
  firstOrderOnly: v.firstOrderOnly,
  isActive: v.isActive
});

export default {
  title: 'Promotions',
  skeleton: 'table',
  async load(ctx, signal) {
    const res = await ctx.api(`/promos?${ctx.rangeQuery}`, { signal });
    return { rows: res.data, meta: res.meta };
  },
  render(d) {
    const can = d.meta.migrated && d.meta.source === 'promo_codes';
    const used = d.rows.filter((r) => r.usage.orders);
    return `
      ${can ? '' : notice('Creating and editing codes is turned on once the database migration has been run.', 'warn')}
      <div class="toolbar" style="justify-content:space-between;align-items:center">
        <p class="small muted">Checkout uses the live codes below. Codes are checked one at a time and never shown to shoppers.</p>
        <button type="button" class="btn btn--brand btn--sm" id="new-promo" ${can ? '' : 'disabled'}>${icon('plus', 'icon--sm')}New code</button>
      </div>
      <div class="grid">
        <section class="panel span-6">${barList({ title: 'Revenue from orders using each code', rows: used.map((r) => ({ label: r.code, sub: `${count(r.usage.orders)} ${r.usage.orders === 1 ? 'order' : 'orders'}`, value: r.usage.revenue, display: money(r.usage.revenue) })) })}</section>
        <section class="panel span-6">${barList({ title: 'Discount given', rows: used.filter((r) => r.usage.discount).map((r) => ({ label: r.code, value: r.usage.discount, display: money(r.usage.discount) })), emptyText: used.length ? 'Only free-delivery codes were used.' : 'No data yet' })}</section>
      </div>
      ${dataTable({
        caption: 'Promo codes',
        rows: d.rows,
        empty: 'No promo codes yet',
        rowClass: (r) => (r.state === 'live' ? '' : 'is-muted'),
        columns: [
          { label: 'Code', render: (r) => `<strong>${esc(r.code)}</strong>${r.description ? `<span class="cell-sub">${esc(r.description)}</span>` : ''}` },
          { label: 'Offer', render: (r) => `${esc(offer(r))}${Number(r.min_subtotal) ? `<span class="cell-sub">Orders from ${esc(money(r.min_subtotal))}</span>` : ''}${r.first_order_only ? '<span class="cell-sub">First order only</span>' : ''}` },
          { label: 'State', render: (r) => stateBadge(r.state) },
          { label: 'Used', num: true, render: (r) => (r.times_used === null || r.times_used === undefined ? '—' : `${count(r.times_used)}${r.max_uses ? ` / ${count(r.max_uses)}` : ''}`) },
          { label: 'Orders in range', num: true, render: (r) => count(r.usage.orders) },
          { label: 'Discount given', num: true, render: (r) => esc(money(r.usage.discount)) },
          { label: 'Revenue', num: true, render: (r) => esc(money(r.usage.revenue)) },
          { label: 'Dates', render: (r) => `${r.starts_at ? `From ${esc(dateTime(r.starts_at))}<br>` : ''}${r.expires_at ? `Until ${esc(dateTime(r.expires_at))}` : (r.starts_at ? '' : 'No end date')}` },
          { label: '', render: (r) => (can && r.state !== 'unknown' ? `<div class="actions"><button type="button" class="btn btn--ghost btn--xs" data-edit="${esc(r.code)}" data-fkey="edit-${esc(r.code)}">Edit</button><button type="button" class="btn btn--ghost btn--xs" data-active="${esc(r.code)}" data-fkey="act-${esc(r.code)}">${r.is_active ? 'Turn off' : 'Turn on'}</button></div>` : '') }
        ]
      })}`;
  },
  mount(root, d, ctx) {
    const save = async (method, path, body, okText) => {
      try {
        await ctx.api(path, { method, body });
        ctx.toast(okText);
        ctx.reload();
        return true;
      } catch (err) {
        ctx.toast(err.message, 'error');
        return false;
      }
    };
    const btn = root.querySelector('#new-promo');
    btn.addEventListener('click', async () => {
      const v = await formDialog({ title: 'New promo code', fieldsHtml: promoForm(), submitLabel: 'Create code', validate });
      if (v) save('POST', '/promos', toBody(v), `Code ${v.code.toUpperCase()} created.`);
    });
    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', async () => {
      const p = d.rows.find((r) => r.code === b.dataset.edit);
      const v = await formDialog({ title: `Edit ${p.code}`, fieldsHtml: promoForm(p), submitLabel: 'Save changes', validate });
      if (!v) return;
      const { code, ...body } = toBody(v);
      save('PATCH', `/promos/${encodeURIComponent(p.code)}`, body, `Code ${p.code} saved.`);
    }));
    root.querySelectorAll('[data-active]').forEach((b) => b.addEventListener('click', async () => {
      const p = d.rows.find((r) => r.code === b.dataset.active);
      if (p.is_active) {
        const v = await formDialog({ title: `Turn off ${p.code}?`, body: `<p>Shoppers can no longer use <strong>${esc(p.code)}</strong>. Orders that already used it are not changed. You can turn it on again later.</p>`, submitLabel: 'Turn off', danger: true });
        if (!v) return;
      }
      save('PATCH', `/promos/${encodeURIComponent(p.code)}`, { isActive: !p.is_active }, `Code ${p.code} turned ${p.is_active ? 'off' : 'on'}.`);
    }));
  },
  csv(d) {
    return {
      filename: 'amc-promos',
      rows: [['code', 'offer', 'state', 'times_used', 'max_uses', 'orders_in_range', 'discount_given_ugx', 'revenue_ugx', 'starts_at', 'expires_at'],
        ...d.rows.map((r) => [r.code, offer(r), r.state, r.times_used ?? '', r.max_uses ?? '', r.usage.orders, r.usage.discount, r.usage.revenue, r.starts_at || '', r.expires_at || ''])]
    };
  }
};
