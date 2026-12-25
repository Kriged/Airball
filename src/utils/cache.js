/**
 * In-memory client-side cache utility for instant page transitions and SWR (Stale-While-Revalidate).
 * Supports sport-namespaced keys for multi-sport isolation.
 */

const memoryCache = new Map();
const apiMemoryCache = new Map();
const inFlightRequests = new Map();
const API_CACHE_PREFIX = 'airball_cache:';
const MAX_PERSISTED_ENTRIES = 80;

export const MEMORY_TTL_MS = 30_000;
export const LIVE_TTL_MS = 12_000;
export const UPCOMING_TTL_MS = 5 * 60_000;
export const STANDINGS_TTL_MS = 30 * 60_000;
export const FINAL_TTL_MS = 24 * 60 * 60_000;

const FINAL_STATUSES = new Set([
  'FINAL',
  'COMPLETED',
  'FT',
  'AET',
  'PEN',
  'POSTPONED',
  'CANCELED',
  'CANCELLED',
  'FINISHED',
]);

export function isFinalStatus(status) {
  return FINAL_STATUSES.has(String(status || '').trim().toUpperCase());
}

function getPersistedEntries() {
  const entries = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const storageKey = localStorage.key(i);
      if (!storageKey || !storageKey.startsWith(API_CACHE_PREFIX)) continue;
      let timestamp = 0;
      try {
        const parsed = JSON.parse(localStorage.getItem(storageKey) || 'null');
        if (parsed && typeof parsed.timestamp === 'number') {
          timestamp = parsed.timestamp;
        }
      } catch {
        timestamp = 0;
      }
      entries.push({ storageKey, timestamp });
    }
  } catch {
    return [];
  }
  return entries;
}

function prunePersistentCache(maxEntries = MAX_PERSISTED_ENTRIES, minEvict = 0) {
  try {
    const entries = getPersistedEntries();
    const excess = entries.length - maxEntries;
    const removeCount = Math.max(excess, minEvict);
    if (removeCount <= 0) return;

    entries.sort((a, b) => a.timestamp - b.timestamp);
    for (let i = 0; i < Math.min(removeCount, entries.length); i += 1) {
      const { storageKey } = entries[i];
      localStorage.removeItem(storageKey);
      apiMemoryCache.delete(storageKey.slice(API_CACHE_PREFIX.length));
    }
  } catch {
    // Storage cleanup failures are non-fatal.
  }
}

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
  const isNewKey = !apiMemoryCache.has(url);
  apiMemoryCache.set(url, entry);
  try {
    const storageKey = `${API_CACHE_PREFIX}${url}`;
    const serialized = JSON.stringify(entry);
    if (isNewKey && localStorage.length >= MAX_PERSISTED_ENTRIES) {
      prunePersistentCache(MAX_PERSISTED_ENTRIES - 1);
    }
    localStorage.setItem(storageKey, serialized);
  } catch {
    // Likely QuotaExceededError: evict oldest persisted entries and retry once.
    try {
      const entries = getPersistedEntries();
      const evictCount = Math.max(10, Math.ceil(entries.length * 0.25));
      prunePersistentCache(MAX_PERSISTED_ENTRIES - evictCount, evictCount);
      localStorage.setItem(`${API_CACHE_PREFIX}${url}`, JSON.stringify(entry));
    } catch {
      // Storage is an optional resilience layer; quota/privacy errors are harmless.
    }
  }
}

/**
 * Seed the memory (and optionally localStorage) API cache directly (e.g., from a parent list or batch payload).
 */
export function seedCachedFetch(url, data, { persist = true } = {}) {
  if (!url || data === undefined) return;
  if (!persist) {
    apiMemoryCache.set(url, { timestamp: Date.now(), data });
    return;
  }
  writePersistentCache(url, data);
}

/**
 * Return age in milliseconds for a cached URL entry, or Infinity if missing.
 */
export function getCachedEntryAgeMs(url) {
  const entry = readPersistentCache(url);
  if (!entry || typeof entry.timestamp !== 'number') return Infinity;
  return Math.max(0, Date.now() - entry.timestamp);
}

/**
 * Synchronously check whether a cached URL entry exists, passes validation, is not a fallback,
 * and is younger than ttlMs.
 */
export function isCachedFresh(url, ttlMs = MEMORY_TTL_MS, { validate } = {}) {
  const entry = readPersistentCache(url);
  if (!entry || entry.data === undefined || typeof entry.timestamp !== 'number') return false;
  if (validate && !validate(entry.data)) return false;
  if (isFallbackPayload(entry.data)) return false;
  return Date.now() - entry.timestamp < ttlMs;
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

function hasPayloadChanged(prevData, nextData) {
  if (prevData === nextData) return false;
  try {
    return JSON.stringify(prevData) !== JSON.stringify(nextData);
  } catch {
    return true;
  }
}

/**
 * Fetch an API response once per URL, even when StrictMode mounts more than one
 * consumer. Successful payloads are persisted so an offline/rate-limited tab can
 * render its last known response without waiting on the network.
 */
export async function cachedFetch(url, options = {}) {
  const {
    force = false,
    validate,
    ttlMs = MEMORY_TTL_MS,
    swr = false,
    persist = true,
    onRevalidate,
    ...fetchOptions
  } = options;
  const rawCached = readPersistentCache(url);
  const cached = rawCached && (!validate || validate(rawCached.data)) ? rawCached : null;
  const hasUsableCache = Boolean(cached && !isFallbackPayload(cached.data));
  const isFresh = Boolean(hasUsableCache && (Date.now() - cached.timestamp < ttlMs));

  if (!force && isFresh) {
    return cached.data;
  }

  const startRequest = () => {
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
        if (fetchOptions.signal?.aborted) {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        if (isFallbackPayload(data) && cached?.data && (!Array.isArray(data) || isRealNonMockPayload(cached.data))) {
          return isRealNonMockPayload(cached.data) || !isFallbackPayload(cached.data) ? cached.data : data;
        }
        if (Array.isArray(data) && data.length > 0 && data.every((item) => item?.dataSource === 'mock') && isRealNonMockPayload(cached?.data)) {
          return cached.data;
        }
        if (!validate || validate(data)) {
          if (persist) {
            writePersistentCache(url, data);
          } else {
            apiMemoryCache.set(url, { timestamp: Date.now(), data });
          }
        }
        return data;
      })
      .catch((error) => {
        if (error?.name === 'AbortError') throw error;
        if (error?.status !== 404 && cached?.data !== undefined) return cached.data;
        throw error;
      })
      .finally(() => {
        inFlightRequests.delete(url);
      });

    inFlightRequests.set(url, request);
    return request;
  };

  if (!force && hasUsableCache && swr) {
    const staleData = cached.data;
    startRequest()
      .then((freshData) => {
        if (typeof onRevalidate === 'function' && freshData !== undefined && hasPayloadChanged(staleData, freshData)) {
          onRevalidate(freshData);
        }
      })
      .catch(() => {});
    return staleData;
  }

  return startRequest();
}

/**
 * Prefetch an API URL if it is not already fresh in cache or currently in-flight.
 */
export function prefetchCachedFetch(url, options = {}) {
  const { ttlMs = UPCOMING_TTL_MS, validate, ...rest } = options;
  if (!url) return Promise.resolve(null);
  if (isCachedFresh(url, ttlMs, { validate }) || inFlightRequests.has(url)) {
    return Promise.resolve(peekCachedFetch(url, { validate }));
  }
  return cachedFetch(url, { ...rest, ttlMs, validate, force: false }).catch(() => null);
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
    try {
      localStorage.removeItem(`${API_CACHE_PREFIX}${key}`);
      if (key.startsWith(API_CACHE_PREFIX)) {
        localStorage.removeItem(key);
      }
    } catch {
      // Storage removal errors are harmless.
    }
  } else {
    memoryCache.clear();
    apiMemoryCache.clear();
    try {
      const toRemove = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const storageKey = localStorage.key(i);
        if (storageKey && storageKey.startsWith(API_CACHE_PREFIX)) {
          toRemove.push(storageKey);
        }
      }
      toRemove.forEach((storageKey) => localStorage.removeItem(storageKey));
    } catch {
      // Storage removal errors are harmless.
    }
  }
}
