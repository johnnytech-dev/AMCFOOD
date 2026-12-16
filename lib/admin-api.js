'use strict';
/**
 * Admin API, mounted at /api/admin behind requireAdmin (see server.js).
 *
 * Responses: { success: true, data, meta } or { success: false, message }.
 * Date ranges: ?preset=today|7d|30d|90d|month or ?from=YYYY-MM-DD&to=YYYY-MM-DD
 * (Kampala days, inclusive). Lists take ?page, ?pageSize and ?q.
 *
 * Reports use the SQL functions from supabase/migrations/*_admin_dashboards.sql
 * when the migration has been run. Before that, or if a function fails, the
 * same numbers are computed here from the orders table (lib/admin-metrics.js).
 * Changes (status, stock, promos, reviews) need the migration, because each
 * one is written to admin_audit_log.
 */
const express = require('express');
const M = require('./admin-metrics.js');
const A = require('./auth.js');
const { writeAudit } = require('./audit.js');

const ORDER_ID_RE = /^AMC-[A-Z0-9-]{1,24}$/i;
const PROMO_CODE_RE = /^[A-Z0-9_-]{3,24}$/;
const PAGE_MAX = 100;

const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v, min, max, fallback) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};
const has = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);

/** Search text safe inside a PostgREST filter value and an ILIKE pattern. */
const cleanQuery = (q) => str(q, 80).replace(/[^\p{L}\p{N}@.+\-_' ]/gu, ' ').replace(/[%_]/g, ' ').replace(/\s+/g, ' ').trim();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function createAdminApi({ getSupabase, catalog, rateLimit, store, auth, expiry }) {
  const router = express.Router();
  const writeLimit = rateLimit(60, 60_000);

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!getSupabase()) return res.status(503).json({ success: false, message: 'Database not connected. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.' });
    next();
  });

  const db = () => getSupabase();
  const ok = (res, data, meta = {}) => res.json({ success: true, data, meta });
  const wrap = (fn) => (req, res) => fn(req, res).catch((err) => {
    const known = err instanceof HttpError;
    if (!known || err.status >= 500) console.error('Admin API error:', req.method, req.originalUrl, err.message);
    res.status(known ? err.status : 500).json({ success: false, message: known ? err.message : `Server error: ${err.message}` });
  });
  const check = ({ data, error, count }) => {
    if (error) throw new HttpError(500, `Database error: ${error.message}`);
    return count === undefined || count === null ? data : { data, count };
  };

  // ── Has the migration been run? (cached for a minute) ─────────────────────
  let migration = { at: 0, ok: false };
  async function migrated() {
    if (Date.now() - migration.at < 60_000) return migration.ok;
    const { error } = await db().from('admin_audit_log').select('id').limit(1);
    migration = { at: Date.now(), ok: !error };
    return migration.ok;
  }
  async function requireMigration() {
    if (!(await migrated())) {
      throw new HttpError(503, 'Changes need the admin migration. Run supabase/migrations/20261216_admin_dashboards.sql in the Supabase SQL Editor.');
    }
  }

  /** Call a reporting function; null (with a log line) if it fails, so callers fall back. */
  async function rpc(name, args) {
    if (!(await migrated())) return null;
    const { data, error } = await db().rpc(name, args);
    if (error) {
      console.warn(`SQL function ${name} failed, computing from orders instead:`, error.message);
      return null;
    }
    return data;
  }

  /** Every row of a query, 1000 at a time (PostgREST's page limit). */
  async function fetchAll(build, cap = 50_000) {
    const rows = [];
    for (let from = 0; from < cap; from += 1000) {
      const data = check(await build().range(from, from + 999));
      rows.push(...data);
      if (data.length < 1000) break;
    }
    return rows;
  }

  const ordersBetween = (fromTs, toTs) => fetchAll(() => db().from('orders').select('*')
    .gte('created_at', fromTs).lt('created_at', toTs).order('created_at', { ascending: true }));
  const allOrders = () => fetchAll(() => db().from('orders').select('*').order('created_at', { ascending: true }));

  async function audit(req, action, target, before, after) {
    const { error } = await writeAudit(db(), { action, target, before: before ?? null, after: after ?? null, ip: req.ip, actor: A.actorName(req.admin) });
    if (error) console.error('Audit log write failed:', action, target, error.message);
  }

  const rangeMeta = (r) => ({ from: r.from, to: r.to, days: r.days, prevFrom: r.prevFrom, prevTo: r.prevTo, bucket: r.bucket, timeZone: 'Africa/Kampala' });
  const zoneLabel = (id) => (catalog.findZone(id) || {}).short || id || 'Unknown';

  /** Fill zone rows from SQL or JS so every zone appears, in catalog order. */
  function fillZones(rows) {
    const out = catalog.DELIVERY_ZONES.map((z) => ({ zone: z.id, label: z.short, orders: 0, revenue: 0, deliveryFees: 0 }));
    for (const r of rows || []) {
      let row = out.find((x) => x.zone === r.zone);
      if (!row) out.push(row = { zone: r.zone || 'unknown', label: zoneLabel(r.zone), orders: 0, revenue: 0, deliveryFees: 0 });
      row.orders += Number(r.orders) || 0;
      row.revenue += Number(r.revenue) || 0;
      row.deliveryFees += Number(r.deliveryFees) || 0;
    }
    return out;
  }
  const numify = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, Number(v) || 0]));

  // Report pieces: SQL first, orders as the fallback.
  async function kpisFor(fromTs, toTs, fallback) {
    const sql = await rpc('admin_kpis', { p_from: fromTs, p_to: toTs });
    if (sql) return { ...numify(sql), source: 'sql' };
    const { all } = await fallback();
    const period = all.filter((o) => o.created_at >= fromTs && o.created_at < toTs);
    return { ...M.periodKpis(period, all, M.firstOrderTimes(all), fromTs, toTs), source: 'orders' };
  }

  async function lineGroupsFor(range, fallbackOrders) {
    const sql = await rpc('admin_line_sales', { p_from: range.fromTs, p_to: range.toTs });
    if (sql) return sql.map((g) => ({ ...g, units: Number(g.units), revenue: Number(g.revenue), orders: Number(g.orders) }));
    return M.lineGroups(await fallbackOrders());
  }

  // ── Meta ──────────────────────────────────────────────────────────────────
  router.get('/meta', wrap(async (req, res) => {
    if (expiry) await expiry.sweep();
    ok(res, {
      migrated: await migrated(),
      statuses: M.STATUSES,
      statusFlow: M.STATUS_FLOW,
      zones: catalog.DELIVERY_ZONES,
      currency: catalog.CURRENCY,
      timeZone: 'Africa/Kampala',
      today: M.kampalaDate(new Date()),
      me: publicAdmin(req.admin),
      staffLogins: await staffTables()
    });
  }));

  // ── Overview ──────────────────────────────────────────────────────────────
  router.get('/metrics/overview', wrap(async (req, res) => {
    const range = M.resolveRange(req.query);
    const now = new Date();
    // Loaded once, only if a SQL function is missing or fails.
    let cache;
    const fallback = async () => (cache = cache || { all: await allOrders() });
    const inRange = async () => (await fallback()).all.filter((o) => o.created_at >= range.fromTs && o.created_at < range.toTs);

    const [cur, prev] = await Promise.all([
      kpisFor(range.fromTs, range.toTs, fallback),
      kpisFor(range.prevFromTs, range.prevToTs, fallback)
    ]);

    let series = await rpc('admin_sales_series', { p_from: range.from, p_to: range.to, p_bucket: range.bucket });
    series = series
      ? series.map((r) => ({ bucket: String(r.bucket).slice(0, 10), revenue: Number(r.revenue), orders: Number(r.orders) }))
      : M.salesSeries(await inRange(), range);

    let breakdown = await rpc('admin_breakdowns', { p_from: range.fromTs, p_to: range.toTs });
    let statusCounts;
    let zones;
    if (breakdown) {
      const counts = numify(breakdown.statusCounts);
      statusCounts = M.STATUSES.map((status) => ({ status, orders: counts[status] || 0 }));
      zones = fillZones(breakdown.zones);
    } else {
      const orders = await inRange();
      statusCounts = M.statusCounts(orders);
      zones = fillZones(M.zoneSales(orders, catalog.DELIVERY_ZONES));
    }

    const groups = await lineGroupsFor(range, inRange);
    const topProducts = M.itemSalesFromGroups(groups).slice(0, 5);

    // Lists and alerts: small, bounded queries.
    const [latest, open, stock, subsCur, subsPrev, subOrders] = await Promise.all([
      db().from('orders').select('*').order('created_at', { ascending: false }).limit(10).then(check),
      db().from('orders').select('*').in('status', ['pending', 'confirmed', 'packing', 'shipped']).order('created_at', { ascending: true }).limit(1000).then(check),
      (await migrated()) ? db().from('product_stock').select('*').then(check) : [],
      db().from('subscribers').select('id', { count: 'exact', head: true }).gte('subscribed_at', range.fromTs).lt('subscribed_at', range.toTs),
      db().from('subscribers').select('id', { count: 'exact', head: true }).gte('subscribed_at', range.prevFromTs).lt('subscribed_at', range.prevToTs),
      ordersBetween(new Date(Math.min(Date.parse(range.prevFromTs), now.getTime() - 120 * 864e5) - 28 * 864e5).toISOString(), now.toISOString())
    ]);
    if (subsCur.error) throw new HttpError(500, subsCur.error.message);

    const subNow = M.deriveSubscriptions(subOrders, catalog, range, now);
    const prevEnd = new Date(range.prevToTs);
    const subPrev = M.deriveSubscriptions(subOrders.filter((o) => o.created_at < range.prevToTs), catalog, range, prevEnd);

    const a = M.alerts(open, stock, now);
    const kpi = (k) => ({ cur: cur[k], prev: prev[k], change: M.change(cur[k], prev[k]) });
    ok(res, {
      kpis: {
        revenue: kpi('revenue'),
        orders: kpi('orders'),
        aov: kpi('aov'),
        newCustomers: kpi('newCustomers'),
        repeatRate: kpi('repeatRate'),
        activeSubscriptions: { cur: subNow.counts.active, prev: subPrev.counts.active, change: M.change(subNow.counts.active, subPrev.counts.active) },
        signups: { cur: subsCur.count || 0, prev: subsPrev.count || 0, change: M.change(subsCur.count || 0, subsPrev.count || 0) }
      },
      series,
      statusCounts,
      zones,
      topProducts,
      latest,
      alerts: {
        stuck: a.stuck.map((o) => ({ order_id: o.order_id, status: o.status, customer_name: o.customer_name, since: o.updated_at || o.created_at })),
        dueToday: a.dueToday.map((o) => ({ order_id: o.order_id, status: o.status, customer_name: o.customer_name, customer_zip: o.customer_zip })),
        lowStock: a.lowStock.map((s) => {
          const p = catalog.findProduct(s.product_id);
          const v = p && p.variants.find((x) => x.id === s.variant_id);
          return { productId: s.product_id, variantId: s.variant_id, name: p ? p.name : s.product_id, variant: v ? `${v.packCount} ${p.unit}` : s.variant_id, onHand: s.on_hand, lowThreshold: s.low_threshold };
        })
      }
    }, { range: rangeMeta(range), source: cur.source, migrated: await migrated(), subscriptionsDerived: true });
  }));

  // ── Orders ────────────────────────────────────────────────────────────────
  const ORDER_SORTS = ['created_at', 'total', 'status', 'order_id', 'estimated_arrival', 'customer_name'];

  router.get('/orders', wrap(async (req, res) => {
    const q = req.query;
    const filtered = ['page', 'pageSize', 'status', 'zone', 'promo', 'q', 'from', 'to', 'sort', 'dir', 'preset'].some((k) => has(q, k));
    // Old callers (no parameters) get the latest 100, as before.
    const pageSize = filtered ? int(q.pageSize, 1, PAGE_MAX, 25) : 100;
    const page = int(q.page, 1, 100_000, 1);
    const isMigrated = await migrated();

    let query = db().from('orders').select('*', { count: 'exact' });
    if (q.status === 'open') query = query.in('status', ['pending', 'confirmed', 'packing', 'shipped']);
    else if (q.status) {
      if (!M.STATUSES.includes(q.status)) throw new HttpError(400, 'Unknown status.');
      query = query.eq('status', q.status);
    }
    if (q.zone) {
      if (!catalog.findZone(q.zone)) throw new HttpError(400, 'Unknown delivery zone.');
      query = query.eq('customer_zip', q.zone);
    }
    if (q.promo === 'any') query = query.not('promo_code', 'is', null);
    else if (q.promo === 'none') query = query.is('promo_code', null);
    else if (q.promo) {
      if (!PROMO_CODE_RE.test(String(q.promo).toUpperCase())) throw new HttpError(400, 'Unknown promo code.');
      query = query.eq('promo_code', String(q.promo).toUpperCase());
    }
    if (q.from || q.to || q.preset) {
      const r = M.resolveRange(q);
      query = query.gte('created_at', r.fromTs).lt('created_at', r.toTs);
    }
    const search = cleanQuery(q.q);
    if (search) {
      const parts = ['order_id', 'customer_name', 'customer_email'].map((c) => `${c}.ilike."*${search}*"`);
      const digits = search.replace(/\D/g, '');
      if (isMigrated && digits.length >= 6) parts.push(`customer_phone.ilike."*${digits.replace(/^(256|0)/, '')}*"`);
      query = query.or(parts.join(','));
    }
    const sort = ORDER_SORTS.includes(q.sort) ? q.sort : 'created_at';
    query = query.order(sort, { ascending: q.dir === 'asc', nullsFirst: false });
    if (sort !== 'created_at') query = query.order('created_at', { ascending: false });

    const from = (page - 1) * pageSize;
    const { data, count } = check(await query.range(from, from + pageSize - 1)) || {};
    const rows = data || [];
    res.json({
      success: true,
      orders: rows, // kept for callers of the original endpoint
      data: rows,
      meta: { page, pageSize, total: count ?? rows.length, pages: Math.max(1, Math.ceil((count ?? rows.length) / pageSize)), sort, dir: q.dir === 'asc' ? 'asc' : 'desc' }
    });
  }));

  async function orderDetail(orderId) {
    const order = check(await db().from('orders').select('*').eq('order_id', orderId).maybeSingle());
    if (!order) throw new HttpError(404, 'Order not found.');
    const isMigrated = await migrated();
    const [history, notes, log] = await Promise.all([
      db().from('order_status_history').select('*').eq('order_id', order.id).order('changed_at', { ascending: true }),
      isMigrated ? db().from('admin_order_notes').select('*').eq('order_id', orderId).order('created_at', { ascending: true }) : { data: [] },
      isMigrated ? db().from('admin_audit_log').select('*').eq('target', orderId).order('created_at', { ascending: true }).limit(200) : { data: [] }
    ]);
    return {
      order,
      zone: catalog.findZone(order.customer_zip),
      history: history.error ? [] : history.data,
      notes: notes.error ? [] : notes.data,
      audit: log.error ? [] : log.data,
      nextStatuses: M.nextStatuses(order.status),
      migrated: isMigrated
    };
  }

  router.get('/orders/:orderId', wrap(async (req, res) => {
    const id = String(req.params.orderId);
    if (!ORDER_ID_RE.test(id)) throw new HttpError(400, 'That is not an order number.');
    ok(res, await orderDetail(id.toUpperCase()));
  }));

  router.patch('/orders/:orderId', writeLimit, wrap(async (req, res) => {
    const orderId = String(req.params.orderId).toUpperCase();
    if (!ORDER_ID_RE.test(orderId)) throw new HttpError(400, 'That is not an order number.');
    await requireMigration();
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const before = check(await db().from('orders').select('*').eq('order_id', orderId).maybeSingle());
    if (!before) throw new HttpError(404, 'Order not found.');

    const patch = {};
    const reason = str(b.reason, 500);
    if (has(b, 'status')) {
      const to = String(b.status);
      if (!M.STATUSES.includes(to)) throw new HttpError(400, 'Unknown status.');
      if (b.expectedStatus && b.expectedStatus !== before.status) {
        throw new HttpError(409, `This order is now "${before.status}". Someone else changed it; reload and try again.`);
      }
      if (!M.canTransition(before.status, to)) throw new HttpError(409, `An order that is "${before.status}" cannot become "${to}".`);
      if ((to === 'cancelled' || to === 'refunded') && reason.length < 3) throw new HttpError(400, 'Please give a reason.');
      patch.status = to;
      if (to === 'delivered') patch.delivered_at = new Date().toISOString();
    }
    if (has(b, 'trackingNumber')) {
      const t = str(b.trackingNumber, 80);
      if (t && !/^[\w .#/-]+$/.test(t)) throw new HttpError(400, 'Tracking numbers may use letters, numbers, spaces and . # / -');
      patch.tracking_number = t || null;
    }
    if (has(b, 'carrier')) patch.carrier = str(b.carrier, 80) || null;
    const note = str(b.note, 2000);
    if (has(b, 'note') && !note) throw new HttpError(400, 'The note is empty.');
    if (!Object.keys(patch).length && !note) throw new HttpError(400, 'Nothing to change.');

    if (Object.keys(patch).length) {
      patch.updated_at = new Date().toISOString();
      const updated = check(await db().from('orders').update(patch).eq('order_id', orderId).eq('status', before.status).select('order_id'));
      if (!updated.length) throw new HttpError(409, 'This order was changed by someone else. Reload and try again.');
      if (patch.status) {
        // AMC databases have a trigger that writes the history row on status
        // change; add the reason to that row, or write the row if there is none.
        const { data: logged } = await db().from('order_status_history').select('id,note')
          .eq('order_id', before.id).eq('status', patch.status).gte('changed_at', new Date(Date.parse(patch.updated_at) - 60_000).toISOString())
          .order('changed_at', { ascending: false }).limit(1);
        const { error } = logged && logged.length
          ? (reason ? await db().from('order_status_history').update({ note: reason }).eq('id', logged[0].id) : { error: null })
          : await db().from('order_status_history').insert([{ order_id: before.id, status: patch.status, note: reason || null }]);
        if (error) console.error('Status history write failed:', error.message);
        // Cancelled or refunded: put the packs back in stock if staff ask to.
        let restocked = false;
        if ((patch.status === 'cancelled' || patch.status === 'refunded') && b.restock === true && Array.isArray(before.items)) {
          const r = await db().rpc('amc_release_stock', { p_items: before.items });
          if (r.error) console.error('Restock failed:', r.error.message);
          else { restocked = true; store.invalidate(); }
        }
        await audit(req, 'order.status', orderId, { status: before.status }, { status: patch.status, reason: reason || null, ...(restocked ? { restocked: true } : {}) });
      }
      if (has(patch, 'tracking_number') || has(patch, 'carrier')) {
        await audit(req, 'order.tracking', orderId,
          { tracking_number: before.tracking_number, carrier: before.carrier },
          { tracking_number: has(patch, 'tracking_number') ? patch.tracking_number : before.tracking_number, carrier: has(patch, 'carrier') ? patch.carrier : before.carrier });
      }
    }
    if (note) {
      check(await db().from('admin_order_notes').insert([{ order_id: orderId, note }]));
      await audit(req, 'order.note', orderId, null, { note });
    }
    ok(res, await orderDetail(orderId));
  }));

  // ── Customers ─────────────────────────────────────────────────────────────
  const CUSTOMER_SORTS = ['spend', 'orders', 'last', 'first', 'name'];
  const SEGMENTS = ['new', 'repeat', 'vip', 'lapsed'];

  async function subscriberEmails() {
    const rows = await fetchAll(() => db().from('subscribers').select('email'));
    return new Set(rows.map((r) => String(r.email).toLowerCase()));
  }

  function sortCustomers(list, sort, desc) {
    const val = {
      spend: (c) => c.spend, orders: (c) => c.orders, last: (c) => Date.parse(c.lastOrder),
      first: (c) => Date.parse(c.firstOrder), name: (c) => String(c.name || '').toLowerCase()
    }[sort];
    return list.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const r = x < y ? -1 : x > y ? 1 : 0;
      return (desc ? -r : r) || (a.key < b.key ? -1 : 1);
    });
  }

  async function customersQuery({ q, segment, sort, desc, limit, offset, key }) {
    const sql = await rpc('admin_customers', { p_q: q || null, p_segment: segment || null, p_sort: sort, p_desc: desc, p_limit: limit, p_offset: offset, p_key: key || null });
    if (sql) {
      return {
        rows: (sql.rows || []).map((c) => ({ ...c, orders: Number(c.orders), cancelled: Number(c.cancelled), spend: Number(c.spend) })),
        total: Number(sql.total) || 0,
        vipThreshold: sql.vipThreshold === null ? null : Number(sql.vipThreshold),
        segments: numify(sql.segments),
        source: 'sql'
      };
    }
    const { customers, vipThreshold } = M.buildCustomers(await allOrders(), await subscriberEmails());
    const segments = Object.fromEntries(SEGMENTS.map((s) => [s, customers.filter((c) => c.segment === s).length]));
    const needle = (q || '').toLowerCase();
    let list = customers.filter((c) => (!segment || c.segment === segment) && (!key || c.key === key)
      && (!needle || [c.name, c.email, c.phone].some((v) => String(v || '').toLowerCase().includes(needle))));
    list = sortCustomers(list, sort, desc);
    return { rows: list.slice(offset, offset + limit), total: list.length, vipThreshold, segments, source: 'orders' };
  }

  router.get('/customers', wrap(async (req, res) => {
    const q = req.query;
    const pageSize = int(q.pageSize, 1, PAGE_MAX, 25);
    const page = int(q.page, 1, 100_000, 1);
    const segment = SEGMENTS.includes(q.segment) ? q.segment : null;
    const sort = CUSTOMER_SORTS.includes(q.sort) ? q.sort : 'spend';
    const desc = q.dir !== 'asc';
    const r = await customersQuery({ q: cleanQuery(q.q), segment, sort, desc, limit: pageSize, offset: (page - 1) * pageSize });
    ok(res, r.rows, { page, pageSize, total: r.total, pages: Math.max(1, Math.ceil(r.total / pageSize)), segments: r.segments, vipThreshold: r.vipThreshold, source: r.source, sort, dir: desc ? 'desc' : 'asc' });
  }));

  router.get('/customers/:key', wrap(async (req, res) => {
    const key = String(req.params.key).trim().toLowerCase();
    if (!key || key.length > 200) throw new HttpError(400, 'Unknown customer.');
    const r = await customersQuery({ key, sort: 'spend', desc: true, limit: 1, offset: 0 });
    const customer = r.rows[0];
    if (!customer) throw new HttpError(404, 'Customer not found.');
    let query = db().from('orders').select('*').order('created_at', { ascending: false }).limit(500);
    if (key.includes('@')) query = query.ilike('customer_email', key.replace(/([%_\\])/g, '\\$1'));
    else query = query.eq('customer_phone', key);
    const orders = check(await query);
    ok(res, { customer, orders });
  }));

  // ── Products & stock ──────────────────────────────────────────────────────
  async function stockTables() {
    if (!(await migrated())) return { stock: [], settings: [] };
    const [stock, settings] = await Promise.all([
      db().from('product_stock').select('*').then(check),
      db().from('product_settings').select('*').then(check)
    ]);
    return { stock, settings };
  }

  router.get('/products', wrap(async (req, res) => {
    const range = M.resolveRange(req.query);
    const [{ stock, settings }, groups] = await Promise.all([
      stockTables(),
      lineGroupsFor(range, () => ordersBetween(range.fromTs, range.toTs))
    ]);
    const sales = M.productSalesFromGroups(groups, catalog);
    const rows = [];
    for (const p of catalog.products) {
      const set = settings.find((s) => s.product_id === p.id) || {};
      const inStock = set.in_stock !== false;
      const boxEligible = typeof set.box_builder_eligible === 'boolean' ? set.box_builder_eligible : p.boxBuilderDefault;
      for (const v of p.variants) {
        const s = stock.find((x) => x.product_id === p.id && x.variant_id === v.id) || {};
        const sale = sales.find((x) => x.productId === p.id && x.variantId === v.id) || {};
        const onHand = s.on_hand ?? null;
        const lowThreshold = s.low_threshold ?? 5;
        rows.push({
          productId: p.id,
          name: p.name,
          category: p.category,
          variantId: v.id,
          variant: `${v.packCount} ${p.unit} · ${v.totalWeight}`,
          price: v.price,
          units: sale.units || 0,
          revenue: sale.revenue || 0,
          portionsInBoxes: sale.portionsInBoxes || 0,
          onHand,
          lowThreshold,
          inStock,
          boxEligible,
          boxDefault: p.boxBuilderDefault,
          stockStatus: !inStock || onHand === 0 ? 'out' : onHand === null ? 'untracked' : onHand <= lowThreshold ? 'low' : 'ok'
        });
      }
    }
    const items = M.itemSalesFromGroups(groups);
    ok(res, rows, { range: rangeMeta(range), migrated: await migrated(), items });
  }));

  router.patch('/products', writeLimit, wrap(async (req, res) => {
    await requireMigration();
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const p = catalog.findProduct(String(b.productId || ''));
    if (!p) throw new HttpError(400, 'Unknown product.');
    const changes = [];

    if (has(b, 'onHand') || has(b, 'lowThreshold')) {
      const v = p.variants.find((x) => x.id === b.variantId);
      if (!v) throw new HttpError(400, 'Unknown pack size.');
      const row = { product_id: p.id, variant_id: v.id, updated_at: new Date().toISOString() };
      if (has(b, 'onHand')) {
        if (b.onHand === null || b.onHand === '') row.on_hand = null;
        else if (Number.isInteger(b.onHand) && b.onHand >= 0 && b.onHand <= 1_000_000) row.on_hand = b.onHand;
        else throw new HttpError(400, 'Stock must be a whole number from 0, or empty to stop tracking.');
      }
      if (has(b, 'lowThreshold')) {
        if (!Number.isInteger(b.lowThreshold) || b.lowThreshold < 0 || b.lowThreshold > 100_000) throw new HttpError(400, 'The low-stock level must be a whole number from 0.');
        row.low_threshold = b.lowThreshold;
      }
      const prev = check(await db().from('product_stock').select('*').eq('product_id', p.id).eq('variant_id', v.id).maybeSingle());
      const saved = check(await db().from('product_stock').upsert([row], { onConflict: 'product_id,variant_id' }).select().single());
      changes.push(['product.stock', `${p.id}/${v.id}`, prev && { on_hand: prev.on_hand, low_threshold: prev.low_threshold }, { on_hand: saved.on_hand, low_threshold: saved.low_threshold }]);
    }
    if (has(b, 'inStock') || has(b, 'boxEligible')) {
      const row = { product_id: p.id, updated_at: new Date().toISOString() };
      if (has(b, 'inStock')) {
        if (typeof b.inStock !== 'boolean') throw new HttpError(400, 'inStock must be true or false.');
        row.in_stock = b.inStock;
      }
      if (has(b, 'boxEligible')) {
        if (typeof b.boxEligible !== 'boolean' && b.boxEligible !== null) throw new HttpError(400, 'boxEligible must be true, false or null.');
        row.box_builder_eligible = b.boxEligible;
      }
      const prev = check(await db().from('product_settings').select('*').eq('product_id', p.id).maybeSingle());
      const saved = check(await db().from('product_settings').upsert([row], { onConflict: 'product_id' }).select().single());
      changes.push(['product.settings', p.id, prev && { in_stock: prev.in_stock, box_builder_eligible: prev.box_builder_eligible }, { in_stock: saved.in_stock, box_builder_eligible: saved.box_builder_eligible }]);
    }
    if (!changes.length) throw new HttpError(400, 'Nothing to change.');
    for (const c of changes) await audit(req, ...c);
    store.invalidate();
    ok(res, { saved: changes.map((c) => c[1]) });
  }));

  // ── Subscriptions ─────────────────────────────────────────────────────────
  router.get('/subscriptions', wrap(async (req, res) => {
    const range = M.resolveRange(req.query);
    const now = new Date();
    const table = await db().from('subscriptions').select('*', { count: 'exact', head: true });
    if (!table.error && table.count > 0) {
      const subs = await fetchAll(() => db().from('subscriptions').select('*'));
      const customers = await fetchAll(() => db().from('customers').select('id,full_name,email'));
      const who = (id) => customers.find((c) => c.id === id) || {};
      const perMonth = (f) => (/^week/.test(f) ? 52 / 12 : /month/.test(f) ? 1 : 26 / 12);
      const today = M.kampalaDate(now);
      const horizon = M.addDays(today, 14);
      const active = subs.filter((s) => s.status === 'active');
      const boxSize = (s) => s.custom_box_size || ((catalog.curatedBoxes.find((b) => b.id === s.curated_box_id) || {}).portions) || null;
      const churn = M.churn(subs.map((s) => ({ start: s.created_at, end: s.cancelled_at })), range);
      const rows = subs.map((s) => ({
        key: String(s.id), customer: who(s.customer_id).full_name || '', email: who(s.customer_id).email || '',
        box: s.curated_box_id ? ((catalog.curatedBoxes.find((b) => b.id === s.curated_box_id) || {}).name || s.curated_box_id) : `Custom ${boxSize(s) || ''}-portion box`,
        kind: s.box_type === 'custom' ? 'custom' : 'curated', size: boxSize(s), status: s.status, started: s.created_at,
        nextDelivery: s.next_delivery_date, perDelivery: Number(s.price) || 0,
        monthly: s.status === 'active' ? Math.round((Number(s.price) || 0) * perMonth(s.frequency || '')) : 0
      }));
      return ok(res, {
        rows,
        counts: { active: active.length, paused: subs.filter((s) => s.status === 'paused').length, cancelled: subs.filter((s) => s.status === 'cancelled').length, lapsed: 0 },
        mrr: rows.reduce((t, r) => t + r.monthly, 0),
        churn: { ...churn, rate: churn.base ? churn.ended / churn.base : null },
        upcoming: rows.filter((r) => r.status === 'active' && r.nextDelivery && r.nextDelivery >= today && r.nextDelivery <= horizon)
          .sort((x, y) => (x.nextDelivery < y.nextDelivery ? -1 : 1)),
        mix: M.boxMix(rows.filter((r) => r.status === 'active'))
      }, { range: rangeMeta(range), source: 'subscriptions' });
    }
    const since = new Date(Math.min(Date.parse(range.fromTs), now.getTime() - 120 * 864e5) - 28 * 864e5).toISOString();
    const orders = await ordersBetween(since, now.toISOString());
    ok(res, M.deriveSubscriptions(orders, catalog, range, now), { range: rangeMeta(range), source: 'orders' });
  }));

  // ── Delivery ──────────────────────────────────────────────────────────────
  router.get('/delivery', wrap(async (req, res) => {
    const range = M.resolveRange(req.query);
    const now = new Date();
    const today = M.kampalaDate(now);
    const [open, period] = await Promise.all([
      fetchAll(() => db().from('orders').select('*').in('status', ['pending', 'confirmed', 'packing', 'shipped'])
        .gte('estimated_arrival', M.addDays(today, -30)).lte('estimated_arrival', M.addDays(today, 6)).order('created_at', { ascending: true })),
      ordersBetween(range.fromTs, range.toTs)
    ]);
    const plan = M.deliveryPlan(open, catalog.DELIVERY_ZONES, now);
    const zones = fillZones(M.zoneSales(period, catalog.DELIVERY_ZONES));
    ok(res, {
      ...plan,
      onTime: M.onTimeRate(period),
      zones,
      fees: zones.reduce((t, z) => t + z.deliveryFees, 0)
    }, { range: rangeMeta(range) });
  }));

  // ── Promotions ────────────────────────────────────────────────────────────
  function promoInput(b, creating) {
    const row = {};
    if (creating) {
      const code = str(b.code, 24).toUpperCase();
      if (!PROMO_CODE_RE.test(code)) throw new HttpError(400, 'Codes are 3 to 24 letters, numbers, - or _.');
      row.code = code;
    }
    if (creating || has(b, 'discountType')) {
      if (!['percent', 'fixed', 'free_shipping'].includes(b.discountType)) throw new HttpError(400, 'Choose a discount type.');
      row.discount_type = b.discountType;
    }
    if (creating || has(b, 'discountValue')) {
      const v = Number(b.discountValue);
      const type = row.discount_type || b.discountType;
      if (type === 'free_shipping') row.discount_value = 0;
      else if (type === 'percent' && Number.isInteger(v) && v >= 1 && v <= 100) row.discount_value = v;
      else if (type === 'fixed' && Number.isInteger(v) && v >= 1 && v <= 100_000_000) row.discount_value = v;
      else if (type) throw new HttpError(400, type === 'percent' ? 'A percentage is a whole number from 1 to 100.' : 'The amount is a whole number of shillings.');
    }
    if (has(b, 'description')) row.description = str(b.description, 200) || null;
    if (has(b, 'minSubtotal')) {
      const v = b.minSubtotal === null || b.minSubtotal === '' ? 0 : Number(b.minSubtotal);
      if (!Number.isInteger(v) || v < 0 || v > 1_000_000_000) throw new HttpError(400, 'The minimum order is a whole number of shillings.');
      row.min_subtotal = v;
    }
    if (has(b, 'maxUses')) {
      const v = b.maxUses === null || b.maxUses === '' ? null : Number(b.maxUses);
      if (v !== null && (!Number.isInteger(v) || v < 1 || v > 10_000_000)) throw new HttpError(400, 'Maximum uses is a whole number from 1, or empty for no limit.');
      row.max_uses = v;
    }
    for (const [k, col] of [['startsAt', 'starts_at'], ['expiresAt', 'expires_at']]) {
      if (!has(b, k)) continue;
      if (b[k] === null || b[k] === '') row[col] = null;
      else if (typeof b[k] === 'string' && Number.isFinite(Date.parse(b[k]))) row[col] = new Date(b[k]).toISOString();
      else throw new HttpError(400, 'Dates must be valid.');
    }
    if (row.starts_at && row.expires_at && row.expires_at <= row.starts_at) throw new HttpError(400, 'The expiry must be after the start.');
    if (has(b, 'firstOrderOnly')) row.first_order_only = !!b.firstOrderOnly;
    if (has(b, 'isActive')) {
      if (typeof b.isActive !== 'boolean') throw new HttpError(400, 'isActive must be true or false.');
      row.is_active = b.isActive;
    }
    return row;
  }

  router.get('/promos', wrap(async (req, res) => {
    const range = M.resolveRange(req.query);
    const table = await db().from('promo_codes').select('*').order('code');
    let usage = await rpc('admin_promo_usage', { p_from: range.fromTs, p_to: range.toTs });
    usage = usage
      ? usage.map((u) => ({ code: u.code, orders: Number(u.orders), discount: Number(u.discount), revenue: Number(u.revenue) }))
      : M.promoUsage(await ordersBetween(range.fromTs, range.toTs));
    const now = new Date();
    let rows;
    let source = 'promo_codes';
    if (table.error) {
      source = 'catalog';
      rows = Object.entries(catalog.PROMOS).map(([code, p]) => ({
        code, description: p.label, discount_type: p.freeShipping ? 'free_shipping' : 'percent', discount_value: p.percent || 0,
        min_subtotal: 0, max_uses: null, times_used: null, first_order_only: false, starts_at: null, expires_at: null, is_active: true
      }));
    } else rows = table.data;
    const data = rows.map((r) => {
      const u = usage.find((x) => x.code === String(r.code).toUpperCase()) || { orders: 0, discount: 0, revenue: 0 };
      const live = !!M.promoFromRow(r, now);
      const state = !r.is_active ? 'inactive' : live ? 'live'
        : r.expires_at && Date.parse(r.expires_at) <= now.getTime() ? 'expired'
          : r.starts_at && Date.parse(r.starts_at) > now.getTime() ? 'scheduled' : 'used up';
      return { ...r, state, usage: u };
    });
    // Codes used in orders but no longer in the table
    for (const u of usage) if (!data.some((r) => String(r.code).toUpperCase() === u.code)) data.push({ code: u.code, state: 'unknown', usage: u });
    ok(res, data, { range: rangeMeta(range), source, migrated: await migrated() });
  }));

  router.post('/promos', writeLimit, wrap(async (req, res) => {
    await requireMigration();
    const row = promoInput(req.body || {}, true);
    row.is_active = has(req.body, 'isActive') ? !!req.body.isActive : true;
    const { data, error } = await db().from('promo_codes').insert([row]).select().single();
    if (error) throw new HttpError(error.code === '23505' ? 409 : 500, error.code === '23505' ? `The code ${row.code} already exists.` : error.message);
    await audit(req, 'promo.create', row.code, null, data);
    store.invalidate();
    res.status(201).json({ success: true, data, meta: {} });
  }));

  router.patch('/promos/:code', writeLimit, wrap(async (req, res) => {
    await requireMigration();
    const code = String(req.params.code).toUpperCase();
    if (!PROMO_CODE_RE.test(code)) throw new HttpError(400, 'Unknown promo code.');
    const before = check(await db().from('promo_codes').select('*').eq('code', code).maybeSingle());
    if (!before) throw new HttpError(404, 'Promo code not found.');
    const b = { discountType: before.discount_type, ...(req.body || {}) };
    if (!has(req.body || {}, 'discountType') && !has(req.body || {}, 'discountValue')) delete b.discountType;
    const row = promoInput(b, false);
    const starts = has(row, 'starts_at') ? row.starts_at : before.starts_at;
    const expires = has(row, 'expires_at') ? row.expires_at : before.expires_at;
    if (starts && expires && Date.parse(expires) <= Date.parse(starts)) throw new HttpError(400, 'The expiry must be after the start.');
    if (!Object.keys(row).length) throw new HttpError(400, 'Nothing to change.');
    if (await columnExists('promo_codes', 'updated_at')) row.updated_at = new Date().toISOString();
    const data = check(await db().from('promo_codes').update(row).eq('code', code).select().single());
    const changed = Object.keys(row).filter((k) => k !== 'updated_at');
    await audit(req, row.is_active === false && changed.length === 1 ? 'promo.deactivate' : 'promo.update', code,
      Object.fromEntries(changed.map((k) => [k, before[k]])), Object.fromEntries(changed.map((k) => [k, data[k]])));
    store.invalidate();
    ok(res, data);
  }));

  const columnCache = new Map();
  async function columnExists(table, column) {
    const k = `${table}.${column}`;
    if (!columnCache.has(k)) columnCache.set(k, !(await db().from(table).select(column).limit(1)).error);
    return columnCache.get(k);
  }

  // ── Newsletter subscribers and marketing ──────────────────────────────────
  router.get('/subscribers', wrap(async (req, res) => {
    const rows = await fetchAll(() => db().from('subscribers').select('*').order('subscribed_at', { ascending: false }));
    res.json({ success: true, count: rows.length, subscribers: rows, data: rows, meta: { total: rows.length } });
  }));

  router.get('/marketing', wrap(async (req, res) => {
    const range = M.resolveRange(req.query);
    const [subscribers, orders] = await Promise.all([
      fetchAll(() => db().from('subscribers').select('*').order('subscribed_at', { ascending: false })),
      fetchAll(() => db().from('orders').select('customer_email,created_at,status'))
    ]);
    ok(res, M.marketing(subscribers, orders, range), { range: rangeMeta(range) });
  }));

  // ── Reviews ───────────────────────────────────────────────────────────────
  router.get('/reviews', wrap(async (req, res) => {
    const status = ['pending', 'approved', 'hidden', 'all'].includes(req.query.status) ? req.query.status : 'pending';
    const isMigrated = await migrated();
    let query = db().from('product_reviews').select('*', { count: 'exact' }).order('created_at', { ascending: false }).limit(200);
    if (status === 'approved') query = query.eq('is_approved', true);
    if (status === 'pending') query = query.eq('is_approved', false);
    if (isMigrated && status === 'pending') query = query.is('hidden_at', null);
    if (isMigrated && status === 'hidden') query = query.not('hidden_at', 'is', null);
    if (!isMigrated && status === 'hidden') return ok(res, [], { available: true, status, total: 0, migrated: false });
    const { data, error, count } = await query;
    if (error) return ok(res, [], { available: false, status, total: 0 });
    const rows = data.map((r) => ({ ...r, product_name: (catalog.findProduct(r.product_id) || {}).name || r.product_id }));
    ok(res, rows, { available: true, status, total: count ?? rows.length, migrated: isMigrated });
  }));

  router.patch('/reviews/:id', writeLimit, wrap(async (req, res) => {
    await requireMigration();
    const id = int(req.params.id, 1, Number.MAX_SAFE_INTEGER, null);
    if (!id) throw new HttpError(400, 'Unknown review.');
    const action = req.body && req.body.action;
    const patch = { approve: { is_approved: true, hidden_at: null }, hide: { is_approved: false, hidden_at: new Date().toISOString() }, restore: { hidden_at: null } }[action];
    if (!patch) throw new HttpError(400, 'Action must be approve, hide or restore.');
    const before = check(await db().from('product_reviews').select('id,is_approved,hidden_at').eq('id', id).maybeSingle());
    if (!before) throw new HttpError(404, 'Review not found.');
    const data = check(await db().from('product_reviews').update(patch).eq('id', id).select('id,is_approved,hidden_at').single());
    await audit(req, `review.${action}`, String(id), before, data);
    ok(res, data);
  }));

  // ── Activity log ──────────────────────────────────────────────────────────
  router.get('/audit', wrap(async (req, res) => {
    if (!(await migrated())) return ok(res, [], { available: false, total: 0, page: 1, pages: 1 });
    const q = req.query;
    const pageSize = int(q.pageSize, 1, PAGE_MAX, 50);
    const page = int(q.page, 1, 100_000, 1);
    let query = db().from('admin_audit_log').select('*', { count: 'exact' }).order('created_at', { ascending: false });
    const action = str(q.action, 40);
    if (action) {
      if (!/^[a-z.]+$/.test(action)) throw new HttpError(400, 'Unknown action.');
      query = action.includes('.') ? query.eq('action', action) : query.like('action', `${action}.%`);
    }
    if (q.from || q.to || q.preset) {
      const r = M.resolveRange(q);
      query = query.gte('created_at', r.fromTs).lt('created_at', r.toTs);
    }
    const search = cleanQuery(q.q);
    if (search) query = query.ilike('target', `%${search}%`);
    const from = (page - 1) * pageSize;
    const { data, count } = check(await query.range(from, from + pageSize - 1));
    ok(res, data, { available: true, page, pageSize, total: count ?? data.length, pages: Math.max(1, Math.ceil((count ?? data.length) / pageSize)) });
  }));

  // ── Staff logins ──────────────────────────────────────────────────────────
  let staffCache = { at: 0, value: false };
  async function staffTables() {
    if (staffCache.value || Date.now() - staffCache.at < 60_000) return staffCache.value;
    const { error } = await db().from('admin_users').select('id').limit(1);
    staffCache = { at: Date.now(), value: !error };
    return staffCache.value;
  }
  async function requireStaffTables() {
    if (!(await staffTables())) {
      throw new HttpError(503, 'Staff logins need the database update. Run supabase/migrations/20261217_staff_logins.sql in the Supabase SQL Editor.');
    }
  }
  function publicAdmin(a) {
    return a ? { id: a.id, name: a.name, email: a.email, role: a.role, viaToken: !!a.viaToken } : null;
  }
  const staffRow = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, active: u.active, created_at: u.created_at, last_login_at: u.last_login_at });
  function ownerOnly(req) {
    if (!req.admin || req.admin.role !== 'owner') throw new HttpError(403, 'Only the owner can manage staff accounts.');
  }
  const bearer = (req) => { const h = req.get('authorization') || ''; return h.startsWith('Bearer ') ? h.slice(7).trim() : ''; };

  router.post('/logout', wrap(async (req, res) => {
    await auth.logout(bearer(req));
    ok(res, {});
  }));

  router.post('/me/password', writeLimit, wrap(async (req, res) => {
    if (req.admin.viaToken) throw new HttpError(400, 'The admin password is set in the server environment (ADMIN_TOKEN), not here.');
    await requireStaffTables();
    const b = req.body || {};
    const { data: user } = await db().from('admin_users').select('*').eq('id', req.admin.id).maybeSingle();
    if (!user || !(await A.verifyPassword(String(b.current || ''), user.password_hash))) throw new HttpError(400, 'Your current password is not right.');
    const problem = A.passwordProblem(b.password);
    if (problem) throw new HttpError(400, problem);
    check(await db().from('admin_users').update({ password_hash: await A.hashPassword(b.password), updated_at: new Date().toISOString() }).eq('id', user.id));
    await auth.endSessions(user.id, bearer(req)); // sign out everywhere else
    await audit(req, 'staff.password', user.email, null, { changedBy: 'self' });
    ok(res, {});
  }));

  router.get('/staff', wrap(async (req, res) => {
    ownerOnly(req);
    await requireStaffTables();
    const rows = check(await db().from('admin_users').select('*').order('active', { ascending: false }).order('name'));
    ok(res, rows.map(staffRow), { me: publicAdmin(req.admin) });
  }));

  function staffInput(b, creating) {
    const row = {};
    if (creating || has(b, 'name')) {
      const name = str(b.name, 80);
      if (!name) throw new HttpError(400, 'Enter a name.');
      row.name = name;
    }
    if (creating) {
      const email = A.cleanEmail(b.email);
      if (!A.validEmail(email)) throw new HttpError(400, 'Enter a valid email address.');
      row.email = email;
    }
    if (creating || has(b, 'role')) {
      const role = b.role === undefined && creating ? 'staff' : b.role;
      if (!['owner', 'staff'].includes(role)) throw new HttpError(400, 'Role must be owner or staff.');
      row.role = role;
    }
    if (has(b, 'active')) {
      if (typeof b.active !== 'boolean') throw new HttpError(400, 'active must be true or false.');
      row.active = b.active;
    }
    return row;
  }

  router.post('/staff', writeLimit, wrap(async (req, res) => {
    ownerOnly(req);
    await requireStaffTables();
    const b = req.body || {};
    const row = staffInput(b, true);
    const problem = A.passwordProblem(b.password);
    if (problem) throw new HttpError(400, `Password: ${problem}`);
    row.password_hash = await A.hashPassword(b.password);
    const { data, error } = await db().from('admin_users').insert([row]).select().single();
    if (error) throw new HttpError(error.code === '23505' ? 409 : 500, error.code === '23505' ? `There is already an account for ${row.email}.` : error.message);
    await audit(req, 'staff.create', data.email, null, { name: data.name, role: data.role });
    res.status(201).json({ success: true, data: staffRow(data), meta: {} });
  }));

  router.patch('/staff/:id', writeLimit, wrap(async (req, res) => {
    ownerOnly(req);
    await requireStaffTables();
    const id = int(req.params.id, 1, Number.MAX_SAFE_INTEGER, null);
    if (!id) throw new HttpError(400, 'Unknown account.');
    const b = req.body || {};
    const before = check(await db().from('admin_users').select('*').eq('id', id).maybeSingle());
    if (!before) throw new HttpError(404, 'Account not found.');
    const row = staffInput(b, false);
    // Nobody can lock themselves out: no switching off or demoting your own account.
    if (req.admin.id === id && (row.active === false || row.role === 'staff')) {
      throw new HttpError(400, 'You cannot switch off or demote your own account. Ask another owner, or use the admin password.');
    }
    let reset = false;
    if (has(b, 'password')) {
      const problem = A.passwordProblem(b.password);
      if (problem) throw new HttpError(400, `Password: ${problem}`);
      row.password_hash = await A.hashPassword(b.password);
      reset = true;
    }
    if (!Object.keys(row).length) throw new HttpError(400, 'Nothing to change.');
    row.updated_at = new Date().toISOString();
    const data = check(await db().from('admin_users').update(row).eq('id', id).select().single());
    if (reset || row.active === false) await auth.endSessions(id);
    const changed = Object.keys(row).filter((k) => k !== 'updated_at' && k !== 'password_hash');
    await audit(req, reset && !changed.length ? 'staff.password' : 'staff.update', data.email,
      Object.fromEntries(changed.map((k) => [k, before[k]])),
      { ...Object.fromEntries(changed.map((k) => [k, data[k]])), ...(reset ? { passwordReset: true } : {}) });
    ok(res, staffRow(data));
  }));

  router.use((req, res) => res.status(404).json({ success: false, message: 'Not found.' }));
  return router;
}

module.exports = { createAdminApi, cleanQuery };
