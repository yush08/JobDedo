"""Tests for the spaCy PhraseMatcher skill extractor (jobdedo_discovery.nlp.skills).

Uses small synthetic texts. Skips cleanly when the optional [nlp] extra
(spaCy + PyYAML) is not installed.
"""

from __future__ import annotations

import pytest

pytest.importorskip("spacy")
pytest.importorskip("yaml")

from jobdedo_discovery.nlp.skills import (  # noqa: E402
    available,
    canonicalize_skills,
    extract_skills_nlp,
    get_extractor,
)


def test_extractor_available() -> None:
    assert available() is True
    assert get_extractor() is not None


def test_extracts_canonical_skills() -> None:
    skills = extract_skills_nlp("We build with Python and SQL on PostgreSQL.")
    assert skills is not None
    assert "Python" in skills
    assert "SQL" in skills
    assert "PostgreSQL" in skills


def test_aliases_normalise_to_canonical() -> None:
    skills = extract_skills_nlp(
        "Experience with sklearn, sk-learn and torch; deploy on k8s with nodejs."
    )
    assert skills is not None
    assert "scikit-learn" in skills
    assert "PyTorch" in skills  # from "torch"
    assert "Kubernetes" in skills  # from "k8s"
    assert "Node.js" in skills  # from "nodejs"
    # The alias forms themselves never leak through.
    assert "sklearn" not in skills
    assert "torch" not in skills
    assert "k8s" not in skills


def test_duplicate_mentions_collapse_to_one() -> None:
    skills = extract_skills_nlp("Python, python, PYTHON and more Python.")
    assert skills is not None
    assert skills.count("Python") == 1


def test_first_occurrence_order_preserved() -> None:
    skills = extract_skills_nlp("First SQL, then Python, then AWS.")
    assert skills is not None
    # SQL appears before Python before AWS in the text.
    assert skills.index("SQL") < skills.index("Python") < skills.index("AWS")


def test_case_sensitive_go_and_r() -> None:
    # "Go" / "R" as languages (uppercase) match; the English word "go" and a
    # lone lowercase "r" do not.
    skills = extract_skills_nlp("We use Go and R for analysis.") or []
    assert "Go" in skills
    assert "R" in skills

    noise = extract_skills_nlp("Please go now; we are ready to run.") or []
    assert "Go" not in noise
    assert "R" not in noise


def test_golang_alias_maps_to_go() -> None:
    skills = extract_skills_nlp("Backend written in Golang.") or []
    assert "Go" in skills


def test_empty_text_returns_empty_list() -> None:
    assert extract_skills_nlp("") == []
    assert extract_skills_nlp("   ") == []


def test_no_false_positive_on_unrelated_text() -> None:
    skills = extract_skills_nlp("We value teamwork, communication and curiosity.") or []
    assert skills == []


def test_canonicalize_skills_maps_and_dedupes() -> None:
    out = canonicalize_skills(["sklearn", "PYTHON", "torch", "python", "MadeUpSkill"])
    assert out is not None
    assert out == ["scikit-learn", "Python", "PyTorch", "MadeUpSkill"]
