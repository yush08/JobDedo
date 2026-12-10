"""Explainable verification confidence (0-100) and status derivation.

Parity with ``src/features/verification/confidence.ts``. This is JobDedo's own
internal confidence estimate, NOT a guarantee. Hard rule: a closed job or an
expired/INVALID record can never reach the 85+ "strong evidence" band regardless
of arithmetic.

Components (spec section 8):
    official source confirmation     30
    application link status          20
    active job status                20
    company identity                 15
    description/contact consistency  10
    freshness                         5
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Any

__all__ = [
    "ConfidenceBand",
    "compute_confidence",
    "derive_verification_status",
    "interpret_confidence",
]

ConfidenceBand = str  # "strong" | "review" | "unverified"

_EXACT_JOB_POINTS: dict[str, int] = {
    "confirmed_official": 30,
    "confirmed_platform": 16,
    "not_found_official": 0,
    "conflicting": 0,
    "unable_to_verify": 0,
    "not_checked": 0,
}
_LINK_POINTS: dict[str, int] = {
    "working": 20,
    "redirected": 14,
    "broken": 0,
    "unable_to_check": 4,
    "not_checked": 0,
}
_WEBSITE_POINTS: dict[str, int] = {
    "confirmed": 15,
    "uncertain": 8,
    "not_found": 0,
    "failed": 2,
    "conflict": 0,
    "not_checked": 0,
}


def _active_status_points(job_status: str, deadline: str) -> int:
    if job_status == "closed":
        return 0
    if deadline == "expired":
        return 0
    if job_status == "open":
        if deadline == "valid":
            return 20
        if deadline == "not_specified":
            return 16
        return 10  # uncertain
    return 6  # unknown


def _content_consistency_points(
    careers_page_url: str, careers_evidence_url: str, careers_discovery_method: str
) -> int:
    has_evidence = bool(careers_evidence_url and careers_discovery_method)
    has_careers = bool(careers_page_url)
    if has_evidence and has_careers:
        return 10
    if has_careers or has_evidence:
        return 6
    return 0


def _parse_epoch_ms(value: str | None) -> float | None:
    """``new Date(value).getTime()`` — None/invalid -> None (treated as NaN)."""
    if not value:
        return None
    raw = value.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(raw).timestamp() * 1000.0
    except ValueError:
        return None


def _freshness_points(last_checked_at: str | None, now_ms: float) -> int:
    t = _parse_epoch_ms(last_checked_at)
    if t is None:
        return 0
    hours = (now_ms - t) / 3_600_000
    if hours <= 24:
        return 5
    if hours <= 72:
        return 3
    if hours <= 168:
        return 1
    return 0


def compute_confidence(
    verification: Mapping[str, Any],
    job: Mapping[str, Any] | None = None,
    now_ms: float | None = None,
) -> dict[str, float]:
    """Explainable confidence breakdown. ``job.job_status`` overrides when given."""
    now_ms = datetime.now().timestamp() * 1000.0 if now_ms is None else now_ms
    job_status = (job or {}).get("job_status") or verification.get("job_status") or "open"
    deadline_status = verification.get("deadline_status", "not_specified")

    breakdown: dict[str, float] = {
        "official_source": _EXACT_JOB_POINTS.get(verification.get("exact_job_status", ""), 0),
        "application_link": _LINK_POINTS.get(verification.get("application_link_status", ""), 0),
        "active_status": _active_status_points(job_status, deadline_status),
        "company_identity": _WEBSITE_POINTS.get(verification.get("website_status", ""), 0),
        "content_consistency": _content_consistency_points(
            verification.get("careers_page_url", ""),
            verification.get("careers_evidence_url", ""),
            verification.get("careers_discovery_method", ""),
        ),
        "freshness": _freshness_points(verification.get("checked_at"), now_ms),
        "total": 0,
    }

    total = (
        breakdown["official_source"]
        + breakdown["application_link"]
        + breakdown["active_status"]
        + breakdown["company_identity"]
        + breakdown["content_consistency"]
        + breakdown["freshness"]
    )
    # Hard caps: numbers cannot launder a bad record into "strong evidence".
    if job_status == "closed" or deadline_status == "expired":
        total = min(total, 64)
    breakdown["total"] = max(0, min(100, total))
    return breakdown


def interpret_confidence(score: float) -> dict[str, str]:
    """Band + label + description for a confidence score (mirrors confidence.ts)."""
    if score >= 85:
        return {
            "band": "strong",
            "label": "Strong evidence",
            "description": (
                "Multiple independent checks line up. Still an estimate, not a guarantee."
            ),
        }
    if score >= 65:
        return {
            "band": "review",
            "label": "Needs review",
            "description": "Some checks passed, but evidence is incomplete.",
        }
    return {
        "band": "unverified",
        "label": "Unverified",
        "description": "Little or no confirming evidence has been collected yet.",
    }


def derive_verification_status(
    *,
    job_status: str,
    deadline_status: str,
    confidence: float,
    confirmation_invalid: bool = False,
) -> str:
    """UI verification status; INVALID/CLOSED/EXPIRED always beat the numeric score."""
    if confirmation_invalid:
        return "INVALID"
    if job_status == "closed" or deadline_status == "expired":
        return "CLOSED"
    if confidence >= 85:
        return "VERIFIED"
    if confidence >= 65:
        return "NEEDS_REVIEW"
    return "UNVERIFIED"
