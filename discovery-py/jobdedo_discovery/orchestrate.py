"""Bounded multi-source discovery orchestration.

Mirrors the TypeScript pipeline's guarantees:
  * a shared request budget caps total HTTP calls for the whole run;
  * one broken board/slug never fails the run (partial-failure handling);
  * within-run duplicates collapse before anything is persisted;
  * persistence is non-destructive (``ingest.merge_discovered_job``);
  * an honest execution summary is returned and logged.

These ATS feeds (Greenhouse/Lever/Ashby) return a full board snapshot on every
request — they expose NO incremental cursor — so this engine does not claim
incremental fetching. Per-source checkpoints record the last successful run for
recovery/reporting only, not as an incremental watermark.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from typing import Any, Protocol

import httpx

from .adapters import (
    AdapterContext,
    SourceAdapter,
    create_ashby_adapter,
    create_greenhouse_adapter,
    create_lever_adapter,
)
from .adapters.base import AdapterFailure
from .config import DiscoveryConfig
from .dedupe import find_existing_job, is_same_vacancy
from .http import USER_AGENT, RequestBudget
from .ingest import IngestContext, create_job_from_draft, merge_discovered_job
from .models import JobDraft
from .store import JobStore
from .verification import verify_new_jobs

__all__ = [
    "RunSummary",
    "SemanticScorer",
    "SourceSummary",
    "build_adapters",
    "run_discovery",
]

logger = logging.getLogger("jobdedo_discovery")

# The single-user profile default (job_matches.profile_id default in the schema).
DEFAULT_PROFILE_ID = "00000000-0000-4000-8000-000000000001"


class SemanticScorer(Protocol):
    """Pluggable semantic scorer so tests can avoid downloading the ML model."""

    def available(self) -> bool: ...
    def score(self, job: dict[str, Any], profile: Mapping[str, Any]) -> float | None: ...


class _EmbedSemanticScorer:
    """Default scorer backed by ``jobdedo_discovery.ml.embed`` (optional extra)."""

    def available(self) -> bool:
        from .ml import embed

        return embed.available()

    def score(self, job: dict[str, Any], profile: Mapping[str, Any]) -> float | None:
        from .ml import embed

        return embed.semantic_score_for(job, dict(profile))


@dataclass
class SourceSummary:
    source_key: str
    enabled: bool
    status: str
    requests: int = 0
    fetched: int = 0
    normalised: int = 0
    rejected: int = 0
    within_run_duplicates: int = 0
    failures: list[dict[str, str]] = field(default_factory=list)


@dataclass
class RunSummary:
    run_id: str
    started_at: str
    finished_at: str
    dry_run: bool
    requests_used: int
    request_budget: int
    total_fetched: int = 0
    total_normalised: int = 0
    total_rejected: int = 0
    cross_source_duplicates: int = 0
    created: int = 0
    merged: int = 0
    verified: int = 0
    semantic_scored: int = 0
    sources: list[SourceSummary] = field(default_factory=list)

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


def build_adapters(config: DiscoveryConfig) -> list[SourceAdapter]:
    """Construct the enabled adapters, in ``DISCOVERY_SOURCES_ENABLED`` order.

    Only Greenhouse/Lever/Ashby have authorized public APIs. Any other source
    name (linkedin/indeed/naukri/internshala/unstop) is intentionally NOT built
    here — those remain manual-import only (see docs/discovery-sources.md).
    """
    factories: dict[str, Callable[[], SourceAdapter]] = {
        "greenhouse": lambda: create_greenhouse_adapter(config.greenhouse_boards),
        "lever": lambda: create_lever_adapter(config.lever_postings),
        "ashby": lambda: create_ashby_adapter(config.ashby_boards),
    }
    adapters: list[SourceAdapter] = []
    for key in config.enabled_sources:
        factory = factories.get(key)
        if factory is None:
            logger.warning("Ignoring unknown/unsupported discovery source %r", key)
            continue
        adapters.append(factory())
    return adapters


def _now_iso(now_fn: Callable[[], datetime]) -> str:
    return now_fn().astimezone(UTC).isoformat().replace("+00:00", "Z")


def _dedupe_within_run(drafts: Sequence[JobDraft]) -> tuple[list[JobDraft], int]:
    """Collapse drafts that are the same vacancy; returns (kept, duplicates)."""
    kept: list[JobDraft] = []
    duplicates = 0
    for draft in drafts:
        if any(is_same_vacancy(draft, existing) for existing in kept):
            duplicates += 1
            continue
        kept.append(draft)
    return kept, duplicates


def run_discovery(
    config: DiscoveryConfig,
    store: JobStore,
    *,
    client: httpx.Client | None = None,
    now_fn: Callable[[], datetime] = lambda: datetime.now(UTC),
    run_id: str | None = None,
    dry_run: bool = False,
    semantic_scorer: SemanticScorer | None = None,
    rescore_semantic: bool = False,
) -> RunSummary:
    """Execute one bounded discovery run and return an honest summary.

    When ``rescore_semantic`` is true, discovery is skipped and every open job is
    re-scored for semantic fit (used after the profile changes).
    """
    run_id = run_id or str(uuid.uuid4())
    started_at = _now_iso(now_fn)
    scorer = semantic_scorer if semantic_scorer is not None else _EmbedSemanticScorer()

    if rescore_semantic:
        summary = RunSummary(
            run_id=run_id,
            started_at=started_at,
            finished_at=started_at,
            dry_run=dry_run,
            requests_used=0,
            request_budget=config.max_requests_per_run,
        )
        if not dry_run:
            summary.semantic_scored = _score_semantic(store, scorer, store.open_jobs(), limit=None)
        summary.finished_at = _now_iso(now_fn)
        logger.info("semantic rescore complete: %s", summary.to_dict())
        return summary

    budget = RequestBudget(remaining=config.max_requests_per_run)
    adapters = build_adapters(config)

    owns_client = client is None
    client = client or httpx.Client(headers={"User-Agent": USER_AGENT})
    summary = RunSummary(
        run_id=run_id,
        started_at=started_at,
        finished_at=started_at,
        dry_run=dry_run,
        requests_used=0,
        request_budget=config.max_requests_per_run,
    )

    try:
        ctx = AdapterContext(client=client, timeout_ms=config.timeout_ms, budget=budget)
        kept_drafts: list[JobDraft] = []

        for adapter in adapters:
            source_summary = SourceSummary(
                source_key=adapter.key, enabled=adapter.enabled, status=adapter.status
            )
            if not adapter.enabled:
                summary.sources.append(source_summary)
                continue

            fetch = adapter.fetch_all(ctx)
            source_summary.requests = fetch.requests
            source_summary.fetched = len(fetch.listings)
            source_summary.failures = [_failure_dict(f) for f in fetch.failures]

            drafts: list[JobDraft] = []
            for raw in fetch.listings:
                result = adapter.normalise(raw)
                if result.ok and result.draft is not None:
                    drafts.append(result.draft)
                else:
                    source_summary.rejected += 1

            if len(drafts) > config.max_jobs_per_source:
                drafts = drafts[: config.max_jobs_per_source]

            deduped, dupes = _dedupe_within_run(drafts)
            source_summary.normalised = len(deduped)
            source_summary.within_run_duplicates = dupes
            kept_drafts.extend(deduped)

            summary.sources.append(source_summary)
            store.checkpoint(adapter.key, run_id=run_id, at=_now_iso(now_fn))

        created_rows, touched_rows = _persist(
            config, store, summary, kept_drafts, run_id, now_fn, dry_run
        )

        # Automatic verification after ingestion (parity with verifyNewJobs in the
        # TypeScript pipeline): probe newly-created jobs, bounded by verify_limit.
        # Skipped on a dry run (nothing is persisted) and when verify_limit is 0.
        if not dry_run and config.verify_limit > 0 and created_rows:
            summary.verified = verify_new_jobs(
                created_rows,
                store,
                client=client,
                limit=config.verify_limit,
                now_fn=now_fn,
            )

        # Embedding-based semantic scoring for jobs touched this run, bounded by
        # semantic_limit. No-op without the [ml] extra or a stored profile, and
        # skipped on a dry run (nothing is persisted).
        if not dry_run and config.semantic_limit > 0 and touched_rows:
            summary.semantic_scored = _score_semantic(
                store, scorer, touched_rows, limit=config.semantic_limit
            )
    finally:
        if owns_client:
            client.close()

    summary.requests_used = config.max_requests_per_run - budget.remaining
    summary.total_fetched = sum(s.fetched for s in summary.sources)
    summary.total_rejected = sum(s.rejected for s in summary.sources)
    summary.finished_at = _now_iso(now_fn)
    logger.info("discovery run complete: %s", summary.to_dict())
    return summary


def _persist(
    config: DiscoveryConfig,
    store: JobStore,
    summary: RunSummary,
    kept_drafts: list[JobDraft],
    run_id: str,
    now_fn: Callable[[], datetime],
    dry_run: bool,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    # Cross-source de-duplication happens against the growing working set so a
    # job seen on two platforms in the same run collapses to one row.
    working: list[dict[str, Any]] = [dict(job) for job in store.existing_jobs()]
    company_names = dict(store.company_name_by_id())
    created_rows: list[dict[str, Any]] = []
    # Every row written this run (created + merged): the semantic step rescans
    # these so updated postings get a fresh semantic fit too.
    touched_rows: list[dict[str, Any]] = []

    for draft in kept_drafts:
        existing = find_existing_job(working, draft, company_names)
        now_iso = _now_iso(now_fn)
        if existing is not None:
            summary.cross_source_duplicates += 1
            ctx = IngestContext(
                run_id=run_id,
                seen_at=now_iso,
                now=now_iso,
                company_id=str(existing.get("company_id", "")),
                source_id=existing.get("source_id"),
            )
            merged = merge_discovered_job(existing, draft, ctx)
            summary.merged += 1
            if not dry_run:
                store.persist(merged, is_new=False)
            _replace_in_working(working, merged)
            touched_rows.append(merged)
        else:
            company_id = store.ensure_company(draft.company.name, dry_run=dry_run)
            company_names[company_id] = draft.company.name
            source_id = store.ensure_source(draft, dry_run=dry_run)
            ctx = IngestContext(
                run_id=run_id,
                seen_at=now_iso,
                now=now_iso,
                company_id=company_id,
                source_id=source_id,
            )
            row = create_job_from_draft(draft, ctx)
            summary.created += 1
            if not dry_run:
                store.persist(row, is_new=True)
            working.append(row)
            created_rows.append(row)
            touched_rows.append(row)

    summary.total_normalised = summary.created + summary.merged
    return created_rows, touched_rows


def _score_semantic(
    store: JobStore,
    scorer: SemanticScorer,
    jobs: Sequence[dict[str, Any]],
    *,
    limit: int | None,
) -> int:
    """Compute and persist semantic_score for ``jobs`` (bounded by ``limit``).

    No-op (returns 0) when there is no stored profile or the ML extra is not
    installed — the deterministic rule score remains the source of truth. The
    profile check comes first so the model is never loaded without a profile.
    """
    profile = store.get_profile()
    if not profile:
        return 0
    if not scorer.available():
        return 0
    profile_id = str(profile.get("id") or DEFAULT_PROFILE_ID)
    target = list(jobs) if limit is None else list(jobs)[:limit]
    scored = 0
    for job in target:
        job_id = job.get("id")
        if not job_id:
            continue
        value = scorer.score(job, profile)
        if value is None:
            continue
        store.set_semantic_score(str(job_id), profile_id=profile_id, semantic_score=value)
        scored += 1
    return scored


def _replace_in_working(working: list[dict[str, Any]], row: dict[str, Any]) -> None:
    for index, existing in enumerate(working):
        if existing.get("id") == row.get("id"):
            working[index] = row
            return


def _failure_dict(failure: AdapterFailure) -> dict[str, str]:
    return {"target": failure.target, "error": failure.error}
