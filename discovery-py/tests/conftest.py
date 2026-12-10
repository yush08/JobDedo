"""Shared fixtures for the discovery-py test suite (M1).

All HTTP tests use respx mocks — no real network requests are ever made.
"""

from __future__ import annotations

from collections.abc import Callable

import pytest


@pytest.fixture
def sleep_recorder() -> list[float]:
    """Records every backoff delay instead of sleeping.

    Pass ``sleep=sleep_recorder.append`` to :func:`fetch_json`.
    """
    return []


@pytest.fixture
def fixed_rng() -> Callable[[], float]:
    """Deterministic ``rng`` for full-jitter assertions (midpoint 0.5)."""
    return lambda: 0.5
