/**
 * useFighterPhoto
 * Fetches a UFC fighter photo from /api/ufc/fighter/<name>/photo on demand.
 * Caches each result in sessionStorage keyed by fighter name.
 *
 * Usage:
 *   const photoUrl = useFighterPhoto('Islam Makhachev');
 *   <img src={photoUrl} alt="Islam Makhachev" />
 */

import { useState, useEffect } from 'react';
import { cachedFetch } from './cache';

const SESSION_PREFIX = 'ufc_photo_';
const MISS_SENTINEL = '__MISS__';
const MAX_CONCURRENT_LOOKUPS = 3;

const inFlightLookups = new Map();
const pendingQueue = [];
let activeLookups = 0;

function readStoredPhoto(sessionKey) {
  try {
    return sessionStorage.getItem(sessionKey);
  } catch {
    return null;
  }
}

function writeStoredPhoto(sessionKey, url) {
  const stored = url || MISS_SENTINEL;
  try {
    sessionStorage.setItem(sessionKey, stored);
  } catch {
    /* storage full */
  }
}

function pumpQueue() {
  while (activeLookups < MAX_CONCURRENT_LOOKUPS && pendingQueue.length > 0) {
    const next = pendingQueue.shift();
    if (!next) continue;
    activeLookups += 1;
    next()
      .finally(() => {
        activeLookups -= 1;
        pumpQueue();
      });
  }
}

function enqueuePhotoLookup(name, sessionKey) {
  if (inFlightLookups.has(sessionKey)) {
    return inFlightLookups.get(sessionKey);
  }
  const promise = new Promise((resolve) => {
    pendingQueue.push(async () => {
      try {
        const data = await cachedFetch(`/api/ufc/fighter/${encodeURIComponent(name)}/photo`);
        const url = data?.photoUrl || '';
        writeStoredPhoto(sessionKey, url);
        resolve(url);
      } catch {
        writeStoredPhoto(sessionKey, '');
        resolve('');
      } finally {
        inFlightLookups.delete(sessionKey);
      }
    });
    pumpQueue();
  });
  inFlightLookups.set(sessionKey, promise);
  return promise;
}

/**
 * @param {string} name - Fighter display name
 * @returns {string} Photo URL, empty string while loading or if not found
 */
export function useFighterPhoto(name) {
  const normalizedName = (name || '').trim();
  const sessionKey = `${SESSION_PREFIX}${normalizedName.toLowerCase()}`;

  const [photoState, setPhotoState] = useState(() => {
    if (!normalizedName) return { key: sessionKey, url: '' };
    const stored = readStoredPhoto(sessionKey);
    return { key: sessionKey, url: stored && stored !== MISS_SENTINEL ? stored : '' };
  });

  const cachedValue = normalizedName ? readStoredPhoto(sessionKey) : '';
  const currentUrl = !normalizedName
    ? ''
    : cachedValue === MISS_SENTINEL
      ? ''
      : cachedValue
        ? cachedValue
        : (photoState.key === sessionKey ? photoState.url : '');

  useEffect(() => {
    if (!normalizedName) return;
    const existing = readStoredPhoto(sessionKey);
    if (existing !== null) return;

    let cancelled = false;
    enqueuePhotoLookup(normalizedName, sessionKey).then((url) => {
      if (cancelled) return;
      setPhotoState({ key: sessionKey, url });
    });

    return () => {
      cancelled = true;
    };
  }, [normalizedName, sessionKey]);

  return currentUrl;
}

export default useFighterPhoto;
