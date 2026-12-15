# AMC Foods

Online shop for wild, flash-frozen seafood delivered on dry ice across Uganda: à la carte products, a build-your-own box (6 or 12 portions), curated subscription boxes, delivery areas with fees and dates, and checkout. Prices are in Ugandan shillings (UGX, whole numbers).

Live: https://amcfood.vercel.app

## Project layout

```
public/                 The storefront. This folder is all a static host needs.
  index.html
  css/styles.css
  js/catalog.js         Products, boxes, add-ons, recipes and ALL pricing rules
  js/app.js             Storefront behaviour (cart, box builder, checkout…)
server.js               Optional Express server: serves public/ and adds the API
supabase_schema.sql     Database tables for orders and newsletter subscribers
test/                   Unit tests for pricing and delivery rules
```

`public/js/catalog.js` is shared by the browser and the server. The server re-prices every order from it, so a tampered cart can't change what the customer pays.

## Running it

**Static (no server).** Open `public/index.html` in a browser, or host the `public/` folder anywhere. Everything works; orders and newsletter sign-ups are confirmed on the page but not stored.

**With the server** (Node 22+):

```bash
npm install
cp .env.example .env    # then fill it in (optional)
npm start               # http://localhost:3000
npm test
```

With `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set, orders and subscribers are saved to Supabase. Run `supabase_schema.sql` in the Supabase SQL editor first.

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/products?category=&search=&sort=` | `category`: fish, shellfish, sashimi, smoked |
| GET | `/api/products/:id` | |
| GET | `/api/boxes`, `/api/addons`, `/api/sourcing`, `/api/recipes` | |
| GET | `/api/delivery-zones` | Delivery areas, fees and transit days |
| POST | `/api/delivery-estimate` | `{ "zone": "kampala" }` (`kampala`, `greater-kampala`, `upcountry`) |
| POST | `/api/quote` | `{ "items": [...], "promoCode": "AMC10", "zone": "kampala" }` |
| POST | `/api/orders` | `{ "items": [...], "promoCode", "customer": { name, email, phone, address, zone } }`. `phone` must be a Ugandan mobile number. |
| POST | `/api/newsletter` | `{ "email": "…" }` |
| GET | `/api/admin/orders`, `/api/admin/subscribers` | Needs `Authorization: Bearer $ADMIN_TOKEN` |

To see orders and subscribers in the browser, open `/admin.html` and sign in with your `ADMIN_TOKEN`. The page only works where the API runs (locally or on Vercel), not on GitHub Pages.

Cart items look like this:

```json
{ "type": "product", "id": "prod-sockeye-salmon", "variantId": "v2", "prep": "Skin-on portions", "qty": 1 }
{ "type": "box", "id": "box-omega3", "subscribe": true, "qty": 1 }
{ "type": "addon", "id": "addon-cedar-planks", "qty": 2 }
{ "type": "custom", "size": 6, "subscribe": true, "portions": { "prod-sockeye-salmon": 4, "prod-ahi-tuna": 2 }, "qty": 1 }
```

## Promo codes

| Code | Effect |
| --- | --- |
| `AMC10` | 10% off |
| `AMC15` | 15% off |
| `FREESHIP` | Free shipping |

Edit `PROMOS` in `public/js/catalog.js` to change them.

## Deploying

- **GitHub Pages:** `.github/workflows/deploy.yml` publishes `public/` on every push to `main`.
- **Vercel:** set the output directory to `public`, or deploy `server.js` as a Node server if you want the API.

## Not done yet

See [TODO.md](TODO.md). Checkout is a demo: **no payment is taken**.
