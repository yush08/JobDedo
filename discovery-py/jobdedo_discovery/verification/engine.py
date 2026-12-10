"""Post-ingestion verification driver — parity with ``verifyNewJobs`` in
``src/features/discovery/pipeline.ts``.

For each newly-created job (bounded by ``verify_limit``) it runs one honest
recheck, derives the verification status from fresh evidence, and persists the
verification record, an append-only history entry, and the job's verification
fields. A failed probe never aborts the run and never closes a job: the listing
stays persisted exactly as discovered.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Mapping, Sequence
from datetime import UTC, datetime
from typing import Any, Protocol

import httpx

from .confidence import compute_confidence, derive_verification_status
from .recheck import run_manual_recheck

__all__ = ["VerificationStore", "verify_new_jobs"]

logger = logging.getLogger("jobdedo_discovery")


class VerificationStore(Protocol):
    def get_verification(self, job_id: str) -> Mapping[str, Any] | None: ...
    def save_verification(self, record: Mapping[str, Any]) -> None: ...
    def append_verification_history(self, entry: Mapping[str, Any]) -> None: ...
    def update_job_verification_fields(
        self, job_id: str, fields: Mapping[str, Any]
    ) -> None: ...


def _now_iso(now: datetime) -> str:
    return now.astimezone(UTC).isoformat().replace("+00:00", "Z")


def verify_new_jobs(
    jobs: Sequence[Mapping[str, Any]],
    store: VerificationStore,
    *,
    client: httpx.Client,
    limit: int,
    now_fn: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> int:
    """Verify up to ``limit`` newly-created jobs; returns the number verified."""
    if limit <= 0:
        return 0
    verified = 0
    for job in jobs[:limit]:
        job_id = str(job.get("id", ""))
        if not job_id:
            continue
        try:
            current = store.get_verification(job_id)
            outcome = run_manual_recheck(job, current, client=client, now_fn=now_fn)
            breakdown = compute_confidence(
                outcome.verification,
                {"job_status": outcome.job_status},
                now_fn().timestamp() * 1000.0,
            )
            status = derive_verification_status(
                job_status=outcome.job_status,
                deadline_status=outcome.verification["deadline_status"],
                confidence=breakdown["total"],
            )
            record = dict(outcome.verification)
            record["confidence_breakdown"] = breakdown
            record["confidence_score"] = breakdown["total"]
            record["job_status"] = outcome.job_status
            record["updated_at"] = _now_iso(now_fn())

            store.save_verification(record)
            store.append_verification_history(outcome.history)
            store.update_job_verification_fields(
                job_id,
                {
                    "verification_status": status,
                    "verification_confidence": breakdown["total"],
                    "last_checked_at": record.get("checked_at"),
                    "last_verified_at": record.get("checked_at") if status == "VERIFIED" else None,
                    "job_status": outcome.job_status,
                    "deadline_status": outcome.verification["deadline_status"],
                },
            )
            verified += 1
        except Exception as error:  # noqa: BLE001 - a bad probe must not abort the run
            logger.warning("verification for job %s failed: %s", job_id, error)
    return verified
