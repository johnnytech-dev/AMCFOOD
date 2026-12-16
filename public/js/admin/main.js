/**
 * AMC Foods admin: app shell. Sign-in, navigation, the date range, and
 * rendering each dashboard with loading, empty and error states.
 *
 * Each dashboard (views/*.js) exports:
 *   { title, subtitle?(ctx, data), skeleton?, load(ctx, signal), render(data, ctx),
 *     mount?(root, data, ctx), csv?(data, ctx) → { filename, rows }, detail? }
 * `detail` is the same shape, for #/<dashboard>/<id>.
 */
import { api, getToken, setToken, clearToken, setUnauthorizedHandler, login } from './api.js';
import { parseHash, navigate, setQuery } from './router.js';
import { resetCharts, mountCharts } from './charts.js';
import { skeleton, errorState, announce, toast, download, notice, icon, formDialog } from './ui.js';
import { esc, PRESETS, rangeLabel, rangeQuery, resolveRange, kampalaDate, toCsv, ago } from './format.js';

import overview from './views/overview.js';
import orders from './views/orders.js';
import customers from './views/customers.js';
import products from './views/products.js';
import subscriptions from './views/subscriptions.js';
import delivery from './views/delivery.js';
import promotions from './views/promotions.js';
import marketing from './views/marketing.js';
import reviews from './views/reviews.js';
import activity from './views/activity.js';
import staff from './views/staff.js';

const DASHBOARDS = [
  { path: 'overview', label: 'Overview', icon: 'home', view: overview, tab: true },
  { path: 'orders', label: 'Orders', icon: 'orders', view: orders, tab: true },
  { path: 'delivery', label: 'Delivery', icon: 'truck', view: delivery, tab: true },
  { path: 'products', label: 'Products & stock', short: 'Stock', icon: 'box', view: products, tab: true },
  { path: 'customers', label: 'Customers', icon: 'users', view: customers },
  { path: 'subscriptions', label: 'Subscriptions', icon: 'repeat', view: subscriptions },
  { path: 'promotions', label: 'Promotions', icon: 'tag', view: promotions },
  { path: 'marketing', label: 'Marketing', icon: 'mail', view: marketing },
  { path: 'reviews', label: 'Reviews', icon: 'star', view: reviews },
  { path: 'activity', label: 'Activity log', icon: 'activity', view: activity },
  { path: 'staff', label: 'Staff', icon: 'key', view: staff, ownerOnly: true }
];

/** Dashboards this person may open (Staff is for owners only; the server checks too). */
const visibleDashboards = () => DASHBOARDS.filter((d) => !d.ownerOnly || (state.meta && state.meta.me && state.meta.me.role === 'owner'));

const $ = (s) => document.querySelector(s);
const RANGE_KEY = 'amc.admin.range';

const state = {
  meta: null,
  range: (() => {
    try { return JSON.parse(sessionStorage.getItem(RANGE_KEY)) || { preset: '30d' }; } catch { return { preset: '30d' }; }
  })(),
  current: null,
  lastPath: null,
  renderSeq: 0,
  abort: null,
  updatedAt: null
};

// ── Context handed to every view ───────────────────────────────────────────
function context(route) {
  return {
    route,
    query: route.query,
    params: route.segments.slice(1),
    meta: state.meta,
    migrated: !!(state.meta && state.meta.migrated),
    range: state.range,
    rangeQuery: rangeQuery(state.range),
    rangeText: rangeLabel(state.range),
    today: kampalaDate(),
    api,
    navigate,
    setQuery,
    toast,
    announce,
    reload: () => render({ keepFocus: true })
  };
}

// ── Navigation markup ──────────────────────────────────────────────────────
function buildNav() {
  const link = (d, cls = '') => `<li><a class="${cls}" href="#/${d.path}" data-nav="${d.path}">${icon(d.icon)}<span>${esc(d.label)}</span></a></li>`;
  $('#nav').innerHTML = visibleDashboards().map((d) => link(d)).join('');
  $('#more-nav').innerHTML = visibleDashboards().map((d) => link(d)).join('');
  $('#tabbar').innerHTML = DASHBOARDS.filter((d) => d.tab).map((d) => `<li><a href="#/${d.path}" data-nav="${d.path}">${icon(d.icon)}<span>${esc(d.short || d.label)}</span></a></li>`).join('')
    + `<li><button type="button" id="more-open" aria-haspopup="dialog">${icon('more')}<span>More</span></button></li>`;
  $('#more-open').addEventListener('click', () => $('#more-dialog').showModal());
}

/** "Signed in as …" in the sidebar and the phone menu. */
function renderWhoami() {
  const me = state.meta && state.meta.me;
  const text = !me ? '' : me.viaToken ? 'Signed in with the admin password' : `Signed in as ${me.name}${me.role === 'owner' ? ' (owner)' : ''}`;
  for (const id of ['#whoami', '#whoami-sheet']) {
    $(id).textContent = text;
    $(id).className = 'whoami';
  }
  const canChange = !!(me && !me.viaToken);
  $('#my-password').hidden = !canChange;
  $('#my-password-sheet').hidden = !canChange;
}

async function changeMyPassword() {
  $('#more-dialog').open && $('#more-dialog').close();
  const values = await formDialog({
    title: 'Change my password',
    body: '<p>Other devices where you are signed in will be signed out.</p>',
    fieldsHtml: `
      <div class="field"><label class="field__label" for="pw-current">Current password</label><input class="input" id="pw-current" name="current" type="password" autocomplete="current-password" required></div>
      <div class="field"><label class="field__label" for="pw-new">New password</label><input class="input" id="pw-new" name="password" type="password" autocomplete="new-password" minlength="10" required aria-describedby="pw-hint"><p class="field__help" id="pw-hint">At least 10 characters.</p></div>
      <div class="field"><label class="field__label" for="pw-repeat">New password again</label><input class="input" id="pw-repeat" name="repeat" type="password" autocomplete="new-password" required></div>`,
    submitLabel: 'Change password',
    validate: (v) => (!v.current ? 'Enter your current password.'
      : !v.password || v.password.length < 10 ? 'The new password needs at least 10 characters.'
        : v.password !== v.repeat ? 'The two new passwords are different.' : null)
  });
  if (!values) return;
  try {
    await api('/me/password', { method: 'POST', body: { current: values.current, password: values.password } });
    toast('Your password has been changed.');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function markNav(path) {
  document.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === path) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const inTabs = DASHBOARDS.find((d) => d.path === path && d.tab);
  if (!$('#more-open')) return;
  $('#more-open').classList.toggle('is-current', !inTabs);
}

// ── Date range control ─────────────────────────────────────────────────────
function buildRange() {
  $('#range-preset').innerHTML = PRESETS.map((p) => `<option value="${p.id}">${esc(p.label)}</option>`).join('');
  syncRange();
  $('#range-preset').addEventListener('change', (e) => {
    if (e.target.value === 'custom') {
      const r = resolveRange(state.range);
      $('#range-from').value = r.from;
      $('#range-to').value = r.to;
      $('#range-custom').hidden = false;
      $('#range-from').focus();
      return;
    }
    setRange({ preset: e.target.value });
  });
  $('#range-apply').addEventListener('click', () => {
    const from = $('#range-from').value;
    const to = $('#range-to').value;
    if (!from || !to || from > to) {
      toast('Choose a start date on or before the end date.', 'error');
      return;
    }
    setRange({ preset: 'custom', from, to });
  });
}

function syncRange() {
  $('#range-preset').value = state.range.preset || '30d';
  const custom = state.range.preset === 'custom';
  $('#range-custom').hidden = !custom;
  if (custom) {
    $('#range-from').value = state.range.from;
    $('#range-to').value = state.range.to;
  }
  const today = kampalaDate();
  $('#range-from').max = today;
  $('#range-to').max = today;
}

function setRange(sel) {
  state.range = sel;
  sessionStorage.setItem(RANGE_KEY, JSON.stringify(sel));
  syncRange();
  // Paged lists start again at page 1 when the dates change.
  const { query } = parseHash();
  if (query.page && query.page !== '1') setQuery({ page: '' });
  else render({ keepFocus: true });
}

// ── Rendering ──────────────────────────────────────────────────────────────
function resolveRoute() {
  const route = parseHash();
  const dash = DASHBOARDS.find((d) => d.path === route.segments[0]);
  if (!dash) return null;
  const isDetail = route.segments.length > 1 && dash.view.detail;
  return { route, dash, view: isDetail ? dash.view.detail : dash.view };
}

function setUpdated() {
  $('#updated').textContent = state.updatedAt ? `Updated ${ago(state.updatedAt)}` : '';
  $('#updated').title = state.updatedAt ? new Date(state.updatedAt).toLocaleString('en-UG', { timeZone: 'Africa/Kampala' }) : '';
}
setInterval(setUpdated, 30_000);

function renderBanner() {
  const m = state.meta;
  const onOverview = parseHash().segments[0] === 'overview';
  let html = '';
  // Only on the Overview: pages with changes show their own notice.
  if (m && !m.migrated && onOverview) {
    html = notice('<strong>Read-only for now.</strong> Run <code>supabase/migrations/20261216_admin_dashboards.sql</code> in the Supabase SQL Editor to turn on status changes, stock, promo editing, review moderation and the activity log. Reports are worked out from the orders table until then.', 'warn');
  }
  if ($('#banner').innerHTML !== html) $('#banner').innerHTML = html;
}

async function render({ keepFocus = false } = {}) {
  const resolved = resolveRoute();
  if (!resolved) {
    history.replaceState(null, '', '#/overview');
    return render();
  }
  const { route, dash, view } = resolved;
  const seq = ++state.renderSeq;
  if (state.abort) state.abort.abort();
  state.abort = new AbortController();
  const ctx = context(route);
  const content = $('#content');
  const samePage = state.lastPath === route.path;
  state.lastPath = route.path;
  markNav(dash.path);
  renderBanner();

  const staticTitle = typeof view.title === 'string' ? view.title : dash.label;
  if (!samePage) {
    $('#page-title').textContent = staticTitle;
    $('#page-sub').textContent = '';
    $('#page-actions').innerHTML = '';
    resetCharts();
    content.innerHTML = skeleton(view.skeleton);
  }
  content.setAttribute('aria-busy', 'true');
  content.classList.add('is-loading');
  const usesRange = typeof view.usesRange === 'function' ? view.usesRange(ctx) : view.usesRange !== false;
  $('#range').classList.toggle('is-unused', !usesRange);

  // Remember what had focus inside the content, to put it back after re-rendering.
  const active = document.activeElement;
  const focusKey = active && content.contains(active) ? (active.dataset.fkey || (active.id ? `#${active.id}` : null)) : null;

  let data;
  try {
    data = await view.load(ctx, state.abort.signal);
  } catch (err) {
    if (err.name === 'AbortError' || seq !== state.renderSeq) return;
    content.classList.remove('is-loading');
    content.removeAttribute('aria-busy');
    if (err.status === 401) return;
    resetCharts();
    content.innerHTML = errorState(err.message);
    state.current = null;
    state.updatedAt = null;
    setUpdated();
    $('#page-actions').innerHTML = '';
    announce(`Could not load ${staticTitle}. ${err.message}`);
    if (!samePage && !keepFocus) $('#page-title').focus();
    return;
  }
  if (seq !== state.renderSeq) return;

  const title = typeof view.title === 'function' ? view.title(data, ctx) : view.title;
  $('#page-title').textContent = title;
  document.title = `${title} · AMC Foods admin`;
  $('#page-sub').textContent = view.subtitle ? view.subtitle(ctx, data) : (usesRange ? ctx.rangeText : '');
  resetCharts();
  content.innerHTML = view.render(data, ctx);
  content.classList.remove('is-loading');
  content.removeAttribute('aria-busy');
  mountCharts(content);
  if (view.mount) view.mount(content, data, ctx);
  state.current = { view, data, ctx };
  $('#page-actions').innerHTML = view.csv
    ? `<button type="button" class="btn btn--ghost btn--sm" id="export">${icon('download', 'icon--sm')}Export CSV</button>`
    : '';
  state.updatedAt = new Date().toISOString();
  setUpdated();

  if (!samePage && !keepFocus) {
    $('#page-title').focus();
    announce(`${title} loaded`);
  } else if (focusKey) {
    const el = focusKey.startsWith('#') ? document.getElementById(focusKey.slice(1)) : content.querySelector(`[data-fkey="${CSS.escape(focusKey)}"]`);
    if (el) el.focus({ preventScroll: true });
    if (view.announce) announce(view.announce(data, ctx));
  } else if (view.announce) announce(view.announce(data, ctx));
}

// ── Sign in / out ──────────────────────────────────────────────────────────
let loginMode = 'staff'; // or 'token' (the owner's admin password)

function setLoginMode(mode) {
  loginMode = mode;
  const staffMode = mode === 'staff';
  $('#staff-fields').hidden = !staffMode;
  $('#token-field').hidden = staffMode;
  $('#login-help').textContent = staffMode
    ? 'Sign in with your staff email and password.'
    : "Sign in with the admin password (the ADMIN_TOKEN in the server's settings). It is kept only for this browser tab.";
  $('#login-mode').textContent = staffMode ? 'Owner? Use the admin password instead' : 'Use a staff email and password instead';
  $('#login-error').hidden = true;
}

function showLogin(message) {
  $('#app').hidden = true;
  $('#login-view').hidden = false;
  const err = $('#login-error');
  err.hidden = !message;
  err.textContent = message || '';
  (loginMode === 'staff' ? ($('#login-email').value ? $('#login-password') : $('#login-email')) : $('#token')).focus();
}

async function start() {
  try {
    const res = await api('/meta');
    state.meta = res.data;
  } catch (err) {
    if (err.status === 401) return showLogin(loginMode === 'token' ? 'That admin password was not accepted.' : 'Please sign in.');
    return showLogin(err.message);
  }
  $('#login-view').hidden = true;
  $('#app').hidden = false;
  buildNav();
  renderWhoami();
  renderBanner();
  if (!location.hash || location.hash === '#') history.replaceState(null, '', '#/overview');
  state.lastPath = null;
  render();
}

function signOut(message) {
  // End the session on the server too (best effort; the token is forgotten either way).
  if (getToken().startsWith('amcs_')) api('/logout', { method: 'POST' }).catch(() => {});
  clearToken();
  state.meta = null;
  state.current = null;
  resetCharts();
  $('#content').innerHTML = '';
  showLogin(message);
}

setUnauthorizedHandler(() => signOut('Your session has ended. Sign in again.'));

$('#login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#login-submit');
  if (loginMode === 'token') {
    const token = $('#token').value.trim();
    if (!token) return showLogin('Enter the admin password.');
    setToken(token);
    $('#token').value = '';
  } else {
    const email = $('#login-email').value.trim();
    const password = $('#login-password').value;
    if (!email || !password) return showLogin('Enter your email and password.');
    btn.classList.add('is-loading');
    btn.disabled = true;
    try {
      const session = await login(email, password);
      setToken(session.token);
      $('#login-password').value = '';
    } catch (err) {
      btn.classList.remove('is-loading');
      btn.disabled = false;
      $('#login-password').value = '';
      return showLogin(err.message);
    }
  }
  btn.classList.add('is-loading');
  btn.disabled = true;
  await start();
  btn.classList.remove('is-loading');
  btn.disabled = false;
});
$('#login-mode').addEventListener('click', () => {
  setLoginMode(loginMode === 'staff' ? 'token' : 'staff');
  (loginMode === 'staff' ? $('#login-email') : $('#token')).focus();
});
$('#my-password').addEventListener('click', changeMyPassword);
$('#my-password-sheet').addEventListener('click', changeMyPassword);
$('#more-close').addEventListener('click', () => $('#more-dialog').close());
$('#more-nav').addEventListener('click', (e) => { if (e.target.closest('a')) $('#more-dialog').close(); });

$('#logout').addEventListener('click', () => signOut());
$('#refresh').addEventListener('click', async () => {
  try {
    state.meta = (await api('/meta')).data;
    renderBanner();
  } catch { /* the page render shows the error */ }
  render({ keepFocus: true });
});
$('#search').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#search-q').value.trim();
  navigate('/orders', q ? { q, dates: 'all' } : {});
});

// Delegated actions inside the page: retry, pagination, sorting, CSV.
$('#content').addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.action === 'retry') return render({ keepFocus: true });
  if (t.dataset.page) {
    setQuery({ page: t.dataset.page });
    return $('#page-title').focus();
  }
  if (t.dataset.sort) {
    const { query } = parseHash();
    const same = query.sort === t.dataset.sort;
    const dir = same ? (query.dir === 'asc' ? 'desc' : 'asc') : (t.dataset.sortDefault || 'desc');
    setQuery({ sort: t.dataset.sort, dir, page: '' });
  }
});
$('#page-actions').addEventListener('click', (e) => {
  if (!e.target.closest('#export') || !state.current || !state.current.view.csv) return;
  const { filename, rows } = state.current.view.csv(state.current.data, state.current.ctx);
  download(`${filename}-${kampalaDate()}.csv`, toCsv(rows));
  toast(`Exported ${rows.length - 1} ${rows.length === 2 ? 'row' : 'rows'}`);
});

window.addEventListener('hashchange', () => {
  if (!getToken() || $('#app').hidden) return;
  render();
});

buildNav();
buildRange();
if (getToken()) start();
else showLogin();
