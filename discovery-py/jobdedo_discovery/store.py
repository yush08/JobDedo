"""Job stores: an in-memory store (tests + ``--dry-run``) and a Supabase store.

The Supabase store writes ONLY to the columns that exist in the migrated schema
(``supabase/migrations``) and upserts jobs idempotently on ``dedupe_key`` with
PostgREST ``resolution=merge-duplicates``. It never issues a DELETE and never
touches rows other than the ones this run discovered — preserving user data and
staying byte-compatible with the TypeScript writer's column contract.

Live Supabase persistence requires ``SUPABASE_URL`` + ``SUPABASE_SERVICE_ROLE_KEY``;
the request shaping (endpoints, upsert headers, column projection, the absence
of any DELETE) is unit-tested with a mocked transport in ``tests/test_store.py``.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Protocol
from urllib.parse import quote

import httpx

from .ingest import JobRow
from .models import JobDraft
from .normalize import slug

__all__ = ["InMemoryJobStore", "JobStore", "SupabaseJobStore"]

# Exactly the columns present on `jobs` after all migrations (init_schema +
# discovery_ingestion). The local-store Job carries extra M3 verification-URL
# fields that live in the separate `job_verifications` table, so they are
# projected out before writing to Supabase.
_JOB_DB_COLUMNS = (
    "id", "company_id", "source_id", "title", "role_tags", "description", "city",
    "country", "location_text", "work_model", "employment_type", "experience_level",
    "salary_min", "salary_max", "salary_currency", "salary_period", "stipend_amount",
    "duration_days", "skills", "requirements", "original_url", "canonical_url",
    "application_url", "source_job_id", "dedupe_key", "source_links", "posted_at",
    "closing_date", "first_discovered_at", "last_discovered_at", "last_discovery_run_id",
    "last_checked_at", "last_verified_at", "next_check_at", "verification_status",
    "verification_confidence", "job_status", "is_sample", "created_at", "updated_at",
)
_JOB_INT_COLUMNS = ("salary_min", "salary_max", "stipend_amount", "duration_days")

# Columns on `job_verifications` (init_schema). The confidence_breakdown is jsonb.
_VERIFICATION_DB_COLUMNS = (
    "job_id", "company_website_url", "website_status", "careers_page_url", "careers_status",
    "careers_discovery_method", "careers_evidence_url", "exact_job_status", "exact_job_url",
    "deadline_status", "job_status", "application_link_status", "confidence_score",
    "confidence_breakdown", "notes", "checked_at", "verified_at", "updated_at",
)
_HISTORY_DB_COLUMNS = (
    "job_id", "check_type", "result", "evidence_url", "notes", "source", "created_at",
)
# `deadline_status` lives on job_verifications, NOT on jobs — drop it from the jobs patch.
_JOB_VERIFICATION_FIELD_COLUMNS = (
    "verification_status", "verification_confidence", "last_checked_at",
    "last_verified_at", "job_status",
)


class JobStore(Protocol):
    def existing_jobs(self) -> list[JobRow]: ...
    def company_name_by_id(self) -> Mapping[str, str]: ...
    def ensure_company(self, name: str, *, dry_run: bool = False) -> str: ...
    def ensure_source(self, draft: JobDraft, *, dry_run: bool = False) -> str | None: ...
    def persist(self, row: JobRow, *, is_new: bool) -> None: ...
    def checkpoint(self, source_key: str, *, run_id: str, at: str) -> None: ...
    def get_verification(self, job_id: str) -> Mapping[str, Any] | None: ...
    def save_verification(self, record: Mapping[str, Any]) -> None: ...
    def append_verification_history(self, entry: Mapping[str, Any]) -> None: ...
    def update_job_verification_fields(
        self, job_id: str, fields: Mapping[str, Any]
    ) -> None: ...

    # --- semantic matching (Phase: production semantic_score) ------------- #
    def get_profile(self) -> Mapping[str, Any] | None:
        """Return the single candidate profile shaped for embedding (skills,
        projects, experiences) plus its ``id``, or None when none exists."""
        ...

    def open_jobs(self) -> list[JobRow]:
        """All jobs that are still open (not closed) — used by rescore."""
        ...

    def get_latest_match(self, job_id: str) -> Mapping[str, Any] | None:
        """The latest ``job_matches`` row for a job, or None."""
        ...

    def set_semantic_score(
        self, job_id: str, *, profile_id: str, semantic_score: float
    ) -> str:
        """Write ``semantic_score`` to the job's match row: update the latest
        row if one exists, else insert a new row (rule ``score`` from the table
        default). Returns ``"updated"`` or ``"inserted"``."""
        ...


# --------------------------------------------------------------------------- #
# In-memory                                                                   #
# --------------------------------------------------------------------------- #


class InMemoryJobStore:
    """Deterministic store for tests and ``--dry-run`` (no external I/O)."""

    def __init__(
        self,
        jobs: Sequence[JobRow] | None = None,
        companies: Mapping[str, str] | None = None,
        *,
        profile: Mapping[str, Any] | None = None,
        matches: Sequence[Mapping[str, Any]] | None = None,
    ) -> None:
        self._jobs: list[JobRow] = [dict(job) for job in (jobs or [])]
        self._companies: dict[str, str] = dict(companies or {})
        self._company_id_by_slug: dict[str, str] = {
            slug(name): cid for cid, name in self._companies.items()
        }
        self._sources: dict[str, str] = {}
        self.checkpoints: dict[str, dict[str, str]] = {}
        self.verifications: dict[str, dict[str, Any]] = {}
        self.history: list[dict[str, Any]] = []
        self._profile: dict[str, Any] | None = dict(profile) if profile is not None else None
        # job_id -> match row (one live row per job, mirroring job_matches).
        self.matches: dict[str, dict[str, Any]] = {
            str(m["job_id"]): dict(m) for m in (matches or []) if m.get("job_id")
        }
        self._counter = 0

    def _next_id(self, prefix: str) -> str:
        self._counter += 1
        return f"{prefix}-{self._counter:04d}"

    def existing_jobs(self) -> list[JobRow]:
        return self._jobs

    def company_name_by_id(self) -> Mapping[str, str]:
        return self._companies

    def ensure_company(self, name: str, *, dry_run: bool = False) -> str:
        key = slug(name)
        existing = self._company_id_by_slug.get(key)
        if existing is not None:
            return existing
        company_id = self._next_id("company")
        self._company_id_by_slug[key] = company_id
        self._companies[company_id] = name
        return company_id

    def ensure_source(self, draft: JobDraft, *, dry_run: bool = False) -> str | None:
        existing = self._sources.get(draft.source_key)
        if existing is not None:
            return existing
        source_id = self._next_id("source")
        self._sources[draft.source_key] = source_id
        return source_id

    def persist(self, row: JobRow, *, is_new: bool) -> None:
        for index, job in enumerate(self._jobs):
            if job.get("id") == row.get("id"):
                self._jobs[index] = row
                return
        self._jobs.append(row)

    def checkpoint(self, source_key: str, *, run_id: str, at: str) -> None:
        self.checkpoints[source_key] = {"run_id": run_id, "at": at}

    # --- verification ---------------------------------------------------- #

    def get_verification(self, job_id: str) -> Mapping[str, Any] | None:
        return self.verifications.get(job_id)

    def save_verification(self, record: Mapping[str, Any]) -> None:
        self.verifications[str(record["job_id"])] = dict(record)

    def append_verification_history(self, entry: Mapping[str, Any]) -> None:
        self.history.append(dict(entry))

    def update_job_verification_fields(self, job_id: str, fields: Mapping[str, Any]) -> None:
        for job in self._jobs:
            if job.get("id") == job_id:
                job.update(fields)
                return

    # --- semantic matching ----------------------------------------------- #

    def get_profile(self) -> Mapping[str, Any] | None:
        return self._profile

    def open_jobs(self) -> list[JobRow]:
        # Mirror SupabaseJobStore.open_jobs: exclude closed and sample rows.
        return [
            job
            for job in self._jobs
            if job.get("job_status") != "closed" and not job.get("is_sample")
        ]

    def get_latest_match(self, job_id: str) -> Mapping[str, Any] | None:
        return self.matches.get(str(job_id))

    def set_semantic_score(
        self, job_id: str, *, profile_id: str, semantic_score: float
    ) -> str:
        key = str(job_id)
        existing = self.matches.get(key)
        if existing is not None:
            existing["semantic_score"] = semantic_score
            return "updated"
        self._counter += 1
        self.matches[key] = {
            "id": f"match-{self._counter:04d}",
            "job_id": key,
            "profile_id": profile_id,
            "score": 0,
            "semantic_score": semantic_score,
        }
        return "inserted"


# --------------------------------------------------------------------------- #
# Supabase (PostgREST)                                                        #
# --------------------------------------------------------------------------- #


def project_job_for_db(row: JobRow) -> dict[str, Any]:
    """Keep only real DB columns; coerce money/duration to integers."""
    projected: dict[str, Any] = {k: row[k] for k in _JOB_DB_COLUMNS if k in row}
    for column in _JOB_INT_COLUMNS:
        value = projected.get(column)
        if value is not None:
            projected[column] = int(value)
    return projected


class SupabaseJobStore:
    """Persist discovery results to Supabase via the PostgREST API."""

    def __init__(
        self, url: str, service_role_key: str, *, client: httpx.Client | None = None
    ) -> None:
        if not url or not service_role_key:
            raise ValueError("SupabaseJobStore requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY")
        self._base = url.rstrip("/") + "/rest/v1"
        self._client = client or httpx.Client(
            headers={
                "apikey": service_role_key,
                "Authorization": f"Bearer {service_role_key}",
                "Content-Type": "application/json",
            },
            timeout=httpx.Timeout(20.0),
        )
        self._company_id_by_slug: dict[str, str] = {}
        self._companies: dict[str, str] = {}
        self._source_id_by_key: dict[str, str] = {}

    def existing_jobs(self) -> list[JobRow]:
        select = ",".join(_JOB_DB_COLUMNS)
        response = self._client.get(
            f"{self._base}/jobs", params={"is_sample": "eq.false", "select": select}
        )
        response.raise_for_status()
        data = response.json()
        return list(data) if isinstance(data, list) else []

    def company_name_by_id(self) -> Mapping[str, str]:
        response = self._client.get(f"{self._base}/companies", params={"select": "id,name"})
        response.raise_for_status()
        for record in response.json():
            cid, name = record["id"], record["name"]
            self._companies[cid] = name
            self._company_id_by_slug[slug(name)] = cid
        return self._companies

    def ensure_company(self, name: str, *, dry_run: bool = False) -> str:
        key = slug(name)
        cached = self._company_id_by_slug.get(key)
        if cached is not None:
            return cached
        if dry_run:
            placeholder = f"dry-run-company-{key or 'unknown'}"
            self._company_id_by_slug[key] = placeholder
            return placeholder
        found = self._client.get(
            f"{self._base}/companies", params={"name": f"eq.{name}", "select": "id", "limit": "1"}
        )
        found.raise_for_status()
        rows = found.json()
        if rows:
            company_id = str(rows[0]["id"])
        else:
            created = self._client.post(
                f"{self._base}/companies",
                params={"select": "id"},
                headers={"Prefer": "return=representation"},
                json={"name": name},
            )
            created.raise_for_status()
            company_id = str(created.json()[0]["id"])
        self._company_id_by_slug[key] = company_id
        self._companies[company_id] = name
        return company_id

    def ensure_source(self, draft: JobDraft, *, dry_run: bool = False) -> str | None:
        cached = self._source_id_by_key.get(draft.source_key)
        if cached is not None:
            return cached
        if dry_run:
            return None
        found = self._client.get(
            f"{self._base}/job_sources",
            params={"key": f"eq.{draft.source_key}", "select": "id", "limit": "1"},
        )
        found.raise_for_status()
        rows = found.json()
        if rows:
            source_id = str(rows[0]["id"])
        else:
            created = self._client.post(
                f"{self._base}/job_sources",
                params={"select": "id"},
                headers={"Prefer": "return=representation,resolution=merge-duplicates"},
                json={
                    "key": draft.source_key,
                    "name": draft.source_name,
                    "base_url": draft.source_base_url,
                    "kind": draft.source_kind,
                    "enabled": True,
                },
            )
            created.raise_for_status()
            source_id = str(created.json()[0]["id"])
        self._source_id_by_key[draft.source_key] = source_id
        return source_id

    def persist(self, row: JobRow, *, is_new: bool) -> None:
        # Idempotent upsert on the dedupe_key unique index — merge-duplicates so
        # a re-run updates in place instead of inserting a duplicate. Never a DELETE.
        payload = project_job_for_db(row)
        response = self._client.post(
            f"{self._base}/jobs",
            params={"on_conflict": "dedupe_key"},
            headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
            json=payload,
        )
        response.raise_for_status()

    def checkpoint(self, source_key: str, *, run_id: str, at: str) -> None:
        # Best-effort source health update; a missing column/table must not fail
        # the run, but we log rather than swallow silently.
        try:
            response = self._client.patch(
                f"{self._base}/job_sources",
                params={"key": f"eq.{source_key}"},
                headers={"Prefer": "return=minimal"},
                json={"last_run_at": at, "last_status": "success"},
            )
            response.raise_for_status()
        except httpx.HTTPError as error:  # pragma: no cover - network dependent
            import logging

            logging.getLogger("jobdedo_discovery").warning(
                "checkpoint update for source %r failed: %s", source_key, error
            )

    # --- verification ---------------------------------------------------- #

    def get_verification(self, job_id: str) -> Mapping[str, Any] | None:
        select = ",".join(_VERIFICATION_DB_COLUMNS)
        response = self._client.get(
            f"{self._base}/job_verifications",
            params={"job_id": f"eq.{job_id}", "select": select, "limit": "1"},
        )
        response.raise_for_status()
        rows = response.json()
        return rows[0] if rows else None

    def save_verification(self, record: Mapping[str, Any]) -> None:
        # Idempotent upsert on the job_id unique index. Never a DELETE.
        payload = {k: record[k] for k in _VERIFICATION_DB_COLUMNS if k in record}
        if payload.get("confidence_score") is not None:
            payload["confidence_score"] = float(payload["confidence_score"])
        response = self._client.post(
            f"{self._base}/job_verifications",
            params={"on_conflict": "job_id"},
            headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
            json=payload,
        )
        response.raise_for_status()

    def append_verification_history(self, entry: Mapping[str, Any]) -> None:
        # Append-only: a plain INSERT, never an upsert or delete.
        payload = {k: entry[k] for k in _HISTORY_DB_COLUMNS if k in entry}
        response = self._client.post(
            f"{self._base}/job_verification_history",
            headers={"Prefer": "return=minimal"},
            json=payload,
        )
        response.raise_for_status()

    def update_job_verification_fields(self, job_id: str, fields: Mapping[str, Any]) -> None:
        payload = {
            k: fields[k]
            for k in _JOB_VERIFICATION_FIELD_COLUMNS
            if k in fields and fields[k] is not None
        }
        if "verification_confidence" in payload:
            payload["verification_confidence"] = float(payload["verification_confidence"])
        if not payload:
            return
        response = self._client.patch(
            f"{self._base}/jobs",
            params={"id": f"eq.{job_id}"},
            headers={"Prefer": "return=minimal"},
            json=payload,
        )
        response.raise_for_status()

    # --- semantic matching ----------------------------------------------- #

    def get_profile(self) -> Mapping[str, Any] | None:
        found = self._client.get(
            f"{self._base}/profiles", params={"select": "id", "limit": "1"}
        )
        found.raise_for_status()
        rows = found.json()
        if not rows:
            return None
        profile_id = str(rows[0]["id"])

        def children(table: str, select: str) -> list[dict[str, Any]]:
            resp = self._client.get(
                f"{self._base}/{table}",
                params={"profile_id": f"eq.{profile_id}", "select": select},
            )
            resp.raise_for_status()
            data = resp.json()
            return list(data) if isinstance(data, list) else []

        return {
            "id": profile_id,
            "skills": children("candidate_skills", "name"),
            "projects": children("projects", "title,description,technologies"),
            "experiences": children("experiences", "role,organization,responsibilities,achievements"),
        }

    def open_jobs(self) -> list[JobRow]:
        select = ",".join(_JOB_DB_COLUMNS)
        response = self._client.get(
            f"{self._base}/jobs",
            params={"job_status": "eq.open", "is_sample": "eq.false", "select": select},
        )
        response.raise_for_status()
        data = response.json()
        return list(data) if isinstance(data, list) else []

    def get_latest_match(self, job_id: str) -> Mapping[str, Any] | None:
        response = self._client.get(
            f"{self._base}/job_matches",
            params={
                "job_id": f"eq.{job_id}",
                "select": "id,score,semantic_score",
                "order": "created_at.desc",
                "limit": "1",
            },
        )
        response.raise_for_status()
        rows = response.json()
        return rows[0] if rows else None

    def set_semantic_score(
        self, job_id: str, *, profile_id: str, semantic_score: float
    ) -> str:
        value = round(float(semantic_score), 2)
        existing = self.get_latest_match(job_id)
        if existing is not None and existing.get("id") is not None:
            # Update only semantic_score; never touch the rule `score`.
            response = self._client.patch(
                f"{self._base}/job_matches",
                params={"id": f"eq.{existing['id']}"},
                headers={"Prefer": "return=minimal"},
                json={"semantic_score": value},
            )
            response.raise_for_status()
            return "updated"
        # Insert a new row; rule `score` defaults to 0 at the DB (the app
        # recomputes it live). merge-duplicates guards a concurrent insert.
        response = self._client.post(
            f"{self._base}/job_matches",
            params={"on_conflict": "job_id"},
            headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
            json={"job_id": str(job_id), "profile_id": str(profile_id), "semantic_score": value},
        )
        response.raise_for_status()
        return "inserted"

    def close(self) -> None:
        self._client.close()


def _encode(value: str) -> str:  # pragma: no cover - reserved for future filters
    return quote(value, safe="")
