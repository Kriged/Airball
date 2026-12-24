"""
Daily Rate Limiter
Token-bucket style limiter that resets every 24 hours.
Used to guard optional API-Sports calls (100 req/day free tier).
"""
import json
import os
import tempfile
import threading
import time
from pathlib import Path

_default_rate_limit_path = (
    "/tmp/airball_rate_limits.json"
    if os.name != "nt"
    else str(Path(tempfile.gettempdir()) / "airball_rate_limits.json")
)
TMP_RATE_LIMIT_FILE = Path(os.getenv("AIRBALL_RATE_LIMIT_FILE", _default_rate_limit_path))
_FILE_LOCK = threading.Lock()


class DailyRateLimiter:
    """
    Simple daily-reset counter.  Thread-safe.

    Usage:
        if api_sports_limiter.can_call():
            # make the request
        else:
            # fall back to ESPN / cached data
    """

    def __init__(self, max_per_day: int, persist_path=None, name: str = "default", persist_debounce_s: float = 0.5):
        self.max = max_per_day
        self.name = name
        self.count = 0
        self.reset_at = time.time() + 86400
        self._lock = threading.Lock()
        self._persist_lock = threading.Lock()
        self._persist_timer = None
        self._persist_debounce_s = persist_debounce_s
        if persist_path and "PYTEST_CURRENT_TEST" not in os.environ:
            self.persist_path = Path(persist_path)
            self._load()
        else:
            self.persist_path = None

    def _load(self):
        """Restore persisted quota state if present and still within its window."""
        if not self.persist_path:
            return
        try:
            payload = json.loads(self.persist_path.read_text(encoding="utf-8"))
            entry = payload.get(self.name) if isinstance(payload, dict) else None
            if isinstance(entry, dict):
                reset_at = float(entry.get("reset_at", 0))
                count = int(entry.get("count", 0))
                if reset_at > time.time() and count >= 0:
                    self.count = count
                    self.reset_at = reset_at
        except (OSError, ValueError, TypeError):
            pass

    def _write_to_disk(self, persist_path: Path):
        if not persist_path:
            return
        with self._lock:
            snapshot = {"count": self.count, "reset_at": self.reset_at}
        temporary_path = None
        with _FILE_LOCK:
            try:
                existing = {}
                if persist_path.exists():
                    loaded = json.loads(persist_path.read_text(encoding="utf-8"))
                    if isinstance(loaded, dict):
                        existing = loaded
            except (OSError, ValueError, TypeError):
                existing = {}
            existing[self.name] = snapshot
            try:
                persist_path.parent.mkdir(parents=True, exist_ok=True)
                fd, temporary_path = tempfile.mkstemp(
                    prefix="airball_rl_", suffix=".json", dir=str(persist_path.parent)
                )
                with os.fdopen(fd, "w", encoding="utf-8") as handle:
                    json.dump(existing, handle, separators=(",", ":"))
                os.replace(temporary_path, persist_path)
                temporary_path = None
            except (OSError, ValueError, TypeError):
                if temporary_path:
                    try:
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
                if self.persist_path == path:
                    self._write_to_disk(path)

            timer = threading.Timer(self._persist_debounce_s, _flush)
            timer.daemon = True
            self._persist_timer = timer
            timer.start()

    def can_call(self) -> bool:
        """Return True and consume one token if quota remains; False otherwise."""
        consumed = False
        with self._lock:
            now = time.time()
            if now > self.reset_at:
                self.count = 0
                self.reset_at = now + 86400
            if self.count < self.max:
                self.count += 1
                consumed = True
        if consumed:
            self._schedule_persist()
        return consumed

    @property
    def remaining(self) -> int:
        """How many calls are left today."""
        with self._lock:
            now = time.time()
            if now > self.reset_at:
                self.count = 0
                self.reset_at = now + 86400
            return max(0, self.max - self.count)

    @property
    def resets_in(self) -> float:
        """Seconds until the daily quota resets."""
        return max(0.0, self.reset_at - time.time())


# ---------------------------------------------------------------------------
# Singleton limiters for API-Sports (keep 10 in reserve out of 100/day each)
# API-Sports tracks football and american-football quotas independently.
# ---------------------------------------------------------------------------
api_sports_limiter = DailyRateLimiter(90, persist_path=TMP_RATE_LIMIT_FILE, name="api_sports_nfl")
football_api_limiter = DailyRateLimiter(90, persist_path=TMP_RATE_LIMIT_FILE, name="api_sports_football")
