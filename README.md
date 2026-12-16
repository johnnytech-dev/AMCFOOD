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
  admin.html            Back office (sign in with ADMIN_TOKEN)
  js/admin/             Admin dashboards: plain ES modules, no build step
server.js               Optional Express server: serves public/ and adds the API
lib/admin-api.js        Admin API routes (/api/admin/*)
lib/admin-metrics.js    Report calculations: KPIs, customers, delivery… (unit tested)
lib/store.js            Live promo codes and stock for checkout
lib/payments.js         Online payments with Flutterwave (unit tested)
lib/auth.js             Staff sign-in: passwords, sessions, the ADMIN_TOKEN master key (unit tested)
lib/expiry.js           Cancels online orders left unpaid for 24 hours and restocks them
lib/email.js            Order confirmation emails with Resend
lib/ratelimit.js        Rate limits, shared through the database once migrated
supabase_schema.sql     Database tables for orders and newsletter subscribers
supabase/migrations/    Later database changes, run in order in the SQL Editor
scripts/                Seed and clear marked TEST data
test/                   Unit tests (pricing, delivery, admin metrics, admin helpers)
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

### Database migration for the admin (run once)

Open **Supabase Dashboard → SQL Editor**, paste the whole of
`supabase/migrations/20261216_admin_dashboards.sql` and click **Run**. It is safe to run more than once.

It adds the `customer_phone` column (until then the phone number is saved inside the address), the audit log, stock, order notes, and the SQL reporting functions. Before it has been run, the admin shows a notice, its reports are computed from the orders table instead, and every change (status, stock, promos, reviews) is refused, because each one must be written to the audit log.

Then run `supabase/migrations/20261216b_stock_reservation.sql` the same way. It makes checkout check and take stock in one locked step, so two orders placed at the same moment can't both get the last pack. Until it has been run, checkout checks stock first and takes it after saving the order.

Then run `supabase/migrations/20261217_staff_logins.sql`. It adds a login for each staff member (see **Staff logins** below).

### Staff logins

Each person signs in at `/admin.html` with their own email and password, so the **Activity log** shows who made each change.

1. Sign in with the admin password (`ADMIN_TOKEN`): click "Owner? Use the admin password instead".
2. Open **Staff**, add yourself as an **Owner**, then add your staff (role **Staff**).
3. Give each person their password in person or by phone. They can change it under "Change my password" in the sidebar.

Staff can use every dashboard. Owners can also add people, set new passwords and switch accounts off (that signs them out at once). Nobody can switch off or demote their own account. Sessions last 12 hours. After 5 wrong passwords for one email, or 20 from one address, sign-in is paused for 15 minutes. Passwords are stored as scrypt hashes and sessions as hashes of their tokens.

The admin password keeps working as the owner's master key, so you can't be locked out. Keep it long and private, and change it in Vercel if it leaks.

### Test data

```bash
node scripts/seed-test-data.js --yes   # 40 orders AMC-TEST-…, 25 subscribers test.…@example.com
node scripts/clear-test-data.js        # removes exactly those again
```

The clear script also removes the rows database triggers create for those orders (status history, order items, customers) and takes their uses back off `promo_codes.times_used`.

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/products?category=&search=&sort=` | `category`: fish, shellfish, sashimi, smoked |
| GET | `/api/products/:id` | |
| GET | `/api/boxes`, `/api/addons`, `/api/sourcing`, `/api/recipes` | |
| GET | `/api/delivery-zones` | Delivery areas, fees and transit days |
| POST | `/api/delivery-estimate` | `{ "zone": "kampala" }` (`kampala`, `greater-kampala`, `upcountry`) |
| POST | `/api/quote` | `{ "items": [...], "promoCode": "AMC10", "zone": "kampala" }` |
| POST | `/api/orders` | `{ "items": [...], "promoCode", "customer": { name, email, phone, address, zone }, "payment": "online" \| "delivery" }`. `phone` must be a Ugandan mobile number. With `"online"` the answer includes `payment.link` (Flutterwave). |
| GET | `/api/checkout-options` | `{ onlinePayment }`: whether "Pay now" is offered |
| POST | `/api/orders/:id/pay` | `{ "email" }` → a new payment link for an unpaid online order |
| GET | `/api/payments/return` | Flutterwave sends the shopper here; checks the payment and redirects to `/?payment=…&order=…` |
| POST | `/api/payments/webhook` | Flutterwave's webhook (`verif-hash` header must equal `FLW_SECRET_HASH`) |
| POST | `/api/newsletter` | `{ "email": "…" }` |
| GET | `/api/stock` | What is sold out: `{ productId: { inStock, boxEligible, soldOutVariants } }` |
| POST | `/api/promo` | `{ "code": "AMC10" }` → the promo if it is active. Codes are checked one at a time, never listed. |

### Admin API

Every `/api/admin/*` route needs `Authorization: Bearer <token>`, where the token is a staff session from `POST /api/admin/login` (`{ "email", "password" }` → `{ token, expiresAt, user }`) or the `ADMIN_TOKEN`, and answers `{ success, data, meta }`. Date ranges are `?preset=today|7d|30d|90d|month` or `?from=YYYY-MM-DD&to=YYYY-MM-DD` (Kampala days, inclusive); lists take `page`, `pageSize` (max 100) and `q`. Write routes are rate limited (60 a minute) and recorded in `admin_audit_log`.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/admin/meta` | Whether the migration has run, statuses and allowed next steps, zones, who is signed in (`me`) |
| POST | `/api/admin/logout` | Ends this session |
| POST | `/api/admin/me/password` | `{ current, password }`: change your own password; your other sessions end |
| GET / POST | `/api/admin/staff` | Owners only: list accounts; add one `{ name, email, role, password }` |
| PATCH | `/api/admin/staff/:id` | Owners only: `name`, `role`, `active`, `password` |
| GET | `/api/admin/metrics/overview` | KPIs vs the previous period, sales over time, top products, zones, statuses, latest orders, alerts |
| GET | `/api/admin/orders` | Filters `status` (or `open`), `zone`, `promo` (code, `any`, `none`), dates, `q`; `sort`, `dir`. Without parameters: the latest 100 and an `orders` field, as before |
| GET / PATCH | `/api/admin/orders/:orderId` | Detail with history and notes. PATCH `{ status, expectedStatus, reason }`, `{ trackingNumber, carrier }` or `{ note }` |
| GET | `/api/admin/customers`, `/api/admin/customers/:key` | From orders, grouped by email (or phone). `segment`: new, repeat, vip, lapsed |
| GET / PATCH | `/api/admin/products` | Per pack size: sales in the range, stock. PATCH `{ productId, variantId, onHand, lowThreshold }` or `{ productId, inStock, boxEligible }` |
| GET | `/api/admin/subscriptions` | From the `subscriptions` table when it has rows, otherwise derived from orders |
| GET | `/api/admin/delivery` | Open orders due in the next 7 days by day and zone, overdue, on-time rate, fees |
| GET / POST / PATCH | `/api/admin/promos`, `/api/admin/promos/:code` | Codes with usage in the range; create, edit, deactivate |
| GET | `/api/admin/subscribers`, `/api/admin/marketing` | Newsletter list (unchanged response); signups over time and conversion |
| GET / PATCH | `/api/admin/reviews`, `/api/admin/reviews/:id` | Moderation: `{ action: "approve" \| "hide" \| "restore" }` |
| GET | `/api/admin/audit` | The activity log |

Order status steps: pending → confirmed → packing → shipped → delivered. Pending, confirmed and packing orders can be cancelled; shipped and delivered ones refunded. Both need a reason.

Report definitions: revenue and order counts leave out cancelled and refunded orders; a customer is one email address (or phone number); days are Kampala days.

To manage the shop in the browser, open `/admin.html` and sign in with your `ADMIN_TOKEN`. The admin only works where the API runs (locally or on Vercel), not on GitHub Pages.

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

With the server and database, checkout uses the active codes in the `promo_codes` table, which you manage under **Promotions** in the admin (percent off, a fixed UGX amount off, or free delivery; minimum order, start and expiry dates, maximum uses, first order only). `PROMOS` in `public/js/catalog.js` is the fallback when there is no server or database, for example on GitHub Pages.

## Payments (Flutterwave)

Shoppers can pay online by card or MTN / Airtel Mobile Money in UGX, or choose to pay on delivery. Online payment is off until `FLW_SECRET_KEY` is set; until then checkout works as before and orders are recorded without payment.

1. Create a Flutterwave business account and finish its verification. Use the **test** keys first.
2. In Flutterwave: **Settings → API keys**: copy the secret key. **Settings → Webhooks**: set the URL to `https://<your site>/api/payments/webhook`, choose a secret hash (a long random string), and save.
3. In **Account settings**, turn off "Enable dashboard payment options", so checkout offers exactly card and Uganda Mobile Money.
4. Set `FLW_SECRET_KEY` and `FLW_SECRET_HASH` (and `SITE_URL`, e.g. `https://amcfood.vercel.app`) in Vercel → Settings → Environment Variables, then redeploy.

Online orders nobody pays for within **24 hours** are cancelled automatically and their packs go back in stock. This runs when an order is placed or the admin is opened (at most every 10 minutes), so it needs no scheduler; the Activity log shows it as done by "System". If a payment still arrives after that, the order is marked paid and listed under "Payment needs checking" so you can refund it or place it again.

How it works: an online order is saved as **pending / awaiting payment** and its stock is held. The shopper pays on Flutterwave's page. The order only becomes **paid / confirmed** after the server has looked the transaction up with Flutterwave and the status, currency (UGX), amount and order number all match, whether the shopper comes back or only the webhook arrives. A payment whose amount or currency doesn't match is not accepted and shows up in the admin's **Activity log** under "Payment needs checking". Unpaid orders show on the Overview as stuck in pending; cancel them in the admin and tick "Put the packs back in stock".

## Order confirmation emails

Customers get an email with their order number, items, total and delivery date: at once for pay on delivery, or when an online payment is confirmed. Off until these are set in Vercel:

1. Create a free account at resend.com and verify your domain (Resend → Domains). Without your own domain you can only send to your own address, for testing.
2. Create an API key and set `RESEND_API_KEY`, `EMAIL_FROM` (e.g. `AMC Foods <orders@yourdomain.com>`) and, optionally, `EMAIL_REPLY_TO`. Set `SITE_URL` too, for the shop link in the email. Then redeploy.

A failed email never blocks an order; it is noted in the server log.

## Deploying

- **GitHub Pages:** `.github/workflows/deploy.yml` publishes `public/` on every push to `main`.
- **Vercel:** set the output directory to `public`, or deploy `server.js` as a Node server if you want the API.

## Not done yet

See [TODO.md](TODO.md). Online payment needs your Flutterwave keys (above); without them **no payment is taken**.
