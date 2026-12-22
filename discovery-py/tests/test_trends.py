"""Tests for trend analytics (jobdedo_discovery.analytics.trends)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from jobdedo_discovery.analytics import trends

NOW = int(datetime(2026, 12, 1, tzinfo=timezone.utc).timestamp() * 1000)
DAY = trends.DAY_MS


def _job(**over):
    base = {
        "id": "j",
        "title": "Data Science Intern",
        "employment_type": "internship",
        "country": "India",
        "work_model": "remote",
        "role_tags": ["Data Scientist"],
        "skills": ["Python", "SQL"],
        "is_sample": False,
        "posted_at": datetime.fromtimestamp((NOW - 5 * DAY) / 1000, tz=timezone.utc).isoformat(),
    }
    base.update(over)
    return base


def test_scope_filters() -> None:
    assert trends.in_scope(_job())
    assert not trends.in_scope(_job(is_sample=True))
    assert not trends.in_scope(_job(employment_type="full_time", title="Data Scientist"))
    assert not trends.in_scope(_job(country="United States", work_model="onsite", location_text="NYC"))
    # non data/ML role
    assert not trends.in_scope(
        _job(role_tags=["Frontend"], title="Frontend Intern", description="React work")
    )


def test_india_eligible_remote_and_located() -> None:
    assert trends.is_india_eligible(_job(country="India", work_model="onsite"))
    assert trends.is_india_eligible(_job(country="", work_model="remote"))
    assert not trends.is_india_eligible(_job(country="Germany", work_model="onsite", location_text="Berlin"))


def test_top_skills_and_total() -> None:
    jobs = [
        _job(id="a", skills=["Python", "SQL"]),
        _job(id="b", skills=["Python", "Pandas"]),
        _job(id="c", skills=["Python"]),
    ]
    report = trends.compute_trends(jobs, now_ms=NOW)
    assert report.total_jobs == 3
    assert report.top_skills[0] == {"label": "Python", "count": 3}
    labels = [s["label"] for s in report.top_skills]
    assert "SQL" in labels and "Pandas" in labels


def test_rising_and_falling_shares() -> None:
    recent_ts = datetime.fromtimestamp((NOW - 5 * DAY) / 1000, tz=timezone.utc).isoformat()
    prior_ts = datetime.fromtimestamp((NOW - 45 * DAY) / 1000, tz=timezone.utc).isoformat()
    jobs = [
        # recent window: all mention PyTorch, none mention Excel
        _job(id="r1", skills=["PyTorch"], posted_at=recent_ts),
        _job(id="r2", skills=["PyTorch"], posted_at=recent_ts),
        # prior window: all mention Excel, none mention PyTorch
        _job(id="p1", skills=["Excel"], posted_at=prior_ts),
        _job(id="p2", skills=["Excel"], posted_at=prior_ts),
    ]
    report = trends.compute_trends(jobs, now_ms=NOW)
    rising = {s["label"]: s["delta"] for s in report.rising_skills}
    falling = {s["label"]: s["delta"] for s in report.falling_skills}
    assert rising.get("PyTorch") == 100.0
    assert falling.get("Excel") == -100.0


def test_company_source_and_work_model() -> None:
    jobs = [
        _job(id="a", company_id="c1", source_id="s1", work_model="remote"),
        _job(id="b", company_id="c1", source_id="s2", work_model="hybrid"),
        _job(id="c", company_id="c2", source_id="s1", work_model="remote"),
    ]
    report = trends.compute_trends(
        jobs,
        companies={"c1": "Acme", "c2": "Globex"},
        sources={"s1": "Greenhouse", "s2": "Lever"},
        now_ms=NOW,
    )
    companies = {r["label"]: r["count"] for r in report.by_company}
    assert companies == {"Acme": 2, "Globex": 1}
    models = {r["label"]: r["count"] for r in report.work_model_share}
    assert models.get("remote") == 2 and models.get("hybrid") == 1


def test_empty_scope_returns_zero() -> None:
    report = trends.compute_trends([_job(is_sample=True)], now_ms=NOW)
    assert report.total_jobs == 0
    assert report.top_skills == []
