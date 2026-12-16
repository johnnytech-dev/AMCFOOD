'use strict';
/**
 * Live store settings the storefront and checkout read from the database,
 * cached briefly: active promo codes (promo_codes) and availability
 * (product_settings and product_stock, from the admin dashboards migration).
 *
 * Every lookup falls back safely: no database or no table means the
 * built-in PROMOS from catalog.js and everything in stock.
 */
const { promoFromRow } = require('./admin-metrics.js');

const TTL_MS = 30_000;

function createStore({ getSupabase }) {
  let promoCache = { at: 0, value: null };
  let availCache = { at: 0, value: {} };

  /** Active codes as { CODE: promo } for quote(), or null to use catalog PROMOS. */
  async function promos() {
    const supabase = getSupabase();
    if (!supabase) return null;
    if (Date.now() - promoCache.at < TTL_MS) return promoCache.value;
    const { data, error } = await supabase.from('promo_codes').select('*').eq('is_active', true);
    let value = null;
    if (error) {
      console.warn('promo_codes unavailable, using built-in codes:', error.message);
    } else {
      value = {};
      const now = new Date();
      for (const row of data || []) {
        const p = promoFromRow(row, now);
        if (p) value[String(row.code).toUpperCase()] = p;
      }
    }
    promoCache = { at: Date.now(), value };
    return value;
  }

  /** { productId: { inStock, boxEligible, soldOutVariants } } for catalog.applyAvailability(). */
  async function availability() {
    const supabase = getSupabase();
    if (!supabase) return {};
    if (Date.now() - availCache.at < TTL_MS) return availCache.value;
    const [settings, stock] = await Promise.all([
      supabase.from('product_settings').select('product_id,in_stock,box_builder_eligible'),
      supabase.from('product_stock').select('product_id,variant_id,on_hand')
    ]);
    const value = {};
    const entry = (id) => (value[id] = value[id] || { soldOutVariants: [] });
    if (!settings.error) {
      for (const s of settings.data || []) {
        const e = entry(s.product_id);
        e.inStock = s.in_stock !== false;
        if (typeof s.box_builder_eligible === 'boolean') e.boxEligible = s.box_builder_eligible;
      }
    }
    if (!stock.error) {
      for (const s of stock.data || []) if (s.on_hand === 0) entry(s.product_id).soldOutVariants.push(s.variant_id);
    }
    availCache = { at: Date.now(), value };
    return value;
  }

  /**
   * Packs ordered beyond tracked stock, read fresh (not cached) at checkout.
   * Returns [] when nothing is short, or when stock can't be read.
   */
  async function shortfalls(lines) {
    const supabase = getSupabase();
    const ids = [...new Set((lines || []).filter((l) => l.type === 'product').map((l) => l.id))];
    if (!supabase || !ids.length) return [];
    const { data, error } = await supabase.from('product_stock').select('product_id,variant_id,on_hand').in('product_id', ids);
    if (error) return [];
    return stockShortfalls(lines, data);
  }

  /**
   * Take an order's packs from stock in one locked step (amc_reserve_stock).
   * { ok: true, reserved: true }   taken; put back with release() if the order isn't saved
   * { ok: true, reserved: false }  function not installed or no database: use the old path
   * { ok: false, short: [...] }    not enough left; nothing was taken
   */
  async function reserve(lines) {
    const supabase = getSupabase();
    if (!supabase || !(lines || []).some((l) => l.type === 'product')) return { ok: true, reserved: false };
    const { error } = await supabase.rpc('amc_reserve_stock', { p_items: lines });
    if (!error) return { ok: true, reserved: true };
    const short = parseStockShort(error);
    if (short) return { ok: false, short: enrichShortfalls(short, lines) };
    if (!isMissingFunction(error)) console.warn('Stock reservation failed, using the old path:', error.message);
    return { ok: true, reserved: false };
  }

  async function release(lines) {
    const supabase = getSupabase();
    if (!supabase) return;
    const { error } = await supabase.rpc('amc_release_stock', { p_items: lines });
    if (error) console.error('Could not put stock back:', error.message);
  }

  function invalidate() {
    promoCache = { at: 0, value: null };
    availCache = { at: 0, value: {} };
  }

  return { promos, availability, shortfalls, reserve, release, invalidate };
}

/** Shortfalls from an AMC_STOCK_SHORT error, or null for any other error. */
function parseStockShort(error) {
  if (!error || !/AMC_STOCK_SHORT/.test(String(error.message || ''))) return null;
  try {
    const list = JSON.parse(error.details || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** PostgREST's "function not found" (migration not run yet). */
function isMissingFunction(error) {
  return error.code === 'PGRST202' || /could not find the function|does not exist/i.test(String(error.message || ''));
}

/** Add each pack's name and detail from the priced lines. */
function enrichShortfalls(short, lines) {
  return short.map((s) => {
    const l = (lines || []).find((x) => x.type === 'product' && x.id === s.id && x.variantId === s.variantId) || {};
    return { id: s.id, variantId: s.variantId, wanted: Number(s.wanted) || 0, left: Number(s.left) || 0, name: l.name || s.id, detail: l.detail || '' };
  });
}

/** Customer-facing message for the first shortfall. */
function shortfallMessage(short) {
  const s = short[0];
  if (!s) return 'Some items in your cart are no longer in stock. Please refresh and try again.';
  const pack = String(s.detail || '').split(' · ')[0];
  const what = `${s.name}${pack ? ` (${pack})` : ''}`;
  return s.left
    ? `Only ${s.left} of ${what} left. Please lower the quantity and try again.`
    : `${what} has just sold out. Please remove it and try again.`;
}

/**
 * Pure: priced quote lines against product_stock rows.
 * Returns [{ id, variantId, name, wanted, left }] for each pack where more
 * is ordered (summed over lines, e.g. two preparations) than is on hand.
 * Untracked stock (on_hand null) never runs short.
 */
function stockShortfalls(lines, stockRows) {
  const onHand = new Map();
  for (const r of stockRows || []) {
    if (Number.isInteger(r.on_hand)) onHand.set(`${r.product_id}/${r.variant_id}`, r.on_hand);
  }
  const wanted = new Map();
  for (const l of lines || []) {
    if (l.type !== 'product') continue;
    const k = `${l.id}/${l.variantId}`;
    const w = wanted.get(k) || { id: l.id, variantId: l.variantId, name: l.name, detail: l.detail, wanted: 0 };
    w.wanted += Number(l.qty) || 0;
    wanted.set(k, w);
  }
  const out = [];
  for (const [k, w] of wanted) {
    if (onHand.has(k) && w.wanted > onHand.get(k)) out.push({ ...w, left: onHand.get(k) });
  }
  return out;
}

module.exports = { createStore, stockShortfalls, parseStockShort, isMissingFunction, enrichShortfalls, shortfallMessage };
