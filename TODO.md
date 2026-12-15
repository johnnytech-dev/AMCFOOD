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

## Next

- [ ] **Payments.** Checkout takes no payment. Integrate Stripe Checkout (create the session in `server.js` from `catalog.quote()`).
- [ ] Order confirmation emails.
- [ ] Real carrier transit times instead of the rough ZIP rule in `estimateDelivery`.
- [ ] Subscription management (pause, skip, cancel) once payments exist.
- [ ] Replace stock Unsplash photos with your own product photography.
- [ ] Confirm the marketing claims are accurate and can be backed up (review counts, ratings, testimonials, certifications such as MSC).
- [ ] Inventory / out-of-stock handling.
- [ ] Simple admin page for orders (API already exists).
