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

function readStoredPhoto(sessionKey) {
  try {
    return sessionStorage.getItem(sessionKey) || '';
  } catch {
    return '';
  }
}

/**
 * @param {string} name - Fighter display name
 * @returns {string} Photo URL, empty string while loading or if not found
 */
export function useFighterPhoto(name) {
  const sessionKey = `${SESSION_PREFIX}${(name || '').toLowerCase()}`;

  const [photoState, setPhotoState] = useState(() => ({
    key: sessionKey,
    url: name ? readStoredPhoto(sessionKey) : '',
  }));

  const currentUrl = !name
    ? ''
    : (photoState.key === sessionKey ? photoState.url : readStoredPhoto(sessionKey));

  useEffect(() => {
    if (!name) return;
    if (readStoredPhoto(sessionKey)) return;

    let cancelled = false;
    cachedFetch(`/api/ufc/fighter/${encodeURIComponent(name)}/photo`)
      .then((data) => {
        if (cancelled) return;
        const url = data?.photoUrl || '';
        setPhotoState({ key: sessionKey, url });
        if (url) {
          try { sessionStorage.setItem(sessionKey, url); } catch { /* storage full */ }
        }
      })
      .catch(() => {});

    return () => { cancelled = true; };
  }, [name, sessionKey]);

  return currentUrl;
}

export default useFighterPhoto;
