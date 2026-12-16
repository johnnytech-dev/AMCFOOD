/**
 * Shared admin UI pieces: KPI cards, badges, tables that turn into cards on
 * phones, pagination, loading/empty/error states, dialogs and announcements.
 * Everything that renders data escapes it with esc().
 */
import { esc, pct, statusLabel, count as fmtCount } from './format.js';
import { sparkline } from './charts.js';

// ── Icons (inline SVG sprite in admin.html) ────────────────────────────────
export const icon = (name, cls = '') => `<svg class="icon${cls ? ` ${cls}` : ''}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;

// ── KPI card ───────────────────────────────────────────────────────────────
/**
 * kpi: { cur, prev, change: { delta, pct } }. format(v) → text.
 * upIsGood=false for numbers where a rise is bad. Direction is shown with an
 * arrow AND words, never colour alone.
 */
export function kpiCard({ label, kpi, format, upIsGood = true, spark, compare = 'previous period', hint }) {
  const ch = kpi && kpi.change ? kpi.change : { delta: 0, pct: null };
  let cls = 'flat';
  let text;
  if (!kpi || (Number(kpi.cur) === 0 && Number(kpi.prev) === 0)) text = 'No data yet';
  else if (ch.delta === 0) text = `No change vs ${compare}`;
  else {
    const up = ch.delta > 0;
    cls = up === upIsGood ? 'good' : 'bad';
    const amount = ch.pct === null ? `${up ? '+' : '−'}${format(Math.abs(ch.delta))}` : pct(Math.abs(ch.pct));
    text = `${up ? 'Up' : 'Down'} ${amount} vs ${compare}`;
  }
  const arrow = cls === 'flat' ? '' : icon(ch.delta > 0 ? 'arrow-up' : 'arrow-down', 'icon--sm');
  return `
    <article class="kpi">
      <h3 class="kpi__label">${esc(label)}</h3>
      <p class="kpi__value num">${esc(kpi ? format(kpi.cur) : '—')}</p>
      <p class="kpi__change kpi__change--${cls}">${arrow}<span>${esc(text)}</span></p>
      ${hint ? `<p class="kpi__hint">${esc(hint)}</p>` : ''}
      ${spark && spark.length > 1 && spark.some((v) => Number(v)) ? `<div class="kpi__spark">${sparkline(spark)}</div>` : ''}
    </article>`;
}

/** Simple stat tile without a comparison. */
export const statTile = (label, value, hint) => `
  <article class="kpi kpi--plain">
    <h3 class="kpi__label">${esc(label)}</h3>
    <p class="kpi__value num">${esc(value)}</p>
    ${hint ? `<p class="kpi__hint">${esc(hint)}</p>` : ''}
  </article>`;

// ── Badges ─────────────────────────────────────────────────────────────────
export const statusBadge = (s) => `<span class="badge badge--${esc(s)}">${esc(statusLabel(s))}</span>`;
const SEGMENTS = { new: 'New', repeat: 'Repeat', vip: 'VIP', lapsed: 'Lapsed' };
export const segmentBadge = (s) => `<span class="badge badge--seg-${esc(s)}">${esc(SEGMENTS[s] || s)}</span>`;
export const yesNo = (v) => (v ? `<span class="yes">${icon('check', 'icon--sm')}Yes</span>` : '<span class="muted">No</span>');
const STOCK = { ok: 'In stock', low: 'Low stock', out: 'Sold out', untracked: 'Not tracked' };
export const stockBadge = (s) => `<span class="badge badge--stock-${esc(s)}">${esc(STOCK[s] || s)}</span>`;

// ── Tables ─────────────────────────────────────────────────────────────────
/**
 * columns: [{ key, label, num, sort (server sort key), render(row) → HTML, className }]
 * On phones each row becomes a card, with column labels from data-label.
 * sort: { key, dir } marks the sorted column; headers with `sort` are buttons
 * carrying data-sort.
 */
export function dataTable({ columns, rows, caption, sort, rowClass, empty = 'No data yet' }) {
  if (!rows.length) return emptyState({ title: empty, compact: true });
  const head = columns.map((c) => {
    const sorted = sort && c.sort && sort.key === c.sort;
    const aria = sorted ? ` aria-sort="${sort.dir === 'asc' ? 'ascending' : 'descending'}"` : '';
    const inner = c.sort
      ? `<button type="button" class="th-sort" data-sort="${esc(c.sort)}">${esc(c.label)}${sorted ? icon(sort.dir === 'asc' ? 'arrow-up' : 'arrow-down', 'icon--sm') : icon('sort', 'icon--sm icon--faint')}</button>`
      : esc(c.label);
    return `<th scope="col"${c.num ? ' class="num"' : ''}${aria}>${inner}</th>`;
  }).join('');
  const body = rows.map((r) => `<tr${rowClass ? ` class="${esc(rowClass(r) || '')}"` : ''}>${columns.map((c) => `<td data-label="${esc(c.label)}"${c.num || c.className ? ` class="${c.num ? 'num ' : ''}${esc(c.className || '')}"` : ''}>${c.render ? c.render(r) : esc(r[c.key])}</td>`).join('')}</tr>`).join('');
  return `<div class="table-wrap"><table class="data data--cards">
      ${caption ? `<caption class="sr-only">${esc(caption)}</caption>` : ''}
      <thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

export function pagination(meta) {
  if (!meta || !meta.pages || meta.pages <= 1) {
    return meta && meta.total !== undefined ? `<p class="pager__info small muted">${fmtCount(meta.total)} ${meta.total === 1 ? 'result' : 'results'}</p>` : '';
  }
  const { page, pages, total } = meta;
  return `<nav class="pager" aria-label="Pages">
      <button type="button" class="btn btn--ghost btn--sm" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>${icon('chevron-left', 'icon--sm')}Previous</button>
      <p class="pager__info small">Page ${page} of ${pages} · ${fmtCount(total)} results</p>
      <button type="button" class="btn btn--ghost btn--sm" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next${icon('chevron-right', 'icon--sm')}</button>
    </nav>`;
}

// ── States ─────────────────────────────────────────────────────────────────
export function skeleton(kind = 'dashboard') {
  const kpis = `<div class="kpi-grid">${'<div class="kpi kpi--skeleton"><span class="sk sk--line"></span><span class="sk sk--big"></span><span class="sk sk--line sk--short"></span></div>'.repeat(4)}</div>`;
  const panel = '<div class="panel"><span class="sk sk--line sk--short"></span><span class="sk sk--block"></span></div>';
  const rows = `<div class="panel">${'<span class="sk sk--row"></span>'.repeat(8)}</div>`;
  if (kind === 'table') return `<div class="skeleton" aria-hidden="true">${rows}</div>`;
  if (kind === 'detail') return `<div class="skeleton" aria-hidden="true"><div class="grid-2">${panel}${panel}</div>${rows}</div>`;
  return `<div class="skeleton" aria-hidden="true">${kpis}<div class="grid-2">${panel}${panel}</div>${rows}</div>`;
}

export function emptyState({ title = 'No data yet', text = '', action = '', compact = false } = {}) {
  return `<div class="state${compact ? ' state--compact' : ''}">
      ${icon('inbox', 'icon--lg')}
      <p class="state__title">${esc(title)}</p>
      ${text ? `<p class="state__text">${text}</p>` : ''}
      ${action}
    </div>`;
}

export function errorState(message) {
  return `<div class="state state--error" role="alert">
      ${icon('alert', 'icon--lg')}
      <p class="state__title">Couldn't load this page</p>
      <p class="state__text">${esc(message)}</p>
      <button type="button" class="btn btn--brand btn--sm" data-action="retry">${icon('refresh', 'icon--sm')}Try again</button>
    </div>`;
}

export const notice = (html, kind = 'info') => `<div class="notice notice--${kind}" role="note">${icon(kind === 'warn' ? 'alert' : 'info', 'icon--sm')}<div>${html}</div></div>`;

// ── Live region and toast ──────────────────────────────────────────────────
export function announce(msg) {
  const el = document.getElementById('live');
  if (!el) return;
  el.textContent = '';
  setTimeout(() => { el.textContent = msg; }, 50);
}

let toastTimer;
export function toast(msg, kind = 'ok') {
  const el = document.getElementById('toast');
  el.className = `toast toast--${kind} is-visible`;
  el.innerHTML = `${icon(kind === 'error' ? 'alert' : 'check', 'icon--sm')}<span>${esc(msg)}</span>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-visible'), 4500);
}

// ── Dialogs (native <dialog>: modal, keeps focus inside, Escape closes) ─────
/**
 * Open a modal form. fieldsHtml is the form body; returns a Promise resolving
 * to the FormData-as-object on submit, or null when cancelled.
 * validate(values) may return an error message to keep the dialog open.
 */
export function formDialog({ title, body = '', fieldsHtml = '', submitLabel = 'Save', danger = false, validate }) {
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const dlg = document.createElement('dialog');
    dlg.className = 'dialog';
    dlg.setAttribute('aria-labelledby', 'dialog-title');
    dlg.innerHTML = `
      <form method="dialog" class="dialog__form" novalidate>
        <h2 id="dialog-title" class="dialog__title">${esc(title)}</h2>
        ${body ? `<div class="dialog__body">${body}</div>` : ''}
        ${fieldsHtml}
        <p class="dialog__error" role="alert" hidden></p>
        <div class="dialog__actions">
          <button type="button" class="btn btn--ghost" value="cancel" data-cancel>Cancel</button>
          <button type="submit" class="btn ${danger ? 'btn--danger' : 'btn--brand'}" value="ok">${esc(submitLabel)}</button>
        </div>
      </form>`;
    document.body.appendChild(dlg);
    const form = dlg.querySelector('form');
    const err = dlg.querySelector('.dialog__error');
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      dlg.close();
      dlg.remove();
      if (opener && opener.isConnected) opener.focus();
      resolve(value);
    };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    dlg.querySelector('[data-cancel]').addEventListener('click', () => finish(null));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const values = {};
      for (const el of form.elements) {
        if (!el.name) continue;
        values[el.name] = el.type === 'checkbox' ? el.checked : el.type === 'password' ? el.value : el.value.trim();
      }
      const problem = validate ? validate(values) : null;
      if (problem) {
        err.textContent = problem;
        err.hidden = false;
        return;
      }
      finish(values);
    });
    dlg.showModal();
    const first = form.querySelector('input:not([type=hidden]),select,textarea');
    (first || form.querySelector('[type=submit]')).focus();
  });
}

/** Yes/no confirmation. Resolves true or false. */
export async function confirmDialog({ title, body, confirmLabel = 'Confirm', danger = false }) {
  const r = await formDialog({ title, body, submitLabel: confirmLabel, danger });
  return r !== null;
}

// ── Printing (packing slips, run sheets) ───────────────────────────────────
export function printHtml(html, title) {
  const root = document.getElementById('print-root');
  root.innerHTML = html;
  const before = document.title;
  if (title) document.title = title;
  document.body.classList.add('is-printing');
  const done = () => {
    document.body.classList.remove('is-printing');
    root.innerHTML = '';
    document.title = before;
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
}

/** Download text as a file. */
export function download(filename, text, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
