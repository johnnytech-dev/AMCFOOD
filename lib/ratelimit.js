'use strict';
/**
 * Rate limits per visitor address and route.
 *
 * With the staff logins migration, counts live in the database
 * (amc_rate_hit), so a limit holds across all of Vercel's server instances.
 * Without it, or if the database call fails, each instance counts in memory.
 */
const RETRY_MISSING_MS = 5 * 60_000;
const MESSAGE = 'Too many requests. Please wait a minute and try again.';

function memoryCounter() {
  const hits = new Map();
  return (key, max, windowMs) => {
    const now = Date.now();
    const e = hits.get(key);
    if (!e || now - e.start > windowMs) {
      hits.set(key, { start: now, count: 1 });
      if (hits.size > 10000) hits.clear();
      return true;
    }
    return ++e.count <= max;
  };
}

function createRateLimiter({ getSupabase, log = console.warn } = {}) {
  const memory = memoryCounter();
  let missingSince = 0; // when amc_rate_hit was last found missing

  /** true if this request is allowed. */
  async function hit(key, max, windowMs) {
    const db = getSupabase && getSupabase();
    if (db && Date.now() - missingSince > RETRY_MISSING_MS) {
      try {
        const { data, error } = await db.rpc('amc_rate_hit', { p_key: key, p_max: max, p_window_seconds: Math.ceil(windowMs / 1000) });
        if (!error && typeof data === 'boolean') return data;
        if (error && (error.code === 'PGRST202' || /amc_rate_hit/.test(error.message))) missingSince = Date.now();
        else if (error) log('Shared rate limit failed, counting here instead:', error.message);
      } catch (err) {
        log('Shared rate limit failed, counting here instead:', err.message);
      }
    }
    return memory(key, max, windowMs);
  }

  /** Express middleware: at most `max` requests per `windowMs` per address and path. */
  function rateLimit(max, windowMs) {
    return async (req, res, next) => {
      let ok = true;
      try {
        ok = await hit(`${req.ip}|${req.baseUrl || ''}${req.path}`, max, windowMs);
      } catch { /* never block a request because counting failed */ }
      if (!ok) return res.status(429).json({ success: false, message: MESSAGE });
      next();
    };
  }

  return { rateLimit, hit };
}

module.exports = { createRateLimiter, memoryCounter };
