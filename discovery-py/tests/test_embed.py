"""Tests for embedding-based semantic matching (jobdedo_discovery.ml.embed).

Skips cleanly when the optional [ml] extra (sentence-transformers) is absent.
The cosine and text-assembly tests are pure; the scoring test loads the small
MiniLM model (cached after first download).
"""

from __future__ import annotations

import math

import pytest

from jobdedo_discovery.ml import embed


def test_cosine_pure_cases() -> None:
    assert embed.cosine([1.0, 0.0], [1.0, 0.0]) == pytest.approx(1.0)
    assert embed.cosine([1.0, 0.0], [0.0, 1.0]) == pytest.approx(0.0)
    assert embed.cosine([0.0, 0.0], [1.0, 1.0]) == 0.0  # zero vector guarded
    assert embed.cosine([1.0, 1.0], []) == 0.0  # length mismatch guarded
    # opposite vectors -> -1
    assert embed.cosine([1.0, 0.0], [-1.0, 0.0]) == pytest.approx(-1.0)


def test_job_embedding_text_includes_key_fields() -> None:
    job = {
        "title": "Data Analyst Intern",
        "skills": ["Python", "SQL"],
        "requirements": {"required_skills": ["Python"], "responsibilities": ["Build dashboards"]},
        "description": "Analyse data and build reports.",
    }
    text = embed.job_embedding_text(job)
    assert "Data Analyst Intern" in text
    assert "Python" in text
    assert "Build dashboards" in text
    assert "Analyse data" in text


def test_profile_embedding_text_includes_skills_projects_experience() -> None:
    profile = {
        "skills": [{"name": "Python"}, {"name": "SQL"}],
        "projects": [{"title": "Churn model", "description": "classifier", "technologies": ["scikit-learn"]}],
        "experiences": [{"role": "Intern", "organization": "Acme", "responsibilities": ["Built pipelines"]}],
    }
    text = embed.profile_embedding_text(profile)
    assert "Python" in text
    assert "Churn model" in text
    assert "scikit-learn" in text
    assert "Built pipelines" in text


def test_to_score_range() -> None:
    assert embed._to_score(1.0) == 100.0
    assert embed._to_score(0.0) == 0.0
    assert embed._to_score(-0.5) == 0.0  # clamped
    assert 0.0 <= embed._to_score(0.42) <= 100.0


@pytest.mark.skipif(not embed.available(), reason="sentence-transformers ([ml]) not installed")
def test_semantic_score_prefers_related_text() -> None:
    job = {
        "title": "Machine Learning Intern",
        "skills": ["Python", "PyTorch"],
        "requirements": {"required_skills": ["Python", "Machine Learning"], "preferred_skills": ["PyTorch"]},
        "description": "Train and evaluate ML models in Python using PyTorch.",
    }
    unrelated = {
        "title": "Warehouse Associate",
        "skills": [],
        "requirements": {},
        "description": "Lift boxes and manage inventory in a warehouse.",
    }
    profile = {
        "skills": [{"name": "Python"}, {"name": "scikit-learn"}],
        "projects": [{"title": "Churn model", "description": "ML classifier", "technologies": ["Python"]}],
        "experiences": [],
    }
    related = embed.semantic_score_for(job, profile)
    far = embed.semantic_score_for(unrelated, profile)
    assert related is not None and far is not None
    assert 0.0 <= far < related <= 100.0
    assert not math.isnan(related)
