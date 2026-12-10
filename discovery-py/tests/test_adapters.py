"""Adapter behaviour: normalisation mapping + bounded, partial-failure fetching.

The subtle normalisation logic (skills, roles, compensation, locations, dates,
dedupe keys) is already proven at full cross-language parity in
``test_normalize_parity.py`` / ``test_dedupe_parity.py``; these tests cover the
thin adapter mapping layer and the fetch loop (budget, partial failures).
"""

from __future__ import annotations

import json

import httpx

from jobdedo_discovery.adapters import (
    AdapterContext,
    create_ashby_adapter,
    create_greenhouse_adapter,
    create_lever_adapter,
)
from jobdedo_discovery.http import RequestBudget


def _ctx(handler: httpx.MockTransport) -> AdapterContext:
    client = httpx.Client(transport=handler)
    # Deterministic: no real sleeping, fixed jitter.
    return AdapterContext(
        client=client, budget=RequestBudget(remaining=10), sleep=lambda _s: None, rng=lambda: 0.5
    )


# --------------------------------------------------------------------------- #
# Greenhouse                                                                  #
# --------------------------------------------------------------------------- #


def test_greenhouse_normalise_maps_core_fields() -> None:
    adapter = create_greenhouse_adapter(["acme"])
    raw = {
        "id": 12345,
        "title": "Data Analyst Intern",
        "absolute_url": "https://boards.greenhouse.io/acme/jobs/12345",
        "company_name": "Acme Analytics",
        # Work model is derived from the LOCATION string only (parity with
        # assembleDraft -> splitLocation), never from the description text.
        "location": {"name": "Remote, India"},
        "content": (
            "&lt;p&gt;Work from home internship.&lt;/p&gt;"
            "&lt;ul&gt;&lt;li&gt;Python&lt;/li&gt;&lt;li&gt;SQL&lt;/li&gt;&lt;/ul&gt;"
        ),
        "first_published": "2026-11-01T10:00:00Z",
        "_target": "acme",
    }
    result = adapter.normalise(raw)
    assert result.ok and result.draft is not None
    draft = result.draft
    assert draft.source_key == "greenhouse"
    assert draft.source_job_id == "12345"  # integral id -> no trailing .0
    assert draft.company.name == "Acme Analytics"
    assert draft.city == "Remote"
    assert draft.country == "India"
    assert draft.work_model == "remote"  # inferred from the location string
    assert draft.employment_type == "internship"
    assert "Python" in draft.skills and "SQL" in draft.skills
    assert draft.canonical_url == "https://boards.greenhouse.io/acme/jobs/12345"
    assert draft.application_url == draft.original_url  # Greenhouse has no separate apply URL


def test_greenhouse_normalise_rejects_missing_fields() -> None:
    adapter = create_greenhouse_adapter(["acme"])
    assert adapter.normalise({"title": "x", "absolute_url": "https://x/jobs/1"}).ok is False
    assert adapter.normalise({"id": 1, "absolute_url": "https://x/jobs/1"}).ok is False
    assert adapter.normalise({"id": 1, "title": "x"}).ok is False


def test_greenhouse_fetch_all_collects_and_tags_target() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert "boards-api.greenhouse.io/v1/boards/acme/jobs" in str(request.url)
        return httpx.Response(200, json={"jobs": [{"id": 1, "title": "Eng", "absolute_url": "https://x/jobs/1"}]})

    adapter = create_greenhouse_adapter(["acme"])
    result = adapter.fetch_all(_ctx(httpx.MockTransport(handler)))
    assert result.requests == 1
    assert len(result.listings) == 1
    assert result.listings[0]["_target"] == "acme"
    assert not result.failures


def test_greenhouse_fetch_all_reports_partial_failure() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if "/good/" in str(request.url):
            return httpx.Response(200, json={"jobs": [{"id": 1, "title": "Eng", "absolute_url": "https://x/jobs/1"}]})
        return httpx.Response(404, text="not found")

    adapter = create_greenhouse_adapter(["good", "missing"])
    result = adapter.fetch_all(_ctx(httpx.MockTransport(handler)))
    assert len(result.listings) == 1  # the good board still produced listings
    assert len(result.failures) == 1
    assert result.failures[0].target == "missing"


def test_fetch_all_respects_request_budget() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"jobs": []})

    adapter = create_greenhouse_adapter(["a", "b", "c"])
    client = httpx.Client(transport=httpx.MockTransport(handler))
    ctx = AdapterContext(client=client, budget=RequestBudget(remaining=2), sleep=lambda _s: None)
    result = adapter.fetch_all(ctx)
    assert result.requests == 2  # third board refused by the budget
    assert len(result.failures) == 1
    assert "budget exhausted" in result.failures[0].error


# --------------------------------------------------------------------------- #
# Lever                                                                       #
# --------------------------------------------------------------------------- #


def test_lever_normalise_maps_taxonomies_and_epoch_date() -> None:
    adapter = create_lever_adapter(["spotify=Spotify"])
    raw = {
        "id": "abc-123",
        "text": "Backend Engineer",
        "hostedUrl": "https://jobs.lever.co/spotify/abc-123",
        "applyUrl": "https://jobs.lever.co/spotify/abc-123/apply",
        "createdAt": 1730000000000,
        "workplaceType": "remote",
        "categories": {"commitment": "Full-time", "location": "Remote, United States"},
        "descriptionPlain": "Build services.",
        "_target": "spotify",
    }
    result = adapter.normalise(raw)
    assert result.ok and result.draft is not None
    draft = result.draft
    assert draft.company.name == "Spotify"
    assert draft.work_model == "remote"
    assert draft.employment_type == "full_time"
    assert draft.country == "United States"
    assert draft.application_url == "https://jobs.lever.co/spotify/abc-123/apply"
    assert draft.posted_at == "2024-10-27T03:33:20.000Z"
    assert draft.closing_date is None  # Lever publishes no deadline


def test_lever_normalise_rejects_missing_title() -> None:
    adapter = create_lever_adapter(["spotify"])
    result = adapter.normalise({"id": "1", "hostedUrl": "https://jobs.lever.co/spotify/1"})
    assert result.ok is False


# --------------------------------------------------------------------------- #
# Ashby                                                                       #
# --------------------------------------------------------------------------- #


def test_ashby_normalise_maps_employment_and_remote() -> None:
    adapter = create_ashby_adapter(["Linear=Linear Technologies"])
    raw = {
        "id": "job_1",
        "title": "ML Engineer",
        "jobUrl": "https://jobs.ashbyhq.com/Linear/job_1",
        "applyUrl": "https://jobs.ashbyhq.com/Linear/job_1/application",
        "employmentType": "FullTime",
        "isRemote": True,
        "location": "San Francisco",
        "publishedAt": "2026-10-15T00:00:00Z",
        "descriptionPlain": "Train models.",
        "isListed": True,
        "_target": "Linear",
    }
    result = adapter.normalise(raw)
    assert result.ok and result.draft is not None
    draft = result.draft
    assert draft.company.name == "Linear Technologies"
    assert draft.employment_type == "full_time"
    assert draft.work_model == "remote"
    assert draft.posted_at == "2026-10-15T00:00:00Z"


def test_ashby_rejects_private_listing() -> None:
    adapter = create_ashby_adapter(["Linear"])
    raw = {
        "id": "1", "title": "x", "jobUrl": "https://jobs.ashbyhq.com/Linear/1", "isListed": False
    }
    assert adapter.normalise(raw).ok is False


def test_ashby_fetch_all_skips_unlisted() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "jobs": [
                    {
                        "id": "1", "title": "Public",
                        "jobUrl": "https://jobs.ashbyhq.com/Linear/1", "isListed": True,
                    },
                    {
                        "id": "2", "title": "Private",
                        "jobUrl": "https://jobs.ashbyhq.com/Linear/2", "isListed": False,
                    },
                ]
            },
        )

    adapter = create_ashby_adapter(["Linear"])
    result = adapter.fetch_all(_ctx(httpx.MockTransport(handler)))
    assert len(result.listings) == 1
    assert result.listings[0]["id"] == "1"


def test_lever_retries_transient_500_then_succeeds() -> None:
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(503, text="try later")
        return httpx.Response(200, json=[{"id": "1", "text": "Eng", "hostedUrl": "https://jobs.lever.co/spotify/1"}])

    adapter = create_lever_adapter(["spotify"])
    result = adapter.fetch_all(_ctx(httpx.MockTransport(handler)))
    assert calls["n"] == 2  # retried once
    assert len(result.listings) == 1
    assert not result.failures


def test_adapter_status_strings_are_honest() -> None:
    assert create_greenhouse_adapter([]).enabled is False
    assert "No Greenhouse boards configured" in create_greenhouse_adapter([]).status
    assert create_lever_adapter(["spotify=Spotify"]).enabled is True
    assert "1 company slug configured" in create_lever_adapter(["spotify=Spotify"]).status


def test_json_payload_shapes_are_rejected_cleanly() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, content=json.dumps({"not_jobs": []}), headers={"content-type": "application/json"}
        )

    adapter = create_greenhouse_adapter(["acme"])
    result = adapter.fetch_all(_ctx(httpx.MockTransport(handler)))
    assert not result.listings
    assert len(result.failures) == 1
    assert 'no "jobs" array' in result.failures[0].error
