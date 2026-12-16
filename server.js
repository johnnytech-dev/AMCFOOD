'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const catalog = require('./public/js/catalog.js');
const { createStore, shortfallMessage } = require('./lib/store.js');
const { createAdminApi } = require('./lib/admin-api.js');

// ─── Environment (.env is optional) ──────────────────────────────────────────
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
}

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const SUPABASE_URL = process.env.SUPABASE_URL;
// The server is trusted, so it uses the service-role key: the database then
// needs no public insert/select policies at all (see supabase_schema.sql).
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

let supabase = null;
if (SUPABASE_URL && SUPABASE_KEY) {
  supabase = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });
  console.log('Supabase connected:', SUPABASE_URL);
} else {
  console.warn('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set: orders and subscribers will not be stored.');
}

const getSupabase = () => supabase;
// Promo codes and stock set in the admin, cached for 30 seconds.
const store = createStore({ getSupabase });

/** Load stock and active promo codes into the shared catalog before pricing. */
async function liveCatalog() {
  try {
    catalog.applyAvailability(await store.availability());
    return { promos: (await store.promos()) || undefined };
  } catch (err) {
    console.warn('Could not load stock or promo codes:', err.message);
    return {};
  }
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Vercel and most hosts sit behind one proxy; rate limits use the client IP
app.use(express.json({ limit: '50kb' }));

// Only the public/ folder is served. Never the project root (.env, server code).
const PUBLIC_DIR = path.join(__dirname, 'public');
app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: '1h' }));

// ─── Small helpers ───────────────────────────────────────────────────────────
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Tiny in-memory rate limit: `max` requests per `windowMs` per IP and route. */
function rateLimit(max, windowMs) {
  const hits = new Map();
  return (req, res, next) => {
    const key = `${req.ip}|${req.path}`;
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || now - entry.start > windowMs) {
      hits.set(key, { start: now, count: 1 });
    } else if (++entry.count > max) {
      return res.status(429).json({ success: false, message: 'Too many requests. Please wait a minute and try again.' });
    }
    if (hits.size > 10000) hits.clear();
    next();
  };
}

function requireAdmin(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const given = Buffer.from(token);
  const expected = Buffer.from(ADMIN_TOKEN || '');
  const ok = ADMIN_TOKEN && given.length === expected.length && crypto.timingSafeEqual(given, expected);
  if (!ok) return res.status(401).json({ success: false, message: 'Unauthorized.' });
  next();
}

// ─── Catalog API ─────────────────────────────────────────────────────────────
app.get('/api/products', async (req, res) => {
  await liveCatalog();
  const { category, search, sort } = req.query;
  let list = [...catalog.products];
  if (category && category !== 'all') list = list.filter((p) => p.category === category);
  if (search) {
    const q = String(search).toLowerCase();
    list = list.filter((p) => `${p.name} ${p.origin} ${p.shortDescription}`.toLowerCase().includes(q));
  }
  if (sort === 'price-asc') list.sort((a, b) => a.pricePerPortion - b.pricePerPortion);
  else if (sort === 'price-desc') list.sort((a, b) => b.pricePerPortion - a.pricePerPortion);
  res.json({ success: true, count: list.length, products: list });
});

app.get('/api/products/:id', async (req, res) => {
  await liveCatalog();
  const product = catalog.findProduct(req.params.id);
  if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });
  res.json({ success: true, product });
});

app.get('/api/boxes', (req, res) => res.json({ success: true, boxes: catalog.curatedBoxes }));
app.get('/api/addons', (req, res) => res.json({ success: true, addons: catalog.addons }));
app.get('/api/sourcing', (req, res) => res.json({ success: true, origins: catalog.origins }));
app.get('/api/recipes', (req, res) => res.json({ success: true, recipes: catalog.recipes }));

app.get('/api/delivery-zones', (req, res) => res.json({ success: true, currency: catalog.CURRENCY, zones: catalog.DELIVERY_ZONES }));

app.post('/api/delivery-estimate', (req, res) => {
  const est = catalog.estimateDelivery(req.body && req.body.zone);
  if (!est) return res.status(400).json({ success: false, message: 'Please choose a delivery area.' });
  res.json({ success: true, ...est });
});

app.post('/api/quote', async (req, res) => {
  const { items, promoCode, zone } = req.body || {};
  const options = await liveCatalog();
  res.json({ success: true, quote: catalog.quote(items, promoCode, zone, options) });
});

// What is sold out, for the storefront: { productId: { inStock, boxEligible, soldOutVariants } }
app.get('/api/stock', async (req, res) => {
  let stock = {};
  try {
    stock = await store.availability();
  } catch (err) {
    console.warn('Stock lookup failed:', err.message);
  }
  res.set('Cache-Control', 'public, max-age=30');
  res.json({ success: true, stock });
});

// Check one promo code. Codes are not listed publicly, only checked one at a time.
app.post('/api/promo', rateLimit(20, 60_000), async (req, res) => {
  const code = str(req.body && req.body.code, 40).toUpperCase();
  const { promos } = await liveCatalog();
  const map = promos || catalog.PROMOS;
  const promo = code && Object.prototype.hasOwnProperty.call(map, code) ? map[code] : null;
  if (!promo) return res.status(404).json({ success: false, message: `“${code}” isn't a valid code.` });
  const { firstOrderOnly, ...rest } = promo;
  res.json({ success: true, promo: { code, ...rest, firstOrderOnly: !!firstOrderOnly } });
});

// ─── Orders ──────────────────────────────────────────────────────────────────
function refuseShort(res, short) {
  return res.status(400).json({
    success: false,
    message: shortfallMessage(short),
    shortfalls: short.map(({ id, variantId, left }) => ({ id, variantId, left }))
  });
}

app.post('/api/orders', rateLimit(10, 60_000), async (req, res) => {
  const { items, promoCode, customer: c = {} } = req.body || {};

  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    return res.status(400).json({ success: false, message: 'Your cart is empty.' });
  }
  const customer = {
    name: str(c.name, 120),
    email: str(c.email, 200).toLowerCase(),
    phone: catalog.normalizePhone(str(c.phone, 30)),
    address: str(c.address, 300),
    zone: str(c.zone, 40)
  };
  const zone = catalog.findZone(customer.zone);
  if (!customer.name || !EMAIL_RE.test(customer.email) || !customer.phone || !customer.address || !zone) {
    return res.status(400).json({ success: false, message: 'Please check your name, email, phone number, address and delivery area.' });
  }

  const options = await liveCatalog();
  const quote = catalog.quote(items, promoCode, zone.id, options);
  if (quote.rejected.length) {
    return res.status(400).json({ success: false, message: 'Some items in your cart are sold out or no longer available. Please refresh and try again.' });
  }
  // Quick check first, so a short cart is refused before anything else.
  const short = await store.shortfalls(quote.lines);
  if (short.length) return refuseShort(res, short);
  if (quote.promoError) {
    return res.status(400).json({ success: false, message: `The code ${quote.promoError.code} needs an order of at least UGX ${quote.promoError.minSubtotal.toLocaleString('en-US')}.` });
  }
  if (quote.promo && quote.promo.firstOrderOnly && supabase) {
    const { count, error } = await supabase.from('orders').select('id', { count: 'exact', head: true })
      .ilike('customer_email', customer.email.replace(/([%_\\])/g, '\\$1')).not('status', 'in', '("cancelled","refunded")');
    if (!error && count > 0) {
      return res.status(400).json({ success: false, message: `The code ${quote.promo.code} is for first orders only. Remove it to place your order.` });
    }
  }

  const est = catalog.estimateDelivery(zone.id);
  const orderId = `AMC-${crypto.randomInt(100000, 1000000)}`;
  const record = {
    order_id: orderId,
    status: 'confirmed',
    carrier: est.carrier,
    estimated_arrival: est.date,
    customer_name: customer.name,
    customer_email: customer.email,
    customer_phone: customer.phone,
    customer_address: customer.address,
    customer_zip: zone.id, // delivery zone (Uganda has no postcodes)
    items: quote.lines,
    promo_code: quote.promo ? quote.promo.code : null,
    subtotal: quote.subtotal,
    shipping: quote.shipping,
    discount: quote.discount,
    total: quote.total
  };

  if (supabase) {
    // Take the packs from stock in one locked step, so two orders can't both
    // get the last one. Without the stock_reservation migration this does
    // nothing and stock is taken after saving, as before.
    const reservation = await store.reserve(quote.lines);
    if (!reservation.ok) return refuseShort(res, reservation.short);

    let { error } = await supabase.from('orders').insert([record]);
    // Databases created before the customer_phone column: keep the phone in the address.
    if (error && /customer_phone/.test(error.message)) {
      const { customer_phone: phone, ...rest } = record;
      ({ error } = await supabase.from('orders').insert([{ ...rest, customer_address: `${rest.customer_address} · Tel ${phone}` }]));
      if (!error) console.warn('orders.customer_phone column missing: run supabase_schema.sql to add it.');
    }
    if (error) {
      console.error('Order insert failed:', error.message);
      if (reservation.reserved) await store.release(quote.lines);
      store.invalidate();
      return res.status(500).json({ success: false, message: 'We could not save your order. Please try again.' });
    }
    if (!reservation.reserved) {
      // Old path: take the packs out of tracked stock after saving. Best effort:
      // the function exists once the admin migration has run.
      const stockRes = await supabase.rpc('amc_decrement_stock', { p_items: quote.lines });
      if (stockRes.error && !/amc_decrement_stock/.test(stockRes.error.message)) console.warn('Stock update failed:', stockRes.error.message);
    }
    // (Promo use is counted by a database trigger.)
    store.invalidate();
  }

  res.status(201).json({
    success: true,
    order: {
      orderId,
      carrier: est.carrier,
      estimatedArrival: est.label,
      customer: { name: customer.name, email: customer.email },
      currency: quote.currency,
      lines: quote.lines,
      promo: quote.promo,
      subtotal: quote.subtotal,
      discount: quote.discount,
      shipping: quote.shipping,
      total: quote.total,
      stored: !!supabase
    }
  });
});

// ─── Newsletter ──────────────────────────────────────────────────────────────
app.post('/api/newsletter', rateLimit(5, 60_000), async (req, res) => {
  const email = str(req.body && req.body.email, 200).toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
  }
  if (supabase) {
    const { error } = await supabase
      .from('subscribers')
      .upsert([{ email }], { onConflict: 'email', ignoreDuplicates: true });
    if (error) {
      console.error('Subscriber insert failed:', error.message);
      return res.status(500).json({ success: false, message: 'Could not subscribe right now. Please try again.' });
    }
  }
  res.json({ success: true, message: "You're subscribed. Use code AMC10 for 10% off your first box." });
});

// ─── Admin (requires ADMIN_TOKEN) ────────────────────────────────────────────
// Every route in lib/admin-api.js is behind requireAdmin. The original
// GET /api/admin/orders and /api/admin/subscribers responses are unchanged.
app.use('/api/admin', requireAdmin, createAdminApi({ getSupabase, catalog, rateLimit, store }));

// ─── Fallbacks ───────────────────────────────────────────────────────────────
app.use('/api', (req, res) => res.status(404).json({ success: false, message: 'Not found.' }));
app.get('/{*path}', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Invalid JSON.' });
  }
  console.error(err);
  res.status(500).json({ success: false, message: 'Something went wrong.' });
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`AMC Foods running at http://localhost:${PORT}`));
}

module.exports = app;
