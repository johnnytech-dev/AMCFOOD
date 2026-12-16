'use strict';
/**
 * Remove everything scripts/seed-test-data.js added: orders numbered
 * AMC-TEST-…, the rows database triggers made for them (status history,
 * order items, customers), their notes, and test.…@example.com subscribers.
 * Promo use counted for test orders is taken back off promo_codes.times_used.
 * Real orders, customers and subscribers are never touched.
 *
 *   node scripts/clear-test-data.js
 */
const { connect } = require('./db.js');

const TEST_EMAIL = 'test.%@example.com';
const missing = (error) => error && /does not exist|Could not find/.test(error.message);

async function main() {
  const supabase = connect();
  const { data: orders, error } = await supabase.from('orders').select('id,order_id,promo_code').like('order_id', 'AMC-TEST-%');
  if (error) throw new Error(error.message);
  const ids = orders.map((o) => o.id);

  if (ids.length) {
    // Undo the promo uses the orders trigger counted for test orders.
    const uses = {};
    for (const o of orders) if (o.promo_code) uses[o.promo_code] = (uses[o.promo_code] || 0) + 1;
    for (const [code, n] of Object.entries(uses)) {
      const { data: p } = await supabase.from('promo_codes').select('times_used').eq('code', code).maybeSingle();
      if (p) await supabase.from('promo_codes').update({ times_used: Math.max(0, (p.times_used || 0) - n) }).eq('code', code);
    }
    for (const [table, col, values] of [
      ['order_status_history', 'order_id', ids],
      ['order_items', 'order_id', ids],
      ['admin_order_notes', 'order_id', orders.map((o) => o.order_id)]
    ]) {
      const r = await supabase.from(table).delete().in(col, values);
      if (r.error && !missing(r.error)) throw new Error(`${table}: ${r.error.message}`);
    }
    const del = await supabase.from('orders').delete().like('order_id', 'AMC-TEST-%');
    if (del.error) throw new Error(`orders: ${del.error.message}`);
  }

  const customers = await supabase.from('customers').delete().like('email', TEST_EMAIL).select('id');
  if (customers.error && !missing(customers.error)) throw new Error(`customers: ${customers.error.message}`);
  const subs = await supabase.from('subscribers').delete().like('email', TEST_EMAIL).select('id');
  if (subs.error) throw new Error(`subscribers: ${subs.error.message}`);

  console.log(`Removed ${ids.length} test orders, ${(customers.data || []).length} test customers and ${subs.data.length} test subscribers.`);
  console.log('Audit log entries about test orders are kept: the log is never edited.');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
