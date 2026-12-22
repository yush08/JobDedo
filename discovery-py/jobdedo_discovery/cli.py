"""Command-line entry point for the discovery engine.

    python -m jobdedo_discovery [--dry-run] [--driver auto|supabase|dry-run]
                                [--sources greenhouse,lever,ashby] [--json]
                                [--log-level INFO] [--lock-file PATH]
                                [--rescore-semantic]

Safe by default: with no Supabase credentials (or ``--dry-run``) it runs the
full pipeline in memory and writes nothing. It persists to Supabase only when
``SUPABASE_URL`` + ``SUPABASE_SERVICE_ROLE_KEY`` are present and the driver
allows it. A best-effort lock file guards against concurrent local runs; the
GitHub Actions workflow additionally uses a ``concurrency`` group.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import time
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager

import httpx

from .config import SupabaseSettings, load_discovery_config
from .orchestrate import RunSummary, run_discovery
from .store import InMemoryJobStore, JobStore, SupabaseJobStore

logger = logging.getLogger("jobdedo_discovery")

_LOCK_TTL_SECONDS = 3600


class ConcurrentRunError(RuntimeError):
    """Raised when another discovery run appears to hold the lock."""


@contextmanager
def _lock(path: str | None) -> Iterator[None]:
    if not path:
        yield
        return
    # Stale locks (older than the TTL) are reclaimed so a crashed run cannot
    # wedge the schedule forever.
    if os.path.exists(path):
        age = time.time() - os.path.getmtime(path)
        if age < _LOCK_TTL_SECONDS:
            raise ConcurrentRunError(
                f"Another discovery run holds {path} (age {int(age)}s < {_LOCK_TTL_SECONDS}s TTL)"
            )
        logger.warning("Reclaiming stale lock %s (age %ds)", path, int(age))
        os.unlink(path)
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    try:
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
        yield
    finally:
        try:
            os.unlink(path)
        except OSError:  # pragma: no cover - best effort
            pass


def _configure_logging(level: str) -> None:
    logging.basicConfig(
        level=getattr(logging, level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
        stream=sys.stderr,
    )


def _select_store(
    driver: str,
    dry_run: bool,
    env: Mapping[str, str],
    *,
    supabase_client: httpx.Client | None = None,
) -> tuple[JobStore, bool]:
    """Return (store, dry_run_effective). Falls back to in-memory when unsafe."""
    settings = SupabaseSettings(
        supabase_url=env.get("SUPABASE_URL", ""),
        supabase_service_role_key=env.get("SUPABASE_SERVICE_ROLE_KEY", ""),
    )
    has_creds = bool(settings.supabase_url and settings.supabase_service_role_key)

    if driver == "dry-run" or dry_run:
        return InMemoryJobStore(), True
    if driver in ("auto", "supabase") and has_creds:
        store = SupabaseJobStore(
            settings.supabase_url, settings.supabase_service_role_key, client=supabase_client
        )
        return store, False
    if driver == "supabase" and not has_creds:
        raise SystemExit("driver=supabase requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY")
    logger.warning("No Supabase credentials found — running in-memory (nothing persisted).")
    return InMemoryJobStore(), True


def run_from_args(
    argv: Sequence[str],
    env: Mapping[str, str],
    *,
    client: httpx.Client | None = None,
    supabase_client: httpx.Client | None = None,
) -> tuple[int, RunSummary | None]:
    parser = argparse.ArgumentParser(
        prog="jobdedo_discovery", description="JobDedo discovery engine"
    )
    parser.add_argument("--dry-run", action="store_true", help="Run but persist nothing")
    parser.add_argument("--driver", choices=["auto", "supabase", "dry-run"], default="auto")
    parser.add_argument("--sources", default=None, help="Override DISCOVERY_SOURCES_ENABLED (CSV)")
    parser.add_argument("--json", action="store_true", help="Print run summary as JSON")
    parser.add_argument("--log-level", default="INFO")
    parser.add_argument("--lock-file", default=None, help="Concurrency lock path for local runs")
    parser.add_argument("--run-id", default=None)
    parser.add_argument(
        "--rescore-semantic",
        action="store_true",
        help="Skip discovery; recompute semantic_score for all open jobs (after a profile change)",
    )
    args = parser.parse_args(list(argv))

    _configure_logging(args.log_level)

    config = load_discovery_config(env)
    if args.sources:
        overridden = [s.strip().lower() for s in args.sources.split(",") if s.strip()]
        config = config.model_copy(update={"enabled_sources": overridden})

    store, dry_run = _select_store(args.driver, args.dry_run, env, supabase_client=supabase_client)

    try:
        with _lock(args.lock_file):
            summary = run_discovery(
                config,
                store,
                client=client,
                run_id=args.run_id,
                dry_run=dry_run,
                rescore_semantic=args.rescore_semantic,
            )
    except ConcurrentRunError as error:
        logger.error("%s", error)
        return 2, None

    if args.json:
        print(json.dumps(summary.to_dict(), indent=2))
    else:
        _print_human_summary(summary)
    return 0, summary


def _print_human_summary(summary: RunSummary) -> None:
    lines = [
        f"Discovery run {summary.run_id} ({'DRY-RUN' if summary.dry_run else 'persisted'})",
        f"  requests: {summary.requests_used}/{summary.request_budget}",
        f"  fetched: {summary.total_fetched}  created: {summary.created}  merged: {summary.merged}",
        f"  cross-source-dupes: {summary.cross_source_duplicates}"
        f"  rejected: {summary.total_rejected}",
        f"  verified: {summary.verified}  semantic-scored: {summary.semantic_scored}",
    ]
    for source in summary.sources:
        status = "enabled" if source.enabled else "disabled"
        lines.append(
            f"  [{source.source_key}] {status}: fetched={source.fetched} "
            f"normalised={source.normalised} rejected={source.rejected} "
            f"within-run-dupes={source.within_run_duplicates} failures={len(source.failures)}"
        )
        for failure in source.failures:
            lines.append(f"      ! {failure['target']}: {failure['error']}")
    print("\n".join(lines), file=sys.stderr)


def main(argv: Sequence[str] | None = None) -> int:
    code, _summary = run_from_args(sys.argv[1:] if argv is None else argv, os.environ)
    return code


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
