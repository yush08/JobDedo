"""Non-destructive ingest + merge semantics (parity with ingest.ts)."""

from __future__ import annotations

from jobdedo_discovery.ingest import IngestContext, create_job_from_draft, merge_discovered_job
from jobdedo_discovery.models import CompanyDraft, JobDraft, JobRequirements


def _draft(**overrides: object) -> JobDraft:
    base: dict[str, object] = {
        "source_key": "greenhouse",
        "source_name": "Greenhouse",
        "source_base_url": "https://boards-api.greenhouse.io",
        "source_kind": "ats_api",
        "source_job_id": "1",
        "company": CompanyDraft(name="Acme"),
        "title": "Data Analyst",
        "description": "Build dashboards for the analytics team.",
        "city": "Bengaluru",
        "country": "India",
        "location_text": "Bengaluru, India",
        "work_model": "onsite",
        "employment_type": "full_time",
        "experience_level": "entry_level",
        "skills": ["Python", "SQL"],
        "requirements": JobRequirements(required_skills=["Python"]),
        "salary_min": 1500000,
        "original_url": "https://boards.greenhouse.io/acme/jobs/1",
        "canonical_url": "https://boards.greenhouse.io/acme/jobs/1",
        "application_url": "https://boards.greenhouse.io/acme/jobs/1",
    }
    base.update(overrides)
    return JobDraft.model_validate(base)


_CTX = IngestContext(
    run_id="run-1",
    seen_at="2026-12-09T00:00:00Z",
    now="2026-12-09T00:00:00Z",
    company_id="c1",
    source_id="s1",
)


def test_create_sets_honest_unverified_defaults() -> None:
    job = create_job_from_draft(_draft(), _CTX)
    assert job["verification_status"] == "UNVERIFIED"
    assert job["verification_confidence"] == 0
    assert job["job_status"] == "open"
    assert job["is_sample"] is False
    assert job["dedupe_key"] == "greenhouse|1"
    assert len(job["source_links"]) == 1
    assert job["first_discovered_at"] == "2026-12-09T00:00:00Z"


def test_merge_is_idempotent_for_same_sighting() -> None:
    job = create_job_from_draft(_draft(), _CTX)
    merged = merge_discovered_job(job, _draft(), _CTX)
    # Same source link, not duplicated; identity + verification untouched.
    assert len(merged["source_links"]) == 1
    assert merged["id"] == job["id"]
    assert merged["first_discovered_at"] == job["first_discovered_at"]
    assert merged["verification_status"] == "UNVERIFIED"


def test_merge_never_overwrites_known_facts_with_empties_or_unknown() -> None:
    job = create_job_from_draft(_draft(), _CTX)
    thin = _draft(
        title="",  # empty must not erase
        employment_type="unknown",  # unknown must not erase
        salary_min=None,  # null must not erase
        skills=[],
    )
    merged = merge_discovered_job(job, thin, _CTX)
    assert merged["title"] == "Data Analyst"
    assert merged["employment_type"] == "full_time"
    assert merged["salary_min"] == 1500000
    assert "Python" in merged["skills"]


def test_merge_preserves_every_source_link() -> None:
    job = create_job_from_draft(_draft(), _CTX)
    other = _draft(
        source_key="lever",
        source_job_id="9",
        original_url="https://jobs.lever.co/acme/9",
    )
    merged = merge_discovered_job(job, other, _CTX)
    keys = {link["source_key"] for link in merged["source_links"]}
    assert keys == {"greenhouse", "lever"}


def test_merge_updates_discovery_tracking() -> None:
    job = create_job_from_draft(_draft(), _CTX)
    later = IngestContext(
        run_id="run-2",
        seen_at="2026-12-10T00:00:00Z",
        now="2026-12-10T00:00:00Z",
        company_id="c1",
        source_id="s1",
    )
    merged = merge_discovered_job(job, _draft(), later)
    assert merged["last_discovery_run_id"] == "run-2"
    assert merged["last_discovered_at"] == "2026-12-10T00:00:00Z"
    assert merged["first_discovered_at"] == "2026-12-09T00:00:00Z"  # untouched
