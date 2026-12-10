"""Closing-date expiry and post-check job status.

Parity with ``src/features/verification/deadline.ts``. ``jobs.closing_date`` is a
calendar date (``YYYY-MM-DD``) exactly as the employer published it. Two rules
keep the transition honest and stable:

1. **Date-only comparison in UTC** — a listing is expired only once the UTC
   calendar date is strictly after its published closing day, so a job is never
   closed before its closing day has finished and the result never depends on
   the host timezone.
2. **Only a published closing date can expire a job** — a failed/transient URL
   probe never does; at most it marks a job ``unknown``.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime

__all__ = [
    "deadline_status_for",
    "derive_job_status_after_check",
    "is_closing_date_passed",
    "job_is_expired",
    "utc_date_key",
]

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def utc_date_key(now: datetime) -> str:
    """UTC calendar key (``YYYY-MM-DD``) of an instant (mirrors ``toISOString().slice(0,10)``)."""
    return now.astimezone(UTC).isoformat()[:10]


def is_closing_date_passed(closing_date: str | None, now: datetime | None = None) -> bool:
    """True when a well-formed published closing date is strictly before today (UTC)."""
    if not closing_date:
        return False
    if not _DATE_RE.match(closing_date):
        return False  # unusable value -> never expire
    now = now or datetime.now(UTC)
    return closing_date < utc_date_key(now)


def deadline_status_for(closing_date: str | None, now: datetime | None = None) -> str:
    """``not_specified`` / ``valid`` / ``expired`` for a stored closing date."""
    if not closing_date or not _DATE_RE.match(closing_date):
        return "not_specified"
    return "expired" if is_closing_date_passed(closing_date, now) else "valid"


def job_is_expired(closing_date: str | None, now: datetime | None = None) -> bool:
    """Query-time expiry check: the published closing date has passed."""
    return is_closing_date_passed(closing_date, now)


def derive_job_status_after_check(
    current: str,
    application_link_status: str,
    closing_date: str | None,
    now: datetime | None = None,
) -> str:
    """Honest job status after a recheck, in priority order (mirrors deadline.ts).

    1. a passed published closing date -> ``closed`` (confirmed by the source);
    2. a broken application link -> ``unknown`` (a failed probe never closes a
       job — the page may be down, redirected or temporarily unreachable);
    3. otherwise the status we already had.
    """
    if is_closing_date_passed(closing_date, now):
        return "closed"
    if application_link_status == "broken":
        return "unknown"
    return current
