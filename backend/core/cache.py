import json
import os
import tempfile
import threading
import time
from pathlib import Path


# Vercel runs Linux and retains /tmp across warm invocations. Windows local
# development has no writable POSIX /tmp, so use the platform temp directory.
_default_cache_path = "/tmp/airball_cache.json" if os.name != "nt" else str(Path(tempfile.gettempdir()) / "airball_cache.json")
TMP_CACHE_FILE = Path(os.getenv("AIRBALL_CACHE_FILE", _default_cache_path))


class Cache:
    """
    In-memory cache supporting Stale-While-Revalidate (SWR).
    Serves cached data instantly (<1ms). If stale, returns stale data immediately
    and triggers a non-blocking background thread to refresh from the data source.
    """
    def __init__(self, persist_path=None, inflight_wait_timeout=15.0, persist_debounce_s=2.0):
        self.store = {}
        self.lock = threading.Lock()
        self.refreshing = set()
        self.inflight = {}
        self.inflight_wait_timeout = inflight_wait_timeout
        self.provider_cooldowns = {}
        self.persist_path = Path(persist_path) if persist_path else None
        self._persist_debounce_s = persist_debounce_s
        self._persist_timer = None
        self._persist_lock = threading.Lock()
        if self.persist_path:
            self._load()

    def _load(self):
        """Restore warm-instance data. A corrupt or partial file is disposable."""
        try:
            payload = json.loads(self.persist_path.read_text(encoding="utf-8"))
            if isinstance(payload, dict):
                now = time.time()
                raw_entries = payload.get("entries", {})
                if isinstance(raw_entries, dict):
                    self.store = {
                        k: v for k, v in raw_entries.items()
                        if isinstance(v, dict) and v.get("hard_expiry", 0) > now
                    }
                raw_cooldowns = payload.get("provider_cooldowns", {})
                if isinstance(raw_cooldowns, dict):
                    self.provider_cooldowns = {
                        k: v for k, v in raw_cooldowns.items()
                        if isinstance(v, (int, float)) and v > now
                    }
        except (OSError, ValueError, TypeError):
            self.store = {}
            self.provider_cooldowns = {}

    def _write_snapshot_to_disk(self, persist_path):
        if not persist_path:
            return
        with self.lock:
            now = time.time()
            # Prune expired entries while taking a shallow snapshot so JSON dump runs lock-free.
            expired_keys = [k for k, v in self.store.items() if now >= v.get("hard_expiry", 0)]
            for k in expired_keys:
                del self.store[k]
            expired_cooldowns = [k for k, v in self.provider_cooldowns.items() if now >= float(v)]
            for k in expired_cooldowns:
                del self.provider_cooldowns[k]
            payload = {
                "entries": dict(self.store),
                "provider_cooldowns": dict(self.provider_cooldowns),
            }
        try:
            persist_path.parent.mkdir(parents=True, exist_ok=True)
            fd, temporary_path = tempfile.mkstemp(
                prefix="airball_cache_", suffix=".json", dir=str(persist_path.parent)
            )
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(payload, handle, separators=(",", ":"))
            os.replace(temporary_path, persist_path)
        except (OSError, TypeError, ValueError):
            # Caching must never make a request fail (for example, /tmp can fill up).
            try:
                if "temporary_path" in locals():
                    os.unlink(temporary_path)
            except OSError:
                pass

    def _schedule_persist(self):
        persist_path = self.persist_path
        if not persist_path:
            return
        with self._persist_lock:
            if self._persist_timer is not None and self._persist_timer.is_alive():
                return

            def _flush(path=persist_path):
                with self._persist_lock:
                    self._persist_timer = None
                # Re-read current persist_path so monkeypatched test paths are respected.
                if self.persist_path == path:
                    self._write_snapshot_to_disk(path)

            timer = threading.Timer(self._persist_debounce_s, _flush)
            timer.daemon = True
            self._persist_timer = timer
            timer.start()

    def _persist_locked(self):
        """Schedule asynchronous disk persistence (kept named for compatibility with test fixtures)."""
        self._schedule_persist()

    def cooldown_until(self, provider):
        with self.lock:
            return float(self.provider_cooldowns.get(provider, 0))

    def set_cooldown(self, provider, until, persist=False):
        """Record a provider cooldown without blocking the request path."""
        with self.lock:
            self.provider_cooldowns[provider] = float(until)
        if persist:
            self._persist_locked()

    def clear_cooldown(self, provider):
        removed = False
        with self.lock:
            if provider in self.provider_cooldowns:
                del self.provider_cooldowns[provider]
                removed = True
        if removed:
            self._persist_locked()

    def get(self, key):
        expired = False
        with self.lock:
            if key in self.store:
                entry = self.store[key]
                if time.time() < entry['hard_expiry']:
                    return entry['value']
                else:
                    del self.store[key]
                    expired = True
        if expired:
            self._persist_locked()
        return None

    def get_fresh(self, key):
        """Return the cached value only while it is within its soft TTL."""
        with self.lock:
            entry = self.store.get(key)
            if entry and time.time() < entry['soft_expiry']:
                return entry['value']
        return None

    def set(self, key, value, ttl=60, swr_ttl=3600):
        with self.lock:
            now = time.time()
            self.store[key] = {
                'value': value,
                'soft_expiry': now + ttl,
                'hard_expiry': now + max(ttl, swr_ttl)
            }
        self._persist_locked()

    def get_with_swr(self, key, compute_fn, ttl=60, swr_ttl=3600, ttl_resolver=None):
        with self.lock:
            entry = self.store.get(key)
            now = time.time()
            if entry:
                if now < entry['soft_expiry']:
                    return entry['value']
                elif now < entry['hard_expiry']:
                    # Data is past soft TTL but within hard TTL: return stale data
                    # immediately and kick off a background refresh.
                    if key not in self.refreshing:
                        self.refreshing.add(key)
                        stale_value = entry['value']

                        def _bg_refresh(k=key, fn=compute_fn, t=ttl, s=swr_ttl, resolver=ttl_resolver):
                            try:
                                val = fn()
                                if val is not None:
                                    resolved_t, resolved_s = resolver(val) if resolver else (t, s)
                                    self.set(k, val, ttl=resolved_t, swr_ttl=resolved_s)
                            finally:
                                with self.lock:
                                    self.refreshing.discard(k)

                        threading.Thread(target=_bg_refresh, daemon=True).start()
                        return stale_value
                    return entry['value']

            # Cache miss or hard expiry
            if key in self.inflight:
                wait_event = self.inflight[key]
                wait = True
            else:
                wait_event = threading.Event()
                self.inflight[key] = wait_event
                wait = False

        if wait:
            wait_event.wait(timeout=self.inflight_wait_timeout)
            with self.lock:
                entry = self.store.get(key)
                if entry and time.time() < entry['hard_expiry']:
                    return entry['value']
            # Fallthrough if the other thread failed or timed out

        # Compute synchronously
        try:
            val = compute_fn()
            if val is not None:
                resolved_t, resolved_s = ttl_resolver(val) if ttl_resolver else (ttl, swr_ttl)
                self.set(key, val, ttl=resolved_t, swr_ttl=resolved_s)
            return val
        finally:
            if not wait:
                with self.lock:
                    wait_event.set()
                    if self.inflight.get(key) is wait_event:
                        del self.inflight[key]


# Singleton cache instance shared across all adapters. Local Cache() instances remain
# ephemeral, which keeps tests and one-off scripts isolated from warm serverless state.
cache = Cache(persist_path=TMP_CACHE_FILE)
