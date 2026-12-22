"""Discovery configuration — parity with ``src/features/discovery/config.ts``.

Every value comes from the environment with the same safe defaults the
TypeScript engine uses, so a fresh clone needs no setup. CSV parsing and
integer clamping mirror ``loadDiscoveryConfig`` exactly, including JavaScript
``parseInt`` semantics (leading integer, trailing garbage ignored, missing →
default) and ``Math.min(max, Math.max(min, parsed))`` clamping.

Environment variables (also documented in ``.env.example``):

- ``DISCOVERY_SOURCES_ENABLED``      default ``greenhouse,lever,ashby`` (lowercased)
- ``DISCOVERY_GREENHOUSE_BOARDS``    default ``dropbox,vercel``
- ``DISCOVERY_LEVER_POSTINGS``       default ``spotify=Spotify`` (``slug=Name``)
- ``DISCOVERY_ASHBY_BOARDS``         default ``Linear``
- ``JOBDEDO_DISCOVERY_MAX_REQUESTS_PER_RUN`` default 12, clamp 1..200
- ``JOBDEDO_DISCOVERY_CONCURRENCY``          default 2,   clamp 1..6
- ``JOBDEDO_DISCOVERY_TIMEOUT_MS``           default 15000, clamp 1000..60000
- ``JOBDEDO_DISCOVERY_MAX_JOBS_PER_SOURCE``  default 250, clamp 1..5000
- ``JOBDEDO_DISCOVERY_VERIFY_LIMIT``         default 8,   clamp 0..50
- ``JOBDEDO_DISCOVERY_MATCH_LIMIT``          default 50,  clamp 0..500
- ``JOBDEDO_DISCOVERY_SEMANTIC_LIMIT``       default 50,  clamp 0..500

Supabase credentials (``SUPABASE_URL``, ``SUPABASE_SERVICE_ROLE_KEY``) are
documented here and in ``.env.example`` for milestone M3. This module never
opens a database connection; milestone M1 performs no database access at all.
"""

from __future__ import annotations

import os
import re
from collections.abc import Mapping

from pydantic import BaseModel, ConfigDict
from pydantic_settings import BaseSettings, SettingsConfigDict

# Raw defaults copied from src/features/discovery/config.ts (lines 38-53).
DEFAULT_ENABLED_SOURCES = "greenhouse,lever,ashby"
DEFAULT_GREENHOUSE_BOARDS = "dropbox,vercel"
DEFAULT_LEVER_POSTINGS = "spotify=Spotify"
DEFAULT_ASHBY_BOARDS = "Linear"
DEFAULT_MAX_REQUESTS_PER_RUN = 12
DEFAULT_CONCURRENCY = 2
DEFAULT_TIMEOUT_MS = 15_000
DEFAULT_MAX_JOBS_PER_SOURCE = 250
DEFAULT_VERIFY_LIMIT = 8
DEFAULT_MATCH_LIMIT = 50
DEFAULT_SEMANTIC_LIMIT = 50

# Leading-integer matcher reproducing JavaScript Number.parseInt(value, 10)
# for realistic configuration values: optional whitespace, optional sign,
# digits, then stop (so "12abc" -> 12, "1e3" -> 1, "0x10" -> 0).
_LEADING_INT_RE = re.compile(r"^\s*([+-]?\d+)")


def csv_list(value: str | None, fallback: str) -> list[str]:
    """Split a comma list exactly like the TypeScript ``csv()`` helper.

    Parity note (config.ts:55-61): only ``null``/absent triggers the
    fallback — an explicitly empty string yields an empty list, and entries
    are trimmed with blanks dropped.
    """
    raw = fallback if value is None else value
    return [entry.strip() for entry in raw.split(",") if entry.strip()]


def parse_int_like_js(value: str | None) -> int | None:
    """``Number.parseInt(value ?? "", 10)`` semantics (config.ts:63-72).

    Returns ``None`` where JavaScript would produce ``NaN``.
    """
    if value is None:
        return None
    match = _LEADING_INT_RE.match(value)
    if match is None:
        return None
    return int(match.group(1))


def int_in_range(value: str | None, fallback: int, low: int, high: int) -> int:
    """Parse, fall back, then clamp — mirror of ``intInRange`` (config.ts:63-72)."""
    parsed = parse_int_like_js(value)
    if parsed is None:
        return fallback
    return min(high, max(low, parsed))


class DiscoveryConfig(BaseModel):
    """Validated discovery settings — mirrors the TS ``DiscoveryConfig`` interface.

    Like the TypeScript interface, every field is required; the defaults live
    in this module's ``DEFAULT_*`` constants and are applied by
    :func:`load_discovery_config`.
    """

    model_config = ConfigDict(frozen=True, extra="forbid")

    enabled_sources: list[str]
    greenhouse_boards: list[str]
    lever_postings: list[str]
    ashby_boards: list[str]
    max_requests_per_run: int
    concurrency: int
    timeout_ms: int
    max_jobs_per_source: int
    verify_limit: int
    match_limit: int
    semantic_limit: int


def load_discovery_config(env: Mapping[str, str] | None = None) -> DiscoveryConfig:
    """Load configuration from ``env`` (defaults to ``os.environ``).

    Direct mirror of ``loadDiscoveryConfig`` (config.ts:74-101).
    """
    source: Mapping[str, str] = os.environ if env is None else env
    return DiscoveryConfig(
        enabled_sources=[
            entry.lower()
            for entry in csv_list(source.get("DISCOVERY_SOURCES_ENABLED"), DEFAULT_ENABLED_SOURCES)
        ],
        greenhouse_boards=csv_list(
            source.get("DISCOVERY_GREENHOUSE_BOARDS"), DEFAULT_GREENHOUSE_BOARDS
        ),
        lever_postings=csv_list(source.get("DISCOVERY_LEVER_POSTINGS"), DEFAULT_LEVER_POSTINGS),
        ashby_boards=csv_list(source.get("DISCOVERY_ASHBY_BOARDS"), DEFAULT_ASHBY_BOARDS),
        max_requests_per_run=int_in_range(
            source.get("JOBDEDO_DISCOVERY_MAX_REQUESTS_PER_RUN"),
            DEFAULT_MAX_REQUESTS_PER_RUN,
            1,
            200,
        ),
        concurrency=int_in_range(
            source.get("JOBDEDO_DISCOVERY_CONCURRENCY"), DEFAULT_CONCURRENCY, 1, 6
        ),
        timeout_ms=int_in_range(
            source.get("JOBDEDO_DISCOVERY_TIMEOUT_MS"), DEFAULT_TIMEOUT_MS, 1_000, 60_000
        ),
        max_jobs_per_source=int_in_range(
            source.get("JOBDEDO_DISCOVERY_MAX_JOBS_PER_SOURCE"),
            DEFAULT_MAX_JOBS_PER_SOURCE,
            1,
            5_000,
        ),
        verify_limit=int_in_range(
            source.get("JOBDEDO_DISCOVERY_VERIFY_LIMIT"), DEFAULT_VERIFY_LIMIT, 0, 50
        ),
        match_limit=int_in_range(
            source.get("JOBDEDO_DISCOVERY_MATCH_LIMIT"), DEFAULT_MATCH_LIMIT, 0, 500
        ),
        semantic_limit=int_in_range(
            source.get("JOBDEDO_DISCOVERY_SEMANTIC_LIMIT"), DEFAULT_SEMANTIC_LIMIT, 0, 500
        ),
    )


class SupabaseSettings(BaseSettings):
    """Environment holder for the existing Supabase credentials (milestone M3).

    Documented for M3, which connects to the *existing* Supabase project with
    the same credential names the TypeScript app uses. Constructing this
    object reads the environment only — no connection, no client, no network.
    """

    model_config = SettingsConfigDict(env_file=None, extra="ignore", case_sensitive=False)

    supabase_url: str = ""
    supabase_service_role_key: str = ""

    @property
    def configured(self) -> bool:
        """True when both credentials are present (still no connection is made)."""
        return bool(self.supabase_url and self.supabase_service_role_key)


__all__ = [
    "DEFAULT_ASHBY_BOARDS",
    "DEFAULT_CONCURRENCY",
    "DEFAULT_ENABLED_SOURCES",
    "DEFAULT_GREENHOUSE_BOARDS",
    "DEFAULT_LEVER_POSTINGS",
    "DEFAULT_MAX_JOBS_PER_SOURCE",
    "DEFAULT_MAX_REQUESTS_PER_RUN",
    "DEFAULT_MATCH_LIMIT",
    "DEFAULT_SEMANTIC_LIMIT",
    "DEFAULT_TIMEOUT_MS",
    "DEFAULT_VERIFY_LIMIT",
    "DiscoveryConfig",
    "SupabaseSettings",
    "csv_list",
    "int_in_range",
    "load_discovery_config",
    "parse_int_like_js",
]
