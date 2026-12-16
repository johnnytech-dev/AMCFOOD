/**
 * Admin API client. The ADMIN_TOKEN lives in sessionStorage (this tab only)
 * and goes out as a Bearer token. The service role key never reaches the browser.
 */
const TOKEN_KEY = 'amc.admin.token';

export const getToken = () => sessionStorage.getItem(TOKEN_KEY) || '';
export const setToken = (t) => sessionStorage.setItem(TOKEN_KEY, t);
export const clearToken = () => sessionStorage.removeItem(TOKEN_KEY);

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

/**
 * Call /api/admin<path>. Resolves to the whole JSON body ({ success, data, meta }).
 * Throws ApiError with a readable message; status 0 means the server could not be reached.
 */
export async function api(path, { method = 'GET', body, signal } = {}) {
  let res;
  try {
    res = await fetch(`api/admin${path}`, {
      method,
      signal,
      headers: {
        Authorization: `Bearer ${getToken()}`,
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError('Could not reach the server. Check your connection, or that the API is running.', 0);
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401) {
    onUnauthorized();
    throw new ApiError('Your session has ended. Please sign in again.', 401);
  }
  if (!data) throw new ApiError(`The server did not answer with data (HTTP ${res.status}). Is the API running here?`, res.status);
  if (!res.ok || !data.success) throw new ApiError(data.message || `Request failed (HTTP ${res.status}).`, res.status);
  return data;
}

/** Email + password → { token, expiresAt, user }. Throws ApiError with a readable message. */
export async function login(email, password) {
  let res;
  try {
    res = await fetch('api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection, or that the API is running.', 0);
  }
  const data = await res.json().catch(() => null);
  if (!data) throw new ApiError(`The server did not answer with data (HTTP ${res.status}). Is the API running here?`, res.status);
  if (!res.ok || !data.success) throw new ApiError(data.message || `Sign in failed (HTTP ${res.status}).`, res.status);
  return data.data;
}
