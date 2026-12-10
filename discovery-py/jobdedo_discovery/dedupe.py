"""Deduplication — parity with ``src/features/discovery/dedupe.ts``.

A listing is the SAME vacancy when any of these hold:
  1. same source + same external id          (``source_key|source_job_id``)
  2. same canonical URL (tracking stripped)
  3. same company + same title + same location (the classic composite key)
  4. near-identical titles at the same company AND location, but only when the
     descriptions are substantial and agree — similar titles alone never merge.

Every rule is conservative on purpose: merging two genuinely different vacancies
is worse than showing a duplicate, because the loser's original link becomes
unreachable. Behavioural parity is proven by ``tests/test_dedupe_parity.py``.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from .models import JobDraft
from .normalize import slug, squash

__all__ = [
    "candidate_dedupe_keys",
    "composite_dedupe_key",
    "description_similarity",
    "find_existing_job",
    "is_same_vacancy",
    "primary_dedupe_key",
    "title_similarity",
]

# A stored job row is an opaque mapping here (parity tests feed plain dicts;
# the real pipeline feeds the persisted ``jobs`` rows).
Job = Mapping[str, Any]


def primary_dedupe_key(draft: JobDraft) -> str:
    """Primary stored key for a draft (the value written to ``jobs.dedupe_key``)."""
    return f"{draft.source_key}|{draft.source_job_id}"


def composite_dedupe_key(draft: JobDraft) -> str:
    """Composite company|title|location key (cross-source identity)."""
    return "|".join(
        [
            slug(draft.company.name),
            slug(draft.title),
            slug(draft.city or draft.location_text),
        ]
    )


def candidate_dedupe_keys(draft: JobDraft) -> list[str]:
    """Every key under which this draft may already exist as a stored row."""
    primary = primary_dedupe_key(draft)
    composite = composite_dedupe_key(draft)
    return [primary] if primary == composite else [primary, composite]


def _composite_key_of(job: Job, company_name: str) -> str:
    return "|".join(
        [
            slug(company_name),
            slug(job.get("title", "")),
            slug(job.get("city") or job.get("location_text", "")),
        ]
    )


def find_existing_job(
    jobs: Sequence[Job],
    draft: JobDraft,
    company_name_by_id: Mapping[str, str],
) -> Job | None:
    """Find the stored row this draft refers to (None when it is new)."""
    candidates = candidate_dedupe_keys(draft)

    def source_link_match(job: Job) -> bool:
        return any(
            link.get("source_key") == draft.source_key
            and link.get("source_job_id") == draft.source_job_id
            for link in job.get("source_links", [])
        )

    composite = composite_dedupe_key(draft)
    for job in jobs:
        if job.get("is_sample"):
            continue  # sample rows are never targets of ingestion
        dedupe_key = job.get("dedupe_key")
        if dedupe_key and dedupe_key in candidates:
            return job
        canonical = job.get("canonical_url")
        if canonical and canonical == draft.canonical_url:
            return job
        if source_link_match(job):
            return job
        company = company_name_by_id.get(job.get("company_id", ""))
        if company and _composite_key_of(job, company) == composite:
            return job
    return None


# --------------------------------------------------------------------------- #
# Within-run similarity                                                       #
# --------------------------------------------------------------------------- #


def _tokens(value: str) -> set[str]:
    return {token for token in slug(value).split("-") if len(token) > 1}


def _jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    shared = sum(1 for token in a if token in b)
    return shared / (len(a) + len(b) - shared)


def title_similarity(a: str, b: str) -> float:
    """Title similarity in [0,1] over word tokens."""
    return _jaccard(_tokens(a), _tokens(b))


def description_similarity(a: str, b: str) -> float:
    """Description similarity in [0,1]; short texts are treated as no evidence."""
    left = squash(a)
    right = squash(b)
    if len(left) < 80 or len(right) < 80:
        return 0.0
    return _jaccard(_tokens(left), _tokens(right))


def is_same_vacancy(a: JobDraft, b: JobDraft) -> bool:
    """Would these two raw listings collapse into one row? (within-run dedupe)."""
    if a.source_key == b.source_key and a.source_job_id == b.source_job_id:
        return True
    if a.canonical_url and a.canonical_url == b.canonical_url:
        return True
    if slug(a.company.name) != slug(b.company.name):
        return False
    if slug(a.city or a.location_text) != slug(b.city or b.location_text):
        return False
    if slug(a.title) == slug(b.title):
        return True
    return (
        title_similarity(a.title, b.title) >= 0.9
        and description_similarity(a.description, b.description) >= 0.75
    )
