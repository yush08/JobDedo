"""Honest draft models — parity with ``src/features/discovery/types.ts``.

``JobDraft`` is the single normalisation target: every source adapter maps its
raw payload into this shape, and the data layer persists it. Fields a source
does not publish stay empty (``""``), ``null`` or ``unknown`` — a draft never
contains an invented deadline, salary, link, company or eligibility claim.

Field-for-field contract (types.ts:21-78):

- missing salary          -> ``salary_min``/``salary_max`` = ``None``
- missing deadline        -> ``closing_date`` = ``None`` (never invented)
- missing application URL -> ``application_url`` = ``""``
- missing work model      -> ``unknown`` (honesty sentinel, never a guessed ``onsite``)
- missing employment type / experience level -> ``unknown``
- missing company name    -> **not allowed**: ``name`` is required, adapters
  must derive it from the source or fail validation (never invented)

``extra="forbid"`` enforces "no fields beyond the TypeScript contract".
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

# Unions copied from src/types/index.ts (EMPLOYMENT_TYPES, WORK_MODELS,
# EXPERIENCE_LEVELS — all include the `unknown` honesty sentinel) and the
# literal unions from discovery/types.ts (source_kind, salary_period).
EmploymentType = Literal[
    "internship", "full_time", "part_time", "contract", "freelance", "unknown"
]
WorkModel = Literal["remote", "hybrid", "onsite", "unknown"]
ExperienceLevel = Literal[
    "student", "fresher", "entry_level", "0_1_years", "1_2_years", "custom", "unknown"
]
SalaryPeriod = Literal["month", "year", "one_time"]
SourceKind = Literal["job_board", "company_careers", "ats_api", "feed"]


class JobRequirements(BaseModel):
    """``JobRequirements`` (types/index.ts:336-344). Unpublished parts stay empty."""

    model_config = ConfigDict(extra="forbid")

    required_skills: list[str] = Field(default_factory=list)
    preferred_skills: list[str] = Field(default_factory=list)
    responsibilities: list[str] = Field(default_factory=list)
    eligibility: str = ""
    experience_text: str = ""
    benefits: list[str] = Field(default_factory=list)
    about_company: str = ""


class CompanyDraft(BaseModel):
    """Company identity as published by a source (types.ts:21-32).

    ``name`` is required — a draft never invents a company. The remaining
    fields default to ``""`` because most sources publish none of them.
    """

    model_config = ConfigDict(extra="forbid")

    name: str
    domain: str = ""
    official_website_url: str = ""
    careers_page_url: str = ""
    industry: str = ""


class JobDraft(BaseModel):
    """Single normalisation target (types.ts:34-78) with honest defaults.

    Required fields are the ones TypeScript validation rejects when missing
    (adapter tests: listings with no id, title or URL are rejected). All
    unpublished content defaults to the honest empty value.
    """

    model_config = ConfigDict(extra="forbid")

    # Source identity (types.ts:36-44) — required for dedupe.
    source_key: str
    source_name: str
    source_base_url: str
    source_kind: SourceKind
    source_job_id: str

    company: CompanyDraft
    title: str
    description: str = ""
    city: str = ""
    country: str = ""
    location_text: str = ""
    work_model: WorkModel = "unknown"
    employment_type: EmploymentType = "unknown"
    experience_level: ExperienceLevel = "unknown"
    role_tags: list[str] = Field(default_factory=list)
    skills: list[str] = Field(default_factory=list)
    requirements: JobRequirements = Field(default_factory=JobRequirements)

    # Money / duration — null when the source publishes none (never invented).
    salary_min: float | None = None
    salary_max: float | None = None
    salary_currency: str = ""
    # Parity: adapters/shared.ts:131 falls back to "month" when no pay info
    # is published; the amounts above stay null, only the period has a value.
    salary_period: SalaryPeriod = "month"
    stipend_amount: float | None = None
    duration_days: int | None = None

    # Links — original exactly as published, canonical for dedupe.
    original_url: str
    canonical_url: str = ""
    application_url: str = ""

    # Timestamps — null unless the source published them.
    posted_at: str | None = None
    closing_date: str | None = None


__all__ = [
    "CompanyDraft",
    "EmploymentType",
    "ExperienceLevel",
    "JobDraft",
    "JobRequirements",
    "SalaryPeriod",
    "SourceKind",
    "WorkModel",
]
