'use strict';
/**
 * Pure functions behind the admin dashboards: date ranges in Kampala time,
 * bucketing, KPIs, customers, products, promos, subscriptions and delivery.
 *
 * No I/O here, so everything is unit tested (test/admin-metrics.test.js).
 * The SQL functions in supabase/migrations/*_admin_dashboards.sql compute the
 * same numbers in the database; these are the fallback until the migration
 * is run, and the reference the SQL is tested against.
 *
 * Definitions used everywhere:
 *   - Revenue and order counts exclude cancelled and refunded orders.
 *   - A customer is identified by lower-cased email, or phone when there is no email.
 *   - Dates are calendar days in Africa/Kampala (UTC+3 all year, no daylight saving).
 */

const KAMPALA_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const STATUSES = ['pending', 'confirmed', 'packing', 'shipped', 'delivered', 'cancelled', 'refunded'];
const NOT_REVENUE = new Set(['cancelled', 'refunded']);
const OPEN_STATUSES = new Set(['pending', 'confirmed', 'packing', 'shipped']);

/** Allowed next statuses. Cancel and refund need a reason (checked by the API). */
const STATUS_FLOW = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['packing', 'cancelled'],
  packing: ['shipped', 'cancelled'],
  shipped: ['delivered', 'refunded'],
  delivered: ['refunded'],
  cancelled: [],
  refunded: []
};

const nextStatuses = (status) => STATUS_FLOW[status] || [];
const canTransition = (from, to) => nextStatuses(from).includes(to);
const isRevenue = (o) => !NOT_REVENUE.has(o.status);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// ── Dates ──────────────────────────────────────────────────────────────────
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 'YYYY-MM-DD' of an instant, in Kampala. */
function kampalaDate(input) {
  const t = input instanceof Date ? input.getTime() : Date.parse(input);
  if (!Number.isFinite(t)) return null;
  return new Date(t + KAMPALA_OFFSET_MS).toISOString().slice(0, 10);
}

/** Start of a Kampala calendar day as a UTC instant. */
const kampalaStart = (date) => new Date(Date.parse(`${date}T00:00:00Z`) - KAMPALA_OFFSET_MS);

function addDays(date, n) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

function isValidDate(s) {
  return typeof s === 'string' && DATE_RE.test(s) && kampalaDate(`${s}T12:00:00Z`) === s;
}

/**
 * Resolve a date range (inclusive Kampala days) and the period just before it.
 * Accepts { preset: 'today'|'7d'|'30d'|'90d'|'month' } or { from, to }.
 * Defaults to the last 30 days. Ranges are capped at 3 years.
 */
function resolveRange(params = {}, now = new Date()) {
  const today = kampalaDate(now);
  let from;
  let to = today;
  const preset = String(params.preset || '');
  if (isValidDate(params.from) && isValidDate(params.to) && params.from <= params.to) {
    from = params.from;
    to = params.to;
  } else if (preset === 'today') from = today;
  else if (preset === '7d') from = addDays(today, -6);
  else if (preset === '90d') from = addDays(today, -89);
  else if (preset === 'month') from = `${today.slice(0, 8)}01`;
  else from = addDays(today, -29);
  if (daysBetween(from, to) > 3 * 366) from = addDays(to, -3 * 366);

  const days = daysBetween(from, to) + 1;
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(prevTo, -(days - 1));
  return {
    from,
    to,
    days,
    prevFrom,
    prevTo,
    // UTC instants: [fromTs, toTs) and [prevFromTs, prevToTs)
    fromTs: kampalaStart(from).toISOString(),
    toTs: kampalaStart(addDays(to, 1)).toISOString(),
    prevFromTs: kampalaStart(prevFrom).toISOString(),
    prevToTs: kampalaStart(from).toISOString(),
    bucket: chooseBucket(days)
  };
}

const chooseBucket = (days) => (days <= 45 ? 'day' : days <= 200 ? 'week' : 'month');

/** Bucket key for a Kampala date: the day, the Monday of its week, or the 1st of its month. */
function bucketKey(date, bucket) {
  if (bucket === 'month') return `${date.slice(0, 8)}01`;
  if (bucket === 'week') {
    const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
    return addDays(date, -((dow + 6) % 7));
  }
  return date;
}

/** Every bucket key from `from` to `to`, so charts show zero days too. */
function bucketKeys(from, to, bucket) {
  const keys = [];
  let k = bucketKey(from, bucket);
  const last = bucketKey(to, bucket);
  while (k <= last && keys.length < 2000) {
    keys.push(k);
    if (bucket === 'month') {
      const [y, m] = k.split('-').map(Number);
      k = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    } else k = addDays(k, bucket === 'week' ? 7 : 1);
  }
  return keys;
}

const inRange = (iso, fromTs, toTs) => {
  const t = Date.parse(iso);
  return t >= Date.parse(fromTs) && t < Date.parse(toTs);
};

// ── Customers ──────────────────────────────────────────────────────────────
/** Before the customer_phone column existed, checkout saved "address · Tel +256…". */
function phoneInAddress(address) {
  const m = String(address || '').match(/·\s*Tel\s*(\+?\d[\d\s]+)$/);
  return m ? m[1].replace(/\s/g, '') : '';
}

function customerKey(o) {
  const email = String(o.customer_email || '').trim().toLowerCase();
  if (email) return email;
  const phone = String(o.customer_phone || '').replace(/\s/g, '');
  return phone || null;
}

/** Map of customer key → first order time (ISO), from all non-cancelled orders. */
function firstOrderTimes(orders) {
  const first = new Map();
  for (const o of orders) {
    if (!isRevenue(o)) continue;
    const k = customerKey(o);
    if (!k) continue;
    const prev = first.get(k);
    if (!prev || Date.parse(o.created_at) < Date.parse(prev)) first.set(k, o.created_at);
  }
  return first;
}

// ── Lines ──────────────────────────────────────────────────────────────────
const lineTotal = (l) => num(l && l.lineTotal);
const lineQty = (l) => num(l && l.qty);
const isSubscriptionLine = (l) => !!l && (l.subscribe === true || /subscription/i.test(String(l.detail || '')));

/** Which catalog product a stored line is, for lines saved before ids were stored. */
function lineProduct(line, catalog) {
  if (!line || !catalog) return null;
  if (line.type === 'product' && line.id) return catalog.findProduct(line.id);
  if (line.type) return null;
  return catalog.products.find((p) => p.name === line.name) || null;
}

/** Variant of a product line: stored variantId, else matched on "4 fillets · 1.2 kg" in the detail. */
function lineVariant(line, product) {
  if (!product) return null;
  if (line.variantId) return product.variants.find((v) => v.id === line.variantId) || null;
  const detail = String(line.detail || '');
  return product.variants.find((v) => detail.startsWith(`${v.packCount} ${product.unit} · ${v.totalWeight}`)) || null;
}

/** Box size of a box line: custom size, curated box portions, or null. */
function boxInfo(line, catalog) {
  if (!line) return null;
  if (line.type === 'custom' || /^Custom (\d+)-portion box$/.test(line.name || '')) {
    const size = line.size || Number((line.name.match(/^Custom (\d+)/) || [])[1]) || null;
    return { kind: 'custom', size };
  }
  if (line.type === 'box') return { kind: 'curated', size: line.portions || null };
  if (!line.type && catalog) {
    const b = catalog.curatedBoxes.find((x) => x.name === line.name);
    if (b) return { kind: 'curated', size: b.portions };
  }
  return null;
}

// ── KPIs and overview ──────────────────────────────────────────────────────
function summarize(orders) {
  const valid = orders.filter(isRevenue);
  const revenue = valid.reduce((s, o) => s + num(o.total), 0);
  return { revenue, orders: valid.length, aov: valid.length ? Math.round(revenue / valid.length) : 0 };
}

/**
 * KPIs for one period.
 * periodOrders: orders created in the period. firstTimes: firstOrderTimes(all orders).
 * allOrders is used to count each customer's orders up to the end of the period.
 */
function periodKpis(periodOrders, allOrders, firstTimes, fromTs, toTs) {
  const s = summarize(periodOrders);
  const buyers = new Set(periodOrders.filter(isRevenue).map(customerKey).filter(Boolean));
  let newCustomers = 0;
  for (const [, t] of firstTimes) if (inRange(t, fromTs, toTs)) newCustomers++;
  const counts = new Map();
  for (const o of allOrders) {
    if (!isRevenue(o) || Date.parse(o.created_at) >= Date.parse(toTs)) continue;
    const k = customerKey(o);
    if (buyers.has(k)) counts.set(k, (counts.get(k) || 0) + 1);
  }
  let repeat = 0;
  for (const n of counts.values()) if (n > 1) repeat++;
  return {
    ...s,
    customers: buyers.size,
    newCustomers,
    repeatRate: buyers.size ? repeat / buyers.size : 0
  };
}

/** Change against the previous period: { delta, pct } (pct null when the previous value is 0). */
function change(cur, prev) {
  return { delta: cur - prev, pct: prev ? (cur - prev) / Math.abs(prev) : null };
}

/** Revenue and orders per bucket, every bucket present. */
function salesSeries(orders, range) {
  const keys = bucketKeys(range.from, range.to, range.bucket);
  const map = new Map(keys.map((k) => [k, { bucket: k, revenue: 0, orders: 0 }]));
  for (const o of orders) {
    if (!isRevenue(o)) continue;
    const d = kampalaDate(o.created_at);
    if (!d || d < range.from || d > range.to) continue;
    const row = map.get(bucketKey(d, range.bucket));
    if (!row) continue;
    row.revenue += num(o.total);
    row.orders += 1;
  }
  return [...map.values()];
}

function statusCounts(orders) {
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const o of orders) if (o.status in counts) counts[o.status]++;
  return STATUSES.map((status) => ({ status, orders: counts[status] }));
}

function zoneSales(orders, zones) {
  const rows = new Map(zones.map((z) => [z.id, { zone: z.id, label: z.short, orders: 0, revenue: 0, deliveryFees: 0 }]));
  for (const o of orders) {
    if (!isRevenue(o)) continue;
    const id = o.customer_zip;
    if (!rows.has(id)) rows.set(id, { zone: id || 'unknown', label: id || 'Unknown', orders: 0, revenue: 0, deliveryFees: 0 });
    const r = rows.get(id);
    r.orders++;
    r.revenue += num(o.total);
    r.deliveryFees += num(o.shipping);
  }
  return [...rows.values()];
}

/**
 * Order lines grouped for sales reports, in the same shape the SQL function
 * admin_line_sales() returns:
 *   { kind, product_id, variant_id, name, detail, units, revenue, orders }
 * kind is the line type ('product', 'box', 'addon', 'custom', null for lines
 * saved before types were stored) or 'portion' for one product's portions
 * inside custom boxes. detail is kept only for untyped lines (to find the variant).
 */
function lineGroups(orders) {
  const rows = new Map();
  const add = (g, units, revenue) => {
    const k = [g.kind, g.product_id, g.variant_id, g.name, g.detail].join('\u0000');
    const r = rows.get(k) || { ...g, units: 0, revenue: 0, orders: 0 };
    r.units += units;
    r.revenue += revenue;
    r.orders += 1;
    rows.set(k, r);
  };
  for (const o of orders) {
    if (!isRevenue(o)) continue;
    for (const l of Array.isArray(o.items) ? o.items : []) {
      if (!l || typeof l !== 'object') continue;
      const kind = typeof l.type === 'string' ? l.type : null;
      add({
        kind,
        product_id: l.id ? String(l.id) : null,
        variant_id: l.variantId ? String(l.variantId) : null,
        name: l.name ? String(l.name) : 'Unknown',
        detail: kind ? null : (l.detail ?? null)
      }, lineQty(l), lineTotal(l));
      if (kind === 'custom' && l.portions && typeof l.portions === 'object') {
        for (const [pid, n] of Object.entries(l.portions)) {
          add({ kind: 'portion', product_id: pid, variant_id: null, name: null, detail: null }, num(n) * lineQty(l), 0);
        }
      }
    }
  }
  return [...rows.values()];
}

/** Units and revenue per line name (products, boxes, add-ons), best first. */
function itemSalesFromGroups(groups) {
  const rows = new Map();
  for (const g of groups) {
    if (g.kind === 'portion') continue;
    const name = String(g.name || 'Unknown');
    const r = rows.get(name) || { name, units: 0, revenue: 0, orders: 0 };
    r.units += num(g.units);
    r.revenue += num(g.revenue);
    r.orders += num(g.orders);
    rows.set(name, r);
  }
  return [...rows.values()].sort((a, b) => b.revenue - a.revenue || b.units - a.units || (a.name < b.name ? -1 : 1));
}

/**
 * Units and revenue per catalog product variant. Portions in custom boxes are
 * counted separately (portionsInBoxes, on the product's first variant row)
 * because a box is priced as a whole.
 */
function productSalesFromGroups(groups, catalog) {
  const rows = new Map();
  const key = (pid, vid) => `${pid}|${vid}`;
  for (const p of catalog.products) {
    for (const v of p.variants) rows.set(key(p.id, v.id), { productId: p.id, variantId: v.id, units: 0, revenue: 0, portionsInBoxes: 0 });
  }
  for (const g of groups) {
    if (g.kind === 'portion') {
      const p = catalog.findProduct(g.product_id);
      if (p) rows.get(key(p.id, p.variants[0].id)).portionsInBoxes += num(g.units);
      continue;
    }
    const line = { type: g.kind || undefined, id: g.product_id, variantId: g.variant_id, name: g.name, detail: g.detail };
    const p = lineProduct(line, catalog);
    const v = lineVariant(line, p);
    if (!p || !v) continue;
    const r = rows.get(key(p.id, v.id));
    r.units += num(g.units);
    r.revenue += num(g.revenue);
  }
  return [...rows.values()];
}

const itemSales = (orders) => itemSalesFromGroups(lineGroups(orders));
const productSales = (orders, catalog) => productSalesFromGroups(lineGroups(orders), catalog);

/** Alerts for the overview. */
function alerts(openOrders, stockRows, now = new Date()) {
  const today = kampalaDate(now);
  const dayAgo = now.getTime() - DAY_MS;
  const stuck = openOrders.filter((o) => (o.status === 'pending' || o.status === 'packing')
    && Date.parse(o.updated_at || o.created_at) < dayAgo);
  const dueToday = openOrders.filter((o) => OPEN_STATUSES.has(o.status) && o.estimated_arrival === today);
  const lowStock = (stockRows || []).filter((s) => s.on_hand !== null && s.on_hand !== undefined && Number(s.on_hand) <= Number(s.low_threshold || 0));
  return { stuck, dueToday, lowStock };
}

// ── Customers list ─────────────────────────────────────────────────────────
/**
 * One row per customer from their orders. VIP: top 10% by lifetime spend
 * (at least one customer when there are any). Lapsed: no order in 60 days.
 * Segment precedence: vip, lapsed, repeat, new.
 */
function buildCustomers(orders, subscriberEmails, now = new Date()) {
  const map = new Map();
  const sorted = [...orders].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  for (const o of sorted) {
    const k = customerKey(o);
    if (!k) continue;
    let c = map.get(k);
    if (!c) {
      c = { key: k, name: '', email: '', phone: '', zone: '', orders: 0, cancelled: 0, spend: 0, firstOrder: null, lastOrder: null };
      map.set(k, c);
    }
    // Latest order wins for contact details.
    c.name = o.customer_name || c.name;
    c.email = String(o.customer_email || c.email || '').toLowerCase();
    c.phone = o.customer_phone || phoneInAddress(o.customer_address) || c.phone;
    c.zone = o.customer_zip || c.zone;
    if (!isRevenue(o)) {
      c.cancelled++;
      continue;
    }
    c.orders++;
    c.spend += num(o.total);
    c.firstOrder = c.firstOrder || o.created_at;
    c.lastOrder = o.created_at;
  }
  const list = [...map.values()].filter((c) => c.orders > 0);
  const spends = list.map((c) => c.spend).sort((a, b) => b - a);
  const vipCount = list.length ? Math.max(1, Math.ceil(list.length * 0.1)) : 0;
  const vipThreshold = vipCount ? spends[vipCount - 1] : null;
  const lapsedBefore = now.getTime() - 60 * DAY_MS;
  const subs = subscriberEmails instanceof Set ? subscriberEmails : new Set(subscriberEmails || []);
  for (const c of list) {
    c.subscriber = !!c.email && subs.has(c.email);
    if (vipThreshold !== null && c.spend >= vipThreshold && c.spend > 0) c.segment = 'vip';
    else if (Date.parse(c.lastOrder) < lapsedBefore) c.segment = 'lapsed';
    else if (c.orders > 1) c.segment = 'repeat';
    else c.segment = 'new';
  }
  return { customers: list, vipThreshold };
}

// ── Promotions ─────────────────────────────────────────────────────────────
function promoUsage(orders) {
  const rows = new Map();
  for (const o of orders) {
    if (!isRevenue(o) || !o.promo_code) continue;
    const code = String(o.promo_code).toUpperCase();
    const r = rows.get(code) || { code, orders: 0, discount: 0, revenue: 0 };
    r.orders++;
    r.discount += num(o.discount);
    r.revenue += num(o.total);
    rows.set(code, r);
  }
  return [...rows.values()].sort((a, b) => b.revenue - a.revenue);
}

/** Promo row from the promo_codes table → the promo object quote() understands, or null if not usable now. */
function promoFromRow(row, now = new Date()) {
  if (!row || !row.is_active) return null;
  const t = now.getTime();
  if (row.starts_at && Date.parse(row.starts_at) > t) return null;
  if (row.expires_at && Date.parse(row.expires_at) <= t) return null;
  if (row.max_uses !== null && row.max_uses !== undefined && num(row.times_used) >= num(row.max_uses)) return null;
  const code = String(row.code).toUpperCase();
  const value = num(row.discount_value);
  const promo = { minSubtotal: num(row.min_subtotal) || 0, firstOrderOnly: !!row.first_order_only };
  if (row.discount_type === 'percent' && value > 0 && value <= 100) {
    Object.assign(promo, { percent: value, label: `${code} · ${value}% off` });
  } else if (row.discount_type === 'fixed' && value > 0) {
    Object.assign(promo, { amount: Math.round(value), label: `${code} · UGX ${Math.round(value).toLocaleString('en-US')} off` });
  } else if (row.discount_type === 'free_shipping') {
    Object.assign(promo, { freeShipping: true, label: `${code} · free delivery` });
  } else return null;
  return promo;
}

// ── Subscriptions (derived from orders) ────────────────────────────────────
const SUB_INTERVAL_DAYS = 14;
const SUB_GRACE_DAYS = 28; // no new subscription order for 4 weeks = lapsed

/**
 * Derive subscriptions from orders with subscription lines. One subscription
 * per customer and box. Active while the latest order with that box is under
 * 28 days old and not cancelled or refunded.
 */
function deriveSubscriptions(orders, catalog, range, now = new Date()) {
  const subs = new Map();
  const sorted = [...orders].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  for (const o of sorted) {
    for (const l of Array.isArray(o.items) ? o.items : []) {
      if (!isSubscriptionLine(l)) continue;
      const k = `${customerKey(o)}|${l.name}`;
      const s = subs.get(k) || { key: k, customer: o.customer_name || '', email: o.customer_email || '', box: l.name, started: o.created_at, orders: 0 };
      s.orders++;
      s.last = o;
      s.lastLine = l;
      subs.set(k, s);
    }
  }
  const nowMs = now.getTime();
  const rows = [];
  for (const s of subs.values()) {
    const o = s.last;
    const ageDays = (nowMs - Date.parse(o.created_at)) / DAY_MS;
    const status = !isRevenue(o) ? 'cancelled' : ageDays > SUB_GRACE_DAYS ? 'lapsed' : 'active';
    const base = o.estimated_arrival && isValidDate(o.estimated_arrival) ? o.estimated_arrival : kampalaDate(o.created_at);
    let next = addDays(base, SUB_INTERVAL_DAYS);
    const today = kampalaDate(now);
    while (status === 'active' && next < today) next = addDays(next, SUB_INTERVAL_DAYS);
    const info = boxInfo(s.lastLine, catalog) || { kind: 'curated', size: null };
    const perDelivery = lineTotal(s.lastLine);
    rows.push({
      key: s.key,
      customer: s.customer,
      email: s.email,
      box: s.box,
      kind: info.kind,
      size: info.size,
      status,
      orders: s.orders,
      started: s.started,
      lastOrder: o.created_at,
      nextDelivery: status === 'active' ? next : null,
      perDelivery,
      monthly: status === 'active' ? Math.round((perDelivery * 26) / 12) : 0,
      endedAt: status === 'active' ? null : new Date(Date.parse(o.created_at) + (isRevenue(o) ? SUB_GRACE_DAYS * DAY_MS : 0)).toISOString()
    });
  }
  const active = rows.filter((r) => r.status === 'active');
  const today = kampalaDate(now);
  const horizon = addDays(today, 14);
  const { ended: endedInRange, base: churnBase } = churn(rows.map((r) => ({ start: r.started, end: r.endedAt })), range);
  const mix = boxMix(active);
  return {
    rows,
    counts: {
      active: active.length,
      paused: 0,
      cancelled: rows.filter((r) => r.status === 'cancelled').length,
      lapsed: rows.filter((r) => r.status === 'lapsed').length
    },
    mrr: active.reduce((s, r) => s + r.monthly, 0),
    churn: { ended: endedInRange, base: churnBase, rate: churnBase ? endedInRange / churnBase : null },
    upcoming: active.filter((r) => r.nextDelivery && r.nextDelivery <= horizon).sort((a, b) => (a.nextDelivery < b.nextDelivery ? -1 : 1)),
    mix
  };
}

/**
 * Churn over a range: subscriptions that ended in it, out of all that were
 * running at some point in it (alive at the start, or started during it).
 * spans: [{ start, end }] with ISO times; end null while running.
 */
function churn(spans, range) {
  const from = Date.parse(range.fromTs);
  const to = Date.parse(range.toTs);
  const running = spans.filter((s) => Date.parse(s.start) < to && (!s.end || Date.parse(s.end) >= from));
  const ended = running.filter((s) => s.end && Date.parse(s.end) >= from && Date.parse(s.end) < to).length;
  return { ended, base: running.length };
}

/** Active subscriptions by box kind and by portions: { curated, custom, sizes: { '6': n, '12': n } }. */
function boxMix(active) {
  const mix = { curated: 0, custom: 0, sizes: {} };
  for (const r of active) {
    mix[r.kind === 'custom' ? 'custom' : 'curated']++;
    const k = r.size ? String(r.size) : 'unknown';
    mix.sizes[k] = (mix.sizes[k] || 0) + 1;
  }
  return mix;
}

// ── Delivery ───────────────────────────────────────────────────────────────
/** Open orders due from today to today+6, grouped by date, then zone. */
function deliveryPlan(orders, zones, now = new Date()) {
  const today = kampalaDate(now);
  const end = addDays(today, 6);
  const days = [];
  for (let i = 0; i <= 6; i++) days.push(addDays(today, i));
  const zoneIds = zones.map((z) => z.id);
  const plan = days.map((date) => ({
    date,
    zones: zones.map((z) => ({ zone: z.id, label: z.short, orders: [] })).concat([{ zone: 'other', label: 'Other', orders: [] }])
  }));
  const overdue = [];
  for (const o of orders) {
    if (!OPEN_STATUSES.has(o.status)) continue;
    const d = o.estimated_arrival;
    if (!isValidDate(d)) continue;
    if (d < today) {
      overdue.push(o);
      continue;
    }
    if (d > end) continue;
    const day = plan[daysBetween(today, d)];
    const zi = zoneIds.indexOf(o.customer_zip);
    day.zones[zi === -1 ? day.zones.length - 1 : zi].orders.push(o);
  }
  for (const day of plan) day.zones = day.zones.filter((z) => z.zone !== 'other' || z.orders.length);
  return { today, days: plan, overdue };
}

/** On-time rate: delivered orders with delivered_at on or before the estimated day. */
function onTimeRate(orders) {
  const delivered = orders.filter((o) => o.status === 'delivered' && o.delivered_at && isValidDate(o.estimated_arrival));
  const onTime = delivered.filter((o) => kampalaDate(o.delivered_at) <= o.estimated_arrival).length;
  return { delivered: delivered.length, onTime, rate: delivered.length ? onTime / delivered.length : null };
}

// ── Marketing ──────────────────────────────────────────────────────────────
/** Signups per bucket, and how many subscribers went on to order. */
function marketing(subscribers, orders, range) {
  const keys = bucketKeys(range.from, range.to, range.bucket);
  const series = new Map(keys.map((k) => [k, { bucket: k, signups: 0 }]));
  for (const s of subscribers) {
    const d = kampalaDate(s.subscribed_at);
    if (!d || d < range.from || d > range.to) continue;
    const row = series.get(bucketKey(d, range.bucket));
    if (row) row.signups++;
  }
  const byEmail = new Map(); // email → order times, oldest first
  for (const o of orders) {
    if (!isRevenue(o)) continue;
    const e = String(o.customer_email || '').toLowerCase();
    if (!e) continue;
    if (!byEmail.has(e)) byEmail.set(e, []);
    byEmail.get(e).push(Date.parse(o.created_at));
  }
  for (const list of byEmail.values()) list.sort((a, b) => a - b);
  let converted = 0;
  const rows = subscribers.map((s) => {
    const times = byEmail.get(String(s.email || '').toLowerCase()) || [];
    // Conversion counts only orders placed after signing up.
    const after = times.find((t) => t >= Date.parse(s.subscribed_at));
    if (after !== undefined) converted++;
    return { ...s, ordered: times.length > 0, firstOrderAfterSignup: after !== undefined ? new Date(after).toISOString() : null };
  });
  const inPeriod = subscribers.filter((s) => inRange(s.subscribed_at, range.fromTs, range.toTs)).length;
  return {
    rows,
    series: [...series.values()],
    total: subscribers.length,
    inPeriod,
    promoSent: subscribers.filter((s) => s.promo_sent).length,
    converted,
    conversionRate: subscribers.length ? converted / subscribers.length : null
  };
}

module.exports = {
  KAMPALA_OFFSET_MS,
  STATUSES,
  STATUS_FLOW,
  OPEN_STATUSES,
  nextStatuses,
  canTransition,
  isRevenue,
  kampalaDate,
  kampalaStart,
  addDays,
  daysBetween,
  isValidDate,
  resolveRange,
  chooseBucket,
  bucketKey,
  bucketKeys,
  customerKey,
  firstOrderTimes,
  isSubscriptionLine,
  lineProduct,
  lineVariant,
  boxInfo,
  summarize,
  periodKpis,
  change,
  salesSeries,
  statusCounts,
  zoneSales,
  lineGroups,
  itemSalesFromGroups,
  productSalesFromGroups,
  itemSales,
  productSales,
  alerts,
  buildCustomers,
  promoUsage,
  promoFromRow,
  deriveSubscriptions,
  churn,
  boxMix,
  deliveryPlan,
  onTimeRate,
  marketing
};
