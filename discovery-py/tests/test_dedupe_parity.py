"""Cross-language parity: ``dedupe.py`` must reproduce the recorded outputs of
``src/features/discovery/dedupe.ts`` exactly (golden fixtures)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from jobdedo_discovery import dedupe
from jobdedo_discovery.models import JobDraft

FIXTURES = json.loads(
    (Path(__file__).parent / "fixtures" / "dedupe_fixtures.json").read_text(encoding="utf-8")
)
CASES: dict[str, list[dict[str, Any]]] = FIXTURES["cases"]


def _ids(cases: list[dict[str, Any]]) -> list[str]:
    return [f"case{i}" for i in range(len(cases))]


@pytest.mark.parametrize("case", CASES["primaryDedupeKey"], ids=_ids(CASES["primaryDedupeKey"]))
def test_primary_dedupe_key(case: dict[str, Any]) -> None:
    draft = JobDraft.model_validate(case["input"])
    assert dedupe.primary_dedupe_key(draft) == case["expected"]


@pytest.mark.parametrize("case", CASES["compositeDedupeKey"], ids=_ids(CASES["compositeDedupeKey"]))
def test_composite_dedupe_key(case: dict[str, Any]) -> None:
    draft = JobDraft.model_validate(case["input"])
    assert dedupe.composite_dedupe_key(draft) == case["expected"]


@pytest.mark.parametrize(
    "case", CASES["candidateDedupeKeys"], ids=_ids(CASES["candidateDedupeKeys"])
)
def test_candidate_dedupe_keys(case: dict[str, Any]) -> None:
    draft = JobDraft.model_validate(case["input"])
    assert dedupe.candidate_dedupe_keys(draft) == case["expected"]


@pytest.mark.parametrize("case", CASES["titleSimilarity"], ids=_ids(CASES["titleSimilarity"]))
def test_title_similarity(case: dict[str, Any]) -> None:
    a, b = case["input"]
    assert dedupe.title_similarity(a, b) == pytest.approx(case["expected"])


@pytest.mark.parametrize(
    "case", CASES["descriptionSimilarity"], ids=_ids(CASES["descriptionSimilarity"])
)
def test_description_similarity(case: dict[str, Any]) -> None:
    a, b = case["input"]
    assert dedupe.description_similarity(a, b) == pytest.approx(case["expected"])


@pytest.mark.parametrize("case", CASES["isSameVacancy"], ids=_ids(CASES["isSameVacancy"]))
def test_is_same_vacancy(case: dict[str, Any]) -> None:
    a, b = case["input"]
    draft_a = JobDraft.model_validate(a)
    draft_b = JobDraft.model_validate(b)
    assert dedupe.is_same_vacancy(draft_a, draft_b) is case["expected"]


@pytest.mark.parametrize("case", CASES["findExistingJob"], ids=_ids(CASES["findExistingJob"]))
def test_find_existing_job(case: dict[str, Any]) -> None:
    jobs = case["input"]["jobs"]
    draft = JobDraft.model_validate(case["input"]["draft"])
    company_name_by_id = case["input"].get("company_name_by_id") or {}
    result = dedupe.find_existing_job(jobs, draft, company_name_by_id)
    if case["expected"] is None:
        assert result is None
    else:
        matched_index = next(i for i, job in enumerate(jobs) if job is result)
        assert matched_index == case["expected"]
