"""Raw-payload guards + shared draft assembly — parity with
``src/features/discovery/adapters/shared.ts``.

Field inference only ever looks at text the source published; anything the text
does not support stays ``unknown`` / ``None`` / ``""``.
"""

from __future__ import annotations

import math
from typing import TYPE_CHECKING

from ..models import CompanyDraft, EmploymentType, JobDraft, JobRequirements, WorkModel
from ..normalize import (
    canonicalize_url,
    employment_type_from_text,
    experience_level_from_text,
    extract_role_tags,
    extract_skills,
    parse_compensation,
    parse_description_sections,
    parse_duration_days,
    split_location,
)
from ..nlp.skills import canonicalize_skills, extract_skills_nlp

if TYPE_CHECKING:
    pass

__all__ = [
    "as_num",
    "as_record",
    "as_str",
    "assemble_draft",
    "error_message",
    "js_number_to_string",
]


def as_str(value: object) -> str | None:
    """Trimmed string, or None when the field is missing/empty/not a string."""
    if not isinstance(value, str):
        return None
    trimmed = value.strip()
    return trimmed if trimmed else None


def as_num(value: object) -> float | None:
    """Finite number (or numeric string), else None (parity with ``num``)."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)) and math.isfinite(value):
        return float(value)
    if isinstance(value, str) and value.strip():
        try:
            parsed = float(value)
        except ValueError:
            return None
        if math.isfinite(parsed):
            return parsed
    return None


def as_record(value: object) -> dict[str, object] | None:
    """A JSON object (not an array), else None."""
    return value if isinstance(value, dict) else None


def js_number_to_string(value: float) -> str:
    """``String(number)`` parity: integral floats render without a trailing '.0'."""
    if value == int(value):
        return str(int(value))
    return repr(value)


def error_message(error: object) -> str:
    return str(error)


def assemble_draft(
    *,
    source_key: str,
    source_name: str,
    source_base_url: str,
    source_kind: str,
    source_job_id: str,
    company: CompanyDraft,
    title: str,
    description: str,
    location_text: str,
    source_country: str | None = None,
    work_model: WorkModel | None = None,
    employment_type: EmploymentType | None = None,
    original_url: str,
    application_url: str,
    posted_at: str | None,
    closing_date: str | None,
) -> JobDraft:
    """Field extraction every adapter shares (``assembleDraft``, shared.ts:83)."""
    fallback: dict[str, str] = {"country": source_country or ""}
    if work_model:
        fallback["workModel"] = work_model
    location = split_location(location_text, fallback)

    text = f"{title}\n{description}"
    sections = parse_description_sections(description)

    resolved_employment: EmploymentType = (
        employment_type
        if employment_type and employment_type != "unknown"
        else employment_type_from_text(text)
    )

    pay = parse_compensation(text)
    is_internship = resolved_employment == "internship"
    stipend_amount = pay["min"] if (is_internship and pay) else None
    duration_days = parse_duration_days(text)

    # Skills come from the curated spaCy extractor when available (alias
    # normalisation, e.g. "sklearn" -> "scikit-learn"), falling back to the
    # deterministic regex extractor otherwise. required/preferred keep their
    # section attribution (parity-tested) but are canonicalised through the
    # same vocabulary and kept disjoint.
    nlp_skills = extract_skills_nlp(text)
    skills = nlp_skills if nlp_skills is not None else extract_skills(text)

    required_skills = canonicalize_skills(sections["required_skills"])
    if required_skills is None:
        required_skills = sections["required_skills"]
    preferred_skills = canonicalize_skills(sections["preferred_skills"])
    if preferred_skills is None:
        preferred_skills = sections["preferred_skills"]
    _required_lower = {s.lower() for s in required_skills}
    preferred_skills = [s for s in preferred_skills if s.lower() not in _required_lower]

    return JobDraft(
        source_key=source_key,
        source_name=source_name,
        source_base_url=source_base_url,
        source_kind=source_kind,  # type: ignore[arg-type]
        source_job_id=source_job_id,
        company=company,
        title=title,
        description=description,
        city=location["city"],
        country=location["country"],
        location_text=location["location_text"],
        work_model=location["work_model"],
        employment_type=resolved_employment,
        experience_level=experience_level_from_text(title, description),
        role_tags=extract_role_tags(title, description),
        skills=skills,
        requirements=JobRequirements(
            required_skills=required_skills,
            preferred_skills=preferred_skills,
            responsibilities=sections["responsibilities"],
            eligibility=sections["eligibility"],
            experience_text=sections["experience_text"],
            benefits=sections["benefits"],
            about_company="",
        ),
        salary_min=pay["min"] if (pay and not is_internship) else None,
        salary_max=pay["max"] if (pay and not is_internship) else None,
        salary_currency=pay["currency"] if pay else "",
        salary_period=pay["period"] if pay else "month",
        stipend_amount=stipend_amount,
        duration_days=duration_days,
        original_url=original_url,
        canonical_url=canonicalize_url(original_url),
        application_url=application_url or original_url,
        posted_at=posted_at,
        closing_date=closing_date,
    )
