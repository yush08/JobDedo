"""Honest, bounded verification engine for discovered jobs.

Parity with ``src/features/verification/*`` — probes real URLs, scores
confidence explainably, and never lets a transient failure close a job.
"""

from __future__ import annotations

from .confidence import (
    compute_confidence,
    derive_verification_status,
    interpret_confidence,
)
from .deadline import (
    deadline_status_for,
    derive_job_status_after_check,
    is_closing_date_passed,
    job_is_expired,
    utc_date_key,
)
from .engine import VerificationStore, verify_new_jobs
from .recheck import RecheckOutcome, run_manual_recheck

__all__ = [
    "RecheckOutcome",
    "VerificationStore",
    "compute_confidence",
    "deadline_status_for",
    "derive_job_status_after_check",
    "derive_verification_status",
    "interpret_confidence",
    "is_closing_date_passed",
    "job_is_expired",
    "run_manual_recheck",
    "utc_date_key",
    "verify_new_jobs",
]
