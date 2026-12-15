import pytest

from backend.core.cache import cache


@pytest.fixture(autouse=True)
def isolate_shared_cache(monkeypatch, tmp_path):
    """Isolate the shared cache singleton so tests never overwrite airball_cache.json or leak state."""
    monkeypatch.setattr(cache, "persist_path", tmp_path / "test_airball_cache.json")
    monkeypatch.setattr(cache, "_persist_locked", lambda: None)
    with cache.lock:
        store_snapshot = dict(cache.store)
        cooldowns_snapshot = dict(cache.provider_cooldowns)
    yield
    with cache.lock:
        cache.store.clear()
        cache.store.update(store_snapshot)
        cache.provider_cooldowns.clear()
        cache.provider_cooldowns.update(cooldowns_snapshot)
