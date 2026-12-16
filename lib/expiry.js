'use strict';
/**
 * Cancel online orders nobody paid for within UNPAID_HOURS, and put their
 * packs back in stock, so abandoned payments don't hold stock forever.
 *
 * There's no scheduler: sweep() runs when an order is placed and when the
 * admin is opened, at most once every 10 minutes per server.
 */
const { writeAudit } = require('./audit.js');

const UNPAID_HOURS = 24;
const EVERY_MS = 10 * 60_000;
const REASON = `Not paid within ${UNPAID_HOURS} hours`;

/** True for an online order still waiting for its payment after the limit. */
function isExpired(order, now = Date.now(), hours = UNPAID_HOURS) {
  if (!order || order.status !== 'pending') return false;
  if (!['pending', 'failed'].includes(order.payment_status)) return false;
  const created = Date.parse(order.created_at);
  return Number.isFinite(created) && now - created >= hours * 3600_000;
}

function createExpiry({ getSupabase, hours = UNPAID_HOURS, onExpired = () => {} }) {
  let lastRun = 0;
  let running = null;

  async function run() {
    const db = getSupabase();
    if (!db) return 0;
    const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
    const { data, error } = await db.from('orders')
      .select('order_id,status,payment_status,created_at,items')
      .eq('status', 'pending').in('payment_status', ['pending', 'failed'])
      .lt('created_at', cutoff).order('created_at').limit(50);
    if (error) throw new Error(error.message);
    let done = 0;
    for (const o of data.filter((x) => isExpired(x, Date.now(), hours))) {
      // Only if it's still unpaid and pending now: a payment may have just landed.
      const { data: upd, error: e2 } = await db.from('orders')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('order_id', o.order_id).eq('status', 'pending').in('payment_status', ['pending', 'failed'])
        .select('order_id');
      if (e2 || !upd || !upd.length) continue;
      const rel = await db.rpc('amc_release_stock', { p_items: o.items || [] });
      const restocked = !rel.error;
      await writeAudit(db, {
        action: 'order.status', target: o.order_id, ip: null, actor: 'System',
        before: { status: 'pending', payment_status: o.payment_status },
        after: { status: 'cancelled', reason: REASON, restocked }
      });
      done++;
      onExpired(o);
    }
    return done;
  }

  /** Run if it hasn't in the last 10 minutes. Never throws. */
  async function sweep({ force = false } = {}) {
    if (running) return running;
    if (!force && Date.now() - lastRun < EVERY_MS) return 0;
    lastRun = Date.now();
    running = run().catch((err) => { console.warn('Unpaid order clean-up failed:', err.message); return 0; })
      .finally(() => { running = null; });
    return running;
  }

  return { sweep };
}

module.exports = { createExpiry, isExpired, UNPAID_HOURS, REASON };
