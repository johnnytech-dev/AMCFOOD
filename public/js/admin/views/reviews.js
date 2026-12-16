/** Reviews: moderation queue (approve or hide) for the product_reviews table. */
import { esc, dateTime, count } from '../format.js';
import { emptyState, notice } from '../ui.js';

const TABS = [['pending', 'Waiting'], ['approved', 'Approved'], ['hidden', 'Hidden']];

export default {
  title: 'Reviews',
  skeleton: 'table',
  usesRange: false,
  subtitle: () => 'Moderation queue',
  async load(ctx, signal) {
    const status = TABS.some(([v]) => v === ctx.query.status) ? ctx.query.status : 'pending';
    const res = await ctx.api(`/reviews?status=${status}`, { signal });
    return { rows: res.data, meta: res.meta, status };
  },
  render(d, ctx) {
    if (!d.meta.available) {
      return emptyState({
        title: 'Reviews aren\'t set up yet',
        text: 'There is no <code>product_reviews</code> table in the database. Once customers can leave reviews, each new review waits here until you approve it, and only approved reviews are shown in the shop.'
      });
    }
    const can = d.meta.migrated;
    const stars = (n) => `<span class="stars" aria-hidden="true">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span><span class="sr-only">${n} out of 5 stars</span>`;
    const list = d.rows.length
      ? `<div class="grid">${d.rows.map((r) => `
        <article class="panel a-review span-6" aria-labelledby="rv-${r.id}">
          <div class="a-review__meta"><span>${stars(Math.max(0, Math.min(5, Number(r.rating) || 0)))}</span><span>${esc(r.product_name)}</span><span>${esc(dateTime(r.created_at))}</span></div>
          <h2 class="panel__title" id="rv-${r.id}">${esc(r.title || 'No title')}</h2>
          <p class="a-review__body">${esc(r.body || '')}</p>
          <div class="actions">
            ${d.status !== 'approved' ? `<button type="button" class="btn btn--brand btn--xs" data-review="${r.id}" data-act="approve" ${can ? '' : 'disabled'}>Approve</button>` : ''}
            ${d.status !== 'hidden' ? `<button type="button" class="btn btn--ghost btn--xs" data-review="${r.id}" data-act="hide" ${can ? '' : 'disabled'}>Hide</button>` : ''}
            ${d.status === 'hidden' ? `<button type="button" class="btn btn--ghost btn--xs" data-review="${r.id}" data-act="restore" ${can ? '' : 'disabled'}>Back to queue</button>` : ''}
          </div>
        </article>`).join('')}</div>`
      : emptyState({ title: d.status === 'pending' ? 'No reviews waiting' : 'No data yet', text: d.status === 'pending' ? 'New reviews appear here for you to approve or hide before anyone sees them.' : '' });
    return `
      ${can ? '' : notice('Approving and hiding reviews is turned on once the database migration has been run.', 'warn')}
      <div class="chips" role="group" aria-label="Review status">
        ${TABS.map(([v, l]) => `<button type="button" class="chip" data-tab="${v}" aria-pressed="${v === d.status}" data-fkey="tab-${v}">${esc(l)}${v === d.status ? ` <span class="num">${count(d.meta.total)}</span>` : ''}</button>`).join('')}
      </div>
      ${list}`;
  },
  mount(root, d, ctx) {
    root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => ctx.setQuery({ status: b.dataset.tab }, { replace: true })));
    root.querySelectorAll('[data-review]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await ctx.api(`/reviews/${b.dataset.review}`, { method: 'PATCH', body: { action: b.dataset.act } });
        ctx.toast({ approve: 'Review approved.', hide: 'Review hidden.', restore: 'Review moved back to the queue.' }[b.dataset.act]);
        ctx.reload();
      } catch (err) {
        ctx.toast(err.message, 'error');
        b.disabled = false;
      }
    }));
  },
  csv(d) {
    return {
      filename: `amc-reviews-${d.status}`,
      rows: [['id', 'product', 'rating', 'title', 'body', 'created_at', 'approved'], ...d.rows.map((r) => [r.id, r.product_name, r.rating, r.title, r.body, r.created_at, r.is_approved ? 'yes' : 'no'])]
    };
  }
};
