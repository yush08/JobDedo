"""Trend analytics over stored discovery data.

Pure, dependency-free functions over job records (plain dicts, as stored in the
local JSON store or returned from Supabase). Scope by design:

  * only India-eligible data/ML *internships* are counted (the product's niche);
  * sample/demo rows (``is_sample``) are always excluded;
  * nothing is synthesised - every number comes from the rows passed in.

Outputs:
  * top skills overall and per ISO week;
  * skills whose share is rising or falling (last 30 days vs the 30 before);
  * postings per company and per source;
  * share of remote / hybrid / on-site.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timezone

DAY_MS = 86_400_000

DATA_ML_ROLE_TAGS = {
    "Data Analyst",
    "Data Scientist",
    "AI/ML Engineer",
    "Data Engineer",
    "Machine Learning Engineer",
}
DATA_ML_KEYWORDS = (
    "data scien",
    "data analy",
    "machine learning",
    " ml ",
    "deep learning",
    "data engineer",
    "analytics",
    "artificial intelligence",
)
INTERNSHIP_TYPES = {"internship", "intern"}


def _text(value: object) -> str:
    return value if isinstance(value, str) else ""


def _lower(value: object) -> str:
    return _text(value).lower()


def is_internship(job: dict) -> bool:
    et = _lower(job.get("employment_type"))
    if et in INTERNSHIP_TYPES:
        return True
    return "intern" in _lower(job.get("title"))


def is_india_eligible(job: dict) -> bool:
    """India-eligible = located in India, or a remote role (remote roles are
    treated as open to India unless a country rules it out)."""
    country = _lower(job.get("country"))
    loc = _lower(job.get("location_text"))
    if "india" in country or "india" in loc:
        return True
    work_model = _lower(job.get("work_model"))
    if work_model == "remote" and country in ("", "worldwide", "global", "anywhere"):
        return True
    return False


def is_data_ml_role(job: dict) -> bool:
    tags = job.get("role_tags")
    if isinstance(tags, list) and any(t in DATA_ML_ROLE_TAGS for t in tags):
        return True
    haystack = f" {_lower(job.get('title'))} {_lower(job.get('description'))} "
    return any(kw in haystack for kw in DATA_ML_KEYWORDS)


def in_scope(job: dict) -> bool:
    return (
        not job.get("is_sample")
        and is_internship(job)
        and is_india_eligible(job)
        and is_data_ml_role(job)
    )


def _parse_ms(value: object) -> int | None:
    """Parse an ISO-8601 timestamp (or epoch ms) to epoch milliseconds."""
    if isinstance(value, (int, float)):
        return int(value)
    text = _text(value)
    if not text:
        return None
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return int(dt.timestamp() * 1000)


def _job_ms(job: dict) -> int | None:
    return _parse_ms(job.get("posted_at")) or _parse_ms(job.get("first_discovered_at"))


def _iso_week(ms: int) -> str:
    dt = datetime.fromtimestamp(ms / 1000, tz=timezone.utc)
    year, week, _ = dt.isocalendar()
    return f"{year}-W{week:02d}"


def _job_skills(job: dict) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for key in ("skills", "required_skills", "preferred_skills"):
        value = job.get(key)
        if isinstance(value, list):
            for item in value:
                s = _text(item).strip()
                low = s.lower()
                if s and low not in seen:
                    seen.add(low)
                    out.append(s)
    return out


def _company_name(job: dict, companies: dict[str, str] | None) -> str:
    comp = job.get("company")
    if isinstance(comp, dict) and comp.get("name"):
        return str(comp["name"])
    if companies is not None:
        cid = _text(job.get("company_id"))
        if cid in companies:
            return companies[cid]
    return _text(job.get("company_name")) or "Unknown"


def _source_name(job: dict, sources: dict[str, str] | None) -> str:
    src = job.get("source")
    if isinstance(src, dict) and src.get("name"):
        return str(src["name"])
    if sources is not None:
        sid = _text(job.get("source_id"))
        if sid in sources:
            return sources[sid]
    return _text(job.get("source_name")) or "Unknown"


def _top(counter: Counter, limit: int) -> list[dict]:
    return [{"label": label, "count": count} for label, count in counter.most_common(limit)]


@dataclass
class TrendReport:
    scope: str = "India-eligible data/ML internships (excludes sample data)"
    total_jobs: int = 0
    top_skills: list[dict] = field(default_factory=list)
    top_skills_by_week: list[dict] = field(default_factory=list)
    rising_skills: list[dict] = field(default_factory=list)
    falling_skills: list[dict] = field(default_factory=list)
    by_company: list[dict] = field(default_factory=list)
    by_source: list[dict] = field(default_factory=list)
    work_model_share: list[dict] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "scope": self.scope,
            "total_jobs": self.total_jobs,
            "top_skills": self.top_skills,
            "top_skills_by_week": self.top_skills_by_week,
            "rising_skills": self.rising_skills,
            "falling_skills": self.falling_skills,
            "by_company": self.by_company,
            "by_source": self.by_source,
            "work_model_share": self.work_model_share,
        }


def compute_trends(
    jobs: list[dict],
    *,
    companies: dict[str, str] | None = None,
    sources: dict[str, str] | None = None,
    now_ms: int | None = None,
    skill_limit: int = 20,
) -> TrendReport:
    now = now_ms if now_ms is not None else int(datetime.now(tz=timezone.utc).timestamp() * 1000)
    scoped = [j for j in jobs if isinstance(j, dict) and in_scope(j)]

    report = TrendReport(total_jobs=len(scoped))
    if not scoped:
        return report

    # --- top skills overall ---
    overall = Counter()
    for job in scoped:
        overall.update(_job_skills(job))
    report.top_skills = _top(overall, skill_limit)

    # --- top skills by ISO week ---
    by_week: dict[str, Counter] = defaultdict(Counter)
    for job in scoped:
        ms = _job_ms(job)
        if ms is None:
            continue
        by_week[_iso_week(ms)].update(_job_skills(job))
    report.top_skills_by_week = [
        {"week": week, "skills": _top(counter, 5)}
        for week, counter in sorted(by_week.items())
    ]

    # --- rising / falling: share in last 30d vs prior 30d ---
    recent_cut = now - 30 * DAY_MS
    prior_cut = now - 60 * DAY_MS
    recent_jobs, prior_jobs = [], []
    for job in scoped:
        ms = _job_ms(job)
        if ms is None:
            continue
        if ms >= recent_cut:
            recent_jobs.append(job)
        elif ms >= prior_cut:
            prior_jobs.append(job)

    deltas = _share_deltas(recent_jobs, prior_jobs)
    report.rising_skills = [d for d in deltas if d["delta"] > 0][:10]
    report.falling_skills = [d for d in reversed(deltas) if d["delta"] < 0][:10]

    # --- postings per company / source ---
    report.by_company = _top(
        Counter(_company_name(j, companies) for j in scoped), skill_limit
    )
    report.by_source = _top(Counter(_source_name(j, sources) for j in scoped), skill_limit)

    # --- remote / hybrid / on-site share ---
    report.work_model_share = _top(
        Counter((_lower(j.get("work_model")) or "unknown") for j in scoped), 10
    )
    return report


def _share_deltas(recent: list[dict], prior: list[dict]) -> list[dict]:
    """Per-skill change in share (fraction of postings mentioning it), recent
    window minus prior window, sorted descending by delta."""
    def shares(jobs: list[dict]) -> dict[str, float]:
        if not jobs:
            return {}
        counts: Counter = Counter()
        for job in jobs:
            counts.update(set(s.lower() for s in _job_skills(job)))
        return {skill: counts[skill] / len(jobs) for skill in counts}

    rshare, pshare = shares(recent), shares(prior)
    labels = {s.lower(): s for job in recent + prior for s in _job_skills(job)}
    out = []
    for key in set(rshare) | set(pshare):
        r, p = rshare.get(key, 0.0), pshare.get(key, 0.0)
        out.append(
            {
                "label": labels.get(key, key),
                "recent_pct": round(r * 100, 1),
                "previous_pct": round(p * 100, 1),
                "delta": round((r - p) * 100, 1),
            }
        )
    out.sort(key=lambda d: d["delta"], reverse=True)
    return out
