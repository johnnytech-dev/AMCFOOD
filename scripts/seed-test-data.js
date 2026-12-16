'use strict';
/**
 * Fill the database with clearly marked TEST orders and subscribers, to try
 * the admin dashboards with data. Everything it writes can be removed with
 *   node scripts/clear-test-data.js
 *
 *   node scripts/seed-test-data.js --yes [--orders 40]
 *
 * Test orders are numbered AMC-TEST-xxxxxx and use @example.com emails, so
 * they are easy to spot and are never real customers. Prices come from
 * catalog.quote(), exactly like real checkout.
 */
const { connect } = require('./db.js');
const C = require('../public/js/catalog.js');
const M = require('../lib/admin-metrics.js');


// Small deterministic random generator, so runs are repeatable.
let seed = 20261216;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (list) => list[Math.floor(rand() * list.length)];

const NAMES = ['Aisha Nambi', 'Brian Okello', 'Grace Achieng', 'Daniel Ssemwanga', 'Esther Atim', 'Joseph Mugisha', 'Ruth Nakato', 'Peter Kato', 'Sarah Auma', 'Moses Tumusiime', 'Joan Namatovu', 'Ivan Byaruhanga'];
const STREETS = ['Plot 12 Kira Road, Kamwokya', 'Plot 4 Acacia Avenue, Kololo', 'Ntinda Shopping Area', 'Bugolobi Flats, Block C', 'Entebbe Road, Kajjansi', 'Mukono Town, Plot 9', 'Main Street, Mbarara', 'Jinja Road, Mbale'];

function cart() {
  const r = rand();
  if (r < 0.25) return [{ type: 'box', id: pick(C.curatedBoxes).id, subscribe: rand() < 0.6, qty: 1 }];
  if (r < 0.4) {
    const eligible = C.products.filter((p) => p.boxBuilderEligible);
    const size = rand() < 0.5 ? 6 : 12;
    const portions = {};
    for (let i = 0; i < size; i++) {
      const p = pick(eligible);
      portions[p.id] = (portions[p.id] || 0) + 1;
    }
    return [{ type: 'custom', size, subscribe: rand() < 0.5, portions, qty: 1 }];
  }
  const lines = [];
  const n = 1 + Math.floor(rand() * 3);
  for (let i = 0; i < n; i++) {
    const p = pick(C.products);
    lines.push({ type: 'product', id: p.id, variantId: pick(p.variants).id, prep: p.preparationOptions[0], qty: 1 + Math.floor(rand() * 2) });
  }
  if (rand() < 0.3) lines.push({ type: 'addon', id: pick(C.addons).id, qty: 1 });
  return lines;
}

function makeOrders(now = new Date(), count = 40) {
  const today = M.kampalaDate(now);
  const orders = [];
  for (let i = 0; i < count; i++) {
    // Most orders in the last 60 days, a few older ones, some today.
    const daysAgo = i < 4 ? 0 : i < 8 ? 1 : Math.floor(rand() ** 1.6 * 100);
    const created = new Date(now.getTime() - daysAgo * 864e5 - Math.floor(rand() * 8) * 3600e3);
    // Repeat customers: a third of orders reuse an earlier customer
    const who = i > 6 && rand() < 0.35 ? orders[Math.floor(rand() * orders.length)].who : { n: i, name: pick(NAMES) };
    const zone = pick(['kampala', 'kampala', 'greater-kampala', 'upcountry']);
    const promo = rand() < 0.25 ? pick(['AMC10', 'AMC15', 'FREESHIP']) : '';
    const q = C.quote(cart(), promo, zone);
    const arrival = C.estimateDelivery(zone, created).date;
    let status;
    if (arrival < today) status = rand() < 0.85 ? 'delivered' : pick(['cancelled', 'refunded', 'shipped']);
    else if (arrival === today) status = pick(['packing', 'shipped', 'shipped', 'confirmed']);
    else status = pick(['pending', 'confirmed', 'confirmed', 'packing']);
    const deliveredAt = status === 'delivered'
      ? new Date(M.kampalaStart(rand() < 0.85 ? arrival : M.addDays(arrival, 1)).getTime() + 14 * 3600e3).toISOString()
      : null;
    const phone = `+2567${String(70000000 + who.n * 7919).slice(-8)}`;
    orders.push({
      who,
      row: {
        order_id: `AMC-TEST-${String(100000 + i).slice(-6)}`,
        status,
        carrier: C.findZone(zone).carrier,
        estimated_arrival: arrival,
        customer_name: who.name,
        customer_email: `test.${who.n}@example.com`,
        customer_phone: phone,
        customer_address: pick(STREETS),
        customer_zip: zone,
        items: q.lines,
        promo_code: q.promo ? q.promo.code : null,
        subtotal: q.subtotal,
        shipping: q.shipping,
        discount: q.discount,
        total: q.total,
        created_at: created.toISOString(),
        updated_at: created.toISOString(),
        delivered_at: deliveredAt
      }
    });
  }
  return orders.map((o) => o.row);
}

function makeSubscribers(now = new Date()) {
  const rows = [];
  for (let i = 0; i < 25; i++) {
    rows.push({
      // Some subscribers are also customers, so conversion shows up
      email: `test.${i < 12 ? i * 2 : 100 + i}@example.com`,
      promo_sent: rand() < 0.5,
      subscribed_at: new Date(now.getTime() - Math.floor(rand() * 110) * 864e5).toISOString()
    });
  }
  return rows;
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.includes('--yes')) {
    console.log('This writes TEST orders (AMC-TEST-…) and subscribers (test.…@example.com) to the database in .env.');
    console.log('Run again with --yes to go ahead. Remove them later with: node scripts/clear-test-data.js');
    return;
  }
  const count = Math.min(500, Math.max(1, Number(args[args.indexOf('--orders') + 1]) || 40));
  const supabase = connect();
  let orders = makeOrders(new Date(), count);
  let { error } = await supabase.from('orders').insert(orders);
  if (error && /customer_phone|delivered_at|updated_at/.test(error.message)) {
    console.warn('Some new columns are missing (run the admin migration); storing the phone number with the address instead.');
    orders = orders.map(({ customer_phone: phone, delivered_at: d, updated_at: u, ...rest }) => ({ ...rest, customer_address: `${rest.customer_address} · Tel ${phone}` }));
    ({ error } = await supabase.from('orders').insert(orders));
  }
  if (error) throw new Error(`Orders: ${error.message}`);
  const subs = makeSubscribers();
  const res = await supabase.from('subscribers').upsert(subs, { onConflict: 'email', ignoreDuplicates: true });
  if (res.error) throw new Error(`Subscribers: ${res.error.message}`);
  console.log(`Added ${orders.length} test orders and ${subs.length} test subscribers.`);
  console.log('Remove them with: node scripts/clear-test-data.js');
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { makeOrders, makeSubscribers };
