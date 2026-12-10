"""Bounded HTTP tests — respx mocks only, no real network requests.

Covers the M1 acceptance list: timeout behaviour, the 16 MB streaming cap,
budget exhaustion, the exact User-Agent, transient-only retries with full
jitter, Retry-After handling, and the retry ceiling.
"""

from __future__ import annotations

from collections.abc import Iterator
from email.utils import formatdate

import httpx
import pytest
import respx

from jobdedo_discovery.http import (
    BASE_DELAY_SECONDS,
    DEFAULT_TIMEOUT_MS,
    MAX_DELAY_SECONDS,
    MAX_RESPONSE_BYTES,
    MAX_RETRIES,
    USER_AGENT,
    HttpError,
    RequestBudget,
    compute_backoff_delay,
    fetch_json,
    parse_retry_after,
    take_budget,
)

URL = "https://boards-api.example.test/v1/boards/acme/jobs"
# Distinct path (not a query variant) so the redirect target matches only its own route.
REDIRECT_TARGET = "https://boards-api.example.test/v1/boards/acme/jobs-page2"


# --------------------------------------------------------------------------
# Happy path: headers, parsing, redirects
# --------------------------------------------------------------------------


@respx.mock
def test_fetch_json_success_sends_exact_headers() -> None:
    route = respx.get(URL).mock(return_value=httpx.Response(200, json={"jobs": [1]}))
    with httpx.Client() as client:
        result = fetch_json(client, URL)
    assert result == {"jobs": [1]}
    assert route.call_count == 1
    request = route.calls[0].request
    assert request.method == "GET"
    assert request.headers["user-agent"] == USER_AGENT
    assert (
        request.headers["user-agent"]
        == "JobDedo/1.0 (+job discovery; public ATS feed reader)"
    )
    assert request.headers["accept"] == "application/json"


@respx.mock
def test_redirects_are_followed() -> None:
    respx.get(URL).mock(
        return_value=httpx.Response(302, headers={"location": REDIRECT_TARGET})
    )
    final = respx.get(REDIRECT_TARGET).mock(return_value=httpx.Response(200, json={"ok": 1}))
    with httpx.Client() as client:
        result = fetch_json(client, URL)
    assert result == {"ok": 1}
    assert final.call_count == 1


# --------------------------------------------------------------------------
# Timeout behaviour
# --------------------------------------------------------------------------


@respx.mock
def test_default_and_custom_timeouts_are_applied() -> None:
    route = respx.get(URL).mock(return_value=httpx.Response(200, json={}))
    with httpx.Client() as client:
        fetch_json(client, URL)
        fetch_json(client, URL, timeout_ms=5_000)
        fetch_json(client, URL, timeout_ms=0)  # non-positive falls back to default
    timeouts = [call.request.extensions["timeout"] for call in route.calls]
    assert timeouts[0]["read"] == DEFAULT_TIMEOUT_MS / 1000 == 15.0
    assert timeouts[1]["read"] == 5.0
    assert timeouts[2]["read"] == 15.0


@respx.mock
def test_timeout_is_transient_and_final_message_matches_typescript(
    sleep_recorder: list[float],
) -> None:
    route = respx.get(URL).mock(side_effect=httpx.ReadTimeout("too slow"))
    with httpx.Client() as client:
        with pytest.raises(HttpError) as excinfo:
            fetch_json(client, URL, sleep=sleep_recorder.append)
    assert route.call_count == 1 + MAX_RETRIES  # attempts never exceed the ceiling
    assert str(excinfo.value) == f"Request timed out after {DEFAULT_TIMEOUT_MS}ms ({URL})"
    assert excinfo.value.status is None
    assert len(sleep_recorder) == MAX_RETRIES


# --------------------------------------------------------------------------
# 16 MB response-size limit
# --------------------------------------------------------------------------


@respx.mock
def test_content_length_over_cap_is_rejected_without_retry() -> None:
    route = respx.get(URL).mock(
        return_value=httpx.Response(
            200,
            headers={"content-length": str(MAX_RESPONSE_BYTES + 1)},
            content=b"x",
        )
    )
    with httpx.Client() as client:
        with pytest.raises(HttpError) as excinfo:
            fetch_json(client, URL)
    assert route.call_count == 1  # oversized = permanent, never retried
    assert f"Response too large for {URL}" in str(excinfo.value)
    assert f"{MAX_RESPONSE_BYTES + 1} bytes" in str(excinfo.value)


def _oversized_stream(counter: dict[str, int], chunks: int) -> Iterator[bytes]:
    """Yield 1 MB chunks while counting how many were actually pulled."""
    for _ in range(chunks):
        counter["n"] += 1
        yield b"x" * (1024 * 1024)


@respx.mock
def test_oversized_body_aborts_during_streaming() -> None:
    counter = {"n": 0}
    total_chunks = 64  # 64 MB offered; the cap must stop us long before the end
    respx.get(URL).mock(
        return_value=httpx.Response(200, content=_oversized_stream(counter, total_chunks))
    )
    with httpx.Client() as client:
        with pytest.raises(HttpError) as excinfo:
            fetch_json(client, URL)
    assert f"Response too large for {URL}" in str(excinfo.value)
    # The reader stopped mid-stream: not all offered chunks were consumed.
    assert 0 < counter["n"] < total_chunks


# --------------------------------------------------------------------------
# Request budget (takeBudget parity)
# --------------------------------------------------------------------------


def test_take_budget_consumes_one_unit_at_a_time() -> None:
    budget = RequestBudget(remaining=2)
    assert take_budget(budget) is True
    assert budget.remaining == 1
    assert take_budget(budget) is True
    assert budget.remaining == 0
    assert take_budget(budget) is False  # refuses at zero, consumes nothing
    assert budget.remaining == 0


def test_take_budget_is_noop_without_budget() -> None:
    assert take_budget(None) is True


@respx.mock
def test_fetch_json_does_not_consume_budget() -> None:
    """Budget accounting belongs to the adapters (they call take_budget first)."""
    respx.get(URL).mock(return_value=httpx.Response(200, json={}))
    budget = RequestBudget(remaining=3)
    with httpx.Client() as client:
        fetch_json(client, URL)
    assert budget.remaining == 3


# --------------------------------------------------------------------------
# Retry on transient failures (connection errors, resets, 5xx)
# --------------------------------------------------------------------------


@respx.mock
def test_connection_error_retries_with_full_jitter_then_succeeds(
    sleep_recorder: list[float],
    fixed_rng: object,
) -> None:
    attempts = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        attempts["n"] += 1
        if attempts["n"] < 3:
            raise httpx.ConnectError("connection refused", request=request)
        return httpx.Response(200, json={"ok": True})

    route = respx.get(URL).mock(side_effect=handler)
    with httpx.Client() as client:
        result = fetch_json(client, URL, sleep=sleep_recorder.append, rng=fixed_rng)  # type: ignore[arg-type]
    assert result == {"ok": True}
    assert route.call_count == 3
    # Full jitter with rng()=0.5: attempt0 -> 0.5*min(30, 2)=1.0, attempt1 -> 0.5*4=2.0
    assert sleep_recorder == [1.0, 2.0]


@respx.mock
def test_connection_reset_is_transient(sleep_recorder: list[float]) -> None:
    route = respx.get(URL).mock(side_effect=httpx.ReadError("connection reset"))
    with httpx.Client() as client:
        with pytest.raises(HttpError) as excinfo:
            fetch_json(client, URL, sleep=sleep_recorder.append, rng=lambda: 1.0)
    assert route.call_count == 1 + MAX_RETRIES
    assert str(excinfo.value) == f"connection reset ({URL})"
    assert len(sleep_recorder) == MAX_RETRIES


@respx.mock
def test_http_500_retries_then_succeeds(sleep_recorder: list[float]) -> None:
    attempts = {"n": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        attempts["n"] += 1
        if attempts["n"] == 1:
            return httpx.Response(500)
        return httpx.Response(200, json={"ok": True})

    route = respx.get(URL).mock(side_effect=handler)
    with httpx.Client() as client:
        result = fetch_json(client, URL, sleep=sleep_recorder.append, rng=lambda: 0.5)
    assert result == {"ok": True}
    assert route.call_count == 2
    assert sleep_recorder == [1.0]


# --------------------------------------------------------------------------
# No retry on permanent failures
# --------------------------------------------------------------------------


@respx.mock
def test_http_404_is_never_retried(sleep_recorder: list[float]) -> None:
    route = respx.get(URL).mock(return_value=httpx.Response(404))
    with httpx.Client() as client:
        with pytest.raises(HttpError) as excinfo:
            fetch_json(client, URL, sleep=sleep_recorder.append)
    assert route.call_count == 1
    assert excinfo.value.status == 404
    assert str(excinfo.value) == f"HTTP 404 for {URL}"
    assert sleep_recorder == []


@respx.mock
def test_http_400_is_never_retried(sleep_recorder: list[float]) -> None:
    route = respx.get(URL).mock(return_value=httpx.Response(400))
    with httpx.Client() as client:
        with pytest.raises(HttpError) as excinfo:
            fetch_json(client, URL, sleep=sleep_recorder.append)
    assert route.call_count == 1
    assert excinfo.value.status == 400
    assert sleep_recorder == []


@respx.mock
def test_invalid_json_is_never_retried(sleep_recorder: list[float]) -> None:
    route = respx.get(URL).mock(return_value=httpx.Response(200, text="<html>oops</html>"))
    with httpx.Client() as client:
        with pytest.raises(HttpError) as excinfo:
            fetch_json(client, URL, sleep=sleep_recorder.append)
    assert route.call_count == 1
    message = str(excinfo.value)
    assert message.startswith(f"Invalid JSON from {URL} (first 120 chars: <html>oops</html>)")
    assert excinfo.value.status == 200
    assert sleep_recorder == []


@respx.mock
def test_validation_errors_propagate_without_retry(sleep_recorder: list[float]) -> None:
    """Caller-side validation/configuration failures are never caught or retried."""
    route = respx.get(URL).mock(side_effect=ValueError("invalid configuration"))
    with httpx.Client() as client:
        with pytest.raises(ValueError, match="invalid configuration"):
            fetch_json(client, URL, sleep=sleep_recorder.append)
    assert route.call_count == 1
    assert sleep_recorder == []


# --------------------------------------------------------------------------
# Retry ceiling
# --------------------------------------------------------------------------


@respx.mock
def test_default_retry_ceiling_is_two_retries(sleep_recorder: list[float]) -> None:
    route = respx.get(URL).mock(return_value=httpx.Response(503))
    with httpx.Client() as client:
        with pytest.raises(HttpError) as excinfo:
            fetch_json(client, URL, sleep=sleep_recorder.append, rng=lambda: 1.0)
    assert route.call_count == 1 + MAX_RETRIES == 3
    assert excinfo.value.status == 503
    assert sleep_recorder == [2.0, 4.0]


@respx.mock
def test_lower_max_retries_reduces_attempts(sleep_recorder: list[float]) -> None:
    route = respx.get(URL).mock(return_value=httpx.Response(503))
    with httpx.Client() as client:
        with pytest.raises(HttpError):
            fetch_json(client, URL, max_retries=1, sleep=sleep_recorder.append, rng=lambda: 1.0)
    assert route.call_count == 2
    assert len(sleep_recorder) == 1


@respx.mock
def test_zero_max_retries_means_single_attempt(sleep_recorder: list[float]) -> None:
    route = respx.get(URL).mock(return_value=httpx.Response(503))
    with httpx.Client() as client:
        with pytest.raises(HttpError):
            fetch_json(client, URL, max_retries=0, sleep=sleep_recorder.append)
    assert route.call_count == 1
    assert sleep_recorder == []


# --------------------------------------------------------------------------
# Retry-After (HTTP 429 only)
# --------------------------------------------------------------------------


@respx.mock
def test_retry_after_is_respected_for_429(sleep_recorder: list[float]) -> None:
    attempts = {"n": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        attempts["n"] += 1
        if attempts["n"] == 1:
            return httpx.Response(429, headers={"retry-after": "7"})
        return httpx.Response(200, json={"ok": True})

    route = respx.get(URL).mock(side_effect=handler)
    with httpx.Client() as client:
        result = fetch_json(client, URL, sleep=sleep_recorder.append)
    assert result == {"ok": True}
    assert route.call_count == 2
    assert sleep_recorder == [7.0]


@respx.mock
def test_retry_after_is_clamped_to_the_30s_cap(sleep_recorder: list[float]) -> None:
    attempts = {"n": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        attempts["n"] += 1
        if attempts["n"] == 1:
            return httpx.Response(429, headers={"retry-after": "45"})
        return httpx.Response(200, json={})

    respx.get(URL).mock(side_effect=handler)
    with httpx.Client() as client:
        fetch_json(client, URL, sleep=sleep_recorder.append)
    assert sleep_recorder == [MAX_DELAY_SECONDS] == [30.0]


@respx.mock
def test_invalid_retry_after_falls_back_to_jitter(sleep_recorder: list[float]) -> None:
    attempts = {"n": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        attempts["n"] += 1
        if attempts["n"] == 1:
            return httpx.Response(429, headers={"retry-after": "soon"})
        return httpx.Response(200, json={})

    respx.get(URL).mock(side_effect=handler)
    with httpx.Client() as client:
        fetch_json(client, URL, sleep=sleep_recorder.append, rng=lambda: 0.5)
    assert sleep_recorder == [1.0]  # 0.5 * base 2s


@respx.mock
def test_5xx_never_honours_retry_after() -> None:
    """Retry-After applies to 429 only, per the approved retry policy."""
    attempts = {"n": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        attempts["n"] += 1
        if attempts["n"] == 1:
            return httpx.Response(503, headers={"retry-after": "7"})
        return httpx.Response(200, json={})

    respx.get(URL).mock(side_effect=handler)
    sleeps: list[float] = []
    with httpx.Client() as client:
        fetch_json(client, URL, sleep=sleeps.append, rng=lambda: 0.5)
    assert sleeps == [1.0]  # jittered, not 7.0


# --------------------------------------------------------------------------
# Pure helpers: parse_retry_after / compute_backoff_delay
# --------------------------------------------------------------------------


def test_parse_retry_after_seconds_and_dates() -> None:
    now = 1_700_000_000.0
    assert parse_retry_after("7") == 7.0
    assert parse_retry_after("0") == 0.0
    assert parse_retry_after(formatdate(now + 30, usegmt=True), now=lambda: now) == 30.0
    assert parse_retry_after(formatdate(now - 60, usegmt=True), now=lambda: now) == 0.0


def test_parse_retry_after_invalid_values_return_none() -> None:
    assert parse_retry_after(None) is None
    assert parse_retry_after("") is None
    assert parse_retry_after("   ") is None
    assert parse_retry_after("soon") is None
    assert parse_retry_after("-5") is None


def test_full_jitter_bounds_and_cap() -> None:
    assert compute_backoff_delay(0, rng=lambda: 1.0) == 2.0  # base * 2^0
    assert compute_backoff_delay(1, rng=lambda: 1.0) == 4.0  # base * 2^1
    assert compute_backoff_delay(10, rng=lambda: 1.0) == MAX_DELAY_SECONDS  # capped at 30
    assert compute_backoff_delay(0, rng=lambda: 0.0) == 0.0
    assert BASE_DELAY_SECONDS == 2.0


def test_retry_after_takes_precedence_over_jitter() -> None:
    assert compute_backoff_delay(0, rng=lambda: 1.0, retry_after=7.0) == 7.0
    assert compute_backoff_delay(0, rng=lambda: 1.0, retry_after=45.0) == MAX_DELAY_SECONDS
    assert compute_backoff_delay(0, rng=lambda: 1.0, retry_after=-3.0) == 0.0
