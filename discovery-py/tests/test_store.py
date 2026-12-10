"""SupabaseJobStore request shaping — proven without a live database.

Verifies endpoints, idempotent upsert headers, column projection and — crucially
— that the store NEVER issues a DELETE (user data is preserved)."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from jobdedo_discovery.ingest import IngestContext, create_job_from_draft
from jobdedo_discovery.models import CompanyDraft, JobDraft
from jobdedo_discovery.store import InMemoryJobStore, SupabaseJobStore, project_job_for_db

_RECORDED: list[httpx.Request] = []


def _draft() -> JobDraft:
    return JobDraft.model_validate(
        {
            "source_key": "greenhouse",
            "source_name": "Greenhouse",
            "source_base_url": "https://boards-api.greenhouse.io",
            "source_kind": "ats_api",
            "source_job_id": "1",
            "company": CompanyDraft(name="Acme"),
            "title": "Data Analyst",
            "description": "Dashboards.",
            "salary_min": 1500000.0,
            "original_url": "https://boards.greenhouse.io/acme/jobs/1",
            "canonical_url": "https://boards.greenhouse.io/acme/jobs/1",
            "application_url": "https://boards.greenhouse.io/acme/jobs/1",
        }
    )


def _row() -> dict[str, Any]:
    ctx = IngestContext(
        run_id="r1", seen_at="2026-12-09T00:00:00Z", now="2026-12-09T00:00:00Z", company_id="c1"
    )
    return create_job_from_draft(_draft(), ctx)


def _store(handler) -> SupabaseJobStore:
    client = httpx.Client(
        transport=httpx.MockTransport(handler),
        headers={"apikey": "k", "Authorization": "Bearer k", "Content-Type": "application/json"},
    )
    return SupabaseJobStore("https://proj.supabase.co", "service-key", client=client)


def test_project_job_strips_m3_fields_and_coerces_ints() -> None:
    projected = project_job_for_db(_row())
    assert "official_company_website_url" not in projected  # lives in job_verifications
    assert "deadline_status" not in projected
    assert projected["dedupe_key"] == "greenhouse|1"
    assert isinstance(projected["salary_min"], int) and projected["salary_min"] == 1500000


def test_persist_is_idempotent_upsert_never_delete() -> None:
    recorded: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        recorded.append(request)
        assert request.method != "DELETE"  # never destroy rows
        return httpx.Response(201, json=[])

    store = _store(handler)
    store.persist(_row(), is_new=True)

    assert len(recorded) == 1
    req = recorded[0]
    assert req.method == "POST"
    assert str(req.url).endswith("/rest/v1/jobs?on_conflict=dedupe_key")
    assert "merge-duplicates" in req.headers["Prefer"]
    body = json.loads(req.content)
    assert body["dedupe_key"] == "greenhouse|1"
    assert "official_careers_url" not in body  # projected out


def test_existing_jobs_filters_samples() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        assert "is_sample=eq.false" in str(request.url)
        return httpx.Response(200, json=[{"id": "1", "dedupe_key": "greenhouse|1"}])

    store = _store(handler)
    jobs = store.existing_jobs()
    assert jobs[0]["dedupe_key"] == "greenhouse|1"


def test_ensure_company_inserts_when_missing() -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(f"{request.method} {request.url.path}")
        if request.method == "GET":
            return httpx.Response(200, json=[])  # not found
        return httpx.Response(201, json=[{"id": "new-company"}])

    store = _store(handler)
    company_id = store.ensure_company("Acme Analytics")
    assert company_id == "new-company"
    assert any(c.startswith("GET") for c in calls)
    assert any(c.startswith("POST") for c in calls)
    # Cached on the second call — no extra HTTP.
    assert store.ensure_company("Acme Analytics") == "new-company"
    assert len([c for c in calls if c.startswith("POST")]) == 1


def test_requires_credentials() -> None:
    with pytest.raises(ValueError):
        SupabaseJobStore("", "")


def test_in_memory_store_dry_run_company_is_stable() -> None:
    store = InMemoryJobStore()
    a = store.ensure_company("Acme")
    b = store.ensure_company("Acme")
    assert a == b
    assert store.company_name_by_id()[a] == "Acme"
