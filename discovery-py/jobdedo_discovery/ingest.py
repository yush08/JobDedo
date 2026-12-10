"""Draft -> row mapping for discovery ingestion — parity with
``src/features/discovery/ingest.ts``.

Two operations only:
  create_job_from_draft  — first sighting of a vacancy
  merge_discovered_job   — a later sighting of a vacancy we already stored

Merging is strictly non-destructive: ``first_discovered_at``, verification
state, ``job_status``, ``is_sample`` and the primary identity fields are never
touched, published values are never replaced by nulls, and every original
source link is preserved in ``source_links``. This is what keeps the Python and
TypeScript writers behaviourally compatible on the same database.
"""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from .dedupe import primary_dedupe_key
from .models import JobDraft

__all__ = ["IngestContext", "create_job_from_draft", "merge_discovered_job"]

JobRow = dict[str, Any]
SourceLink = dict[str, Any]


@dataclass(frozen=True)
class IngestContext:
    run_id: str
    seen_at: str
    now: str
    company_id: str
    source_id: str | None = None


def _upsert_source_link(links: list[SourceLink], draft: JobDraft, seen_at: str) -> list[SourceLink]:
    """Record a sighting without ever dropping a previously seen source link."""
    out = [dict(link) for link in links]
    for link in out:
        if link.get("source_key") == draft.source_key and link.get("url") == draft.original_url:
            link["last_seen_at"] = seen_at
            return out
    out.append(
        {
            "source_key": draft.source_key,
            "url": draft.original_url,
            "source_job_id": draft.source_job_id,
            "first_seen_at": seen_at,
            "last_seen_at": seen_at,
        }
    )
    return out


def _requirements_dict(draft: JobDraft) -> dict[str, Any]:
    r = draft.requirements
    return {
        "required_skills": list(r.required_skills),
        "preferred_skills": list(r.preferred_skills),
        "responsibilities": list(r.responsibilities),
        "eligibility": r.eligibility,
        "experience_text": r.experience_text,
        "benefits": list(r.benefits),
        "about_company": r.about_company,
    }


def create_job_from_draft(draft: JobDraft, ctx: IngestContext) -> JobRow:
    """First sighting -> a fresh ``jobs`` row (honest unknown verification state)."""
    return {
        "id": str(uuid.uuid4()),
        "company_id": ctx.company_id,
        "source_id": ctx.source_id,
        "title": draft.title,
        "role_tags": list(draft.role_tags),
        "description": draft.description,
        "city": draft.city,
        "country": draft.country,
        "location_text": draft.location_text,
        "work_model": draft.work_model,
        "employment_type": draft.employment_type,
        "experience_level": draft.experience_level,
        "salary_min": draft.salary_min,
        "salary_max": draft.salary_max,
        "salary_currency": draft.salary_currency,
        "salary_period": draft.salary_period,
        "stipend_amount": draft.stipend_amount,
        "duration_days": draft.duration_days,
        "skills": list(draft.skills),
        "requirements": _requirements_dict(draft),
        "original_url": draft.original_url,
        "canonical_url": draft.canonical_url,
        "application_url": draft.application_url,
        "source_job_id": draft.source_job_id,
        "dedupe_key": primary_dedupe_key(draft),
        "source_links": _upsert_source_link([], draft, ctx.seen_at),
        "posted_at": draft.posted_at,
        "closing_date": draft.closing_date,
        "first_discovered_at": ctx.seen_at,
        "last_discovered_at": ctx.seen_at,
        "last_discovery_run_id": ctx.run_id,
        "last_checked_at": None,
        "last_verified_at": None,
        "next_check_at": None,
        "verification_status": "UNVERIFIED",
        "verification_confidence": 0,
        "official_company_website_url": "",
        "official_company_website_status": "not_checked",
        "official_careers_url": "",
        "official_careers_status": "not_checked",
        "exact_official_job_url": "",
        "exact_job_match_status": "not_checked",
        "direct_application_url": "",
        "application_url_status": "not_checked",
        "deadline_status": "not_specified",
        "deadline_evidence_url": "",
        "job_status": "open",
        "is_sample": False,
        "created_at": ctx.now,
        "updated_at": ctx.now,
    }


def _prefer_list(draft: list[str], stored: list[str]) -> list[str]:
    """Union of two string lists, deduplicated case-insensitively (never loses stored)."""
    out = [item for item in stored if item.strip()]
    seen = {item.strip().lower() for item in out}
    for item in draft:
        key = item.strip().lower()
        if not key or key in seen:
            continue
        seen.add(key)
        out.append(item)
    return out


def _prefer_text(draft: str, stored: str) -> str:
    return draft if draft.strip() else stored


def merge_discovered_job(
    existing: Mapping[str, Any], draft: JobDraft, ctx: IngestContext
) -> JobRow:
    """Merge a fresh sighting into an existing row. Never erases known facts."""
    location_changed = bool(draft.location_text) and (
        draft.location_text != existing["location_text"]
    )
    draft_publishes_salary = draft.salary_min is not None or draft.salary_max is not None
    existing_req = existing.get("requirements", {})

    merged = dict(existing)
    merged.update(
        {
            "title": _prefer_text(draft.title, existing["title"]),
            "role_tags": _prefer_list(list(draft.role_tags), list(existing.get("role_tags", []))),
            "description": _prefer_text(draft.description, existing["description"]),
            "city": _prefer_text(draft.city, existing["city"]),
            "country": _prefer_text(draft.country, existing["country"]),
            "location_text": _prefer_text(draft.location_text, existing["location_text"]),
            "work_model": draft.work_model
            if draft.work_model != "unknown" and location_changed
            else existing["work_model"],
            "employment_type": draft.employment_type
            if draft.employment_type != "unknown"
            else existing["employment_type"],
            "experience_level": draft.experience_level
            if draft.experience_level != "unknown"
            else existing["experience_level"],
            "salary_min": draft.salary_min
            if draft.salary_min is not None
            else existing["salary_min"],
            "salary_max": draft.salary_max
            if draft.salary_max is not None
            else existing["salary_max"],
            "salary_currency": draft.salary_currency or existing["salary_currency"],
            "salary_period": draft.salary_period
            if draft_publishes_salary
            else existing["salary_period"],
            "stipend_amount": draft.stipend_amount
            if draft.stipend_amount is not None
            else existing["stipend_amount"],
            "duration_days": draft.duration_days
            if draft.duration_days is not None
            else existing["duration_days"],
            "skills": _prefer_list(list(draft.skills), list(existing.get("skills", []))),
            "requirements": {
                "required_skills": _prefer_list(
                    list(draft.requirements.required_skills),
                    list(existing_req.get("required_skills", [])),
                ),
                "preferred_skills": _prefer_list(
                    list(draft.requirements.preferred_skills),
                    list(existing_req.get("preferred_skills", [])),
                ),
                "responsibilities": _prefer_list(
                    list(draft.requirements.responsibilities),
                    list(existing_req.get("responsibilities", [])),
                ),
                "eligibility": _prefer_text(
                    draft.requirements.eligibility, existing_req.get("eligibility", "")
                ),
                "experience_text": _prefer_text(
                    draft.requirements.experience_text, existing_req.get("experience_text", "")
                ),
                "benefits": _prefer_list(
                    list(draft.requirements.benefits), list(existing_req.get("benefits", []))
                ),
                "about_company": _prefer_text(
                    draft.requirements.about_company, existing_req.get("about_company", "")
                ),
            },
            "original_url": existing["original_url"] or draft.original_url,
            "canonical_url": existing["canonical_url"] or draft.canonical_url,
            "application_url": _prefer_text(draft.application_url, existing["application_url"]),
            "source_links": _upsert_source_link(
                list(existing.get("source_links", [])), draft, ctx.seen_at
            ),
            "posted_at": draft.posted_at if draft.posted_at is not None else existing["posted_at"],
            "closing_date": draft.closing_date
            if draft.closing_date is not None
            else existing["closing_date"],
            "last_discovered_at": ctx.seen_at,
            "last_discovery_run_id": ctx.run_id,
            "updated_at": ctx.now,
        }
    )
    return merged
