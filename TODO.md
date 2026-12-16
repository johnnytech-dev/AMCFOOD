# AMC Foods: roadmap

## Done in v2 (December 2026)

- [x] New visual design: serif/sans type pairing, warm paper and deep-sea palette, no Tailwind CDN or Font Awesome (inline SVG icons), responsive down to phone width with a mobile menu and search.
- [x] Accessible dialogs (`<dialog>`): cart drawer, product details, ZIP check, checkout, receipt. Escape and backdrop click close them.
- [x] One catalog file (`public/js/catalog.js`) shared by browser and server; removed the duplicated `data/*.json` and the unused React `components/`, `context/`, `pages/` files.
- [x] Fixed bugs from v1:
  - prices shown without `$` on product cards, box builder and quick view
  - quick-view "Add to cart" crashed (`state is not defined`)
  - free-shipping banner printed a literal `${freeDiff…}`
  - `FREESHIP` gave 10% off instead of free shipping
  - broken or wrong product photos (soup cans, aquarium fish, 404s)
  - "Fillets" label on shrimp, crab, lobster and scallops
  - ratings always shown as 5 stars
  - checkout and newsletter never called the API
  - cart lost on page reload (now saved in localStorage)
  - shrinking the box from 12 to 6 left it over-full
- [x] Server security:
  - served the whole project folder, including `.env`; now only `public/`
  - trusted prices and totals sent by the browser; now re-prices every order
  - admin endpoints were open to anyone; now need `ADMIN_TOKEN`
  - Supabase policies let anyone with the anon key read the subscriber list; removed, server uses the service-role key
  - added input validation, JSON body size limit and basic rate limiting
- [x] Removed references to a competitor's brand (Sizzlefish) and its promo codes.
- [x] Unit tests for pricing and delivery rules (`npm test`).

## Done in v2.1 (UI/UX redesign, December 2026)

- [x] Design tokens: fluid type scale, 4px spacing scale, colour roles, 3 radii, 3 shadows, one easing curve. Coral darkened to `#b8461f` so white button text passes 4.5:1.
- [x] Honesty: removed invented star ratings, review counts and certification badges (MSC, RFM and the rest) from `catalog.js`. The three testimonials are clearly marked as samples. Popularity badges ("Best seller", "Top rated") replaced with descriptive ones.
- [x] Header: rotating announcement bar with a pause button, sticky header that shrinks with blur, ZIP pill, full-screen mobile menu with focus trap.
- [x] Shop: sticky filter bar, live product count, 1/2/3/4-column grid, "Add" turns into a quantity stepper, richer quick view with a nutrition table.
- [x] Box builder: photo slots, live price, honest savings against à la carte (or a note when the $69.99 minimum applies), side summary on desktop and sticky bottom bar on mobile, disabled button explains why.
- [x] Checkout: Contact → Delivery → Review steps with progress, inline field validation, ZIP-based arrival estimate, order summary (sticky on desktop, collapsible on mobile), loading spinner, confirmation with order number and printable receipt.
- [x] New sections: comparison that stacks on mobile, curated boxes with "What's inside", cold-chain timeline, recipe pop-ups with ingredients and method, FAQ.
- [x] SEO and polish: Open Graph and Twitter tags, Organization and Product JSON-LD, favicons, `robots.txt`, `sitemap.xml`, responsive images with width and height, scroll reveal (off with reduced motion).
- [x] Lighthouse (local, median of 3): mobile 95 / 100 / 100 / 100, desktop 98 / 100 / 100 / 100 (performance / accessibility / best practices / SEO).

## Done in v2.2

- [x] Admin page at `/admin.html`: sign in with `ADMIN_TOKEN` (kept for the browser tab only), order and revenue totals, searchable orders with line items, subscribers, CSV export (guarded against spreadsheet formula injection). Hidden from search engines.
- [x] Shipping & returns, Privacy and Terms pages, linked from the footer and listed in the sitemap.
- [x] Fixed: after a real order the receipt showed "Delivering to" with no address.
- [x] Fixed: a non-ASCII admin token of the right length caused a server error instead of a 401.

## Done in v2.3 (Uganda, December 2026)

- [x] Prices in Ugandan shillings (UGX, whole numbers), converted at about 4,300 UGX per US dollar and rounded.
- [x] Delivery areas instead of US ZIP codes: Kampala, Wakiso/Entebbe/Mukono, other towns. Fee and date per area; dispatch Monday to Saturday.
- [x] Ugandan mobile number at checkout (stored as +256...), metric weights and Celsius, Uganda copy on every page.
- [x] Node 22+ (required by supabase-js).

## Done in v2.4 (admin dashboards, December 2026)

- [x] Admin rebuilt as ten dashboards: Overview, Orders, Delivery, Products & stock, Customers, Subscriptions, Promotions, Marketing, Reviews, Activity log. Date range, search, CSV export, inline SVG charts, mobile tab bar.
- [x] Order status changes (valid steps only, reason required to cancel or refund), tracking numbers, staff notes, packing slips and a delivery run sheet.
- [x] Stock per pack in `product_stock`: sold-out packs can't be bought, and stock goes down when an order is placed.
- [x] Promo codes managed in `promo_codes` and used at checkout (built-in codes still work on static hosting).
- [x] Every admin change recorded in `admin_audit_log`.
- [x] Test data scripts: `scripts/seed-test-data.js` and `scripts/clear-test-data.js`.

## Needs the owner

- [ ] **Flutterwave:** open a business account, then set `FLW_SECRET_KEY`, `FLW_SECRET_HASH` and `SITE_URL` in Vercel (see README → Payments). Start with the test keys and place one order with Flutterwave's test card, then one with your own phone on the live keys.
- [ ] Update the Terms page once online payment is on: it still says you will contact customers about payment before shipping.

- [x] Ran `supabase/migrations/20261216_admin_dashboards.sql` (16 Dec 2026). Checked end to end against the live database: the SQL reports match the JavaScript ones, and status changes, tracking, notes, stock, promo codes, reviews and the activity log all save.
- [ ] Check every UGX price, the delivery fees, the UGX 400,000 free-delivery threshold and the UGX 300,000 box minimum.

- [ ] Real customer reviews to replace the three samples in `public/index.html` (`#reviews`).
- [ ] Confirm which certifications your suppliers actually hold, if any, before adding badges back.
- [ ] Your own product photography (the Unsplash photos are stand-ins).
- [ ] Confirm the product facts in `catalog.js`: origins, harvest methods, "frozen within X hours", nutrition values, and the "arrives frozen or replaced" promise.
- [ ] Social media links for the footer.
- [ ] Have the Shipping, Privacy and Terms pages reviewed for your jurisdiction. They describe only what the site actually does today. The Terms say you will contact customers about payment before shipping, since checkout takes no payment yet; change that if it isn't how you work.

## Next

- [x] Online payments with Flutterwave (card, MTN and Airtel Mobile Money in UGX) or pay on delivery. Tested end to end against a stand-in Flutterwave API and the live database; **not yet tested against Flutterwave itself** (needs your keys).
- [x] Online orders left unpaid for 24 hours are cancelled and restocked automatically.
- [x] Order confirmation emails (Resend). **Needs `RESEND_API_KEY` and `EMAIL_FROM`** (README → Order confirmation emails).
- [ ] Confirm delivery zones, fees and days in `DELIVERY_ZONES` (`catalog.js`) against what your riders and courier actually charge.
- [ ] Subscription management (pause, skip, cancel) once payments exist.
- [ ] Replace stock Unsplash photos with your own product photography.
- [x] Checkout refuses an order for more packs than are left.
- [x] Ran `supabase/migrations/20261216b_stock_reservation.sql` (16 Dec 2026). Tested: five simultaneous orders for the last pack, exactly one succeeds; a short order takes nothing.
- [ ] Stock for box portions: curated and custom boxes don't take stock yet.
- [x] One login per staff member (owner or staff), with the `ADMIN_TOKEN` kept as the owner's master key. The activity log shows who made each change. **Needs `supabase/migrations/20261217_staff_logins.sql` to be run.**
- [x] Rate limits are shared across Vercel's server instances through the database (from the staff logins migration); before it, each instance counts on its own.
- [ ] A database trigger fills `order_items` from orders but misreads some lines; the admin reads the order's own items instead.
- [ ] The old `products` and `store_settings` tables still hold USD data. Nothing reads them (`catalog.js` is the source of truth); delete them when convenient.
