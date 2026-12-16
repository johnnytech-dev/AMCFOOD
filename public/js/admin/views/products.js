/** Products & stock: sales per pack size, stock on hand, low-stock level, in-stock and box-builder switches. */
import { esc, money, count } from '../format.js';
import { barList } from '../charts.js';
import { stockBadge, notice, icon } from '../ui.js';

const FILTERS = [['', 'All'], ['low', 'Low or sold out'], ['untracked', 'Not tracked']];

function groupByProduct(rows) {
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.productId)) map.set(r.productId, { ...r, variants: [] });
    map.get(r.productId).variants.push(r);
  }
  return [...map.values()].map((p) => ({ ...p, units: p.variants.reduce((s, v) => s + v.units, 0), revenue: p.variants.reduce((s, v) => s + v.revenue, 0), portions: p.variants.reduce((s, v) => s + v.portionsInBoxes, 0) }));
}

export default {
  title: 'Products & stock',
  skeleton: 'table',
  async load(ctx, signal) {
    const res = await ctx.api(`/products?${ctx.rangeQuery}`, { signal });
    return { rows: res.data, meta: res.meta };
  },
  render(d, ctx) {
    const filter = FILTERS.some(([v]) => v === ctx.query.stock) ? ctx.query.stock || '' : '';
    const can = d.meta.migrated;
    let products = groupByProduct(d.rows);
    const byRevenue = [...products].sort((a, b) => b.revenue - a.revenue || b.units - a.units);
    if (filter === 'low') products = products.filter((p) => p.variants.some((v) => v.stockStatus === 'low' || v.stockStatus === 'out'));
    if (filter === 'untracked') products = products.filter((p) => p.variants.some((v) => v.stockStatus === 'untracked'));
    const counts = {
      low: groupByProduct(d.rows).filter((p) => p.variants.some((v) => v.stockStatus === 'low' || v.stockStatus === 'out')).length,
      untracked: groupByProduct(d.rows).filter((p) => p.variants.some((v) => v.stockStatus === 'untracked')).length
    };
    const dis = can ? '' : 'disabled';

    const table = products.length ? `<div class="table-wrap"><table class="data data--cards">
        <caption class="sr-only">Products and stock by pack size</caption>
        <thead><tr>
          <th scope="col">Product / pack</th><th scope="col" class="num">Price</th><th scope="col" class="num">Sold</th><th scope="col" class="num">Revenue</th>
          <th scope="col">Stock</th><th scope="col" class="num">On hand</th><th scope="col" class="num">Low at</th><th scope="col"><span class="sr-only">Save</span></th>
        </tr></thead>
        ${products.map((p) => `<tbody class="group">
          <tr class="product-row">
            <td data-label="" colspan="8">
              <div class="order-head">
                <strong>${esc(p.name)}</strong>
                <div class="actions">
                  <label class="switch"><input type="checkbox" data-toggle="inStock" data-product="${esc(p.productId)}" data-fkey="in-${esc(p.productId)}" ${p.inStock ? 'checked' : ''} ${dis}>On sale</label>
                  <label class="switch"><input type="checkbox" data-toggle="boxEligible" data-product="${esc(p.productId)}" data-fkey="box-${esc(p.productId)}" ${p.boxEligible ? 'checked' : ''} ${dis}>In box builder</label>
                </div>
              </div>
              ${p.portions ? `<span class="cell-sub">${count(p.portions)} portions in custom boxes</span>` : ''}
            </td>
          </tr>
          ${p.variants.map((v) => `<tr>
            <td data-label="Pack">${esc(v.variant)}</td>
            <td data-label="Price" class="num">${esc(money(v.price))}</td>
            <td data-label="Sold" class="num">${count(v.units)}</td>
            <td data-label="Revenue" class="num">${esc(money(v.revenue))}</td>
            <td data-label="Stock">${stockBadge(v.stockStatus)}</td>
            <td data-label="On hand" class="num"><label class="sr-only" for="oh-${esc(v.productId)}-${esc(v.variantId)}">On hand, ${esc(p.name)} ${esc(v.variant)}</label><input class="input stock-input" type="number" min="0" step="1" inputmode="numeric" id="oh-${esc(v.productId)}-${esc(v.variantId)}" value="${v.onHand ?? ''}" placeholder="—" ${dis}></td>
            <td data-label="Low at" class="num"><label class="sr-only" for="lt-${esc(v.productId)}-${esc(v.variantId)}">Low-stock level, ${esc(p.name)} ${esc(v.variant)}</label><input class="input stock-input" type="number" min="0" step="1" inputmode="numeric" id="lt-${esc(v.productId)}-${esc(v.variantId)}" value="${v.lowThreshold}" ${dis}></td>
            <td data-label=""><button type="button" class="btn btn--secondary btn--xs" data-save="${esc(v.productId)}|${esc(v.variantId)}" data-fkey="save-${esc(v.productId)}-${esc(v.variantId)}" ${dis}>Save</button></td>
          </tr>`).join('')}
        </tbody>`).join('')}
      </table></div>` : `<p class="empty-inline">No products match this filter.</p>`;

    const best = byRevenue.slice(0, 5);
    const top = byRevenue.length ? byRevenue[0].revenue : 0;
    const worst = [...byRevenue].reverse().slice(0, 5);
    return `
      ${can ? '' : notice('Stock editing is turned on once the database migration has been run. Until then every product is treated as in stock.', 'warn')}
      <p class="small muted">Empty “On hand” means stock isn't tracked and the product never sells out. At 0 the pack shows as sold out in the shop and can't be ordered. Stock goes down by itself when an order is placed.</p>
      <div class="grid">
        <section class="panel span-6">${barList({ title: 'Best sellers by revenue', rows: best.filter((p) => p.revenue > 0).map((p) => ({ label: p.name, sub: `${count(p.units)} packs sold`, value: p.revenue, display: money(p.revenue) })) })}</section>
        <section class="panel span-6">${barList({ title: 'Slowest sellers', max: top, rows: d.rows.length ? worst.map((p) => ({ label: p.name, sub: `${count(p.units)} packs sold`, value: p.revenue, display: money(p.revenue) })) : [] })}</section>
      </div>
      <div class="chips" role="group" aria-label="Filter products">
        ${FILTERS.map(([v, l]) => `<button type="button" class="chip" data-filter="${v}" aria-pressed="${v === filter}" data-fkey="filter-${v || 'all'}">${esc(l)}${v ? ` <span class="num">${counts[v]}</span>` : ''}</button>`).join('')}
      </div>
      ${table}`;
  },
  mount(root, d, ctx) {
    const send = async (body, okText, el) => {
      if (el) el.disabled = true;
      try {
        await ctx.api('/products', { method: 'PATCH', body });
        ctx.toast(okText);
        ctx.reload();
      } catch (err) {
        ctx.toast(err.message, 'error');
        if (el) el.disabled = false;
      }
    };
    root.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => ctx.setQuery({ stock: b.dataset.filter }, { replace: true })));
    root.querySelectorAll('[data-toggle]').forEach((input) => input.addEventListener('change', () => {
      const name = d.rows.find((r) => r.productId === input.dataset.product).name;
      const label = input.dataset.toggle === 'inStock' ? (input.checked ? 'back on sale' : 'taken off sale') : (input.checked ? 'added to the box builder' : 'removed from the box builder');
      send({ productId: input.dataset.product, [input.dataset.toggle]: input.checked }, `${name} ${label}.`, input);
    }));
    root.querySelectorAll('[data-save]').forEach((btn) => btn.addEventListener('click', () => {
      const [productId, variantId] = btn.dataset.save.split('|');
      const oh = root.querySelector(`#oh-${CSS.escape(productId)}-${CSS.escape(variantId)}`).value.trim();
      const lt = root.querySelector(`#lt-${CSS.escape(productId)}-${CSS.escape(variantId)}`).value.trim();
      const onHand = oh === '' ? null : Number(oh);
      const lowThreshold = Number(lt || 0);
      if ((onHand !== null && (!Number.isInteger(onHand) || onHand < 0)) || !Number.isInteger(lowThreshold) || lowThreshold < 0) {
        return ctx.toast('Use whole numbers from 0.', 'error');
      }
      const row = d.rows.find((r) => r.productId === productId && r.variantId === variantId);
      send({ productId, variantId, onHand, lowThreshold }, `Stock saved for ${row.name} (${row.variant}).`, btn);
    }));
    // Enter in a stock field saves that row
    root.querySelectorAll('.stock-input').forEach((input) => input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.closest('tr').querySelector('[data-save]').click();
    }));
  },
  csv(d) {
    return {
      filename: 'amc-products-stock',
      rows: [['product_id', 'product', 'variant_id', 'pack', 'price_ugx', 'units_sold', 'revenue_ugx', 'portions_in_custom_boxes', 'on_hand', 'low_threshold', 'stock_status', 'on_sale', 'box_builder'],
        ...d.rows.map((r) => [r.productId, r.name, r.variantId, r.variant, r.price, r.units, r.revenue, r.portionsInBoxes, r.onHand ?? '', r.lowThreshold, r.stockStatus, r.inStock ? 'yes' : 'no', r.boxEligible ? 'yes' : 'no'])]
    };
  }
};
