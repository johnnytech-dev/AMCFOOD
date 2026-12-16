/**
 * AMC Foods storefront.
 * Plain JavaScript, no build step. Works from a static host (GitHub Pages),
 * from file://, and behind server.js, which adds order and newsletter storage.
 * All prices come from catalog.js; the server re-prices every order.
 */
(function () {
  'use strict';

  const C = window.AMC_CATALOG;
  if (!C) {
    console.error('catalog.js must load before app.js');
    return;
  }

  // ── Helpers ────────────────────────────────────────────────────────────────
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  // Ugandan shillings, whole numbers, shown as "UGX 122,000".
  const money = new Intl.NumberFormat('en-UG', { style: 'currency', currency: C.CURRENCY, currencyDisplay: 'code', minimumFractionDigits: 0, maximumFractionDigits: 0 });
  const fmt = (n) => money.format(n);
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
  const icon = (name, cls = '') => `<svg class="icon${cls ? ' ' + cls : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const omega = (mg) => `${mg.toLocaleString('en-UG')} mg`;
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const canUseApi = location.protocol === 'http:' || location.protocol === 'https:';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const isDesktop = () => window.matchMedia('(min-width: 900px)').matches;
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // Unsplash URLs carry a width parameter; build a responsive srcset from it.
  const sized = (url, w) => url.replace(/([?&])w=\d+/, `$1w=${w}`);
  const srcset = (url, widths) => widths.map((w) => `${esc(sized(url, w))} ${w}w`).join(', ');
  const img = (url, { w = 800, h = 600, sizes = '100vw', widths = [400, 800], eager = false, alt = '' } = {}) =>
    `<img src="${esc(sized(url, w))}" srcset="${srcset(url, widths)}" sizes="${sizes}" width="${w}" height="${h}" alt="${esc(alt)}" ${eager ? 'loading="eager"' : 'loading="lazy"'} decoding="async">`;

  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
    }
  };

  async function postJson(url, body) {
    if (!canUseApi) throw new Error('offline');
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => null);
    if (!data) throw new Error('no-api'); // e.g. static hosting returning an HTML 404/405
    return { ok: res.ok, data };
  }

  /**
   * Re-render without losing keyboard focus. Focusable controls carry a
   * data-fkey; after the update, focus returns to the same key, or to the
   * first matching fallback (e.g. "Add" turns into a stepper).
   */
  function keepFocus(fn) {
    const key = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.fkey : null;
    fn();
    if (!key) return;
    const alts = [key, key.replace(/^add-/, 'inc-'), key.replace(/^(inc|dec)-/, 'add-'),
      key.replace(/^binc-/, 'bdec-'), key.replace(/^bdec-/, 'binc-')];
    for (const k of alts) {
      const el = document.querySelector(`[data-fkey="${CSS.escape(k)}"]`);
      if (el && !el.disabled) { el.focus({ preventScroll: true }); return; }
    }
  }

  // ── State ──────────────────────────────────────────────────────────────────
  const state = {
    cart: (store.get('amc.cart', []) || []).filter((l) => C.priceLine(l)),
    promo: store.get('amc.promo', ''),
    delivery: (() => { const d = store.get('amc.delivery', null); return d && C.findZone(d.zone) ? C.estimateDelivery(d.zone) : null; })(),
    category: 'all',
    tag: 'all',
    search: '',
    sort: 'featured',
    variantIdx: {},
    prep: {},
    box: { size: 12, subscribe: true, portions: {} },
    checkoutStep: 1
  };

  const persist = () => {
    store.set('amc.cart', state.cart);
    store.set('amc.promo', state.promo);
  };

  // Codes checked with the server (from the promo_codes table). Until a check
  // succeeds, and on static hosting, the built-in C.PROMOS are used.
  const live = { promos: null };
  const quoteOptions = () => (live.promos ? { promos: live.promos } : undefined);
  const isSoldOut = (p, v) => !!(p && (p.soldOut || (v && v.soldOut)));
  /** First pack that can be bought, or the one asked for if it can. */
  const buyableVariant = (p, idx) => (p.variants[idx] && !p.variants[idx].soldOut ? idx : p.variants.findIndex((v) => !v.soldOut));

  const prepFor = (p) => state.prep[p.id] || p.preparationOptions[0];

  // ── Toast ──────────────────────────────────────────────────────────────────
  let toastTimer;
  function toast(msg, action) {
    const el = $('#toast');
    el.innerHTML = `${icon('check')}<span>${esc(msg)}</span>${action ? `<button type="button" class="link" data-action="${action.action}">${esc(action.label)}</button>` : ''}`;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-visible'), 4000);
  }
  $('#toast').addEventListener('mouseenter', () => clearTimeout(toastTimer));
  $('#toast').addEventListener('mouseleave', () => { toastTimer = setTimeout(() => $('#toast').classList.remove('is-visible'), 2000); });

  // ── Dialogs ────────────────────────────────────────────────────────────────
  function openDialog(id) {
    const d = document.getElementById(id);
    if (!d || d.open) return;
    d.showModal();
    document.body.classList.add('has-dialog');
  }
  function closeDialog(id) {
    const d = document.getElementById(id);
    if (d && d.open) d.close();
  }
  $$('dialog').forEach((d) => {
    d.addEventListener('close', () => {
      if (!$$('dialog').some((x) => x.open)) document.body.classList.remove('has-dialog');
    });
    d.addEventListener('click', (e) => {
      if (e.target === d) d.close(); // backdrop
      else if (e.target.closest('[data-close]')) d.close();
    });
  });

  // ── Announcement bar ──────────────────────────────────────────────────────
  const announcements = [
    'Free delivery on orders over UGX 400,000',
    'Build a 6 or 12 portion box: 5% off, plus 10% when you subscribe',
    'New here? Use code AMC10 for 10% off',
    'Delivered Monday to Saturday across Uganda, packed on dry ice'
  ];
  let announceIdx = 0;
  let announceTimer = null;
  function startAnnouncements() {
    if (reducedMotion.matches || announceTimer) return;
    announceTimer = setInterval(() => {
      const el = $('#announce-msg');
      el.classList.add('is-fading');
      setTimeout(() => {
        announceIdx = (announceIdx + 1) % announcements.length;
        el.textContent = announcements[announceIdx];
        el.classList.remove('is-fading');
      }, 250);
    }, 6000);
  }
  function stopAnnouncements() {
    clearInterval(announceTimer);
    announceTimer = null;
  }
  // Pause while the pointer or keyboard focus is on the bar (WCAG 2.2.2).
  const announce = $('.announce');
  announce.addEventListener('mouseenter', stopAnnouncements);
  announce.addEventListener('mouseleave', startAnnouncements);
  announce.addEventListener('focusin', stopAnnouncements);
  announce.addEventListener('focusout', startAnnouncements);
  $('#announce-toggle').addEventListener('click', (e) => {
    const paused = e.currentTarget.getAttribute('aria-pressed') === 'true';
    e.currentTarget.setAttribute('aria-pressed', String(!paused));
    e.currentTarget.setAttribute('aria-label', paused ? 'Pause announcements' : 'Play announcements');
    $('use', e.currentTarget).setAttribute('href', paused ? '#i-pause' : '#i-play');
    announce.dataset.paused = String(!paused);
    if (paused) startAnnouncements(); else stopAnnouncements();
  });
  announce.addEventListener('mouseleave', () => { if (announce.dataset.paused === 'true') stopAnnouncements(); });
  announce.addEventListener('focusout', () => { if (announce.dataset.paused === 'true') stopAnnouncements(); });

  // ── Header: shrink on scroll, stuck filter bar ────────────────────────────
  const header = $('#header');
  const filterbar = $('#filterbar');
  let ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      header.classList.toggle('is-scrolled', window.scrollY > 8);
      const top = filterbar.getBoundingClientRect().top;
      filterbar.classList.toggle('is-stuck', top <= header.offsetHeight + 1 && $('#shop').getBoundingClientRect().bottom > header.offsetHeight + 120);
      ticking = false;
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });

  // ── Mobile menu ───────────────────────────────────────────────────────────
  const menu = $('#menu');
  const menuBtn = $('#menu-btn');
  function openMenu() {
    menu.hidden = false;
    menu.setAttribute('data-open', '');
    menuBtn.setAttribute('aria-expanded', 'true');
    document.body.classList.add('has-dialog');
    $('[data-close-menu].icon-btn', menu).focus();
  }
  function closeMenu(restoreFocus = true) {
    if (menu.hidden) return;
    menu.hidden = true;
    menu.removeAttribute('data-open');
    menuBtn.setAttribute('aria-expanded', 'false');
    if (!$$('dialog').some((x) => x.open)) document.body.classList.remove('has-dialog');
    if (restoreFocus) menuBtn.focus();
  }
  menuBtn.addEventListener('click', openMenu);
  menu.addEventListener('click', (e) => {
    if (e.target.closest('[data-close-menu]')) closeMenu(!e.target.closest('a'));
  });
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return closeMenu();
    if (e.key !== 'Tab') return;
    // Keep focus inside the full-screen menu.
    const items = $$('a, button, input', menu).filter((el) => el.offsetParent !== null);
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  window.matchMedia('(min-width: 1200px)').addEventListener('change', (m) => { if (m.matches) closeMenu(false); });

  // ── Featured card ──────────────────────────────────────────────────────────
  function renderFeatured() {
    const p = C.findProduct('prod-sockeye-salmon');
    const v = p.variants[0];
    $('#featured-card').innerHTML = `
      <span class="tag tag--accent-soft" style="justify-self:start">Featured</span>
      <p class="feature-card__title">${esc(p.name)}</p>
      <p class="small muted">${esc(p.origin)} · ${omega(p.nutrition.omega3)} omega-3 per portion</p>
      <div class="feature-card__row">
        <span><span class="price num">${fmt(v.price / v.packCount)}</span> <span class="caption muted">per ${esc(p.portionSize)} portion</span></span>
        ${p.soldOut
          ? '<button type="button" class="btn btn--primary btn--sm" disabled>Sold out</button>'
          : `<button type="button" class="btn btn--primary btn--sm" data-action="add-product" data-id="${p.id}" data-variant="0">Add ${v.packCount}-pack</button>`}
      </div>`;
  }

  // ── Catalog ────────────────────────────────────────────────────────────────
  function renderCategoryChips() {
    $('#category-chips').innerHTML = C.CATEGORIES.map(
      (c) => `<button type="button" class="chip" data-category="${c.id}" aria-pressed="${c.id === state.category}">${esc(c.label)}</button>`
    ).join('');
  }

  function filteredProducts() {
    const q = state.search.trim().toLowerCase();
    const list = C.products.filter((p) => {
      if (state.category !== 'all' && p.category !== state.category) return false;
      if (state.tag === 'omega' && p.nutrition.omega3 < 1000) return false;
      if (state.tag === 'value' && p.pricePerPortion >= 40000) return false;
      if (state.tag === 'box' && !p.boxBuilderEligible) return false;
      if (q) {
        const hay = `${p.name} ${p.origin} ${p.shortDescription} ${p.tag}`.toLowerCase();
        if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
      }
      return true;
    });
    if (state.sort === 'price-asc') list.sort((a, b) => a.pricePerPortion - b.pricePerPortion);
    else if (state.sort === 'price-desc') list.sort((a, b) => b.pricePerPortion - a.pricePerPortion);
    return list;
  }

  /** Index of the cart line for this product + pack + preparation, or -1. */
  function productLineIndex(p) {
    const v = p.variants[state.variantIdx[p.id] || 0];
    const prep = prepFor(p);
    return state.cart.findIndex((l) => l.type === 'product' && l.id === p.id && l.variantId === v.id && l.prep === prep);
  }

  function cardActions(p) {
    const i = productLineIndex(p);
    const v = p.variants[state.variantIdx[p.id] || 0];
    if (isSoldOut(p, v)) {
      return `<button type="button" class="btn btn--primary btn--block" disabled data-fkey="add-${p.id}">Sold out</button>`;
    }
    if (i < 0) {
      return `<button type="button" class="btn btn--primary btn--block" data-action="add-product" data-id="${p.id}" data-fkey="add-${p.id}">${icon('cart', 'icon--sm')} Add to cart</button>`;
    }
    const qty = state.cart[i].qty;
    return `
      <div class="stepper stepper--block stepper--accent" role="group" aria-label="${esc(p.name)} in cart">
        <button type="button" data-action="qty" data-index="${i}" data-delta="-1" data-fkey="dec-${p.id}" aria-label="Remove one ${v.packCount}-pack">${icon('minus')}</button>
        <output class="small" aria-live="polite">${qty} in cart</output>
        <button type="button" data-action="qty" data-index="${i}" data-delta="1" data-fkey="inc-${p.id}" aria-label="Add another ${v.packCount}-pack" ${qty >= 50 ? 'disabled' : ''}>${icon('plus')}</button>
      </div>`;
  }

  function productCard(p) {
    const idx = state.variantIdx[p.id] || 0;
    const v = p.variants[idx];
    const prep = prepFor(p);
    return `
      <article class="card" data-product="${p.id}">
        <button type="button" class="media media--4x3" data-action="open-product" data-id="${p.id}" aria-label="Quick view: ${esc(p.name)}">
          ${img(p.image, { sizes: '(min-width: 1200px) 290px, (min-width: 900px) 30vw, (min-width: 640px) 46vw, 92vw' })}
          <span class="tag tag--brand">${esc(p.badge)}</span>
          <span class="media__hint tag tag--neutral" aria-hidden="true">Quick view</span>
        </button>
        <div class="card__body">
          <p class="card__origin">${icon('pin', 'icon--sm')}<span>${esc(p.origin)}</span></p>
          <h3 class="card__title"><button type="button" data-action="open-product" data-id="${p.id}">${esc(p.name)}</button></h3>
          <p class="card__desc">${esc(p.shortDescription)}</p>
          <div class="segmented segmented--block" role="group" aria-label="Pack size">
            ${p.variants.map((x, i) => `<button type="button" data-action="pick-variant" data-id="${p.id}" data-variant="${i}" data-fkey="v-${p.id}-${i}" aria-pressed="${i === idx}"${x.soldOut ? ' data-soldout' : ''}>${x.packCount} ${esc(p.unit)}${x.soldOut ? '<span class="sr-only">, sold out</span>' : ''}</button>`).join('')}
          </div>
          <label class="sr-only" for="prep-${p.id}">Preparation for ${esc(p.name)}</label>
          <select class="select select--sm prep" id="prep-${p.id}" data-prep-for="${p.id}" data-fkey="prep-${p.id}">
            ${p.preparationOptions.map((o) => `<option${o === prep ? ' selected' : ''}>${esc(o)}</option>`).join('')}
          </select>
          <div class="card__pricing">
            <span class="price num">${fmt(v.price)}</span>
            <span class="per num">${fmt(v.price / v.packCount)} / portion</span>
            <span class="card__pack">${v.packCount} × ${esc(p.portionSize)} · ${esc(v.totalWeight)}</span>
          </div>
          <div class="card__actions">${cardActions(p)}</div>
        </div>
      </article>`;
  }

  function renderCatalog() {
    const list = filteredProducts();
    const grid = $('#product-grid');
    grid.setAttribute('aria-busy', 'false');
    const count = $('#results-count');
    if (!list.length) {
      grid.innerHTML = `
        <div class="empty">
          ${icon('search')}
          <h3>Nothing matches that</h3>
          <p>Try a different search, or clear the filters to see all ${C.products.length} products.</p>
          <button type="button" class="btn btn--secondary" data-action="reset-filters">Clear filters</button>
        </div>`;
      count.textContent = 'No products match';
      return;
    }
    grid.innerHTML = list.map(productCard).join('');
    count.textContent = list.length === C.products.length
      ? `${plural(list.length, 'product')}`
      : `${list.length} of ${plural(C.products.length, 'product')}`;
  }

  /** Update only the add/stepper area of each card, after the cart changes. */
  function refreshCardActions() {
    keepFocus(() => {
      $$('#product-grid .card').forEach((card) => {
        const p = C.findProduct(card.dataset.product);
        $('.card__actions', card).innerHTML = cardActions(p);
      });
    });
  }

  function setCategory(cat) {
    state.category = C.CATEGORIES.some((c) => c.id === cat) ? cat : 'all';
    keepFocus(renderCategoryChips);
    renderCatalog();
  }

  function setTag(tag) {
    state.tag = tag;
    $$('#tag-chips .chip').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tag === tag)));
    renderCatalog();
  }

  function setSearch(value) {
    state.search = value;
    $$('[data-search]').forEach((el) => { if (el.value !== value) el.value = value; });
    renderCatalog();
  }

  function resetFilters() {
    setSearch('');
    state.category = 'all';
    renderCategoryChips();
    setTag('all');
    $('#category-chips .chip').focus();
  }

  // ── Quick view ────────────────────────────────────────────────────────────
  function renderProductDialog(id) {
    const p = C.findProduct(id);
    if (!p) return;
    const idx = state.variantIdx[p.id] || 0;
    const v = p.variants[idx];
    const prep = prepFor(p);
    const n = p.nutrition;
    $('#product-dialog-body').innerHTML = `
      <div class="pdp" data-product="${p.id}">
        <div class="pdp__img">${img(p.image, { w: 800, h: 800, widths: [400, 800], sizes: '(min-width: 900px) 480px, 92vw', eager: true, alt: p.name })}</div>
        <div class="pdp__info">
          <p class="card__origin">${icon('pin', 'icon--sm')}<span>${esc(p.origin)} · ${esc(p.harvestMethod)}</span></p>
          <h2 id="pdp-title">${esc(p.name)}</h2>
          <p class="muted">${esc(p.shortDescription)}</p>

          <div class="field">
            <span class="field__label" id="pdp-pack-label">Pack size</span>
            <div class="segmented segmented--block" role="group" aria-labelledby="pdp-pack-label">
              ${p.variants.map((x, i) => `<button type="button" data-action="pick-variant" data-id="${p.id}" data-variant="${i}" data-fkey="pv-${p.id}-${i}" aria-pressed="${i === idx}"${x.soldOut ? ' data-soldout' : ''}>${x.packCount} ${esc(p.unit)} · ${fmt(x.price)}${x.soldOut ? '<span class="sr-only">, sold out</span>' : ''}</button>`).join('')}
            </div>
            <p class="field__help num">${fmt(v.price / v.packCount)} per ${esc(p.portionSize)} portion · ${esc(v.totalWeight)} total</p>
          </div>
          <div class="field">
            <label class="field__label" for="pdp-prep">Preparation</label>
            <select class="select" id="pdp-prep" data-prep-for="${p.id}" data-fkey="pdp-prep">${p.preparationOptions.map((o) => `<option${o === prep ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>
          </div>
          ${isSoldOut(p, v)
            ? `<button type="button" class="btn btn--primary btn--block btn--lg" disabled>Sold out</button>`
            : `<button type="button" class="btn btn--primary btn--block btn--lg" data-action="add-product" data-id="${p.id}" data-source="pdp">
            Add ${v.packCount} ${esc(p.unit)} · ${fmt(v.price)}
          </button>`}
          <p class="notice">${icon('snow', 'icon--sm')}<span>${esc(p.flashFrozen)}.</span></p>

          <table class="nutrition">
            <caption>Nutrition per ${esc(p.portionSize)} portion</caption>
            <tbody>
              <tr><th scope="row">Calories</th><td>${esc(n.calories)}</td></tr>
              <tr><th scope="row">Protein</th><td>${esc(n.protein)}</td></tr>
              <tr><th scope="row">Omega-3</th><td>${omega(n.omega3)}</td></tr>
              <tr><th scope="row">Fat</th><td>${esc(n.fat)}</td></tr>
              ${n.sodium ? `<tr><th scope="row">Sodium</th><td>${esc(n.sodium)}</td></tr>` : ''}
            </tbody>
          </table>
          <div class="tip"><strong>${icon('chef', 'icon--sm')} How to cook it</strong>${esc(p.cookingTips)}</div>
        </div>
      </div>`;
  }

  function pickVariant(id, idx) {
    state.variantIdx[id] = idx;
    keepFocus(() => {
      const card = $(`#product-grid [data-product="${id}"]`);
      if (card) card.outerHTML = productCard(C.findProduct(id));
      if ($('#product-dialog').open) renderProductDialog(id);
    });
  }

  function setPrep(id, prep) {
    state.prep[id] = prep;
    keepFocus(() => {
      const card = $(`#product-grid [data-product="${id}"]`);
      if (card) {
        $('.prep', card).value = prep;
        $('.card__actions', card).innerHTML = cardActions(C.findProduct(id));
      }
    });
  }

  // ── Cart ───────────────────────────────────────────────────────────────────
  const lineKey = (l) =>
    JSON.stringify([l.type, l.id, l.variantId, l.prep, !!l.subscribe, l.size, l.portions]);

  function bumpCart() {
    const btn = $('#cart-btn');
    btn.classList.remove('bump');
    void btn.offsetWidth;
    btn.classList.add('bump');
  }

  function addLine(line, label, { quiet = false } = {}) {
    const key = lineKey(line);
    const existing = state.cart.find((l) => lineKey(l) === key);
    if (existing) existing.qty = Math.min(50, existing.qty + 1);
    else state.cart.push({ ...line, qty: 1 });
    persist();
    renderCart();
    bumpCart();
    if (!quiet) toast(`Added ${label}`, { action: 'open-cart', label: 'View cart' });
  }

  function addProduct(id, opts = {}) {
    const p = C.findProduct(id);
    if (!p) return;
    const quick = opts.variant != null; // featured card and recipes add the default pack
    const idx = quick ? buyableVariant(p, opts.variant) : state.variantIdx[id] || 0;
    const v = p.variants[idx];
    if (!v || isSoldOut(p, v)) {
      toast(`Sorry, ${p.name} is sold out right now`);
      return;
    }
    const prep = opts.prep || (quick ? p.preparationOptions[0] : prepFor(p));
    addLine({ type: 'product', id, variantId: v.id, prep }, `${p.name}, ${v.packCount} ${p.unit}`);
  }

  function setQty(i, qty) {
    if (!state.cart[i]) return;
    if (qty <= 0) state.cart.splice(i, 1);
    else state.cart[i].qty = Math.min(50, qty);
    persist();
    renderCart();
  }

  function lineImage(l) {
    return l.image ? img(l.image, { w: 128, h: 128, widths: [128], sizes: '64px' }) : '';
  }

  function renderCart() {
    const q = quoteNow();
    const count = state.cart.reduce((s, l) => s + l.qty, 0);
    $('#cart-count').textContent = count;
    $('#cart-btn').setAttribute('aria-label', `Cart, ${plural(count, 'item')}`);
    $('#cart-title').textContent = count ? `Your cart (${count})` : 'Your cart';

    // Free delivery progress
    const free = q.subtotal >= C.FREE_SHIPPING_THRESHOLD;
    const pct = Math.min(100, Math.round((q.subtotal / C.FREE_SHIPPING_THRESHOLD) * 100));
    const meter = $('#ship-meter');
    meter.setAttribute('aria-valuenow', String(pct));
    meter.classList.toggle('is-done', free || !!(q.promo && q.promo.freeShipping));
    $('span', meter).style.width = `${q.promo && q.promo.freeShipping ? 100 : pct}%`;
    $('#ship-progress-label').innerHTML = free
      ? '<strong>Your order is delivered free.</strong>'
      : q.promo && q.promo.freeShipping
        ? '<strong>Free delivery applied with FREESHIP.</strong>'
        : `You're <strong class="num">${fmt(q.toFreeShipping)}</strong> away from free delivery.`;
    $('#ship-progress').hidden = !state.cart.length;

    // Lines
    keepFocus(() => {
      const linesEl = $('#cart-lines');
      if (!state.cart.length) {
        linesEl.innerHTML = `
          <li class="empty" style="padding:var(--sp-12) var(--sp-4)">
            ${icon('box')}
            <h3>Your cart is empty</h3>
            <p>Start with a few fillets, or build a box of 6 or 12 portions.</p>
            <button type="button" class="btn btn--brand" data-action="go" data-href="#shop" data-fkey="cart-empty-shop">Shop the catch</button>
          </li>`;
      } else {
        linesEl.innerHTML = q.lines.map((l, i) => `
          <li class="line">
            <div class="line__img">${lineImage(l)}</div>
            <div>
              <p class="line__name">${esc(l.name)}</p>
              <p class="line__detail">${esc(l.detail)}</p>
              <div class="stepper" role="group" aria-label="Quantity of ${esc(l.name)}">
                <button type="button" data-action="qty" data-index="${i}" data-delta="-1" data-fkey="cdec-${i}" aria-label="${l.qty === 1 ? 'Remove' : 'Decrease quantity'}">${icon('minus', 'icon--sm')}</button>
                <output>${l.qty}</output>
                <button type="button" data-action="qty" data-index="${i}" data-delta="1" data-fkey="cinc-${i}" aria-label="Increase quantity" ${l.qty >= 50 ? 'disabled' : ''}>${icon('plus', 'icon--sm')}</button>
              </div>
            </div>
            <div class="line__right">
              <span class="price num">${fmt(l.lineTotal)}</span>
              <button type="button" class="line__remove" data-action="remove-line" data-index="${i}" data-fkey="crm-${i}">Remove<span class="sr-only"> ${esc(l.name)}</span></button>
            </div>
          </li>`).join('');
      }

      // Add-ons carousel: only those not already in the cart.
      const inCart = new Set(state.cart.filter((l) => l.type === 'addon').map((l) => l.id));
      const addons = C.addons.filter((a) => !inCart.has(a.id));
      $('#cart-addons').innerHTML = state.cart.length && addons.length
        ? `<section aria-labelledby="addons-title">
            <h3 class="addons__title" id="addons-title">Goes well with</h3>
            <ul class="addons__track">${addons.map((a) => `
              <li class="addon">
                <div class="addon__img">${img(a.image, { w: 200, h: 150, widths: [200], sizes: '168px' })}</div>
                <span class="addon__name">${esc(a.name)}</span>
                <span class="caption muted">${esc(a.size)} · <span class="num">${fmt(a.price)}</span></span>
                <button type="button" class="btn btn--ghost btn--sm" data-action="add-addon" data-id="${a.id}" data-fkey="addon-${a.id}">Add<span class="sr-only"> ${esc(a.name)}</span></button>
              </li>`).join('')}
            </ul>
          </section>`
        : '';
    });

    $('#cart-foot').hidden = !state.cart.length;
    $('#cart-totals').innerHTML = totalsHtml(q);
    const msg = $('#promo-msg');
    if (q.promoError && state.cart.length) {
      msg.textContent = `${q.promoError.code} applies from a subtotal of ${fmt(q.promoError.minSubtotal)}.`;
      msg.className = 'form-msg is-error';
      msg.dataset.min = '1';
    } else if (msg.dataset.min) {
      delete msg.dataset.min;
      msg.textContent = q.promo ? `Applied: ${q.promo.label}` : '';
      msg.className = q.promo ? 'form-msg is-ok' : 'form-msg';
    }
    $('#checkout-btn').disabled = !state.cart.length;
    if (document.activeElement !== $('#promo-input')) $('#promo-input').value = state.promo;

    refreshCardActions();
    if ($('#checkout-dialog').open) renderOrderSummary();
  }

  function totalsHtml(q) {
    return `
      <dt>Subtotal</dt><dd>${fmt(q.subtotal)}</dd>
      ${q.discount ? `<dt class="is-discount">${esc(q.promo.label)}</dt><dd class="is-discount">−${fmt(q.discount)}</dd>` : ''}
      <dt>${q.zone ? `Delivery · ${esc(C.findZone(q.zone).short)}` : q.shipping ? 'Delivery from' : 'Delivery'}</dt><dd>${q.shipping ? fmt(q.shipping) : q.subtotal ? 'Free' : '—'}</dd>
      <dt class="is-total">Total</dt><dd class="is-total">${fmt(q.total)}</dd>`;
  }

  /**
   * Ask the server about a code. Returns the promo, false when the server
   * says it isn't valid, or null when there is no API (then C.PROMOS decides).
   */
  async function checkPromo(code) {
    try {
      const { ok, data } = await postJson('api/promo', { code });
      if (ok && data.promo) return data.promo;
      return data && data.success === false && !ok ? false : null;
    } catch {
      return null;
    }
  }

  function promoMessage(text, kind) {
    const msg = $('#promo-msg');
    msg.textContent = text;
    msg.className = `form-msg${kind ? ` is-${kind}` : ''}`;
    if (kind === 'error') $('#promo-input').setAttribute('aria-invalid', 'true');
    else $('#promo-input').removeAttribute('aria-invalid');
  }

  let promoCheck = 0;
  async function applyPromo(code) {
    const clean = code.trim().toUpperCase();
    const ticket = ++promoCheck;
    if (!clean) {
      state.promo = '';
      promoMessage('');
      persist();
      renderCart();
      return;
    }
    promoMessage('Checking…');
    const found = await checkPromo(clean);
    if (ticket !== promoCheck) return; // a newer code was entered meanwhile
    let promo = null;
    if (found) {
      live.promos = { ...(live.promos || {}), [clean]: found };
      promo = found;
    } else if (found === null && C.PROMOS[clean]) {
      promo = C.PROMOS[clean];
    }
    if (!promo) {
      promoMessage(`“${clean}” isn't a valid code.`, 'error');
      return;
    }
    state.promo = clean;
    promoMessage(`Applied: ${promo.label}`, 'ok');
    persist();
    renderCart();
  }

  /** A saved code may have expired or been switched off since the last visit. */
  async function recheckSavedPromo() {
    const code = state.promo;
    if (!code) return;
    const found = await checkPromo(code);
    if (state.promo !== code) return;
    if (found) {
      live.promos = { ...(live.promos || {}), [code]: found };
      renderCart();
    } else if (found === false) {
      state.promo = '';
      persist();
      renderCart();
      promoMessage(`The code ${code} has ended, so it was removed from your cart.`, 'error');
    }
  }

  /** Mark sold-out packs and drop them from the cart. Without the API everything stays available. */
  async function loadStock() {
    if (!canUseApi) return;
    let stock;
    try {
      const res = await fetch('api/stock', { headers: { Accept: 'application/json' } });
      const data = res.ok ? await res.json() : null;
      stock = data && data.success ? data.stock : null;
    } catch {
      stock = null;
    }
    if (!stock || !Object.keys(stock).length) return;
    C.applyAvailability(stock);
    const before = state.cart.length;
    state.cart = state.cart.filter((l) => C.priceLine(l));
    for (const id of Object.keys(state.box.portions)) {
      const p = C.findProduct(id);
      if (!p || !p.boxBuilderEligible) delete state.box.portions[id];
    }
    if (state.cart.length !== before) {
      persist();
      toast(before - state.cart.length === 1 ? 'An item in your cart sold out and was removed' : 'Some items in your cart sold out and were removed');
    }
    renderFeatured();
    renderCatalog();
    renderCart();
    if (boxRendered) renderBox();
  }

  // ── Box builder ───────────────────────────────────────────────────────────
  let boxRendered = false;
  const boxCount = () => Object.values(state.box.portions).reduce((s, n) => s + n, 0);
  let lastBoxCount = 0;

  function renderBox() {
    const { size, subscribe, portions } = state.box;
    const count = boxCount();
    const left = size - count;
    const full = left === 0;

    $$('[data-box-size]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.boxSize) === size)));
    $$('[data-box-sub]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.boxSub === '1') === subscribe)));

    $('#box-count').textContent = `${count} of ${size} portions`;
    $('#box-hint').textContent = full
      ? 'Your box is full.'
      : count === 0
        ? 'Mix and match below.'
        : `${plural(left, 'more portion')} to go.`;
    const meter = $('#box-meter');
    meter.setAttribute('aria-valuemax', String(size));
    meter.setAttribute('aria-valuenow', String(count));
    meter.classList.toggle('is-done', full);
    $('span', meter).style.width = `${(count / size) * 100}%`;

    // Live price and the real saving against buying the same portions à la carte.
    const note = $('#box-price-note');
    if (count) {
      const price = C.customBoxPrice(portions, subscribe);
      const alaCarte = Object.entries(portions).reduce((s, [id, n]) => s + C.findProduct(id).pricePerPortion * n, 0);
      const saving = Math.round((alaCarte - price) * 100) / 100;
      const atMinimum = alaCarte * (1 - C.BOX_BUNDLE_DISCOUNT) < C.BOX_MIN_PRICE;
      $('#box-price').textContent = fmt(price);
      note.textContent = saving > 0
        ? `You save ${fmt(saving)} vs. à la carte`
        : atMinimum
          ? `Boxes start at ${fmt(C.BOX_MIN_PRICE)}${subscribe ? ', less 10% when you subscribe' : ''}. Add pricier picks for more value.`
          : subscribe ? 'Includes 10% subscription saving' : '';
      note.classList.toggle('is-save', saving > 0);
    } else {
      $('#box-price').textContent = fmt(0);
      note.textContent = subscribe ? 'Box 5% off + subscription 10% off' : 'Boxes are 5% off à la carte';
      note.classList.remove('is-save');
    }

    const addBtn = $('#box-add');
    addBtn.disabled = !full;
    addBtn.textContent = full ? (subscribe ? 'Add subscription box' : 'Add box to cart') : 'Add box';
    $('#box-add-help').textContent = full ? '' : `Add ${plural(left, 'more portion')} to fill your ${size}-portion box.`;
    $('#box-clear').disabled = !count;

    // Slots, filled in the order products are listed.
    const filled = [];
    for (const [id, n] of Object.entries(portions)) {
      const p = C.findProduct(id);
      for (let i = 0; i < n; i++) filled.push(p);
    }
    const slots = $('#box-slots');
    slots.dataset.size = size;
    slots.innerHTML = Array.from({ length: size }, (_, i) => {
      const p = filled[i];
      if (!p) return `<div class="slot">${i + 1}</div>`;
      const isNew = count > lastBoxCount && i >= lastBoxCount;
      return `<div class="slot is-filled${isNew ? ' is-new' : ''}" title="${esc(p.name)}">${img(p.image, { w: 120, h: 120, widths: [120], sizes: '60px' })}</div>`;
    }).join('');
    lastBoxCount = count;

    // Picker
    keepFocus(() => {
      $('#box-grid').innerHTML = C.products.filter((p) => p.boxBuilderEligible).map((p) => {
        const n = portions[p.id] || 0;
        return `
          <div class="pick${n ? ' is-picked' : ''}">
            <div class="pick__img">${img(p.image, { w: 128, h: 128, widths: [128], sizes: '64px' })}</div>
            <div class="pick__info">
              <p class="pick__name">${esc(p.name)}</p>
              <p class="pick__sub num">${esc(p.portionSize)} · ${fmt(p.pricePerPortion)}</p>
            </div>
            <div class="stepper" role="group" aria-label="${esc(p.name)} portions">
              <button type="button" data-action="box-portion" data-id="${p.id}" data-delta="-1" data-fkey="bdec-${p.id}" ${n ? '' : 'disabled'} aria-label="Remove one ${esc(p.name)}">${icon('minus', 'icon--sm')}</button>
              <output>${n}</output>
              <button type="button" data-action="box-portion" data-id="${p.id}" data-delta="1" data-fkey="binc-${p.id}" ${full ? 'disabled' : ''} aria-label="Add one ${esc(p.name)}">${icon('plus', 'icon--sm')}</button>
            </div>
          </div>`;
      }).join('');
    });
  }

  function setBoxSize(size) {
    state.box.size = size;
    // Shrinking: trim portions from the most recently listed items.
    let over = boxCount() - size;
    if (over > 0) {
      for (const id of Object.keys(state.box.portions).reverse()) {
        const take = Math.min(over, state.box.portions[id]);
        state.box.portions[id] -= take;
        if (!state.box.portions[id]) delete state.box.portions[id];
        over -= take;
        if (!over) break;
      }
      toast(`Box trimmed to ${size} portions`);
    }
    lastBoxCount = boxCount();
    renderBox();
  }

  function adjustBoxPortion(id, delta) {
    const cur = state.box.portions[id] || 0;
    if (delta > 0 && boxCount() >= state.box.size) return;
    const next = Math.max(0, cur + delta);
    if (next) state.box.portions[id] = next;
    else delete state.box.portions[id];
    renderBox();
  }

  function addBoxToCart() {
    if (boxCount() !== state.box.size) return;
    const { size, subscribe } = state.box;
    // Sort keys so identical boxes merge in the cart.
    const portions = Object.fromEntries(Object.entries(state.box.portions).sort(([a], [b]) => a.localeCompare(b)));
    addLine({ type: 'custom', size, subscribe, portions }, `custom ${size}-portion box`, { quiet: true });
    state.box.portions = {};
    lastBoxCount = 0;
    renderBox();
    openDialog('cart-dialog');
  }

  // ── Curated boxes, origins, cold chain, recipes ───────────────────────────
  function renderCurated() {
    $('#curated-grid').innerHTML = C.curatedBoxes.map((b) => {
      const save = b.price - b.subscribePrice;
      return `
      <article class="card box-card reveal">
        <div class="media media--16x10">
          ${img(b.image, { w: 800, h: 500, sizes: '(min-width: 1200px) 290px, (min-width: 640px) 46vw, 92vw' })}
          <span class="tag tag--brand">${b.portions} portions</span>
        </div>
        <div class="card__body">
          <span class="tag tag--accent-soft" style="justify-self:start;align-self:flex-start">${esc(b.badge)}</span>
          <h3>${esc(b.name)}</h3>
          <div class="box-prices">
            <div class="box-price">
              <span class="box-price__label">One-time</span>
              <span class="price num">${fmt(b.price)}</span>
            </div>
            <div class="box-price box-price--sub">
              <span class="box-price__label">Every 2 weeks</span>
              <span class="price num">${fmt(b.subscribePrice)}</span>
              <span class="box-price__save num">Save ${fmt(save)}</span>
            </div>
          </div>
          <details class="expander">
            <summary>What's inside ${icon('chevron', 'icon--sm')}</summary>
            <ul>${b.items.map((i) => `<li>${icon('check', 'icon--sm')}<span>${esc(i)}</span></li>`).join('')}</ul>
          </details>
          <div class="box-card__btns">
            <button type="button" class="btn btn--ghost" data-action="add-curated" data-id="${b.id}" data-sub="0">Buy once<span class="sr-only">: ${esc(b.name)}</span></button>
            <button type="button" class="btn btn--primary" data-action="add-curated" data-id="${b.id}" data-sub="1">Subscribe<span class="sr-only">: ${esc(b.name)}</span></button>
          </div>
        </div>
      </article>`;
    }).join('');
  }

  function renderOrigins() {
    $('#origin-grid').innerHTML = C.origins.map((o) => `
      <article class="card origin reveal">
        <div class="media media--3x2">${img(o.image, { w: 600, h: 400, widths: [400, 600], sizes: '(min-width: 1200px) 290px, (min-width: 640px) 46vw, 92vw' })}</div>
        <div class="card__body">
          <p class="origin__species">${esc(o.species)}</p>
          <h3>${esc(o.name)}</h3>
          <p class="small muted">${esc(o.description)}</p>
          <dl class="facts">
            <dt>Method</dt><dd>${esc(o.harvestMethod)}</dd>
            <dt>Season</dt><dd>${esc(o.season)}</dd>
            <dt>Water</dt><dd>${esc(o.water)}</dd>
          </dl>
        </div>
      </article>`).join('');
    $('#cold-chain').innerHTML = (C.coldChain || []).map((s) => `
      <li class="timeline__item"><strong>${esc(s.title)}</strong><p>${esc(s.text)}</p></li>`).join('');
  }

  function renderRecipes() {
    $('#recipe-grid').innerHTML = C.recipes.map((r) => {
      const p = C.findProduct(r.productId);
      return `
        <article class="card recipe reveal">
          <button type="button" class="media media--3x2" data-action="open-recipe" data-id="${r.id}" aria-label="View recipe: ${esc(r.title)}">
            ${img(r.image, { w: 600, h: 400, widths: [400, 600], sizes: '(min-width: 1200px) 290px, (min-width: 640px) 46vw, 92vw' })}
          </button>
          <div class="card__body">
            <div class="meta">
              <span>${icon('clock', 'icon--sm')}${esc(r.time)}</span>
              <span>${icon('chef', 'icon--sm')}${esc(r.difficulty)}</span>
              <span>${icon('users', 'icon--sm')}Serves ${esc(r.servings)}</span>
            </div>
            <h3><button type="button" class="link" style="text-decoration:none;text-align:left;font:inherit;color:inherit" data-action="open-recipe" data-id="${r.id}">${esc(r.title)}</button></h3>
            <p class="small muted">${esc(r.description)}</p>
            ${p ? `<button type="button" class="btn btn--ghost btn--sm" style="margin-top:auto" data-action="add-product" data-id="${p.id}" data-variant="0">${icon('plus', 'icon--sm')} Add ${esc(p.name.replace(/^Wild |^Jumbo |^Sashimi-Grade /, ''))}</button>` : ''}
          </div>
        </article>`;
    }).join('');
  }

  function renderRecipeDialog(id) {
    const r = C.recipes.find((x) => x.id === id);
    if (!r) return;
    const p = C.findProduct(r.productId);
    const v = p && p.variants[0];
    $('#recipe-dialog-body').innerHTML = `
      <div class="recipe-modal__img">${img(r.image, { w: 900, h: 600, widths: [600, 900], sizes: '(min-width: 640px) 560px, 100vw', eager: true })}</div>
      <div class="meta" style="margin-bottom:var(--sp-3)">
        <span>${icon('clock', 'icon--sm')}${esc(r.time)}</span>
        <span>${icon('chef', 'icon--sm')}${esc(r.difficulty)}</span>
        <span>${icon('users', 'icon--sm')}Serves ${esc(r.servings)}</span>
      </div>
      <h2 id="recipe-title">${esc(r.title)}</h2>
      <p class="muted" style="margin-top:var(--sp-2)">${esc(r.description)}</p>
      ${r.ingredients ? `<h3>Ingredients</h3><ul>${r.ingredients.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
      ${r.steps ? `<h3>Method</h3><ol>${r.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}
      ${p ? `<button type="button" class="btn btn--primary btn--block" style="margin-top:var(--sp-8)" data-action="add-product" data-id="${p.id}" data-variant="0" data-source="recipe">Add ${esc(p.name)}, ${v.packCount} ${esc(p.unit)} · ${fmt(v.price)}</button>` : ''}`;
  }

  // ── Delivery area ─────────────────────────────────────────────────────────
  /** Zone chosen in checkout if any, otherwise the one saved from the header. */
  function currentZone() {
    const sel = document.getElementById('co-zone');
    if (sel && sel.value && $('#checkout-dialog').open) return sel.value;
    return state.delivery ? state.delivery.zone : null;
  }

  const quoteNow = () => C.quote(state.cart, state.promo, currentZone(), quoteOptions());

  function renderDelivery() {
    const d = state.delivery;
    const z = d && C.findZone(d.zone);
    $$('.zip-summary').forEach((el) => {
      el.textContent = z ? `${z.short} · ${d.label}` : 'Delivery area';
    });
  }

  function setFieldState(input, valid, show = true) {
    const field = input.closest('.field');
    if (!field) return;
    field.classList.toggle('is-invalid', show && !valid);
    field.classList.toggle('is-valid', show && valid);
    input.setAttribute('aria-invalid', String(show && !valid));
  }

  function renderZoneOptions() {
    const chosen = state.delivery ? state.delivery.zone : '';
    $('#zone-options').innerHTML = C.DELIVERY_ZONES.map((z) => {
      const est = C.estimateDelivery(z.id);
      return `
        <label class="zone-option">
          <input type="radio" name="zone" value="${z.id}"${z.id === chosen ? ' checked' : ''}>
          <span><strong>${esc(z.label)}</strong><span>Arrives ${esc(est.label)}</span></span>
          <span class="price num">${fmt(z.fee)}</span>
        </label>`;
    }).join('');
    $('#zone-field').classList.remove('is-invalid');
  }

  function saveZone(zoneId, { notify = true } = {}) {
    const est = C.estimateDelivery(zoneId);
    if (!est) return null;
    state.delivery = est;
    store.set('amc.delivery', est);
    renderDelivery();
    renderCart();
    if (notify) toast(`Order today and it arrives ${est.label}. Delivery ${fmt(est.fee)}.`);
    return est;
  }

  function submitZone() {
    const picked = $('#zone-form input[name="zone"]:checked');
    if (!picked) {
      $('#zone-field').classList.add('is-invalid');
      $('#zone-options input').focus();
      return;
    }
    saveZone(picked.value);
    closeDialog('zone-dialog');
  }

  function renderZoneSelect() {
    const sel = $('#co-zone');
    const current = sel.value || (state.delivery ? state.delivery.zone : '');
    sel.innerHTML = `<option value="">Choose…</option>` + C.DELIVERY_ZONES.map((z) =>
      `<option value="${z.id}">${esc(z.label)}</option>`).join('');
    sel.value = current;
  }

  // ── Checkout ──────────────────────────────────────────────────────────────
  const checkoutRules = {
    firstName: (v) => v.length > 0,
    lastName: (v) => v.length > 0,
    email: (v) => EMAIL_RE.test(v),
    phone: (v) => !!C.normalizePhone(v),
    address: (v) => v.length >= 4,
    area: (v) => v.length > 1,
    zone: (v) => !!C.findZone(v)
  };
  const checkoutForm = $('#checkout-form');

  function checkField(input, show) {
    const rule = checkoutRules[input.name];
    if (!rule) return true;
    const ok = rule(input.value.trim());
    if (show) setFieldState(input, ok);
    return ok;
  }

  function stepFields(n) {
    return $$(`fieldset[data-step="${n}"] input, fieldset[data-step="${n}"] select`, checkoutForm);
  }

  function showStep(n, { focus = true } = {}) {
    state.checkoutStep = n;
    $$('fieldset[data-step]', checkoutForm).forEach((fs) => { fs.hidden = Number(fs.dataset.step) !== n; });
    $$('.progress li', checkoutForm).forEach((li) => {
      const s = Number(li.dataset.stepLabel);
      li.classList.toggle('is-done', s < n);
      if (s === n) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
    $('#co-back').hidden = n === 1;
    const q = quoteNow();
    $('#co-next').textContent = n === 1 ? 'Continue to delivery' : n === 2 ? 'Review order' : `Place order · ${fmt(q.total)}`;
    $('#checkout-error').hidden = true;
    if (n === 3) renderReview();
    if (focus) {
      const heading = $(`fieldset[data-step="${n}"] h3`, checkoutForm);
      heading.setAttribute('tabindex', '-1');
      heading.focus();
    }
  }

  function renderCheckoutDelivery() {
    const est = C.estimateDelivery(checkoutForm.elements.zone.value);
    const box = $('#co-delivery');
    box.hidden = !est;
    if (est) {
      const q = quoteNow();
      $('span', box).textContent = `Delivery ${q.shipping ? fmt(q.shipping) : 'free'}. Arrives ${est.label} by ${est.carrier}, packed on dry ice.`;
    }
    renderOrderSummary();
  }

  function renderReview() {
    const f = Object.fromEntries(new FormData(checkoutForm));
    const phone = C.normalizePhone(f.phone) || f.phone;
    $('#rv-contact').textContent = `${f.firstName} ${f.lastName} · ${f.email} · ${C.formatPhone(phone)}`;
    const est = C.estimateDelivery(f.zone);
    $('#rv-delivery').textContent = `${f.address}, ${f.area}${est ? ` · ${est.zoneLabel} · arrives ${est.label}` : ''}`;
  }

  function renderOrderSummary() {
    const q = quoteNow();
    $('#os-total').textContent = fmt(q.total);
    $('#os-lines').innerHTML = q.lines.map((l) => `<li><span>${l.qty} × ${esc(l.name)}</span><span>${fmt(l.lineTotal)}</span></li>`).join('');
    $('#os-totals').innerHTML = totalsHtml(q);
    if (state.checkoutStep === 3) $('#co-next').textContent = `Place order · ${fmt(q.total)}`;
  }

  function openCheckout() {
    if (!state.cart.length) return;
    closeDialog('cart-dialog');
    renderZoneSelect();
    const saved = store.get('amc.customer', null);
    if (saved) for (const [k, v] of Object.entries(saved)) if (checkoutForm.elements[k] && !checkoutForm.elements[k].value) checkoutForm.elements[k].value = v;
    if (state.delivery && !checkoutForm.elements.zone.value) checkoutForm.elements.zone.value = state.delivery.zone;
    $('#order-summary').open = isDesktop();
    openDialog('checkout-dialog');
    renderCheckoutDelivery();
    showStep(1, { focus: false });
    const firstEmpty = stepFields(1).find((el) => !el.value) || stepFields(1)[0];
    firstEmpty.focus();
  }

  function validateStep(n) {
    const fields = stepFields(n);
    let firstBad = null;
    for (const el of fields) {
      el.value = el.value.trim();
      el.dataset.touched = '1';
      if (!checkField(el, true) && !firstBad) firstBad = el;
    }
    if (firstBad) firstBad.focus();
    return !firstBad;
  }

  async function placeOrder() {
    // Every step must still be valid (fields can be edited via Back).
    for (const n of [1, 2]) {
      if (!validateStep(n)) { showStep(n, { focus: false }); validateStep(n); return; }
    }
    const f = Object.fromEntries(new FormData(checkoutForm));
    const phone = C.normalizePhone(f.phone);
    const customer = {
      name: `${f.firstName} ${f.lastName}`,
      email: f.email,
      phone,
      address: `${f.address}, ${f.area}`,
      zone: f.zone
    };
    store.set('amc.customer', { firstName: f.firstName, lastName: f.lastName, email: f.email, phone: f.phone, address: f.address, area: f.area, zone: f.zone });
    saveZone(f.zone, { notify: false });

    const btn = $('#co-next');
    const err = $('#checkout-error');
    btn.classList.add('is-loading');
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    err.hidden = true;

    let order;
    const payment = pay.online ? (f.payment === 'delivery' ? 'delivery' : 'online') : undefined;
    try {
      const { ok, data } = await postJson('api/orders', { items: state.cart, promoCode: state.promo, customer, payment });
      if (!ok) {
        $('span', err).textContent = data.message || 'Something went wrong. Please try again.';
        err.hidden = false;
        return;
      }
      order = data.order;
      // The server echoes only name and email; keep the address the customer just entered.
      order.customer = { ...customer, ...(order.customer || {}) };
      if (data.payment && data.payment.link) {
        // Off to Flutterwave. The order is saved, so the cart is done with;
        // the receipt is shown again when the shopper comes back.
        store.set(PENDING_KEY, order);
        clearCartAfterOrder();
        location.assign(data.payment.link);
        return;
      }
      if (data.payment && data.payment.error) order.paymentState = 'error';
    } catch {
      // No API (static hosting or file://): confirm locally from the same pricing rules.
      const q = C.quote(state.cart, state.promo, f.zone, quoteOptions());
      const est = C.estimateDelivery(f.zone);
      order = {
        orderId: `AMC-${Math.floor(100000 + Math.random() * 900000)}`,
        estimatedArrival: est ? est.label : 'within 2 days',
        carrier: est ? est.carrier : 'Chilled courier',
        customer,
        lines: q.lines,
        subtotal: q.subtotal,
        discount: q.discount,
        promo: q.promo,
        shipping: q.shipping,
        total: q.total,
        local: true
      };
    } finally {
      btn.classList.remove('is-loading');
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }

    if (order.paymentState === 'error') store.set(PENDING_KEY, order);
    renderReceipt(order);
    clearCartAfterOrder();
    closeDialog('checkout-dialog');
    openDialog('receipt-dialog');
    $('#receipt-title').focus();
  }

  function clearCartAfterOrder() {
    state.cart = [];
    state.promo = '';
    persist();
    renderCart();
    checkoutForm.reset();
    $$('.field', checkoutForm).forEach((fl) => fl.classList.remove('is-valid', 'is-invalid'));
  }

  // ── Online payment (Flutterwave) ──────────────────────────────────────────
  const PENDING_KEY = 'amc.pendingPayment';
  const pay = { online: false };

  /** Offer "Pay now" only when the server has payments switched on. */
  async function loadCheckoutOptions() {
    if (!canUseApi) return;
    try {
      const res = await fetch('api/checkout-options', { headers: { Accept: 'application/json' } });
      const data = res.ok ? await res.json() : null;
      pay.online = !!(data && data.onlinePayment);
    } catch {
      pay.online = false;
    }
    $('#pay-choice').hidden = !pay.online;
    if (pay.online) {
      $('#pay-notice span').textContent = 'Online payments are handled by Flutterwave. We never see your card or Mobile Money PIN.';
      $('#pay-footer').textContent = 'Pay by card or Mobile Money, or on delivery.';
    }
  }

  const PAY_TEXT = {
    paid: ['Payment received', 'Thank you. Your order is paid and confirmed.'],
    pending: ["We're confirming your payment", "This can take a minute. We'll call you once it's through, so there's no need to pay again."],
    failed: ["The payment didn't go through", 'Your order is saved but not paid. You can try again, or pay on delivery.'],
    cancelled: ['Payment cancelled', 'Your order is saved but not paid. You can try again, or pay on delivery.'],
    error: ["We couldn't open the payment page", 'Your order is saved but not paid. You can try again, or pay on delivery.'],
    unknown: ["We're checking your payment", "We'll call you to confirm. Please don't pay twice."]
  };

  /** Back from Flutterwave: /?payment=paid&order=AMC-123456 (set by the server after checking). */
  function returnFromPayment() {
    const params = new URLSearchParams(location.search);
    const result = params.get('payment');
    if (!result) return;
    const orderId = params.get('order') || '';
    history.replaceState(null, '', location.pathname + location.hash);
    const saved = store.get(PENDING_KEY, null);
    const kind = PAY_TEXT[result] ? result : 'unknown';
    if (saved && saved.orderId === orderId) {
      saved.paymentState = kind;
      if (kind === 'paid') store.set(PENDING_KEY, null);
      renderReceipt(saved);
    } else {
      // Paid on another device or browser: we only know the order number.
      const [title, text] = PAY_TEXT[kind];
      $('#receipt').innerHTML = `
        <div class="receipt__head">
          <div class="receipt__badge">${icon(kind === 'paid' ? 'check' : 'info')}</div>
          <h2 id="receipt-title" tabindex="-1">${esc(title)}</h2>
          <p class="muted">${esc(text)}</p>
        </div>
        ${/^AMC-[A-Z0-9-]{1,24}$/.test(orderId) ? `<div class="receipt__ids"><div class="receipt__id">Order number<strong class="num">${esc(orderId)}</strong></div></div>` : ''}`;
    }
    openDialog('receipt-dialog');
    $('#receipt-title').focus();
  }

  async function retryPayment(btn) {
    const saved = store.get(PENDING_KEY, null);
    if (!saved) return;
    btn.classList.add('is-loading');
    btn.disabled = true;
    const msg = $('#retry-msg');
    try {
      const { ok, data } = await postJson(`api/orders/${encodeURIComponent(saved.orderId)}/pay`, { email: saved.customer.email });
      if (ok && data.link) { location.assign(data.link); return; }
      if (ok && data.paid) {
        saved.paymentState = 'paid';
        store.set(PENDING_KEY, null);
        renderReceipt(saved);
        return;
      }
      msg.textContent = (data && data.message) || 'Something went wrong. Please try again.';
    } catch {
      msg.textContent = "We couldn't reach the shop. Check your connection and try again.";
    }
    btn.classList.remove('is-loading');
    btn.disabled = false;
  }

  function renderReceipt(o) {
    const ps = o.paymentState && PAY_TEXT[o.paymentState] ? o.paymentState : null;
    const unpaid = ps === 'failed' || ps === 'cancelled' || ps === 'error';
    const lead = ps ? PAY_TEXT[ps] : null;
    $('#receipt').innerHTML = `
      <div class="receipt__head">
        <div class="receipt__badge">${icon(unpaid ? 'info' : 'check')}</div>
        <h2 id="receipt-title" tabindex="-1">${lead ? esc(lead[0]) : `Thank you, ${esc(o.customer.name.split(' ')[0])}`}</h2>
        <p class="muted">${lead ? esc(lead[1]) : 'Your order is confirmed.'}</p>
        ${unpaid ? `<p><button type="button" class="btn btn--primary" data-action="retry-payment">Try paying again · ${fmt(o.total)}</button></p><p class="caption" id="retry-msg" role="status"></p>` : ''}
      </div>
      <div class="receipt__ids">
        <div class="receipt__id">Order number<strong class="num">${esc(o.orderId)}</strong></div>
        <div class="receipt__id">Estimated arrival<strong>${esc(o.estimatedArrival)}</strong></div>
      </div>
      <p class="notice">${icon('truck', 'icon--sm')}<span>Delivered by ${esc(o.carrier)} on dry ice. We'll call ${esc(o.customer.phone ? C.formatPhone(o.customer.phone) : 'you')} to arrange delivery.</span></p>
      <ul class="mini-lines">
        ${o.lines.map((l) => `<li><span>${l.qty} × ${esc(l.name)}</span><span>${fmt(l.lineTotal)}</span></li>`).join('')}
      </ul>
      <dl class="totals">${totalsHtml({ subtotal: o.subtotal, discount: o.discount, promo: o.promo, shipping: o.shipping, total: o.total, zone: o.customer && C.findZone(o.customer.zone) ? o.customer.zone : null })}</dl>
      <p class="caption muted">Delivering to ${esc(o.customer.address)}${o.customer.email ? ` · ${esc(o.customer.email)}` : ''}</p>
      ${o.local ? '<p class="caption muted">Demo mode: this order was not sent to a server.</p>' : ''}`;
  }

  // ── Newsletter ────────────────────────────────────────────────────────────
  async function subscribe(form) {
    const input = form.elements.email;
    const email = input.value.trim();
    const ok = EMAIL_RE.test(email);
    setFieldState(input, ok);
    if (!ok) {
      $('#newsletter-error span').textContent = 'Enter a valid email address.';
      input.focus();
      return;
    }
    const btn = $('button[type="submit"]', form);
    btn.classList.add('is-loading');
    let text = "You're subscribed. Use code AMC10 for 10% off your first box.";
    try {
      const { ok: resOk, data } = await postJson('api/newsletter', { email });
      if (!resOk) {
        $('#newsletter-error span').textContent = data.message || 'Something went wrong. Please try again.';
        setFieldState(input, false);
        return;
      }
      text = data.message || text;
    } catch {
      /* static hosting: show the same confirmation */
    } finally {
      btn.classList.remove('is-loading');
    }
    $('#newsletter-done-msg').textContent = text;
    form.hidden = true;
    $('#newsletter-done').hidden = false;
  }

  // ── Events ────────────────────────────────────────────────────────────────
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-action], [data-category], [data-tag], [data-box-size], [data-box-sub], [data-goto-step], [data-open-faq]');
    if (!t) return;
    const d = t.dataset;

    if (d.openFaq != null) {
      const target = document.querySelector(t.getAttribute('href'));
      if (target && target.tagName === 'DETAILS') target.open = true;
      return;
    }
    if (d.gotoStep) return showStep(Number(d.gotoStep));
    if (d.category && !d.action) {
      setCategory(d.category);
      if (t.tagName === 'A') closeMenu(false);
      return;
    }
    if (d.tag && !d.action) return setTag(d.tag);
    if (d.boxSize) return keepFocus(() => setBoxSize(Number(d.boxSize)));
    if (d.boxSub) {
      state.box.subscribe = d.boxSub === '1';
      return renderBox();
    }

    switch (d.action) {
      case 'open-cart':
        closeMenu(false);
        $('#toast').classList.remove('is-visible');
        return openDialog('cart-dialog');
      case 'open-delivery':
        closeMenu(false);
        renderZoneOptions();
        openDialog('zone-dialog');
        return ($('#zone-options input:checked') || $('#zone-options input')).focus();
      case 'open-product':
        renderProductDialog(d.id);
        return openDialog('product-dialog');
      case 'open-recipe':
        renderRecipeDialog(d.id);
        openDialog('recipe-dialog');
        $('#recipe-dialog').scrollTop = 0;
        return;
      case 'pick-variant': return pickVariant(d.id, Number(d.variant));
      case 'add-product':
        addProduct(d.id, { variant: d.variant != null ? Number(d.variant) : undefined });
        if (d.source === 'pdp') closeDialog('product-dialog');
        if (d.source === 'recipe') closeDialog('recipe-dialog');
        return;
      case 'add-curated': {
        const b = C.curatedBoxes.find((x) => x.id === d.id);
        return addLine({ type: 'box', id: d.id, subscribe: d.sub === '1' }, `${b.name}${d.sub === '1' ? ' (subscription)' : ''}`);
      }
      case 'add-addon': {
        const a = C.addons.find((x) => x.id === d.id);
        return addLine({ type: 'addon', id: d.id }, a.name, { quiet: true });
      }
      case 'qty': {
        const i = Number(d.index);
        if (!state.cart[i]) return;
        return setQty(i, state.cart[i].qty + Number(d.delta));
      }
      case 'remove-line': return setQty(Number(d.index), 0);
      case 'box-portion': return adjustBoxPortion(d.id, Number(d.delta));
      case 'clear-box':
        state.box.portions = {};
        lastBoxCount = 0;
        return renderBox();
      case 'add-box': return addBoxToCart();
      case 'reset-filters': return resetFilters();
      case 'checkout': return openCheckout();
      case 'print': return window.print();
      case 'retry-payment': return retryPayment(t);
      case 'go':
        closeDialog('cart-dialog');
        return document.querySelector(d.href)?.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth' });
    }
  });

  document.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-prep-for]');
    if (sel) setPrep(sel.dataset.prepFor, sel.value);
  });

  // Arrow keys move between options in chip groups and segmented controls.
  document.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const btn = e.target.closest('.chips button, .segmented button');
    if (!btn) return;
    const group = $$('button', btn.parentElement);
    const i = group.indexOf(btn);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? group.length - 1
      : (i + (e.key === 'ArrowRight' ? 1 : -1) + group.length) % group.length;
    e.preventDefault();
    group[next].focus();
    group[next].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  let searchTimer;
  $$('[data-search]').forEach((input) => {
    input.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => setSearch(input.value), 150);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      setSearch(input.value);
      closeMenu(false);
      $('#shop').scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth' });
    });
  });
  $('#sort-select').addEventListener('change', (e) => {
    state.sort = e.target.value;
    renderCatalog();
  });
  $('#promo-form').addEventListener('submit', (e) => {
    e.preventDefault();
    applyPromo($('#promo-input').value);
  });
  $('#zone-form').addEventListener('submit', (e) => {
    e.preventDefault();
    submitZone();
  });
  $('#zone-form').addEventListener('change', () => $('#zone-field').classList.remove('is-invalid'));

  checkoutForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const n = state.checkoutStep;
    if (n < 3) {
      if (validateStep(n)) showStep(n + 1);
      return;
    }
    placeOrder();
  });
  checkoutForm.addEventListener('focusout', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement) || !checkoutRules[el.name]) return;
    if (el.value.trim() === '' && !el.dataset.touched) return; // don't scold an untouched field
    el.dataset.touched = '1';
    checkField(el, true);
  });
  checkoutForm.addEventListener('input', (e) => {
    const el = e.target;
    if (el.name === 'zone') {
      el.dataset.touched = '1';
      renderCheckoutDelivery();
    }
    if (el.dataset.touched) checkField(el, true);
  });
  $('#co-back').addEventListener('click', () => showStep(Math.max(1, state.checkoutStep - 1)));

  $('#newsletter-form').addEventListener('submit', (e) => {
    e.preventDefault();
    subscribe(e.target);
  });
  $('#newsletter-email').addEventListener('input', (e) => {
    if ($('#newsletter-field').classList.contains('is-invalid')) setFieldState(e.target, EMAIL_RE.test(e.target.value.trim()));
  });

  // ── Scroll reveal ─────────────────────────────────────────────────────────
  function initReveal() {
    const els = $$('.reveal:not(.is-in)');
    if (!('IntersectionObserver' in window) || reducedMotion.matches) {
      els.forEach((el) => el.classList.add('is-in'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting) {
          en.target.classList.add('is-in');
          io.unobserve(en.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
    els.forEach((el) => io.observe(el));
  }

  // ── Structured data (built from the catalog so it never drifts) ──────────
  function injectProductJsonLd() {
    const data = {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      itemListElement: C.products.map((p, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        item: {
          '@type': 'Product',
          name: p.name,
          description: p.shortDescription,
          image: p.image,
          sku: p.id,
          brand: { '@type': 'Brand', name: 'AMC Foods' },
          offers: {
            '@type': 'AggregateOffer',
            priceCurrency: C.CURRENCY,
            lowPrice: String(Math.min(...p.variants.map((v) => v.price))),
            highPrice: String(Math.max(...p.variants.map((v) => v.price))),
            offerCount: p.variants.length,
            availability: 'https://schema.org/InStock'
          }
        }
      }))
    };
    const s = document.createElement('script');
    s.type = 'application/ld+json';
    s.textContent = JSON.stringify(data);
    document.head.appendChild(s);
  }

  // ── Boot ──────────────────────────────────────────────────────────────────
  $('#year').textContent = new Date().getFullYear();
  renderFeatured();
  renderCategoryChips();
  renderCatalog();
  renderDelivery();
  renderCart();
  onScroll();
  startAnnouncements();
  // Sections below the fold render when the browser is idle, keeping the first paint light.
  const later = () => {
    renderBox();
    boxRendered = true;
    renderCurated();
    renderOrigins();
    renderRecipes();
    initReveal();
    injectProductJsonLd();
  };
  if ('requestIdleCallback' in window) requestIdleCallback(later, { timeout: 600 });
  else setTimeout(later, 0);
  loadStock();
  recheckSavedPromo();
  loadCheckoutOptions();
  returnFromPayment();
})();
