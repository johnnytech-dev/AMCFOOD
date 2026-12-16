/**
 * Small inline-SVG charts, no library.
 *
 *   lineChart / columnChart: time series. Drawn at their real width (and
 *     redrawn on resize) so text never scales. Hover, touch or arrow keys
 *     show a crosshair and tooltip; "View as table" swaps in a data table.
 *   barList: labelled horizontal bars in HTML, values printed as text.
 *   sparkline: a tiny trend line for KPI cards (decorative, aria-hidden).
 *
 * One series per chart, one hue: sea teal for the data, coral only for the
 * active mark. Every chart has a text summary for screen readers.
 * Charts handle 0, 1 and many points.
 */
import { esc } from './format.js';

const registry = new Map();
let seq = 0;

/** Forget charts from the previous page render. */
export function resetCharts() {
  for (const spec of registry.values()) if (spec.observer) spec.observer.disconnect();
  registry.clear();
}

/** Nice axis ticks from 0 to at least max: about 4 steps of 1, 2, 2.5 or 5 × 10^n. */
export function niceTicks(max, { integer = false, steps = 4 } = {}) {
  if (!(max > 0)) return [0, 1];
  const raw = max / steps;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  let step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow;
  if (integer) step = Math.max(1, Math.ceil(step));
  const count = Math.max(1, Math.ceil(max / step - 1e-9));
  return Array.from({ length: count + 1 }, (_, i) => Math.round(i * step * 1e6) / 1e6);
}

function figure(kind, spec) {
  // Nothing to draw (no points, or every value 0): say so instead of a flat line.
  if (!spec.points.some((p) => Number(p.value))) {
    return `
    <figure class="chart">
      <div class="chart__head"><figcaption class="chart__title">${esc(spec.title)}</figcaption></div>
      <p class="empty-inline">No data yet</p>
    </figure>`;
  }
  const id = `chart-${++seq}`;
  registry.set(id, { kind, ...spec });
  const rows = spec.points.map((p) => `<tr><th scope="row">${esc(p.label)}</th><td class="num">${esc(spec.format(p.value))}</td>${(p.extra || []).map((e) => `<td class="num">${esc(e.value)}</td>`).join('')}</tr>`).join('');
  const extraHeads = (spec.points[0] && spec.points[0].extra ? spec.points[0].extra : []).map((e) => `<th scope="col" class="num">${esc(e.label)}</th>`).join('');
  return `
    <figure class="chart" data-chart="${id}">
      <div class="chart__head">
        <figcaption class="chart__title" id="${id}-title">${esc(spec.title)}</figcaption>
        <button type="button" class="chart__toggle" data-chart-toggle aria-pressed="false">View as table</button>
      </div>
      <div class="chart__plot" tabindex="0" role="img" aria-labelledby="${id}-title ${id}-summary" style="height:${spec.height || 220}px">
        <div class="chart__tip" aria-live="polite" hidden></div>
      </div>
      <p class="sr-only" id="${id}-summary">${esc(spec.summary || '')} Use the left and right arrow keys to read each value.</p>
      <div class="chart__table table-wrap" hidden>
        <table class="data data--compact">
          <caption class="sr-only">${esc(spec.title)}</caption>
          <thead><tr><th scope="col">${esc(spec.xLabel || 'Date')}</th><th scope="col" class="num">${esc(spec.yLabel || 'Value')}</th>${extraHeads}</tr></thead>
          <tbody>${rows || '<tr><td colspan="2">No data yet</td></tr>'}</tbody>
        </table>
      </div>
    </figure>`;
}

/**
 * points: [{ label (tooltip/table), tick (axis), value, extra: [{label, value}] }]
 * format(v): value text; axisFormat(v): short axis text; integer: whole-number axis.
 */
export const lineChart = (spec) => figure('line', spec);
export const columnChart = (spec) => figure('columns', spec);

/**
 * Horizontal bars with the value printed. rows: [{ label, value, display, sub, href }].
 * Bars are scaled to the largest value (or `max`, to compare two lists); zero rows still show their label.
 */
export function barList({ title, rows, summary, emptyText = 'No data yet', max: scaleMax }) {
  const max = scaleMax || Math.max(0, ...rows.map((r) => Number(r.value) || 0));
  const body = rows.length
    ? `<ul class="hbars">${rows.map((r) => {
      const w = max > 0 ? Math.max(0, (Number(r.value) || 0) / max) * 100 : 0;
      const label = r.href ? `<a href="${esc(r.href)}">${esc(r.label)}</a>` : esc(r.label);
      return `<li class="hbar">
          <div class="hbar__label">${label}${r.sub ? `<span class="hbar__sub">${esc(r.sub)}</span>` : ''}</div>
          <div class="hbar__value num">${esc(r.display)}</div>
          <div class="hbar__track" aria-hidden="true"><span style="width:${w.toFixed(2)}%"></span></div>
        </li>`;
    }).join('')}</ul>`
    : `<p class="empty-inline">${esc(emptyText)}</p>`;
  return `<figure class="chart chart--bars">
      <div class="chart__head"><figcaption class="chart__title">${esc(title)}</figcaption></div>
      ${summary ? `<p class="sr-only">${esc(summary)}</p>` : ''}
      ${body}
    </figure>`;
}

/** Decorative trend line for a KPI card. */
export function sparkline(values) {
  const v = (values || []).map((x) => Number(x) || 0);
  if (v.length < 2) return '';
  const max = Math.max(...v);
  const min = Math.min(0, ...v);
  const span = max - min || 1;
  const pts = v.map((y, i) => `${((i / (v.length - 1)) * 100).toFixed(2)},${(26 - ((y - min) / span) * 24).toFixed(2)}`);
  return `<svg class="spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <polyline points="${pts.join(' ')}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>
    </svg>`;
}

// ── Drawing ────────────────────────────────────────────────────────────────
const SVG_NS = 'http://www.w3.org/2000/svg';

function draw(fig) {
  const spec = registry.get(fig.dataset.chart);
  const plot = fig.querySelector('.chart__plot');
  if (!spec || !plot) return;
  const W = Math.floor(plot.clientWidth);
  const H = spec.height || 220;
  if (W < 40) return;
  const pts = spec.points;
  const n = pts.length;
  const values = pts.map((p) => Number(p.value) || 0);
  const ticks = niceTicks(Math.max(0, ...values), { integer: spec.integer });
  const top = ticks[ticks.length - 1] || 1;
  const axis = spec.axisFormat || spec.format;
  const labelW = Math.max(...ticks.map((t) => String(axis(t)).length)) * 7 + 12;
  const m = { l: Math.min(labelW, W * 0.35), r: 12, t: 12, b: 28 };
  const pw = Math.max(10, W - m.l - m.r);
  const ph = H - m.t - m.b;
  const y = (v) => m.t + ph - (v / top) * ph;

  let xs;
  let band = 0;
  if (spec.kind === 'columns') {
    band = pw / Math.max(1, n);
    xs = pts.map((_, i) => m.l + band * i + band / 2);
  } else {
    xs = pts.map((_, i) => (n === 1 ? m.l + pw / 2 : m.l + (i * pw) / (n - 1)));
  }

  const out = [];
  out.push(`<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true" focusable="false">`);
  // Grid and y labels
  for (const t of ticks) {
    const yy = y(t).toFixed(1);
    out.push(`<line class="gridline${t === 0 ? ' gridline--base' : ''}" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/>`);
    out.push(`<text class="axis" x="${m.l - 8}" y="${yy}" dy="0.32em" text-anchor="end">${esc(axis(t))}</text>`);
  }
  // x labels: as many as fit
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(pw / 64))));
  pts.forEach((p, i) => {
    if (i % every !== 0 && !(n <= 2)) return;
    const anchor = spec.kind === 'columns' || n === 1 ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
    out.push(`<text class="axis" x="${xs[i].toFixed(1)}" y="${H - 8}" text-anchor="${anchor}">${esc(p.tick || p.label)}</text>`);
  });

  if (spec.kind === 'columns') {
    const bw = Math.max(2, Math.min(band - 2, 40));
    pts.forEach((p, i) => {
      const v = values[i];
      if (v <= 0) return;
      const x0 = xs[i] - bw / 2;
      const y0 = y(v);
      const h = m.t + ph - y0;
      const r = Math.min(4, bw / 2, h);
      out.push(`<path class="col" data-i="${i}" d="M${x0},${m.t + ph} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x0 + bw - r} Q${x0 + bw},${y0} ${x0 + bw},${y0 + r} V${m.t + ph} Z"/>`);
    });
  } else if (n > 0) {
    const line = xs.map((x, i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y(values[i]).toFixed(1)}`).join(' ');
    if (n > 1) {
      out.push(`<path class="area" d="${line} L${xs[n - 1].toFixed(1)},${m.t + ph} L${xs[0].toFixed(1)},${m.t + ph} Z"/>`);
      out.push(`<path class="line" d="${line}"/>`);
    } else {
      out.push(`<circle class="dot" cx="${xs[0].toFixed(1)}" cy="${y(values[0]).toFixed(1)}" r="4"/>`);
    }
  }
  out.push(`<line class="crosshair" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" hidden/>`);
  out.push(`<circle class="marker" r="5" cx="0" cy="0" hidden/>`);
  out.push('</svg>');

  const old = plot.querySelector('svg');
  if (old) old.remove();
  plot.insertAdjacentHTML('afterbegin', out.join(''));
  spec.geo = { xs, ys: values.map(y), band, m, W };
  if (spec.active !== undefined && spec.active !== null) setActive(fig, spec.active);
}

function setActive(fig, i) {
  const spec = registry.get(fig.dataset.chart);
  if (!spec || !spec.geo || !spec.points.length) return;
  const idx = Math.max(0, Math.min(spec.points.length - 1, i));
  spec.active = idx;
  const svg = fig.querySelector('svg');
  const tip = fig.querySelector('.chart__tip');
  const x = spec.geo.xs[idx];
  const p = spec.points[idx];
  if (svg) {
    const ch = svg.querySelector('.crosshair');
    if (spec.kind === 'line') {
      ch.setAttribute('x1', x);
      ch.setAttribute('x2', x);
      ch.removeAttribute('hidden');
      const mk = svg.querySelector('.marker');
      mk.setAttribute('cx', x);
      mk.setAttribute('cy', spec.geo.ys[idx]);
      mk.removeAttribute('hidden');
    }
    svg.querySelectorAll('.col').forEach((c) => c.classList.toggle('is-active', Number(c.dataset.i) === idx));
  }
  tip.innerHTML = `<span class="chart__tip-label">${esc(p.label)}</span><strong>${esc(spec.format(p.value))}</strong>${(p.extra || []).map((e) => `<span>${esc(e.label)}: ${esc(e.value)}</span>`).join('')}`;
  tip.hidden = false;
  const tw = tip.offsetWidth;
  const left = Math.max(0, Math.min(spec.geo.W - tw, x - tw / 2));
  tip.style.left = `${left}px`;
}

function clearActive(fig) {
  const spec = registry.get(fig.dataset.chart);
  if (spec) spec.active = null;
  const svg = fig.querySelector('svg');
  if (svg) {
    svg.querySelectorAll('.crosshair,.marker').forEach((el) => el.setAttribute('hidden', ''));
    svg.querySelectorAll('.col.is-active').forEach((c) => c.classList.remove('is-active'));
  }
  const tip = fig.querySelector('.chart__tip');
  if (tip) tip.hidden = true;
}

function indexAt(spec, clientX, plot) {
  const g = spec.geo;
  if (!g || !g.xs.length) return null;
  const x = clientX - plot.getBoundingClientRect().left;
  let best = 0;
  for (let i = 1; i < g.xs.length; i++) if (Math.abs(g.xs[i] - x) < Math.abs(g.xs[best] - x)) best = i;
  return best;
}

/** Draw every chart inside root and wire up hover, touch, keyboard and the table toggle. */
export function mountCharts(root) {
  root.querySelectorAll('[data-chart]').forEach((fig) => {
    const spec = registry.get(fig.dataset.chart);
    const plot = fig.querySelector('.chart__plot');
    if (!spec || !plot) return;
    draw(fig);
    let frame = 0;
    spec.observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => draw(fig));
    });
    spec.observer.observe(plot);

    plot.addEventListener('pointermove', (e) => {
      const i = indexAt(spec, e.clientX, plot);
      if (i !== null) setActive(fig, i);
    });
    plot.addEventListener('pointerdown', (e) => {
      const i = indexAt(spec, e.clientX, plot);
      if (i !== null) setActive(fig, i);
    });
    plot.addEventListener('pointerleave', () => {
      if (document.activeElement !== plot) clearActive(fig);
    });
    plot.addEventListener('focus', () => {
      if (spec.points.length) setActive(fig, spec.active ?? spec.points.length - 1);
    });
    plot.addEventListener('blur', () => clearActive(fig));
    plot.addEventListener('keydown', (e) => {
      const n = spec.points.length;
      if (!n) return;
      const cur = spec.active ?? n - 1;
      const next = { ArrowLeft: cur - 1, ArrowRight: cur + 1, Home: 0, End: n - 1 }[e.key];
      if (next !== undefined) {
        e.preventDefault();
        setActive(fig, next);
      } else if (e.key === 'Escape') clearActive(fig);
    });
    const toggle = fig.querySelector('[data-chart-toggle]');
    toggle.addEventListener('click', () => {
      const showTable = toggle.getAttribute('aria-pressed') !== 'true';
      toggle.setAttribute('aria-pressed', String(showTable));
      toggle.textContent = showTable ? 'View as chart' : 'View as table';
      fig.querySelector('.chart__table').hidden = !showTable;
      plot.hidden = showTable;
      if (!showTable) draw(fig);
    });
  });
}
