/**
 * Hash routing: #/orders, #/orders/AMC-123456, #/customers?segment=vip.
 * Refresh and the back button work because the whole state is in the hash.
 */

/** Parse location.hash into { path, segments, query }. */
export function parseHash(hash = location.hash) {
  const raw = String(hash || '').replace(/^#/, '') || '/overview';
  const [pathPart, queryPart = ''] = raw.split('?');
  const path = `/${pathPart.replace(/^\/+|\/+$/g, '')}`;
  const segments = path.split('/').filter(Boolean).map((s) => {
    try { return decodeURIComponent(s); } catch { return s; }
  });
  return { path, segments, query: Object.fromEntries(new URLSearchParams(queryPart)) };
}

/** Build a hash from a path and a query object (empty values dropped). */
export function buildHash(path, query = {}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') q.set(k, v);
  const s = q.toString();
  return `#${path}${s ? `?${s}` : ''}`;
}

export function navigate(path, query) {
  const next = buildHash(path, query);
  if (location.hash !== next) location.hash = next;
}

/** Change the query of the current route, keeping the path. */
export function setQuery(patch, { replace = false } = {}) {
  const { path, query } = parseHash();
  const next = buildHash(path, { ...query, ...patch });
  if (next === location.hash) return;
  if (replace) {
    history.replaceState(null, '', next);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else location.hash = next;
}
