"""Bounded multi-source orchestration: dedupe, partial failures, idempotency."""

from __future__ import annotations

from datetime import UTC, datetime

import httpx

from jobdedo_discovery.config import load_discovery_config
from jobdedo_discovery.orchestrate import run_discovery
from jobdedo_discovery.store import InMemoryJobStore

_NOW = datetime(2026, 12, 9, 12, 0, 0, tzinfo=UTC)


def _config(**env: str):
    base = {
        "DISCOVERY_SOURCES_ENABLED": "greenhouse",
        "DISCOVERY_GREENHOUSE_BOARDS": "acme",
        "JOBDEDO_DISCOVERY_MAX_REQUESTS_PER_RUN": "12",
    }
    base.update(env)
    return load_discovery_config(base)


def _greenhouse_payload(n: int = 2) -> dict[str, object]:
    return {
        "jobs": [
            {
                "id": i,
                "title": f"Data Analyst {i}",
                "absolute_url": f"https://boards.greenhouse.io/acme/jobs/{i}",
                "company_name": "Acme Analytics",
                "location": {"name": "Bengaluru, India"},
                "content": "Build dashboards. Python and SQL required.",
                "first_published": "2026-11-01T10:00:00Z",
            }
            for i in range(1, n + 1)
        ]
    }


def _client(handler) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(handler))


def test_run_creates_jobs_and_reports_summary() -> None:
    client = _client(lambda req: httpx.Response(200, json=_greenhouse_payload(2)))
    store = InMemoryJobStore()
    summary = run_discovery(_config(), store, client=client, now_fn=lambda: _NOW)

    assert summary.created == 2
    assert summary.merged == 0
    assert summary.total_fetched == 2
    assert summary.requests_used == 1
    assert len(store.existing_jobs()) == 2
    assert store.checkpoints["greenhouse"]["run_id"] == summary.run_id


def test_second_run_merges_idempotently() -> None:
    client = _client(lambda req: httpx.Response(200, json=_greenhouse_payload(2)))
    store = InMemoryJobStore()
    run_discovery(_config(), store, client=client, now_fn=lambda: _NOW)

    client2 = _client(lambda req: httpx.Response(200, json=_greenhouse_payload(2)))
    summary2 = run_discovery(_config(), store, client=client2, now_fn=lambda: _NOW)
    assert summary2.created == 0
    assert summary2.merged == 2
    assert len(store.existing_jobs()) == 2  # no duplicates created


def test_dry_run_persists_nothing() -> None:
    client = _client(lambda req: httpx.Response(200, json=_greenhouse_payload(3)))
    store = InMemoryJobStore()
    summary = run_discovery(_config(), store, client=client, now_fn=lambda: _NOW, dry_run=True)
    assert summary.created == 3
    assert len(store.existing_jobs()) == 0  # nothing written in dry-run


def test_partial_source_failure_does_not_lose_good_results() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if "/acme/" in str(request.url):
            return httpx.Response(200, json=_greenhouse_payload(1))
        return httpx.Response(404, text="missing")

    client = _client(handler)
    store = InMemoryJobStore()
    summary = run_discovery(
        _config(DISCOVERY_GREENHOUSE_BOARDS="acme,ghost"), store, client=client, now_fn=lambda: _NOW
    )
    assert summary.created == 1
    gh = next(s for s in summary.sources if s.source_key == "greenhouse")
    assert any(f["target"] == "ghost" for f in gh.failures)


def test_request_budget_caps_total_calls() -> None:
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return httpx.Response(200, json=_greenhouse_payload(0))

    client = _client(handler)
    store = InMemoryJobStore()
    run_discovery(
        _config(DISCOVERY_GREENHOUSE_BOARDS="a,b,c,d", JOBDEDO_DISCOVERY_MAX_REQUESTS_PER_RUN="2"),
        store,
        client=client,
        now_fn=lambda: _NOW,
    )
    assert calls["n"] == 2  # budget stopped further HTTP calls


def test_cross_source_duplicate_collapses() -> None:
    # Same vacancy surfaced by greenhouse and lever (same canonical URL) -> one row.
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "greenhouse" in url:
            return httpx.Response(
                200,
                json={
                    "jobs": [
                        {
                            "id": 1,
                            "title": "Data Analyst",
                            "absolute_url": "https://careers.acme.com/jobs/1",
                            "company_name": "Acme",
                            "location": {"name": "Bengaluru, India"},
                            "content": "Dashboards.",
                        }
                    ]
                },
            )
        return httpx.Response(
            200,
            json=[
                {
                    "id": "1",
                    "text": "Data Analyst",
                    "hostedUrl": "https://careers.acme.com/jobs/1",
                    "categories": {"location": "Bengaluru, India"},
                    "descriptionPlain": "Dashboards.",
                }
            ],
        )

    client = _client(handler)
    store = InMemoryJobStore()
    summary = run_discovery(
        _config(DISCOVERY_SOURCES_ENABLED="greenhouse,lever", DISCOVERY_LEVER_POSTINGS="acme=Acme"),
        store,
        client=client,
        now_fn=lambda: _NOW,
    )
    assert summary.created == 1
    assert summary.cross_source_duplicates == 1
    assert len(store.existing_jobs()) == 1


# --------------------------------------------------------------------------- #
# Automatic verification after ingestion (parity with verifyNewJobs)          #
# --------------------------------------------------------------------------- #


def _routing_handler(probe_response):
    """Feed JSON for the ATS API host; `probe_response` for everything else."""

    def handler(req: httpx.Request) -> httpx.Response:
        if "boards-api.greenhouse.io" in req.url.host:
            return httpx.Response(200, json=_greenhouse_payload(2))
        return probe_response(req)

    return handler


def test_verification_runs_after_ingestion() -> None:
    client = _client(_routing_handler(lambda req: httpx.Response(200)))
    store = InMemoryJobStore()
    summary = run_discovery(_config(), store, client=client, now_fn=lambda: _NOW)

    assert summary.created == 2
    assert summary.verified == 2
    assert len(store.verifications) == 2
    assert len(store.history) == 2
    for job in store.existing_jobs():
        assert job["last_checked_at"] is not None
        assert job["verification_status"] in {"VERIFIED", "NEEDS_REVIEW", "UNVERIFIED"}
        assert job["job_status"] == "open"


def test_dry_run_skips_verification() -> None:
    client = _client(_routing_handler(lambda req: httpx.Response(200)))
    store = InMemoryJobStore()
    summary = run_discovery(_config(), store, client=client, now_fn=lambda: _NOW, dry_run=True)

    assert summary.created == 2
    assert summary.verified == 0
    assert store.verifications == {}


def test_verify_limit_zero_disables_verification() -> None:
    client = _client(_routing_handler(lambda req: httpx.Response(200)))
    store = InMemoryJobStore()
    summary = run_discovery(
        _config(JOBDEDO_DISCOVERY_VERIFY_LIMIT="0"), store, client=client, now_fn=lambda: _NOW
    )
    assert summary.created == 2
    assert summary.verified == 0
    assert store.verifications == {}


def test_probe_failure_never_fails_run_or_closes_jobs() -> None:
    def failing_probe(_req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    client = _client(_routing_handler(failing_probe))
    store = InMemoryJobStore()
    summary = run_discovery(_config(), store, client=client, now_fn=lambda: _NOW)

    # Jobs are still created and persisted; a failed probe never closes them.
    assert summary.created == 2
    assert len(store.existing_jobs()) == 2
    for job in store.existing_jobs():
        assert job["job_status"] == "open"
        assert job["verification_status"] == "UNVERIFIED"
