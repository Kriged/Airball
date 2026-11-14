/**
 * Stream Sync & Anti-Spoiler Delay utility.
 * Persists the user's broadcast delay preference (in seconds) in localStorage
 * and synchronizes live state across Navbar, SettingsModal, NBAHome, and polling.
 */
import { useState, useEffect, useCallback } from 'react';

export const STREAM_DELAY_STORAGE_KEY = 'app_stream_delay_seconds';
const EVENT_NAME = 'app_stream_delay_changed';

/**
 * Retrieve current saved broadcast delay in seconds (0 = live real-time).
 */
export function getStreamDelay() {
  try {
    const raw = localStorage.getItem(STREAM_DELAY_STORAGE_KEY);
    if (raw !== null) {
      const parsed = parseInt(raw, 10);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    }
  } catch {
    // Non-fatal if localStorage is restricted
  }
  return 0;
}

/**
 * Save broadcast delay in seconds and broadcast update event.
 */
export function setStreamDelay(seconds) {
  const safeSec = Math.max(0, parseInt(seconds, 10) || 0);
  try {
    localStorage.setItem(STREAM_DELAY_STORAGE_KEY, String(safeSec));
  } catch {
    // Non-fatal if localStorage is restricted
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(EVENT_NAME, {
        detail: { delaySeconds: safeSec },
      })
    );
  }
  return safeSec;
}

/**
 * React hook to read and update stream delay buffer seamlessly.
 * Automatically synchronizes when another component or tab updates the setting.
 *
 * @returns {[number, (seconds: number) => void]}
 */
export function useStreamDelay() {
  const [delay, setDelay] = useState(getStreamDelay);

  useEffect(() => {
    const handleDelayChange = (e) => {
      const newDelay = e.detail?.delaySeconds ?? getStreamDelay();
      setDelay(newDelay);
    };

    window.addEventListener(EVENT_NAME, handleDelayChange);
    return () => window.removeEventListener(EVENT_NAME, handleDelayChange);
  }, []);

  const updateDelay = useCallback((val) => {
    const nextVal = setStreamDelay(val);
    setDelay(nextVal);
  }, []);

  return [delay, updateDelay];
}

export default useStreamDelay;
