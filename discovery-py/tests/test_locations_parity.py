"""Cross-language parity tests for the location engine.

These lock the Python port of ``src/lib/locations.ts`` to the *recorded*
behaviour of the TypeScript implementation. The golden fixtures are produced
by executing the real TypeScript module:

    npx tsx tools/export-parity-fixtures.ts

The Python engine MUST reproduce every recorded case exactly — same country
recognition, same India detection, same region→country mapping and same
unknown-value handling — so that jobs discovered by either writer are
classified identically.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from jobdedo_discovery.locations import (
    country_for_region,
    country_from_text,
    is_india_place,
    is_known_country_token,
)

FIXTURE_PATH = Path(__file__).parent / "fixtures" / "locations_fixtures.json"


def _load_cases(name: str) -> list[dict[str, Any]]:
    data = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    cases = data["cases"][name]
    assert isinstance(cases, list) and cases, f"no fixture cases for {name}"
    return cases


def _ids(cases: list[dict[str, Any]]) -> list[str]:
    return [repr(c["input"]) for c in cases]


_KNOWN = _load_cases("isKnownCountryToken")
_REGION = _load_cases("countryForRegion")
_INDIA = _load_cases("isIndiaPlace")
_FROM_TEXT = _load_cases("countryFromText")


@pytest.mark.parametrize("case", _KNOWN, ids=_ids(_KNOWN))
def test_is_known_country_token_parity(case: dict[str, Any]) -> None:
    assert is_known_country_token(case["input"]) == case["expected"]


@pytest.mark.parametrize("case", _REGION, ids=_ids(_REGION))
def test_country_for_region_parity(case: dict[str, Any]) -> None:
    assert country_for_region(case["input"]) == case["expected"]


@pytest.mark.parametrize("case", _INDIA, ids=_ids(_INDIA))
def test_is_india_place_parity(case: dict[str, Any]) -> None:
    assert is_india_place(case["input"]) == case["expected"]


@pytest.mark.parametrize("case", _FROM_TEXT, ids=_ids(_FROM_TEXT))
def test_country_from_text_parity(case: dict[str, Any]) -> None:
    assert country_from_text(case["input"]) == case["expected"]
