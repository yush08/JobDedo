"""CLI behaviour: dry-run safety, JSON summary, driver selection, lock guard."""

from __future__ import annotations

import json
import os

import httpx
import pytest

from jobdedo_discovery import cli


def _client() -> httpx.Client:
    payload = {
        "jobs": [
            {
                "id": 1,
                "title": "Data Analyst",
                "absolute_url": "https://boards.greenhouse.io/acme/jobs/1",
                "company_name": "Acme",
                "location": {"name": "Bengaluru, India"},
                "content": "Dashboards.",
            }
        ]
    }
    return httpx.Client(
        transport=httpx.MockTransport(lambda req: httpx.Response(200, json=payload))
    )


_ENV = {"DISCOVERY_SOURCES_ENABLED": "greenhouse", "DISCOVERY_GREENHOUSE_BOARDS": "acme"}


def test_dry_run_prints_json_and_persists_nothing(capsys: pytest.CaptureFixture[str]) -> None:
    code, summary = cli.run_from_args(["--dry-run", "--json"], _ENV, client=_client())
    assert code == 0 and summary is not None
    out = json.loads(capsys.readouterr().out)
    assert out["dry_run"] is True
    assert out["created"] == 1


def test_no_credentials_falls_back_to_dry_run() -> None:
    code, summary = cli.run_from_args([], _ENV, client=_client())
    assert code == 0 and summary is not None
    assert summary.dry_run is True  # no SUPABASE_* -> safe in-memory run


def test_driver_supabase_requires_credentials() -> None:
    with pytest.raises(SystemExit):
        cli.run_from_args(["--driver", "supabase"], _ENV, client=_client())


def test_sources_override() -> None:
    code, summary = cli.run_from_args(["--dry-run", "--sources", "lever"], _ENV, client=_client())
    assert code == 0 and summary is not None
    assert [s.source_key for s in summary.sources] == ["lever"]


def test_lock_file_blocks_concurrent_run(tmp_path) -> None:
    lock = tmp_path / "discovery.lock"
    lock.write_text("999999")  # a fresh lock held by "another" run
    code, summary = cli.run_from_args(
        ["--dry-run", "--lock-file", str(lock)], _ENV, client=_client()
    )
    assert code == 2  # refused
    assert summary is None


def test_lock_file_is_released_after_run(tmp_path) -> None:
    lock = tmp_path / "discovery.lock"
    code, _ = cli.run_from_args(["--dry-run", "--lock-file", str(lock)], _ENV, client=_client())
    assert code == 0
    assert not os.path.exists(lock)  # released
