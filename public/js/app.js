/**
 * AMC Foods storefront.
 * Plain JavaScript, no build step. Works from a static host (GitHub Pages),
 * from file://, and behind server.js, which adds order and newsletter storage.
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
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const fmt = (n) => money.format(n);
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
  const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const stars = (rating) => {
    const full = Math.round(rating);
    return `<span class="stars stars--sm" aria-label="${rating.toFixed(1)} out of 5 stars">${'★'.repeat(full)}${'☆'.repeat(5 - full)}</span>`;
  };
  const omega = (mg) => `${mg.toLocaleString('en-US')} mg`;
  const canUseApi = location.protocol === 'http:' || location.protocol === 'https:';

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

  // ── State ──────────────────────────────────────────────────────────────────
  const state = {
    cart: (store.get('amc.cart', []) || []).filter((l) => C.priceLine(l)),
    promo: store.get('amc.promo', ''),
    delivery: store.get('amc.delivery', null),
    category: 'all',
    tag: 'all',
    search: '',
    sort: 'popular',
    variantIdx: {},
    box: { size: 12, subscribe: true, portions: {} }
  };

  const persist = () => {
    store.set('amc.cart', state.cart);
    store.set('amc.promo', state.promo);
  };

  // ── Toast ──────────────────────────────────────────────────────────────────
  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-visible'), 3200);
  }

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
    // Click on the backdrop closes the dialog.
    d.addEventListener('click', (e) => {
      if (e.target === d) d.close();
      if (e.target.closest('[data-close]')) d.close();
    });
  });

  // ── Featured card ──────────────────────────────────────────────────────────
  function renderFeatured() {
    const p = C.findProduct('prod-sockeye-salmon');
    const v = p.variants[0];
    $('#featured-card').innerHTML = `
      <div class="feature-card__img">
        <img src="${esc(p.image)}" alt="${esc(p.name)} fillets" loading="eager">
        <span class="pill pill--coral">Featured catch</span>
      </div>
      <div class="feature-card__body">
        <div class="product__meta">${stars(p.rating)} <span>${p.reviewsCount.toLocaleString('en-US')} reviews · ${esc(p.origin)}</span></div>
        <h3>${esc(p.name)}</h3>
        <p class="product__desc">${omega(p.nutrition.omega3)} omega-3 per portion. ${esc(p.flashFrozen)}.</p>
        <div class="feature-card__row">
          <span class="price">${fmt(v.price)} <small>/ ${v.packCount} × ${esc(p.portionSize)}</small></span>
          <button type="button" class="btn btn--coral" data-action="add-product" data-id="${p.id}" data-variant="0">${icon('cart')} Add</button>
        </div>
      </div>`;
  }

  // ── Catalog ────────────────────────────────────────────────────────────────
  function renderCategoryChips() {
    $('#category-chips').innerHTML = C.CATEGORIES.map(
      (c) => `<button type="button" class="chip${c.id === state.category ? ' is-active' : ''}" data-category="${c.id}" aria-pressed="${c.id === state.category}">${esc(c.label)}</button>`
    ).join('');
  }

  function filteredProducts() {
    const q = state.search.trim().toLowerCase();
    const list = C.products.filter((p) => {
      if (state.category !== 'all' && p.category !== state.category) return false;
      if (state.tag === 'omega' && p.nutrition.omega3 < 1000) return false;
      if (state.tag === 'top' && p.rating < 4.95) return false;
      if (state.tag === 'value' && p.pricePerPortion >= 10) return false;
      if (q) {
        const hay = `${p.name} ${p.origin} ${p.shortDescription} ${p.tag}`.toLowerCase();
        if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
      }
      return true;
    });
    if (state.sort === 'price-asc') list.sort((a, b) => a.pricePerPortion - b.pricePerPortion);
    else if (state.sort === 'price-desc') list.sort((a, b) => b.pricePerPortion - a.pricePerPortion);
    else if (state.sort === 'rating') list.sort((a, b) => b.rating - a.rating || b.reviewsCount - a.reviewsCount);
    return list;
  }

  function productCard(p) {
    const idx = state.variantIdx[p.id] || 0;
    const v = p.variants[idx];
    return `
      <article class="product" data-product="${p.id}">
        <button type="button" class="product__media" data-action="open-product" data-id="${p.id}" aria-label="View details: ${esc(p.name)}">
          <img src="${esc(p.image)}" alt="" loading="lazy">
          <span class="pill pill--ink product__badge">${esc(p.badge)}</span>
        </button>
        <div class="product__body">
          <div class="product__meta">${stars(p.rating)} <span>(${p.reviewsCount.toLocaleString('en-US')})</span> · <span>${esc(p.origin)}</span></div>
          <h3 class="product__title"><button type="button" data-action="open-product" data-id="${p.id}">${esc(p.name)}</button></h3>
          <p class="product__desc">${esc(p.shortDescription)}</p>
          <div class="variants" role="group" aria-label="Pack size">
            ${p.variants.map((x, i) => `<button type="button" class="variant${i === idx ? ' is-active' : ''}" data-action="pick-variant" data-id="${p.id}" data-variant="${i}" aria-pressed="${i === idx}">${x.packCount} ${esc(p.unit)}</button>`).join('')}
          </div>
          <label class="sr-only" for="prep-${p.id}">Preparation</label>
          <select class="prep" id="prep-${p.id}">${p.preparationOptions.map((o) => `<option>${esc(o)}</option>`).join('')}</select>
          <div class="product__price-row">
            <span class="price">${fmt(v.price)}<s>${fmt(v.compareAtPrice)}</s></span>
            <span class="per-portion">${fmt(v.price / v.packCount)} each</span>
          </div>
          <button type="button" class="btn btn--coral btn--block" data-action="add-product" data-id="${p.id}">${icon('cart')} Add to cart</button>
        </div>
      </article>`;
  }

  function renderCatalog() {
    const list = filteredProducts();
    const grid = $('#product-grid');
    const note = $('#results-note');
    if (!list.length) {
      grid.innerHTML = `
        <div class="empty">
          <h3>Nothing matches that</h3>
          <p>Try a different search or clear the filters.</p>
          <button type="button" class="btn btn--ink" data-action="reset-filters">Clear filters</button>
        </div>`;
      note.textContent = '';
      return;
    }
    grid.innerHTML = list.map(productCard).join('');
    const filtered = state.search || state.category !== 'all' || state.tag !== 'all';
    note.textContent = filtered ? `${list.length} of ${C.products.length} products` : '';
  }

  function setCategory(cat) {
    state.category = C.CATEGORIES.some((c) => c.id === cat) ? cat : 'all';
    renderCategoryChips();
    renderCatalog();
  }

  function setTag(tag) {
    state.tag = tag;
    $$('#tag-chips .chip').forEach((b) => {
      const on = b.dataset.tag === tag;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on);
    });
    renderCatalog();
  }

  function resetFilters() {
    state.search = '';
    $('#search-input').value = '';
    state.category = 'all';
    renderCategoryChips();
    setTag('all');
  }

  // ── Product dialog ────────────────────────────────────────────────────────
  function renderProductDialog(id) {
    const p = C.findProduct(id);
    if (!p) return;
    const idx = state.variantIdx[p.id] || 0;
    const v = p.variants[idx];
    $('#product-dialog-body').innerHTML = `
      <div class="pdp" data-product="${p.id}">
        <div>
          <div class="pdp__img"><img src="${esc(p.image)}" alt="${esc(p.name)}"></div>
          <div class="pdp__certs">${p.certifications.map((c) => `<span class="pill pill--sea">${esc(c)}</span>`).join('')}</div>
        </div>
        <div>
          <p class="pdp__origin">${esc(p.origin)} · ${esc(p.harvestMethod)}</p>
          <h2>${esc(p.name)}</h2>
          <div class="product__meta">${stars(p.rating)} <span>${p.rating.toFixed(1)} from ${p.reviewsCount.toLocaleString('en-US')} reviews</span></div>
          <p class="pdp__desc">${esc(p.shortDescription)}</p>
          <div class="nutrition" aria-label="Nutrition per ${esc(p.portionSize)} portion">
            <div><strong>${p.nutrition.calories}</strong><span>calories</span></div>
            <div><strong>${esc(p.nutrition.protein)}</strong><span>protein</span></div>
            <div><strong>${omega(p.nutrition.omega3)}</strong><span>omega-3</span></div>
            <div><strong>${esc(p.nutrition.fat)}</strong><span>fat</span></div>
          </div>
          <div class="tip"><strong>How to cook it</strong>${esc(p.cookingTips)}</div>
          <span class="pdp__label">Pack size</span>
          <div class="variants" role="group" aria-label="Pack size">
            ${p.variants.map((x, i) => `<button type="button" class="variant${i === idx ? ' is-active' : ''}" data-action="pick-variant" data-id="${p.id}" data-variant="${i}" aria-pressed="${i === idx}">${x.packCount} ${esc(p.unit)}<br><small>${fmt(x.price)}</small></button>`).join('')}
          </div>
          <label class="pdp__label" for="pdp-prep">Preparation</label>
          <select class="prep" id="pdp-prep">${p.preparationOptions.map((o) => `<option>${esc(o)}</option>`).join('')}</select>
          <p class="pdp__frozen">${icon('snow')} ${esc(p.flashFrozen)}</p>
          <button type="button" class="btn btn--coral btn--block btn--lg" style="margin-top:16px" data-action="add-product" data-id="${p.id}" data-source="pdp">
            Add ${v.packCount} ${esc(p.unit)} · ${fmt(v.price)}
          </button>
        </div>
      </div>`;
  }

  function pickVariant(id, idx) {
    state.variantIdx[id] = idx;
    // Re-render only the card for this product, keeping its preparation choice.
    const card = $(`#product-grid [data-product="${id}"]`);
    if (card) {
      const prep = $('.prep', card).value;
      card.outerHTML = productCard(C.findProduct(id));
      const fresh = $(`#product-grid [data-product="${id}"] .prep`);
      if (fresh) fresh.value = prep;
    }
    if ($('#product-dialog').open) {
      const prep = $('#pdp-prep').value;
      renderProductDialog(id);
      $('#pdp-prep').value = prep;
    }
  }

  // ── Cart ───────────────────────────────────────────────────────────────────
  const lineKey = (l) =>
    JSON.stringify([l.type, l.id, l.variantId, l.prep, !!l.subscribe, l.size, l.portions]);

  function addLine(line, label) {
    const key = lineKey(line);
    const existing = state.cart.find((l) => lineKey(l) === key);
    if (existing) existing.qty = Math.min(50, existing.qty + 1);
    else state.cart.push({ ...line, qty: 1 });
    persist();
    renderCart();
    const btn = $('.cart-btn');
    btn.classList.remove('bump');
    void btn.offsetWidth;
    btn.classList.add('bump');
    toast(`Added: ${label}`);
  }

  function addProduct(id, opts = {}) {
    const p = C.findProduct(id);
    if (!p) return;
    const idx = opts.variant != null ? opts.variant : state.variantIdx[id] || 0;
    const v = p.variants[idx] || p.variants[0];
    let prep = opts.prep;
    if (!prep) {
      // Product cards and the detail dialog have a preparation menu; quick-add
      // buttons (featured card, recipes) pass a variant and use the default.
      const sel = opts.source === 'pdp' ? $('#pdp-prep') : opts.variant == null ? $(`#prep-${id}`) : null;
      prep = sel ? sel.value : p.preparationOptions[0];
    }
    addLine({ type: 'product', id, variantId: v.id, prep }, `${p.name}, ${v.packCount} ${p.unit}`);
  }

  function setQty(i, qty) {
    if (!state.cart[i]) return;
    if (qty <= 0) state.cart.splice(i, 1);
    else state.cart[i].qty = Math.min(50, qty);
    persist();
    renderCart();
  }

  function renderCart() {
    const q = C.quote(state.cart, state.promo);
    const count = state.cart.reduce((s, l) => s + l.qty, 0);
    $('#cart-count').textContent = count;
    $('#cart-items-label').textContent = count ? `· ${count} item${count === 1 ? '' : 's'}` : '';

    // Free shipping progress
    const pct = Math.min(100, Math.round((q.subtotal / C.FREE_SHIPPING_THRESHOLD) * 100));
    $('#ship-progress-bar').style.width = `${pct}%`;
    $('#ship-progress-label').innerHTML =
      q.subtotal >= C.FREE_SHIPPING_THRESHOLD
        ? '<strong>You get free shipping.</strong>'
        : q.promo && q.promo.freeShipping
          ? '<strong>Free shipping applied with FREESHIP.</strong>'
          : `Add <strong>${fmt(q.toFreeShipping)}</strong> more for free shipping.`;

    // Lines
    const linesEl = $('#cart-lines');
    if (!state.cart.length) {
      linesEl.innerHTML = `
        <li class="cart-empty">
          ${icon('box')}
          <h3>Your cart is empty</h3>
          <p>Start with a few fillets, or build a box.</p>
          <button type="button" class="btn btn--ink" data-action="go" data-href="#shop">Shop the catch</button>
        </li>`;
    } else {
      linesEl.innerHTML = q.lines.map((l, i) => `
        <li class="cart-line">
          <img src="${esc(l.image)}" alt="">
          <div>
            <p class="cart-line__name">${esc(l.name)}</p>
            <p class="cart-line__detail">${esc(l.detail)}</p>
            <div class="stepper">
              <button type="button" data-action="qty" data-index="${i}" data-delta="-1" aria-label="Decrease quantity">${icon('minus')}</button>
              <output aria-label="Quantity">${l.qty}</output>
              <button type="button" data-action="qty" data-index="${i}" data-delta="1" aria-label="Increase quantity">${icon('plus')}</button>
            </div>
          </div>
          <div class="cart-line__right">
            <span class="cart-line__total">${fmt(l.lineTotal)}</span>
            <button type="button" class="cart-line__remove" data-action="remove-line" data-index="${i}">Remove</button>
          </div>
        </li>`).join('');
    }

    // Add-ons not yet in the cart
    const inCart = new Set(state.cart.filter((l) => l.type === 'addon').map((l) => l.id));
    const addons = C.addons.filter((a) => !inCart.has(a.id));
    $('#cart-addons').innerHTML = state.cart.length && addons.length
      ? `<h3>Goes well with</h3>${addons.map((a) => `
          <div class="addon">
            <img src="${esc(a.image)}" alt="">
            <div class="addon__info">${esc(a.name)}<br><span>${esc(a.size)} · ${fmt(a.price)}</span></div>
            <button type="button" class="btn btn--quiet" data-action="add-addon" data-id="${a.id}">Add</button>
          </div>`).join('')}`
      : '';

    $('#cart-totals').innerHTML = totalsHtml(q);
    $('#checkout-btn').disabled = !state.cart.length;
    $('#promo-input').value = state.promo;
  }

  function totalsHtml(q) {
    return `
      <dt>Subtotal</dt><dd>${fmt(q.subtotal)}</dd>
      ${q.discount ? `<dt class="is-discount">${esc(q.promo.label)}</dt><dd class="is-discount">−${fmt(q.discount)}</dd>` : ''}
      <dt>Chilled shipping</dt><dd>${q.shipping ? fmt(q.shipping) : q.subtotal ? 'Free' : '—'}</dd>
      <dt class="is-total">Total</dt><dd class="is-total">${fmt(q.total)}</dd>`;
  }

  function applyPromo(code) {
    const clean = code.trim().toUpperCase();
    const msg = $('#promo-msg');
    if (!clean) {
      state.promo = '';
      msg.textContent = '';
    } else if (C.PROMOS[clean]) {
      state.promo = clean;
      msg.textContent = `Applied: ${C.PROMOS[clean].label}`;
      msg.className = 'form-msg is-ok';
    } else {
      msg.textContent = `“${clean}” isn't a valid code.`;
      msg.className = 'form-msg is-error';
      return;
    }
    persist();
    renderCart();
  }

  // ── Box builder ───────────────────────────────────────────────────────────
  const boxCount = () => Object.values(state.box.portions).reduce((s, n) => s + n, 0);

  function renderBox() {
    const { size, subscribe, portions } = state.box;
    const count = boxCount();
    const left = size - count;
    const full = left === 0;

    $$('[data-box-size]').forEach((b) => {
      const on = Number(b.dataset.boxSize) === size;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on);
    });
    $$('[data-box-sub]').forEach((b) => {
      const on = (b.dataset.boxSub === '1') === subscribe;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on);
    });

    $('#box-count').textContent = `${count} of ${size} portions`;
    $('#box-hint').textContent = full
      ? 'Your box is full and ready to add.'
      : count === 0
        ? `Pick ${size} portions below. Mix and match as you like.`
        : `${left} more to go.`;
    $('#box-meter').style.width = `${(count / size) * 100}%`;
    $('#box-meter').parentElement.classList.toggle('is-full', full);
    $('#box-price').textContent = count ? fmt(C.customBoxPrice(portions, subscribe)) : '—';
    $('#box-price-note').textContent = subscribe ? 'Includes 10% subscription saving' : '';
    const addBtn = $('#box-add');
    addBtn.disabled = !full;
    addBtn.textContent = full ? 'Add box to cart' : `Pick ${left} more`;

    // Slots
    const names = [];
    for (const [id, n] of Object.entries(portions)) {
      const p = C.findProduct(id);
      for (let i = 0; i < n; i++) names.push(p.name.replace(/^(Wild|Jumbo|Cold-Water|Sashimi-Grade|Copper River|Cold-Smoked|Patagonian)\s+/i, '').split(' ').slice(0, 2).join(' '));
    }
    const slots = $('#box-slots');
    slots.dataset.size = size;
    slots.innerHTML = Array.from({ length: size }, (_, i) =>
      names[i] ? `<div class="slot is-filled" title="${esc(names[i])}">${esc(names[i])}</div>` : `<div class="slot">${i + 1}</div>`
    ).join('');

    // Picker grid
    $('#box-grid').innerHTML = C.products.filter((p) => p.boxBuilderEligible).map((p) => {
      const n = portions[p.id] || 0;
      return `
        <div class="pick${n ? ' is-picked' : ''}">
          <img src="${esc(p.image)}" alt="" loading="lazy">
          <div class="pick__info">
            <p class="pick__name">${esc(p.name)}</p>
            <p class="pick__sub">${esc(p.portionSize)} · ${fmt(p.pricePerPortion)}</p>
          </div>
          <div class="stepper stepper--plus-coral">
            <button type="button" data-action="box-portion" data-id="${p.id}" data-delta="-1" ${n ? '' : 'disabled'} aria-label="Remove one ${esc(p.name)}">${icon('minus')}</button>
            <output aria-label="${esc(p.name)} portions">${n}</output>
            <button type="button" data-action="box-portion" data-id="${p.id}" data-delta="1" ${full ? 'disabled' : ''} aria-label="Add one ${esc(p.name)}">${icon('plus')}</button>
          </div>
        </div>`;
    }).join('');
  }

  function setBoxSize(size) {
    state.box.size = size;
    // Shrinking the box: trim portions from the most recently listed items.
    let over = boxCount() - size;
    if (over > 0) {
      for (const id of Object.keys(state.box.portions).reverse()) {
        const take = Math.min(over, state.box.portions[id]);
        state.box.portions[id] -= take;
        if (!state.box.portions[id]) delete state.box.portions[id];
        over -= take;
        if (!over) break;
      }
      toast(`Box trimmed to ${size} portions.`);
    }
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
    addLine({ type: 'custom', size, subscribe, portions }, `custom ${size}-portion box`);
    state.box.portions = {};
    renderBox();
    openDialog('cart-dialog');
  }

  // ── Curated boxes, origins, recipes ───────────────────────────────────────
  function renderCurated() {
    $('#curated-grid').innerHTML = C.curatedBoxes.map((b) => `
      <article class="cbox">
        <div class="cbox__img">
          <img src="${esc(b.image)}" alt="" loading="lazy">
          <span class="pill pill--coral">${esc(b.badge)}</span>
          <span class="pill pill--ink portions">${b.portions} portions</span>
        </div>
        <div class="cbox__body">
          <h3>${esc(b.name)}</h3>
          <ul class="cbox__items">${b.items.map((i) => `<li>${icon('check')}<span>${esc(i)}</span></li>`).join('')}</ul>
          <div class="cbox__prices">
            <span class="price">${fmt(b.price)}<s>${fmt(b.compareAtPrice)}</s></span>
            <span class="cbox__sub">${fmt(b.subscribePrice)}<br>with subscription</span>
          </div>
          <div class="cbox__btns">
            <button type="button" class="btn btn--quiet" data-action="add-curated" data-id="${b.id}" data-sub="0">Buy once</button>
            <button type="button" class="btn btn--coral" data-action="add-curated" data-id="${b.id}" data-sub="1">Subscribe</button>
          </div>
        </div>
      </article>`).join('');
  }

  function renderOrigins() {
    $('#origin-grid').innerHTML = C.origins.map((o) => `
      <article class="origin">
        <img src="${esc(o.image)}" alt="" loading="lazy">
        <div class="origin__body">
          <p class="origin__species">${esc(o.species)}</p>
          <h3>${esc(o.name)}</h3>
          <p>${esc(o.description)}</p>
          <dl>
            <dt>Method</dt><dd>${esc(o.harvestMethod)}</dd>
            <dt>Season</dt><dd>${esc(o.season)}</dd>
            <dt>Standard</dt><dd>${esc(o.badge)}</dd>
          </dl>
        </div>
      </article>`).join('');
  }

  function renderRecipes() {
    $('#recipe-grid').innerHTML = C.recipes.map((r) => {
      const p = C.findProduct(r.productId);
      return `
        <article class="recipe">
          <div class="recipe__img">
            <img src="${esc(r.image)}" alt="" loading="lazy">
            <span class="pill pill--ink">${icon('clock')} ${esc(r.time)} · ${esc(r.difficulty)}</span>
          </div>
          <div class="recipe__body">
            <h3>${esc(r.title)}</h3>
            <p>${esc(r.description)}</p>
            ${p ? `<button type="button" class="btn btn--quiet btn--block" data-action="add-product" data-id="${p.id}" data-variant="0">Add ${esc(p.name)}</button>` : ''}
          </div>
        </article>`;
    }).join('');
  }

  // ── Delivery estimate ─────────────────────────────────────────────────────
  function renderDelivery() {
    const d = state.delivery;
    $('#zip-summary').innerHTML = d
      ? `Delivering to <strong>${esc(d.zip)}</strong> · arrives ${esc(d.label)}`
      : 'Check your delivery date';
  }

  function submitZip(zip) {
    const est = C.estimateDelivery(zip);
    const msg = $('#zip-msg');
    if (!est) {
      msg.textContent = 'Please enter a 5-digit ZIP code.';
      msg.className = 'form-msg is-error';
      $('#zip-input').setAttribute('aria-invalid', 'true');
      return;
    }
    $('#zip-input').removeAttribute('aria-invalid');
    state.delivery = est;
    store.set('amc.delivery', est);
    renderDelivery();
    msg.textContent = '';
    closeDialog('zip-dialog');
    toast(`Order today and it arrives ${est.label} via ${est.carrier}.`);
  }

  // ── Checkout ──────────────────────────────────────────────────────────────
  function openCheckout() {
    if (!state.cart.length) return;
    closeDialog('cart-dialog');
    const form = $('#checkout-form');
    const saved = store.get('amc.customer', null);
    if (saved) for (const [k, v] of Object.entries(saved)) if (form.elements[k] && !form.elements[k].value) form.elements[k].value = v;
    if (state.delivery && !form.elements.zip.value) form.elements.zip.value = state.delivery.zip;
    renderCheckoutSummary();
    $('#checkout-msg').textContent = '';
    openDialog('checkout-dialog');
  }

  function renderCheckoutSummary() {
    const q = C.quote(state.cart, state.promo);
    const zip = $('#checkout-form').elements.zip.value;
    const est = C.estimateDelivery(zip);
    $('#checkout-summary').innerHTML = `
      <p>${q.lines.length} item${q.lines.length === 1 ? '' : 's'}${est ? ` · arrives ${esc(est.label)}` : ''}</p>
      <dl class="totals">${totalsHtml(q)}</dl>`;
  }

  function validateCheckout(form) {
    let firstBad = null;
    for (const el of form.elements) {
      if (!el.name) continue;
      el.value = el.value.trim();
      let ok = el.checkValidity();
      if (el.name === 'state') ok = ok && /^[A-Za-z]{2}$/.test(el.value);
      el.setAttribute('aria-invalid', String(!ok));
      if (!ok && !firstBad) firstBad = el;
    }
    if (firstBad) {
      firstBad.focus();
      $('#checkout-msg').textContent = 'Please fill in every field. ZIP must be 5 digits and state 2 letters.';
      return false;
    }
    return true;
  }

  async function placeOrder(form) {
    if (!validateCheckout(form)) return;
    const f = Object.fromEntries(new FormData(form));
    f.state = f.state.toUpperCase();
    const customer = {
      name: `${f.firstName} ${f.lastName}`,
      email: f.email,
      address: `${f.address}, ${f.city}, ${f.state} ${f.zip}`,
      zipCode: f.zip
    };
    store.set('amc.customer', { firstName: f.firstName, lastName: f.lastName, email: f.email, address: f.address, city: f.city, state: f.state, zip: f.zip });

    const btn = $('#place-order-btn');
    btn.disabled = true;
    btn.textContent = 'Placing order…';
    $('#checkout-msg').textContent = '';

    let order;
    try {
      const { ok, data } = await postJson('api/orders', { items: state.cart, promoCode: state.promo, customer });
      if (!ok) {
        $('#checkout-msg').textContent = data.message || 'Something went wrong. Please try again.';
        return;
      }
      order = data.order;
    } catch {
      // No API (static hosting or file://): confirm locally from the same pricing rules.
      const q = C.quote(state.cart, state.promo);
      const est = C.estimateDelivery(f.zip);
      order = {
        orderId: `AMC-${Math.floor(100000 + Math.random() * 900000)}`,
        estimatedArrival: est ? est.label : 'within 2 business days',
        carrier: est ? est.carrier : 'Chilled express',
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
      btn.disabled = false;
      btn.textContent = 'Place order';
    }

    renderReceipt(order);
    state.cart = [];
    state.promo = '';
    persist();
    renderCart();
    closeDialog('checkout-dialog');
    openDialog('receipt-dialog');
  }

  function renderReceipt(o) {
    $('#receipt').innerHTML = `
      <div class="receipt__badge">${icon('check')}</div>
      <h2 id="receipt-title">Thanks, ${esc(o.customer.name.split(' ')[0])}!</h2>
      <p class="receipt__meta">Order <strong>${esc(o.orderId)}</strong>${o.customer.email ? ` · confirmation to ${esc(o.customer.email)}` : ''}</p>
      <div class="receipt__ship">${icon('truck')} Arrives <strong>${esc(o.estimatedArrival)}</strong> via ${esc(o.carrier)}, packed with dry ice.</div>
      <ul class="receipt__lines">
        ${o.lines.map((l) => `<li><span>${l.qty} × ${esc(l.name)}</span><span>${fmt(l.lineTotal)}</span></li>`).join('')}
      </ul>
      <dl class="totals">${totalsHtml({ subtotal: o.subtotal, discount: o.discount, promo: o.promo, shipping: o.shipping, total: o.total })}</dl>
      ${o.local ? '<p class="receipt__meta" style="margin-top:14px">Demo mode: this order was not sent to a server.</p>' : ''}`;
  }

  // ── Newsletter ────────────────────────────────────────────────────────────
  async function subscribe(form) {
    const input = form.elements.email;
    const msg = $('#newsletter-msg');
    const email = input.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      msg.textContent = 'Please enter a valid email address.';
      msg.className = 'form-msg is-error';
      input.focus();
      return;
    }
    let text = 'You\'re subscribed. Use code AMC10 for 10% off your first box.';
    try {
      const { ok, data } = await postJson('api/newsletter', { email });
      if (!ok) {
        msg.textContent = data.message || 'Something went wrong. Please try again.';
        msg.className = 'form-msg is-error';
        return;
      }
      text = data.message || text;
    } catch {
      /* static hosting: show the same confirmation */
    }
    msg.textContent = text;
    msg.className = 'form-msg is-ok';
    input.value = '';
  }

  // ── Events ────────────────────────────────────────────────────────────────
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-action], [data-category], [data-tag], [data-box-size], [data-box-sub]');
    if (!t) return;
    const d = t.dataset;

    if (d.category && !d.action) {
      setCategory(d.category);
      if (t.tagName === 'A') closeMenu();
      return;
    }
    if (d.tag && !d.action) return setTag(d.tag);
    if (d.boxSize) return setBoxSize(Number(d.boxSize));
    if (d.boxSub) {
      state.box.subscribe = d.boxSub === '1';
      return renderBox();
    }

    switch (d.action) {
      case 'open-cart': return openDialog('cart-dialog');
      case 'open-zip':
        $('#zip-input').value = state.delivery ? state.delivery.zip : '';
        $('#zip-msg').textContent = '';
        openDialog('zip-dialog');
        return $('#zip-input').focus();
      case 'open-product':
        renderProductDialog(d.id);
        return openDialog('product-dialog');
      case 'pick-variant': return pickVariant(d.id, Number(d.variant));
      case 'add-product':
        addProduct(d.id, { variant: d.variant != null ? Number(d.variant) : undefined, source: d.source });
        if (d.source === 'pdp') closeDialog('product-dialog');
        return;
      case 'add-curated': {
        const b = C.curatedBoxes.find((x) => x.id === d.id);
        return addLine({ type: 'box', id: d.id, subscribe: d.sub === '1' }, `${b.name}${d.sub === '1' ? ' (subscription)' : ''}`);
      }
      case 'add-addon': {
        const a = C.addons.find((x) => x.id === d.id);
        return addLine({ type: 'addon', id: d.id }, a.name);
      }
      case 'qty': {
        const i = Number(d.index);
        return setQty(i, state.cart[i].qty + Number(d.delta));
      }
      case 'remove-line': return setQty(Number(d.index), 0);
      case 'box-portion': return adjustBoxPortion(d.id, Number(d.delta));
      case 'clear-box':
        state.box.portions = {};
        return renderBox();
      case 'add-box': return addBoxToCart();
      case 'reset-filters': return resetFilters();
      case 'checkout': return openCheckout();
      case 'print': return window.print();
      case 'go':
        closeDialog('cart-dialog');
        return document.querySelector(d.href)?.scrollIntoView({ behavior: 'smooth' });
    }
  });

  let searchTimer;
  $('#search-input').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = e.target.value;
      renderCatalog();
    }, 120);
  });
  $('#search-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      state.search = e.target.value;
      renderCatalog();
      $('#shop').scrollIntoView({ behavior: 'smooth' });
    }
  });
  $('#sort-select').addEventListener('change', (e) => {
    state.sort = e.target.value;
    renderCatalog();
  });
  $('#promo-form').addEventListener('submit', (e) => {
    e.preventDefault();
    applyPromo($('#promo-input').value);
  });
  $('#zip-form').addEventListener('submit', (e) => {
    e.preventDefault();
    submitZip($('#zip-input').value);
  });
  $('#checkout-form').addEventListener('submit', (e) => {
    e.preventDefault();
    placeOrder(e.target);
  });
  $('#checkout-form').elements.zip.addEventListener('input', renderCheckoutSummary);
  $('#newsletter-form').addEventListener('submit', (e) => {
    e.preventDefault();
    subscribe(e.target);
  });

  // Mobile menu
  const menuBtn = $('#menu-btn');
  const nav = $('#nav');
  function closeMenu() {
    nav.classList.remove('is-open');
    menuBtn.setAttribute('aria-expanded', 'false');
  }
  menuBtn.addEventListener('click', () => {
    const open = !nav.classList.contains('is-open');
    nav.classList.toggle('is-open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  });
  nav.addEventListener('click', (e) => { if (e.target.closest('a')) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

  // ── Boot ──────────────────────────────────────────────────────────────────
  $('#year').textContent = new Date().getFullYear();
  renderFeatured();
  renderCategoryChips();
  renderCatalog();
  renderBox();
  renderCurated();
  renderOrigins();
  renderRecipes();
  renderDelivery();
  renderCart();
})();
