/**
 * In-memory client-side cache utility for instant page transitions and SWR (Stale-While-Revalidate).
 * Supports sport-namespaced keys for multi-sport isolation.
 */

const memoryCache = new Map();
const apiMemoryCache = new Map();
const inFlightRequests = new Map();
const API_CACHE_PREFIX = 'airball_cache:';
export const MEMORY_TTL_MS = 30_000;

function readPersistentCache(url) {
  if (apiMemoryCache.has(url)) {
    return apiMemoryCache.get(url);
  }
  try {
    const raw = localStorage.getItem(`${API_CACHE_PREFIX}${url}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      apiMemoryCache.set(url, parsed);
    }
    return parsed;
  } catch {
    return null;
  }
}

function writePersistentCache(url, data) {
  const entry = { timestamp: Date.now(), data };
  apiMemoryCache.set(url, entry);
  try {
    localStorage.setItem(`${API_CACHE_PREFIX}${url}`, JSON.stringify(entry));
  } catch {
    // Storage is an optional resilience layer; quota/privacy errors are harmless.
  }
}

/**
 * Synchronously peek at cached API data (memory first, then localStorage).
 */
export function peekCachedFetch(url, { validate } = {}) {
  const entry = readPersistentCache(url);
  if (!entry || entry.data === undefined) return null;
  if (validate && !validate(entry.data)) return null;
  return entry.data;
}

function isFallbackPayload(data) {
  return Boolean(data && typeof data === 'object' && (
    data.fallback || data.rate_limited || data.quota_exhausted || data.error || data.dataSource === 'mock'
  ));
}

function isRealNonMockPayload(data) {
  if (!data || typeof data !== 'object') return false;
  if (Array.isArray(data)) {
    return data.length > 0 && data.some((item) => item?.dataSource && item.dataSource !== 'mock');
  }
  return Boolean(data.dataSource && data.dataSource !== 'mock');
}

/**
 * Fetch an API response once per URL, even when StrictMode mounts more than one
 * consumer. Successful payloads are persisted so an offline/rate-limited tab can
 * render its last known response without waiting on the network.
 */
export async function cachedFetch(url, options = {}) {
  const { force = false, validate, ...fetchOptions } = options;
  const rawCached = readPersistentCache(url);
  const cached = rawCached && (!validate || validate(rawCached.data)) ? rawCached : null;

  if (!force && cached && !isFallbackPayload(cached.data) && Date.now() - cached.timestamp < MEMORY_TTL_MS) {
    return cached.data;
  }
  if (inFlightRequests.has(url)) {
    return inFlightRequests.get(url);
  }

  const request = fetch(url, fetchOptions)
    .then(async (response) => {
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status}`);
        error.status = response.status;
        try {
          error.data = await response.json();
        } catch {
          error.data = null;
        }
        throw error;
      }
      const data = await response.json();
      if (isFallbackPayload(data) && cached?.data && (!Array.isArray(data) || isRealNonMockPayload(cached.data))) {
        return isRealNonMockPayload(cached.data) || !isFallbackPayload(cached.data) ? cached.data : data;
      }
      if (Array.isArray(data) && data.length > 0 && data.every((item) => item?.dataSource === 'mock') && isRealNonMockPayload(cached?.data)) {
        return cached.data;
      }
      if (!validate || validate(data)) {
        writePersistentCache(url, data);
      }
      return data;
    })
    .catch((error) => {
      if (error?.status !== 404 && cached?.data !== undefined) return cached.data;
      throw error;
    })
    .finally(() => {
      inFlightRequests.delete(url);
    });

  inFlightRequests.set(url, request);
  return request;
}

/**
 * Compatibility wrapper for screens that still need a Fetch-like response.
 * It keeps those callers on the same deduplicated/local-storage request path
 * while propagating structured HTTP error statuses (such as 404).
 */
export async function cachedResponseFetch(url, options = {}) {
  try {
    const data = await cachedFetch(url, options);
    return { ok: true, status: 200, json: async () => data };
  } catch (error) {
    if (typeof error?.status === 'number') {
      return {
        ok: false,
        status: error.status,
        json: async () => error.data ?? { error: error.message },
      };
    }
    throw error;
  }
}

/**
 * Build a sport-namespaced cache key.
 * @param {string} sport - Sport slug (e.g., 'nba', 'nfl', 'ufc')
 * @param {string} key - Base cache key
 * @returns {string} Namespaced key like 'nfl:standings'
 */
export function getSportCacheKey(sport, key) {
  return `${sport}:${key}`;
}

/**
 * Retrieves cached data by key.
 * @param {string} key
 * @param {number} maxAgeMs - Maximum age in ms before data is considered stale (default 60s)
 * @returns {{ data: any, isStale: boolean } | null}
 */
export function getCached(key, maxAgeMs = 60000) {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  const isStale = (Date.now() - entry.timestamp) > maxAgeMs;
  return { data: entry.data, isStale };
}

/**
 * Stores data in the client-side cache.
 * @param {string} key
 * @param {any} data
 */
export function setCached(key, data) {
  memoryCache.set(key, {
    data,
    timestamp: Date.now(),
  });
}

/**
 * Clears the client-side cache.
 */
export function clearCache(key) {
  if (key) {
    memoryCache.delete(key);
    apiMemoryCache.delete(key);
  } else {
    memoryCache.clear();
    apiMemoryCache.clear();
  }
}
