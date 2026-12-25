import requests
import time
from requests.adapters import HTTPAdapter
from urllib.parse import parse_qs, urlparse
from .cache import cache


def _execute_with_circuit_breaker(provider_name, request_fn, *, raise_for_status=False):
    """Execute a single HTTP request behind the shared per-provider circuit breaker."""
    now = time.time()
    if cache.cooldown_until(provider_name) > now:
        raise ProviderCircuitOpenError(f"{provider_name} circuit is open")

    try:
        response = request_fn()
    except ProviderUnavailableError:
        raise
    except requests.RequestException as error:
        cache.set_cooldown(provider_name, now + 15, persist=True)
        raise ProviderUnavailableError(str(error)) from error

    if response.status_code in (402, 403, 429):
        cache.set_cooldown(provider_name, now + _retry_after_seconds(response), persist=True)
        raise ProviderRateLimitedError(f"{provider_name} returned HTTP {response.status_code}")
    if response.status_code >= 500:
        cache.set_cooldown(provider_name, now + 15, persist=True)
        raise ProviderUnavailableError(f"{provider_name} returned HTTP {response.status_code}")

    if raise_for_status:
        response.raise_for_status()
    cache.clear_cooldown(provider_name)
    return response


class FailFastSession(requests.Session):
    """Session used by ESPN adapters that still call ``session.get`` directly."""
    provider_name = "espn"

    @staticmethod
    def provider_key(url):
        """Scope cooldowns by external host, or by ESPN league and endpoint."""
        parsed = urlparse(url)
        hostname = (parsed.hostname or '').lower()
        if 'espn' not in hostname:
            return f"ext:{parsed.hostname or 'unknown'}"

        path_parts = [part for part in parsed.path.split('/') if part]
        league_index = next((index for index, part in enumerate(path_parts) if part == 'leagues'), None)
        sport_index = next((index for index, part in enumerate(path_parts) if part == 'sports'), None)
        if sport_index is not None and len(path_parts) > sport_index + 2:
            segment = path_parts[sport_index + 2]
            if segment == 'leagues' and league_index is not None and len(path_parts) > league_index + 1:
                league = path_parts[league_index + 1]
                endpoint = path_parts[-1] if path_parts[-1] != league else 'root'
                return f"{FailFastSession.provider_name}:{league}:{endpoint}"
            endpoint = path_parts[-1] if path_parts[-1] != segment else 'root'
            provider_key = f"{FailFastSession.provider_name}:{segment}:{endpoint}"
            dates = parse_qs(parsed.query).get('dates', [])
            if endpoint == 'scoreboard' and dates:
                provider_key = f"{provider_key}:{dates[0]}"
            return provider_key

        if league_index is not None and len(path_parts) > league_index + 1:
            league = path_parts[league_index + 1]
            endpoint = path_parts[-1] if path_parts[-1] != league else 'root'
            return f"{FailFastSession.provider_name}:{league}:{endpoint}"

        return FailFastSession.provider_name

    def raw_request(self, method, url, **kwargs):
        """Perform an underlying pooled HTTP request without circuit-breaker wrapping."""
        return super().request(method, url, **kwargs)

    def request(self, method, url, **kwargs):
        provider_key = self.provider_key(url)
        # Adapter call sites historically supplied timeout=10. Clamp every call here
        # so one overlooked call cannot consume a serverless request's whole budget.
        kwargs["timeout"] = (2.0, 3.0)
        return _execute_with_circuit_breaker(
            provider_key,
            lambda: self.raw_request(method, url, **kwargs),
            raise_for_status=False,
        )


# Persistent HTTP session with connection pooling. Retries are deliberately disabled:
# a serverless request must fall back quickly rather than sleeping through a quota error.
session = FailFastSession()
adapter = HTTPAdapter(
    pool_connections=20,
    pool_maxsize=40,
    max_retries=0,
)
session.mount('https://', adapter)
session.mount('http://', adapter)


ESPN_BASE = "https://site.api.espn.com/apis"
ESPN_WEB_BASE = "https://site.web.api.espn.com/apis"

# Sport path segments for ESPN API
SPORT_PATHS = {
    'nba': 'sports/basketball/nba',
    'nfl': 'sports/football/nfl',
    'ufc': 'sports/mma/ufc',
}


def espn_url(sport, endpoint, web=False):
    """Build an ESPN API URL for a given sport and endpoint."""
    base = ESPN_WEB_BASE if web else ESPN_BASE
    sport_path = SPORT_PATHS.get(sport, SPORT_PATHS['nba'])
    return f"{base}/{endpoint.lstrip('/')}" if '/' in endpoint and sport_path in endpoint else f"{base}/site/v2/{sport_path}/{endpoint}"


def espn_v2_url(sport, endpoint):
    """Build an ESPN v2 API URL (used for standings etc.)."""
    sport_path = SPORT_PATHS.get(sport, SPORT_PATHS['nba'])
    return f"{ESPN_BASE}/v2/{sport_path}/{endpoint}"


def espn_web_url(sport, endpoint):
    """Build an ESPN web API URL (used for statistics etc.)."""
    sport_path = SPORT_PATHS.get(sport, SPORT_PATHS['nba'])
    return f"{ESPN_WEB_BASE}/{endpoint.lstrip('/')}" if sport_path in endpoint else f"{ESPN_WEB_BASE}/common/v3/{sport_path}/{endpoint}"


class ProviderUnavailableError(requests.RequestException):
    """A provider is unavailable and callers should use stale or bundled data."""


class ProviderRateLimitedError(ProviderUnavailableError):
    """A provider explicitly rejected the request because of quota or access."""


class ProviderCircuitOpenError(ProviderUnavailableError):
    """The provider was recently unavailable; no network request was attempted."""


def _retry_after_seconds(response, default=60):
    try:
        return max(1, int(response.headers.get("Retry-After", default)))
    except (AttributeError, TypeError, ValueError):
        return default


def fetch_with_circuit_breaker(provider_name, url, *, request_session=None, headers=None,
                               params=None, timeout=(2.0, 3.0)):
    """Make one bounded request, with no retry sleeps and a persisted cooldown."""
    active_session = request_session or session
    if isinstance(active_session, FailFastSession):
        request_fn = lambda: active_session.raw_request(
            "GET", url, headers=headers, params=params, timeout=timeout
        )
    else:
        request_fn = lambda: active_session.get(
            url, headers=headers, params=params, timeout=timeout
        )

    return _execute_with_circuit_breaker(provider_name, request_fn, raise_for_status=True)


def fetch_json(url, timeout=(2.0, 3.0)):
    """Fetch ESPN JSON through the same bounded, fail-fast policy."""
    return fetch_with_circuit_breaker(FailFastSession.provider_key(url), url, timeout=timeout).json()
