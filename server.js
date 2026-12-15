'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const catalog = require('./public/js/catalog.js');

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

const app = express();
app.disable('x-powered-by');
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
  const ok =
    ADMIN_TOKEN &&
    token.length === ADMIN_TOKEN.length &&
    crypto.timingSafeEqual(Buffer.from(token), Buffer.from(ADMIN_TOKEN));
  if (!ok) return res.status(401).json({ success: false, message: 'Unauthorized.' });
  next();
}

// ─── Catalog API ─────────────────────────────────────────────────────────────
app.get('/api/products', (req, res) => {
  const { category, search, sort } = req.query;
  let list = [...catalog.products];
  if (category && category !== 'all') list = list.filter((p) => p.category === category);
  if (search) {
    const q = String(search).toLowerCase();
    list = list.filter((p) => `${p.name} ${p.origin} ${p.shortDescription}`.toLowerCase().includes(q));
  }
  if (sort === 'price-asc') list.sort((a, b) => a.pricePerPortion - b.pricePerPortion);
  else if (sort === 'price-desc') list.sort((a, b) => b.pricePerPortion - a.pricePerPortion);
  else if (sort === 'rating') list.sort((a, b) => b.rating - a.rating);
  res.json({ success: true, count: list.length, products: list });
});

app.get('/api/products/:id', (req, res) => {
  const product = catalog.findProduct(req.params.id);
  if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });
  res.json({ success: true, product });
});

app.get('/api/boxes', (req, res) => res.json({ success: true, boxes: catalog.curatedBoxes }));
app.get('/api/addons', (req, res) => res.json({ success: true, addons: catalog.addons }));
app.get('/api/sourcing', (req, res) => res.json({ success: true, origins: catalog.origins }));
app.get('/api/recipes', (req, res) => res.json({ success: true, recipes: catalog.recipes }));

app.post('/api/validate-zip', (req, res) => {
  const est = catalog.estimateDelivery(req.body && req.body.zipCode);
  if (!est) return res.status(400).json({ success: false, message: 'Please enter a 5-digit ZIP code.' });
  res.json({ success: true, ...est });
});

app.post('/api/quote', (req, res) => {
  const { items, promoCode } = req.body || {};
  res.json({ success: true, quote: catalog.quote(items, promoCode) });
});

// ─── Orders ──────────────────────────────────────────────────────────────────
app.post('/api/orders', rateLimit(10, 60_000), async (req, res) => {
  const { items, promoCode, customer: c = {} } = req.body || {};

  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    return res.status(400).json({ success: false, message: 'Your cart is empty.' });
  }
  const quote = catalog.quote(items, promoCode);
  if (quote.rejected.length) {
    return res.status(400).json({ success: false, message: 'Some items in your cart are no longer available. Please refresh and try again.' });
  }

  const customer = {
    name: str(c.name, 120),
    email: str(c.email, 200).toLowerCase(),
    address: str(c.address, 300),
    zipCode: str(c.zipCode, 5)
  };
  if (!customer.name || !EMAIL_RE.test(customer.email) || !customer.address || !/^\d{5}$/.test(customer.zipCode)) {
    return res.status(400).json({ success: false, message: 'Please check your name, email, address and ZIP code.' });
  }

  const est = catalog.estimateDelivery(customer.zipCode);
  const orderId = `AMC-${crypto.randomInt(100000, 1000000)}`;
  const record = {
    order_id: orderId,
    status: 'confirmed',
    carrier: est.carrier,
    estimated_arrival: est.date,
    customer_name: customer.name,
    customer_email: customer.email,
    customer_address: customer.address,
    customer_zip: customer.zipCode,
    items: quote.lines,
    promo_code: quote.promo ? quote.promo.code : null,
    subtotal: quote.subtotal,
    shipping: quote.shipping,
    discount: quote.discount,
    total: quote.total
  };

  if (supabase) {
    const { error } = await supabase.from('orders').insert([record]);
    if (error) {
      console.error('Order insert failed:', error.message);
      return res.status(500).json({ success: false, message: 'We could not save your order. Please try again.' });
    }
  }

  res.status(201).json({
    success: true,
    order: {
      orderId,
      carrier: est.carrier,
      estimatedArrival: est.label,
      customer: { name: customer.name, email: customer.email },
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
app.get('/api/admin/orders', requireAdmin, async (req, res) => {
  if (!supabase) return res.status(503).json({ success: false, message: 'Database not connected.' });
  const { data, error } = await supabase.from('orders').select('*').order('created_at', { ascending: false }).limit(100);
  if (error) return res.status(500).json({ success: false, message: error.message });
  res.json({ success: true, orders: data });
});

app.get('/api/admin/subscribers', requireAdmin, async (req, res) => {
  if (!supabase) return res.status(503).json({ success: false, message: 'Database not connected.' });
  const { data, error } = await supabase.from('subscribers').select('*').order('subscribed_at', { ascending: false });
  if (error) return res.status(500).json({ success: false, message: error.message });
  res.json({ success: true, count: data.length, subscribers: data });
});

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
