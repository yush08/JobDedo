"""Bounded, honest manual recheck — parity with ``src/features/verification/recheck.ts``.

What it does:
- performs a real HTTP request to the stored original/application URL when one
  exists (HEAD then GET fallback, redirects followed), and records the honest
  outcome — including "no source URL stored" for sample listings;
- probes the official company website, careers page and exact job listing URL
  when those are stored, mapping each to a ``CheckResult``;
- recomputes confidence from what is genuinely known;
- never invents a careers page, never claims a job is open because a URL returned
  200, and never marks anything VERIFIED on its own;
- a broken/unreachable link never auto-closes a job (it can only mark it
  ``unknown``); only a published closing date that has passed may close it.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import httpx

from ..normalize import domain_from_url
from .confidence import compute_confidence
from .deadline import deadline_status_for, derive_job_status_after_check

__all__ = ["RecheckOutcome", "run_manual_recheck"]

TIMEOUT_MS = 10_000
_UA = "JobDedo/1.0 (personal job verification)"

# Known ATS / job-board hosts. A reachable listing on one of these is "confirmed
# on a platform", not "confirmed on the company's own official site" (30 vs 16).
_ATS_PLATFORM_HOSTS = (
    "greenhouse.io", "lever.co", "ashbyhq.com", "myworkdayjobs.com", "workday.com",
    "icims.com", "smartrecruiters.com", "jobvite.com", "workable.com", "bamboohr.com",
    "breezy.hr", "recruitee.com", "teamtailor.com", "taleo.net", "successfactors.com",
    "linkedin.com", "indeed.com", "glassdoor.com",
)


def _is_ats_platform_host(host: str) -> bool:
    return any(host == h or host.endswith(f".{h}") for h in _ATS_PLATFORM_HOSTS)


def _now_iso(now: datetime) -> str:
    return now.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _request(client: httpx.Client, method: str, url: str, timeout: httpx.Timeout) -> httpx.Response:
    return client.request(
        method,
        url,
        follow_redirects=True,
        timeout=timeout,
        headers={"user-agent": _UA},
    )


def _probe(client: httpx.Client, url: str, timeout: httpx.Timeout) -> dict[str, Any]:
    """Reachability probe -> working/broken/redirected/unable_to_check."""
    try:
        try:
            response = _request(client, "HEAD", url, timeout)
        except httpx.HTTPError as err:
            return {
                "status": "unable_to_check",
                "http_status": None,
                "final_url": None,
                "notes": f"Request failed: {err}",
            }
        if response.status_code in (405, 403, 400):
            response = _request(client, "GET", url, timeout)
        final_url = str(response.url) or None
        redirected = bool(response.history) and final_url is not None and final_url != url
        status = response.status_code
        if 200 <= status < 300:
            tail = f" after redirect to {final_url}" if redirected else ""
            return {
                "status": "redirected" if redirected else "working",
                "http_status": status,
                "final_url": final_url,
                "notes": (
                    f"HTTP {status}{tail}. A reachable page does not by itself "
                    "prove the job is open."
                ),
            }
        if status in (404, 410):
            return {
                "status": "broken",
                "http_status": status,
                "final_url": final_url,
                "notes": f"HTTP {status} - the listing page appears to be gone.",
            }
        return {
            "status": "unable_to_check",
            "http_status": status,
            "final_url": final_url,
            "notes": f"HTTP {status} - inconclusive.",
        }
    except httpx.HTTPError as err:
        return {
            "status": "unable_to_check",
            "http_status": None,
            "final_url": None,
            "notes": f"Request failed: {err}",
        }


def _probe_exact_job(
    client: httpx.Client, url: str, official_website_url: str, timeout: httpx.Timeout
) -> dict[str, Any]:
    """Probe an exact official job listing URL -> ExactJobStatus."""
    try:
        response = _request(client, "HEAD", url, timeout)
        if response.status_code in (405, 403, 400):
            response = _request(client, "GET", url, timeout)
        final_url = str(response.url) or None
        redirected = bool(response.history) and final_url is not None and final_url != url
        status = response.status_code
        if 200 <= status < 300:
            probed_host = domain_from_url(final_url or url)
            official_host = domain_from_url(official_website_url) if official_website_url else ""
            same_as_official = len(official_host) > 0 and (
                probed_host == official_host
                or probed_host.endswith(f".{official_host}")
                or official_host.endswith(f".{probed_host}")
            )
            result = (
                "confirmed_official"
                if same_as_official and not _is_ats_platform_host(probed_host)
                else "confirmed_platform"
            )
            tail = f" after redirect to {final_url}" if redirected else ""
            qualifier = (
                " (treated as a platform listing)"
                if result == "confirmed_platform"
                else " (company's official domain)"
            )
            return {
                "status": result,
                "final_url": final_url,
                "notes": (
                    f"HTTP {status}{tail}. Served from "
                    f"{probed_host or 'an unknown host'}{qualifier}."
                ),
            }
        if status in (404, 410):
            return {
                "status": "not_found_official",
                "final_url": final_url,
                "notes": f"HTTP {status} - the listing page appears to be gone.",
            }
        return {
            "status": "unable_to_verify",
            "final_url": final_url,
            "notes": f"HTTP {status} - inconclusive.",
        }
    except httpx.HTTPError as err:
        return {
            "status": "unable_to_verify",
            "final_url": None,
            "notes": f"Request failed: {err}",
        }


def _result_from_probe(status: str) -> str:
    if status in ("working", "redirected"):
        return "confirmed"
    if status == "broken":
        return "not_found"
    return "uncertain"


@dataclass
class RecheckOutcome:
    verification: dict[str, Any]
    job_status: str
    history: dict[str, Any]


def _fresh_verification(job: Mapping[str, Any], ts: str) -> dict[str, Any]:
    return {
        "job_id": job["id"],
        "company_website_url": job.get("official_company_website_url", ""),
        "website_status": "not_checked",
        "careers_page_url": job.get("official_careers_url", ""),
        "careers_status": "not_checked",
        "careers_discovery_method": "",
        "careers_evidence_url": "",
        "exact_job_status": "not_checked",
        "exact_job_url": job.get("exact_official_job_url", ""),
        "deadline_status": job.get("deadline_status", "not_specified"),
        "job_status": job.get("job_status", "open"),
        "application_link_status": "not_checked",
        "confidence_score": 0,
        "confidence_breakdown": {},
        "notes": "",
        "checked_at": None,
        "verified_at": None,
        "updated_at": ts,
    }


def run_manual_recheck(
    job: Mapping[str, Any],
    current: Mapping[str, Any] | None,
    *,
    client: httpx.Client,
    now_fn: Callable[[], datetime] = lambda: datetime.now(UTC),
    timeout_ms: int = TIMEOUT_MS,
) -> RecheckOutcome:
    """One bounded, honest recheck of a single job row."""
    now = now_fn()
    ts = _now_iso(now)
    timeout = httpx.Timeout(timeout_ms / 1000)
    verification: dict[str, Any] = (
        dict(current) if current is not None else _fresh_verification(job, ts)
    )

    verification["deadline_status"] = deadline_status_for(job.get("closing_date"), now)

    # Website probe (only when a company website URL is stored).
    website_url = verification.get("company_website_url") or ""
    if website_url:
        verification["website_status"] = _result_from_probe(
            _probe(client, website_url, timeout)["status"]
        )

    # Careers page probe (only when a careers URL is stored).
    careers_url = verification.get("careers_page_url") or ""
    if careers_url:
        verification["careers_status"] = _result_from_probe(
            _probe(client, careers_url, timeout)["status"]
        )

    # Exact official job listing probe.
    exact_url = verification.get("exact_job_url") or ""
    if exact_url:
        exact = _probe_exact_job(
            client,
            exact_url,
            verification.get("company_website_url")
            or job.get("official_company_website_url", ""),
            timeout,
        )
        verification["exact_job_status"] = exact["status"]

    # Application link probe (the primary reachability signal for ATS listings).
    target = job.get("original_url") or job.get("application_url") or ""
    if not target:
        verification["application_link_status"] = "not_checked"
        verification["checked_at"] = ts
        verification["notes"] = (
            "Sample listing - no source URL exists, so nothing could be fetched."
            if job.get("is_sample")
            else "No source or application URL is stored for this job, so nothing could be fetched."
        )
        history = {
            "job_id": job["id"],
            "check_type": "application_link",
            "result": "not_checked",
            "evidence_url": "",
            "notes": verification["notes"],
            "source": "manual_recheck",
            "created_at": ts,
        }
    else:
        probe = _probe(client, target, timeout)
        verification["application_link_status"] = probe["status"]
        verification["checked_at"] = ts
        verification["notes"] = probe["notes"]
        http_status = probe["http_status"]
        http_label = http_status if http_status is not None else "n/a"
        history = {
            "job_id": job["id"],
            "check_type": "application_link",
            "result": _result_from_probe(probe["status"]),
            "evidence_url": target,
            "notes": f"{probe['notes']} HTTP status: {http_label}.",
            "source": "manual_recheck",
            "created_at": ts,
        }

    # Derive job status AFTER the application-link probe so the "broken link ->
    # unknown" rule sees the probe result. Only a passed closing date closes it.
    job_status = derive_job_status_after_check(
        job.get("job_status", "open"),
        verification["application_link_status"],
        job.get("closing_date"),
        now,
    )
    verification["job_status"] = job_status

    breakdown = compute_confidence(
        verification, {"job_status": job_status}, now.timestamp() * 1000.0
    )
    verification["confidence_breakdown"] = breakdown
    verification["confidence_score"] = breakdown["total"]
    verification["updated_at"] = ts

    return RecheckOutcome(verification=verification, job_status=job_status, history=history)
