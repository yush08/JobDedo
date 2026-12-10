"""Verification engine: probes, recheck honesty, and persistence.

Uses ``httpx.MockTransport`` (no real network, no database). The central honesty
guarantees under test: a transient/failed probe never closes a job, a broken
listing marks the job ``unknown`` (not ``closed``), only a passed published
closing date closes it, and persistence is upsert/append-only (never a DELETE).
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import httpx
import pytest

from jobdedo_discovery.store import InMemoryJobStore, SupabaseJobStore
from jobdedo_discovery.verification import run_manual_recheck, verify_new_jobs

FIXED_NOW = datetime(2026, 12, 9, 12, 0, 0, tzinfo=UTC)


def _now() -> datetime:
    return FIXED_NOW


def _client(handler: Any) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(handler))


def _job(**over: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "id": "job-1",
        "original_url": "https://job-boards.greenhouse.io/acme/jobs/1",
        "application_url": "",
        "official_company_website_url": "",
        "official_careers_url": "",
        "exact_official_job_url": "",
        "closing_date": None,
        "job_status": "open",
        "deadline_status": "not_specified",
        "is_sample": False,
    }
    base.update(over)
    return base


# --------------------------------------------------------------------------- #
# probe outcomes via run_manual_recheck                                        #
# --------------------------------------------------------------------------- #


def test_reachable_listing_is_working_and_stays_open() -> None:
    client = _client(lambda req: httpx.Response(200))
    outcome = run_manual_recheck(_job(), None, client=client, now_fn=_now)
    assert outcome.verification["application_link_status"] == "working"
    assert outcome.job_status == "open"
    assert outcome.history["check_type"] == "application_link"
    assert outcome.history["result"] == "confirmed"
    assert outcome.verification["confidence_score"] > 0


def test_404_listing_is_broken_and_marks_unknown_not_closed() -> None:
    client = _client(lambda req: httpx.Response(404))
    outcome = run_manual_recheck(_job(), None, client=client, now_fn=_now)
    assert outcome.verification["application_link_status"] == "broken"
    # A gone listing marks the job unknown — NEVER closed by a probe alone.
    assert outcome.job_status == "unknown"
    assert outcome.history["result"] == "not_found"


def test_network_failure_never_closes_the_job() -> None:
    def handler(_req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    client = _client(handler)
    outcome = run_manual_recheck(_job(job_status="open"), None, client=client, now_fn=_now)
    assert outcome.verification["application_link_status"] == "unable_to_check"
    # The critical guarantee: a transient failure keeps the job exactly as it was.
    assert outcome.job_status == "open"


def test_timeout_is_unable_to_check_not_closed() -> None:
    def handler(_req: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out")

    client = _client(handler)
    outcome = run_manual_recheck(_job(), None, client=client, now_fn=_now)
    assert outcome.verification["application_link_status"] == "unable_to_check"
    assert outcome.job_status == "open"


def test_head_405_falls_back_to_get() -> None:
    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req.method)
        if req.method == "HEAD":
            return httpx.Response(405)
        return httpx.Response(200)

    outcome = run_manual_recheck(_job(), None, client=_client(handler), now_fn=_now)
    assert seen == ["HEAD", "GET"]
    assert outcome.verification["application_link_status"] == "working"


def test_redirect_is_recorded_as_redirected() -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path.endswith("/1"):
            return httpx.Response(302, headers={"location": "https://acme.com/final"})
        return httpx.Response(200)

    outcome = run_manual_recheck(_job(), None, client=_client(handler), now_fn=_now)
    assert outcome.verification["application_link_status"] == "redirected"


def test_passed_closing_date_closes_even_when_link_works() -> None:
    client = _client(lambda req: httpx.Response(200))
    outcome = run_manual_recheck(
        _job(closing_date="2026-01-01"), None, client=client, now_fn=_now
    )
    # Only a published closing date that has passed may close a job.
    assert outcome.job_status == "closed"
    assert outcome.verification["deadline_status"] == "expired"


def test_no_source_url_is_not_checked_with_honest_note() -> None:
    client = _client(lambda req: httpx.Response(200))
    outcome = run_manual_recheck(
        _job(original_url="", application_url="", is_sample=True),
        None,
        client=client,
        now_fn=_now,
    )
    assert outcome.verification["application_link_status"] == "not_checked"
    assert "Sample listing" in outcome.verification["notes"]


# --------------------------------------------------------------------------- #
# verify_new_jobs + in-memory persistence                                     #
# --------------------------------------------------------------------------- #


def test_verify_new_jobs_persists_record_history_and_job_fields() -> None:
    store = InMemoryJobStore(jobs=[_job(id="job-1")])
    client = _client(lambda req: httpx.Response(200))
    count = verify_new_jobs(
        store.existing_jobs(), store, client=client, limit=10, now_fn=_now
    )
    assert count == 1
    assert "job-1" in store.verifications
    assert len(store.history) == 1
    job = store.existing_jobs()[0]
    assert job["verification_status"] in {"VERIFIED", "NEEDS_REVIEW", "UNVERIFIED"}
    assert job["last_checked_at"] is not None
    assert job["job_status"] == "open"


def test_verify_new_jobs_respects_the_limit() -> None:
    jobs = [_job(id=f"job-{i}") for i in range(5)]
    store = InMemoryJobStore(jobs=jobs)
    client = _client(lambda req: httpx.Response(200))
    count = verify_new_jobs(jobs, store, client=client, limit=2, now_fn=_now)
    assert count == 2
    assert len(store.verifications) == 2


def test_zero_limit_verifies_nothing() -> None:
    store = InMemoryJobStore(jobs=[_job()])
    client = _client(lambda req: httpx.Response(200))
    assert verify_new_jobs(store.existing_jobs(), store, client=client, limit=0, now_fn=_now) == 0


# --------------------------------------------------------------------------- #
# Supabase persistence shaping (mock transport)                               #
# --------------------------------------------------------------------------- #


def _supabase(handler: Any) -> SupabaseJobStore:
    client = httpx.Client(
        transport=httpx.MockTransport(handler),
        headers={"apikey": "k", "Authorization": "Bearer k"},
    )
    return SupabaseJobStore("https://proj.supabase.co", "service-key", client=client)


def test_save_verification_upserts_on_job_id_never_deletes() -> None:
    recorded: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        recorded.append(req)
        return httpx.Response(201, json=[])

    store = _supabase(handler)
    store.save_verification(
        {
            "job_id": "job-1",
            "application_link_status": "working",
            "job_status": "open",
            "deadline_status": "valid",
            "confidence_score": 72,
            "confidence_breakdown": {"total": 72},
            "checked_at": "2026-12-09T12:00:00Z",
        }
    )
    assert len(recorded) == 1
    req = recorded[0]
    assert req.method == "POST"
    assert req.url.path.endswith("/job_verifications")
    assert req.url.params["on_conflict"] == "job_id"
    assert "merge-duplicates" in req.headers["Prefer"]
    assert all(r.method != "DELETE" for r in recorded)


def test_append_history_is_a_plain_insert() -> None:
    recorded: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        recorded.append(req)
        return httpx.Response(201, json=[])

    store = _supabase(handler)
    store.append_verification_history(
        {
            "job_id": "job-1",
            "check_type": "application_link",
            "result": "confirmed",
            "evidence_url": "https://x/1",
            "notes": "ok",
            "source": "manual_recheck",
            "created_at": "2026-12-09T12:00:00Z",
        }
    )
    assert len(recorded) == 1
    assert recorded[0].method == "POST"
    assert recorded[0].url.path.endswith("/job_verification_history")
    assert "on_conflict" not in recorded[0].url.params  # append-only, not an upsert


def test_update_job_fields_patches_jobs_and_drops_deadline_status() -> None:
    import json as _json

    recorded: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        recorded.append(req)
        return httpx.Response(204)

    store = _supabase(handler)
    store.update_job_verification_fields(
        "job-1",
        {
            "verification_status": "VERIFIED",
            "verification_confidence": 90,
            "last_checked_at": "2026-12-09T12:00:00Z",
            "last_verified_at": "2026-12-09T12:00:00Z",
            "job_status": "open",
            "deadline_status": "valid",  # NOT a jobs column — must be dropped
        },
    )
    assert len(recorded) == 1
    req = recorded[0]
    assert req.method == "PATCH"
    assert req.url.params["id"] == "eq.job-1"
    body = _json.loads(req.content)
    assert "deadline_status" not in body
    assert body["verification_status"] == "VERIFIED"


def test_update_job_fields_noop_when_all_values_none() -> None:
    recorded: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        recorded.append(req)
        return httpx.Response(204)

    store = _supabase(handler)
    store.update_job_verification_fields("job-1", {"last_verified_at": None})
    assert recorded == []  # nothing to write -> no request


def test_get_verification_returns_none_when_absent() -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=[])

    assert _supabase(handler).get_verification("job-1") is None


@pytest.mark.parametrize("status_code", [200, 201, 204])
def test_persistence_accepts_standard_success_codes(status_code: int) -> None:
    store = _supabase(lambda req: httpx.Response(status_code, json=[]))
    # Should not raise for any standard 2xx.
    store.append_verification_history(
        {"job_id": "j", "check_type": "x", "result": "confirmed", "created_at": "t"}
    )
