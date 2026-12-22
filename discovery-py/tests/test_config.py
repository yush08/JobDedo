"""Configuration tests — parity pinned against src/features/discovery/config.ts.

The tables below are copied from the TypeScript source; if config.ts changes,
these tests must fail until the Python side is deliberately updated.
"""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from jobdedo_discovery.config import (
    DiscoveryConfig,
    SupabaseSettings,
    csv_list,
    int_in_range,
    load_discovery_config,
    parse_int_like_js,
)

# Defaults copied from src/features/discovery/config.ts lines 38-53
# (`enabledSources` is lowercased by loadDiscoveryConfig, config.ts:78-80).
TS_DEFAULTS: dict[str, object] = {
    "enabled_sources": ["greenhouse", "lever", "ashby"],
    "greenhouse_boards": ["dropbox", "vercel"],
    "lever_postings": ["spotify=Spotify"],
    "ashby_boards": ["Linear"],
    "max_requests_per_run": 12,
    "concurrency": 2,
    "timeout_ms": 15_000,
    "max_jobs_per_source": 250,
    "verify_limit": 8,
    "match_limit": 50,
    "semantic_limit": 50,
}

# Clamp ranges from src/features/discovery/config.ts lines 84-99:
# env var -> (config field, min, max).
TS_RANGES: dict[str, tuple[str, int, int]] = {
    "JOBDEDO_DISCOVERY_MAX_REQUESTS_PER_RUN": ("max_requests_per_run", 1, 200),
    "JOBDEDO_DISCOVERY_CONCURRENCY": ("concurrency", 1, 6),
    "JOBDEDO_DISCOVERY_TIMEOUT_MS": ("timeout_ms", 1_000, 60_000),
    "JOBDEDO_DISCOVERY_MAX_JOBS_PER_SOURCE": ("max_jobs_per_source", 1, 5_000),
    "JOBDEDO_DISCOVERY_VERIFY_LIMIT": ("verify_limit", 0, 50),
    "JOBDEDO_DISCOVERY_MATCH_LIMIT": ("match_limit", 0, 500),
    "JOBDEDO_DISCOVERY_SEMANTIC_LIMIT": ("semantic_limit", 0, 500),
}

TS_DEFAULT_BY_FIELD = {
    field: TS_DEFAULTS[field] for field, _min, _max in TS_RANGES.values()
}


def test_defaults_match_typescript() -> None:
    """An empty environment must reproduce config.ts DEFAULTS exactly."""
    config = load_discovery_config(env={})
    assert config.model_dump() == TS_DEFAULTS


def test_environment_list_parsing_and_lowercasing() -> None:
    """csv() trims entries, drops blanks, and sources are lowercased (config.ts:78-80)."""
    config = load_discovery_config(
        env={
            "DISCOVERY_SOURCES_ENABLED": " Greenhouse , , LEVER ",
            "DISCOVERY_GREENHOUSE_BOARDS": "acme,,globex",
            "DISCOVERY_LEVER_POSTINGS": "initech=Initech",
            "DISCOVERY_ASHBY_BOARDS": "Umbrella",
        }
    )
    assert config.enabled_sources == ["greenhouse", "lever"]
    assert config.greenhouse_boards == ["acme", "globex"]
    assert config.lever_postings == ["initech=Initech"]
    assert config.ashby_boards == ["Umbrella"]


def test_explicit_empty_string_yields_empty_list_not_fallback() -> None:
    """Parity: only null/absent triggers the fallback; "" is an empty list (config.ts:56)."""
    assert csv_list("", "fallback") == []
    assert csv_list(None, "fallback") == ["fallback"]
    assert load_discovery_config(env={"DISCOVERY_SOURCES_ENABLED": ""}).enabled_sources == []


def test_clamp_boundaries() -> None:
    """Out-of-range values clamp to the exact config.ts ranges."""
    for env_var, (field, low, high) in TS_RANGES.items():
        default = TS_DEFAULT_BY_FIELD[field]
        assert isinstance(default, int)

        too_low = load_discovery_config(env={env_var: str(low - 5)})
        assert getattr(too_low, field) == low, f"{env_var} below {low}"

        too_high = load_discovery_config(env={env_var: str(high + 5)})
        assert getattr(too_high, field) == high, f"{env_var} above {high}"

        in_range = load_discovery_config(env={env_var: str(low)})
        assert getattr(in_range, field) == low, f"{env_var} at {low}"


def test_invalid_configuration_falls_back_to_default() -> None:
    """parseInt failure (NaN) falls back to the default (config.ts:70)."""
    for env_var, (field, _low, _high) in TS_RANGES.items():
        default = TS_DEFAULT_BY_FIELD[field]
        for bad in ("abc", "", "   ", "--7"):
            config = load_discovery_config(env={env_var: bad})
            assert getattr(config, field) == default, f"{env_var}={bad!r}"


def test_javascript_parse_int_parity() -> None:
    """Leading-integer parsing matches Number.parseInt(value, 10) for config inputs."""
    assert parse_int_like_js("12abc") == 12
    assert parse_int_like_js("  42  ") == 42
    assert parse_int_like_js("1e3") == 1
    assert parse_int_like_js("+7") == 7
    assert parse_int_like_js("-9") == -9
    assert parse_int_like_js("12.9") == 12
    assert parse_int_like_js("0x10") == 0
    assert parse_int_like_js("abc") is None
    assert parse_int_like_js("") is None
    assert parse_int_like_js(None) is None


def test_int_in_range_helper() -> None:
    """Parse -> fallback -> clamp order matches intInRange (config.ts:63-72)."""
    assert int_in_range("7", 5, 1, 6) == 6
    assert int_in_range("0", 5, 1, 6) == 1
    assert int_in_range("xyz", 5, 1, 6) == 5
    assert int_in_range("3", 5, 1, 6) == 3


def test_config_is_frozen_and_rejects_extra_fields() -> None:
    """DiscoveryConfig behaves like the closed TypeScript interface."""
    config = load_discovery_config(env={})
    with pytest.raises(ValidationError):
        config.max_requests_per_run = 99  # type: ignore[misc]
    with pytest.raises(ValidationError):
        DiscoveryConfig(**{**config.model_dump(), "unknown_field": 1})  # type: ignore[arg-type]


def test_load_without_env_argument_reads_process_environment(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """env=None mirrors loadDiscoveryConfig's default of process.env (config.ts:74-75)."""
    monkeypatch.setenv("DISCOVERY_SOURCES_ENABLED", "Ashby")
    try:
        config = load_discovery_config()
    finally:
        monkeypatch.delenv("DISCOVERY_SOURCES_ENABLED", raising=False)
    assert config.enabled_sources == ["ashby"]


def test_supabase_settings_are_inert_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    """SUPABASE_* are documented for M3; constructing settings makes no connection."""
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    settings = SupabaseSettings()
    assert settings.supabase_url == ""
    assert settings.supabase_service_role_key == ""
    assert settings.configured is False

    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "test-key")
    configured = SupabaseSettings()
    assert configured.configured is True
    # Still just environment values — no client, no network.
    assert "supabase" not in dir(configured)
