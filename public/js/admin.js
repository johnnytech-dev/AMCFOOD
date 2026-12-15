/**
 * AMC Foods admin: read-only view of orders and newsletter subscribers.
 * Data comes from /api/admin/* with the ADMIN_TOKEN as a Bearer token.
 * Customer data is user-supplied, so everything is escaped before display.
 */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
  const money = new Intl.NumberFormat('en-UG', { style: 'currency', currency: 'UGX', currencyDisplay: 'code', minimumFractionDigits: 0, maximumFractionDigits: 0 });
  const fmt = (n) => money.format(Number(n) || 0);
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-UG', { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const TOKEN_KEY = 'amc.admin.token';

  const state = { view: 'orders', orders: [], subscribers: [], filter: '', open: new Set() };

  async function api(path) {
    const token = sessionStorage.getItem(TOKEN_KEY);
    const res = await fetch(path, { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json().catch(() => ({ success: false, message: 'The server did not return JSON. Is the API running?' }));
    if (res.status === 401) throw Object.assign(new Error('unauthorized'), { status: 401 });
    if (!res.ok || !data.success) throw new Error(data.message || `Request failed (${res.status})`);
    return data;
  }

  function showLogin(error) {
    $('#login').hidden = false;
    $('#dashboard').hidden = true;
    $('#session').hidden = true;
    $('#token-field').classList.toggle('is-invalid', !!error);
    $('#token').focus();
  }

  async function load() {
    $('#note').textContent = 'Loading…';
    try {
      const [o, s] = await Promise.all([api('api/admin/orders'), api('api/admin/subscribers')]);
      state.orders = o.orders || [];
      state.subscribers = s.subscribers || [];
      $('#login').hidden = true;
      $('#dashboard').hidden = false;
      $('#session').hidden = false;
      $('#note').textContent = `Updated ${when(new Date().toISOString())}. Showing the latest ${state.orders.length} orders.`;
      render();
    } catch (err) {
      if (err.status === 401) {
        sessionStorage.removeItem(TOKEN_KEY);
        return showLogin(true);
      }
      $('#note').textContent = err.message;
      if ($('#dashboard').hidden) {
        $('#login').hidden = false;
        $('#token-error').textContent = err.message;
        $('#token-field').classList.add('is-invalid');
      }
    }
  }

  const matches = (values) => {
    const q = state.filter.trim().toLowerCase();
    return !q || values.some((v) => String(v ?? '').toLowerCase().includes(q));
  };

  function filteredOrders() {
    return state.orders.filter((o) => matches([o.order_id, o.customer_name, o.customer_email, o.customer_phone, o.customer_zip, o.promo_code, o.status]));
  }

  function filteredSubscribers() {
    return state.subscribers.filter((s) => matches([s.email]));
  }

  function renderStats() {
    const orders = state.orders;
    const revenue = orders.reduce((s, o) => s + Number(o.total || 0), 0);
    const avg = orders.length ? revenue / orders.length : 0;
    const subs = orders.filter((o) => (o.items || []).some((l) => /subscription/i.test(l.detail || ''))).length;
    $('#stats').innerHTML = [
      ['Orders', orders.length],
      ['Revenue', fmt(revenue)],
      ['Average order', fmt(avg)],
      ['Orders with a subscription', subs],
      ['Newsletter subscribers', state.subscribers.length]
    ].map(([k, v]) => `<div class="stat"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join('');
  }

  function renderOrders() {
    const rows = filteredOrders();
    if (!rows.length) {
      $('#table').innerHTML = `<tbody><tr><td>${state.orders.length ? 'No orders match that filter.' : 'No orders yet.'}</td></tr></tbody>`;
      return;
    }
    $('#table').innerHTML = `
      <caption class="sr-only">Orders, newest first</caption>
      <thead><tr>
        <th scope="col">Placed</th><th scope="col">Order</th><th scope="col">Customer</th>
        <th scope="col">Ship to</th><th scope="col">Arrives</th><th scope="col">Status</th>
        <th scope="col" class="num">Total</th><th scope="col"><span class="sr-only">Details</span></th>
      </tr></thead>
      <tbody>${rows.map((o) => {
        const open = state.open.has(o.order_id);
        const items = o.items || [];
        return `
        <tr>
          <td>${esc(when(o.created_at))}</td>
          <td><strong>${esc(o.order_id)}</strong></td>
          <td>${esc(o.customer_name)}<br><a href="mailto:${esc(o.customer_email)}">${esc(o.customer_email)}</a>${o.customer_phone ? `<br><a href="tel:${esc(o.customer_phone)}">${esc(o.customer_phone)}</a>` : ''}</td>
          <td>${esc(o.customer_address)}<br><span class="muted">${esc(o.customer_zip)}</span></td>
          <td>${esc(o.estimated_arrival)}<br><span class="muted">${esc(o.carrier)}</span></td>
          <td><span class="status">${esc(o.status)}</span></td>
          <td class="num"><strong>${fmt(o.total)}</strong></td>
          <td><button type="button" class="btn btn--ghost btn--sm" data-toggle="${esc(o.order_id)}" aria-expanded="${open}">${open ? 'Hide' : 'Items'} (${items.length})</button></td>
        </tr>
        ${open ? `<tr class="detail-row"><td colspan="8">
          <ul>${items.map((l) => `<li>${esc(l.qty)} × <strong>${esc(l.name)}</strong> <span class="muted">${esc(l.detail)}</span> · ${fmt(l.lineTotal)}</li>`).join('')}</ul>
          <p class="small" style="margin-top:var(--sp-2)">Subtotal ${fmt(o.subtotal)} · Discount −${fmt(o.discount)}${o.promo_code ? ` (${esc(o.promo_code)})` : ''} · Shipping ${fmt(o.shipping)} · <strong>Total ${fmt(o.total)}</strong></p>
        </td></tr>` : ''}`;
      }).join('')}</tbody>`;
  }

  function renderSubscribers() {
    const rows = filteredSubscribers();
    $('#table').innerHTML = rows.length
      ? `<caption class="sr-only">Newsletter subscribers, newest first</caption>
        <thead><tr><th scope="col">Email</th><th scope="col">Subscribed</th></tr></thead>
        <tbody>${rows.map((s) => `<tr><td><a href="mailto:${esc(s.email)}">${esc(s.email)}</a></td><td>${esc(when(s.subscribed_at))}</td></tr>`).join('')}</tbody>`
      : `<tbody><tr><td>${state.subscribers.length ? 'No subscribers match that filter.' : 'No subscribers yet.'}</td></tr></tbody>`;
  }

  function render() {
    renderStats();
    $$('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
    $('#filter').placeholder = state.view === 'orders' ? 'Filter by name, email, phone, order number' : 'Filter by email';
    if (state.view === 'orders') renderOrders();
    else renderSubscribers();
  }

  // CSV with spreadsheet formula injection guarded (cells starting with = + - @ are prefixed).
  function csvCell(v) {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function exportCsv() {
    let header;
    let rows;
    if (state.view === 'orders') {
      header = ['created_at', 'order_id', 'status', 'customer_name', 'customer_email', 'customer_phone', 'customer_address', 'customer_zip', 'carrier', 'estimated_arrival', 'items', 'promo_code', 'subtotal', 'discount', 'shipping', 'total'];
      rows = filteredOrders().map((o) => header.map((k) =>
        k === 'items' ? (o.items || []).map((l) => `${l.qty} x ${l.name} (${l.detail})`).join('; ') : o[k]));
    } else {
      header = ['email', 'subscribed_at'];
      rows = filteredSubscribers().map((s) => header.map((k) => s[k]));
    }
    const csv = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `amc-${state.view}-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // ── Events ────────────────────────────────────────────────────────────────
  $('#login').addEventListener('submit', (e) => {
    e.preventDefault();
    const token = $('#token').value.trim();
    if (!token) return showLogin(true);
    sessionStorage.setItem(TOKEN_KEY, token);
    $('#token').value = '';
    $('#token-error').textContent = 'That token was not accepted.';
    load();
  });
  $('#logout').addEventListener('click', () => {
    sessionStorage.removeItem(TOKEN_KEY);
    state.orders = [];
    state.subscribers = [];
    showLogin(false);
  });
  $('#refresh').addEventListener('click', load);
  $('#export').addEventListener('click', exportCsv);
  $('#filter').addEventListener('input', (e) => {
    state.filter = e.target.value;
    render();
  });
  document.addEventListener('click', (e) => {
    const v = e.target.closest('[data-view]');
    if (v) {
      state.view = v.dataset.view;
      return render();
    }
    const t = e.target.closest('[data-toggle]');
    if (t) {
      const id = t.dataset.toggle;
      if (state.open.has(id)) state.open.delete(id);
      else state.open.add(id);
      renderOrders();
      const again = document.querySelector(`[data-toggle="${CSS.escape(id)}"]`);
      if (again) again.focus();
    }
  });

  if (sessionStorage.getItem(TOKEN_KEY)) load();
  else showLogin(false);
})();
