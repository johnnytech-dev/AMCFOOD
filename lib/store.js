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

  function invalidate() {
    promoCache = { at: 0, value: null };
    availCache = { at: 0, value: {} };
  }

  return { promos, availability, invalidate };
}

module.exports = { createStore };
