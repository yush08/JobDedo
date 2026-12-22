"""Production semantic_score step: scoring touched jobs, limits, and rescore.

Uses a fake scorer so the tests never load or download the ML model.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import httpx

from jobdedo_discovery.config import load_discovery_config
from jobdedo_discovery.orchestrate import run_discovery
from jobdedo_discovery.store import InMemoryJobStore

_NOW = datetime(2026, 12, 9, 12, 0, 0, tzinfo=UTC)

_PROFILE = {
    "id": "profile-1",
    "skills": [{"name": "Python"}, {"name": "SQL"}],
    "projects": [{"title": "Churn", "description": "ML", "technologies": ["Python"]}],
    "experiences": [],
}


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


class FakeScorer:
    """Deterministic scorer — records calls, never touches the real model."""

    def __init__(self, value: float | None = 73.5, available: bool = True) -> None:
        self._value = value
        self._available = available
        self.scored: list[str] = []

    def available(self) -> bool:
        return self._available

    def score(self, job: dict[str, Any], profile: Any) -> float | None:
        self.scored.append(str(job.get("id")))
        return self._value


def test_semantic_scored_for_touched_jobs() -> None:
    client = _client(lambda req: httpx.Response(200, json=_greenhouse_payload(2)))
    store = InMemoryJobStore(profile=_PROFILE)
    scorer = FakeScorer(value=73.5)

    summary = run_discovery(
        _config(), store, client=client, now_fn=lambda: _NOW, semantic_scorer=scorer
    )

    assert summary.created == 2
    assert summary.semantic_scored == 2
    assert len(scorer.scored) == 2
    # Every created job got a match row carrying the semantic score.
    for job in store.existing_jobs():
        row = store.get_latest_match(str(job["id"]))
        assert row is not None
        assert row["semantic_score"] == 73.5
        assert row["score"] == 0  # rule score left at the DB default; app recomputes


def test_semantic_skipped_without_profile() -> None:
    client = _client(lambda req: httpx.Response(200, json=_greenhouse_payload(2)))
    store = InMemoryJobStore()  # no profile
    scorer = FakeScorer()

    summary = run_discovery(
        _config(), store, client=client, now_fn=lambda: _NOW, semantic_scorer=scorer
    )

    assert summary.semantic_scored == 0
    assert scorer.scored == []  # profile checked before the scorer


def test_semantic_skipped_when_unavailable() -> None:
    client = _client(lambda req: httpx.Response(200, json=_greenhouse_payload(2)))
    store = InMemoryJobStore(profile=_PROFILE)
    scorer = FakeScorer(available=False)

    summary = run_discovery(
        _config(), store, client=client, now_fn=lambda: _NOW, semantic_scorer=scorer
    )

    assert summary.semantic_scored == 0
    assert scorer.scored == []


def test_semantic_skipped_on_dry_run() -> None:
    client = _client(lambda req: httpx.Response(200, json=_greenhouse_payload(2)))
    store = InMemoryJobStore(profile=_PROFILE)
    scorer = FakeScorer()

    summary = run_discovery(
        _config(),
        store,
        client=client,
        now_fn=lambda: _NOW,
        dry_run=True,
        semantic_scorer=scorer,
    )

    assert summary.semantic_scored == 0
    assert scorer.scored == []


def test_semantic_limit_bounds_count() -> None:
    client = _client(lambda req: httpx.Response(200, json=_greenhouse_payload(3)))
    store = InMemoryJobStore(profile=_PROFILE)
    scorer = FakeScorer()

    summary = run_discovery(
        _config(JOBDEDO_DISCOVERY_SEMANTIC_LIMIT="1"),
        store,
        client=client,
        now_fn=lambda: _NOW,
        semantic_scorer=scorer,
    )

    assert summary.created == 3
    assert summary.semantic_scored == 1
    assert len(scorer.scored) == 1


def test_scorer_returning_none_is_skipped() -> None:
    client = _client(lambda req: httpx.Response(200, json=_greenhouse_payload(2)))
    store = InMemoryJobStore(profile=_PROFILE)
    scorer = FakeScorer(value=None)

    summary = run_discovery(
        _config(), store, client=client, now_fn=lambda: _NOW, semantic_scorer=scorer
    )

    assert summary.semantic_scored == 0
    assert len(scorer.scored) == 2  # attempted, but None results are not written


def test_rescore_semantic_scores_open_jobs_only() -> None:
    jobs = [
        {"id": "j1", "title": "A", "job_status": "open", "skills": ["Python"]},
        {"id": "j2", "title": "B", "job_status": "open", "skills": ["SQL"]},
        {"id": "j3", "title": "C", "job_status": "closed", "skills": ["Go"]},
    ]
    store = InMemoryJobStore(jobs=jobs, profile=_PROFILE)
    scorer = FakeScorer(value=50.0)

    # No HTTP client needed: rescore skips discovery entirely.
    summary = run_discovery(
        _config(), store, now_fn=lambda: _NOW, semantic_scorer=scorer, rescore_semantic=True
    )

    assert summary.created == 0
    assert summary.total_fetched == 0
    assert summary.semantic_scored == 2
    assert set(scorer.scored) == {"j1", "j2"}
    assert store.get_latest_match("j3") is None


def test_rescore_dry_run_writes_nothing() -> None:
    jobs = [{"id": "j1", "title": "A", "job_status": "open", "skills": ["Python"]}]
    store = InMemoryJobStore(jobs=jobs, profile=_PROFILE)
    scorer = FakeScorer()

    summary = run_discovery(
        _config(),
        store,
        now_fn=lambda: _NOW,
        semantic_scorer=scorer,
        rescore_semantic=True,
        dry_run=True,
    )

    assert summary.semantic_scored == 0
    assert scorer.scored == []


def test_open_jobs_excludes_closed_and_sample_rows() -> None:
    jobs = [
        {"id": "j1", "title": "A", "job_status": "open"},
        {"id": "j2", "title": "B", "job_status": "open", "is_sample": True},
        {"id": "j3", "title": "C", "job_status": "closed"},
    ]
    store = InMemoryJobStore(jobs=jobs)
    assert [job["id"] for job in store.open_jobs()] == ["j1"]


def test_set_semantic_score_updates_existing_row() -> None:
    store = InMemoryJobStore(
        matches=[{"job_id": "j1", "id": "m1", "score": 82, "semantic_score": None}]
    )
    action = store.set_semantic_score("j1", profile_id="p1", semantic_score=64.0)
    assert action == "updated"
    row = store.get_latest_match("j1")
    assert row is not None
    assert row["semantic_score"] == 64.0
    assert row["score"] == 82  # rule score untouched


def test_set_semantic_score_inserts_when_missing() -> None:
    store = InMemoryJobStore()
    action = store.set_semantic_score("j9", profile_id="p1", semantic_score=12.0)
    assert action == "inserted"
    row = store.get_latest_match("j9")
    assert row is not None
    assert row["semantic_score"] == 12.0
    assert row["score"] == 0
