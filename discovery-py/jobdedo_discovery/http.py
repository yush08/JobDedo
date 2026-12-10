"""Bounded HTTP foundation — parity with ``src/features/discovery/adapters/http.ts``.

Guarantees (same as the TypeScript layer, plus a bounded retry policy):

- a per-request timeout so one dead board cannot hang a run;
- a 16 MB response cap enforced **while streaming** — an oversized body is
  refused mid-read, never fully loaded into memory first;
- honest User-Agent identifying the engine;
- JSON parse errors surface as :class:`HttpError` with the body prefix
  attached, so an adapter records a per-target failure instead of crashing;
- a shared per-run request budget (:func:`take_budget`, parity with the
  TypeScript ``takeBudget``);
- **retry policy (Python addition — TypeScript has no retries)**:

  ============== ==========================================================
  Transient      max 2 retries, exponential backoff with full jitter
  (retried)      (base 2 s, cap 30 s): connection errors
                 (``httpx.NetworkError``), read/connect timeouts
                 (``httpx.TimeoutException``), HTTP 429 (honouring a valid
                 ``Retry-After``), HTTP 5xx
  Permanent      never retried: HTTP 400, HTTP 404, any other non-2xx,
  (no retry)     invalid JSON, oversized bodies, validation/configuration
                 errors, unsupported sources
  ============== ==========================================================

The client is synchronous ``httpx`` by design: the approved dev dependencies
(pytest, respx, ruff, mypy) contain no async test runner, and the scheduled
engine is a bounded CLI where sequential/limited-parallel fetching is ample.
"""

from __future__ import annotations

import json
import random
import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from email.utils import parsedate_to_datetime

import httpx

#: Largest response body the adapters will read (16 MB — mirrors http.ts:15).
MAX_RESPONSE_BYTES = 16 * 1024 * 1024

#: Default per-request timeout in milliseconds (mirrors http.ts:18).
DEFAULT_TIMEOUT_MS = 15_000

#: Honest User-Agent (byte-identical to http.ts:20).
USER_AGENT = "JobDedo/1.0 (+job discovery; public ATS feed reader)"

#: Retry policy (Python addition; see module docstring).
MAX_RETRIES = 2
BASE_DELAY_SECONDS = 2.0
MAX_DELAY_SECONDS = 30.0

# Collapse whitespace in the JSON-error prefix the way JS /\s+/g does.
_WHITESPACE_RE = re.compile(r"\s+")


class HttpError(Exception):
    """Mirror of ``http.ts`` ``HttpError``: message plus optional HTTP status.

    ``retry_after`` is a Python-only carrier for a valid ``Retry-After``
    header observed on an HTTP 429 response (TypeScript performs no retries).
    """

    def __init__(
        self,
        message: str,
        status: int | None = None,
        *,
        retry_after: float | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after


@dataclass
class RequestBudget:
    """Shared request budget for one run (parity with ``AdapterContext.budget``)."""

    remaining: int


def take_budget(budget: RequestBudget | None) -> bool:
    """Consume one unit of the run's request budget.

    Parity with ``http.ts:112-117``: no budget attached is a no-op (always
    ``True``); an exhausted budget refuses (``False``) without consuming, so
    the caller can report unfetched targets instead of silently dropping them.
    """
    if budget is None:
        return True
    if budget.remaining <= 0:
        return False
    budget.remaining -= 1
    return True


def parse_retry_after(value: str | None, *, now: Callable[[], float] = time.time) -> float | None:
    """Parse a ``Retry-After`` header (delta-seconds or HTTP-date).

    Returns the delay in seconds, ``0.0`` for an already-expired HTTP-date,
    or ``None`` when the header is absent or invalid (the caller then falls
    back to jittered backoff). Per RFC 9110 only integer seconds count.
    """
    if value is None:
        return None
    raw = value.strip()
    if not raw:
        return None
    if raw.isdigit():
        return float(int(raw))
    try:
        when = parsedate_to_datetime(raw)
    except (TypeError, ValueError, OverflowError):
        return None
    if when is None:
        return None
    return max(0.0, when.timestamp() - now())


def compute_backoff_delay(
    attempt: int,
    *,
    rng: Callable[[], float] = random.random,
    retry_after: float | None = None,
) -> float:
    """Full-jitter exponential backoff: ``rng() * min(cap, base * 2**attempt)``.

    ``attempt`` is the 0-based retry index, so the first retry is bounded by
    2 s, the second by 4 s, and everything is capped at 30 s. A valid
    server-provided ``Retry-After`` wins (clamped to the same 30 s cap).
    """
    if retry_after is not None:
        return min(max(retry_after, 0.0), MAX_DELAY_SECONDS)
    # 2.0 (float) keeps the multiplication typed; `2 ** n` is typed Any by typeshed.
    upper = BASE_DELAY_SECONDS * (2.0 ** max(attempt, 0))
    return rng() * min(MAX_DELAY_SECONDS, upper)


def _is_transient_status(status: int | None) -> bool:
    """HTTP 429 and 5xx are transient; every other status (incl. None) is not."""
    if status is None:
        return False
    return status == 429 or 500 <= status <= 599


def _read_text_capped(response: httpx.Response, url: str) -> str:
    """Read a response body as text, refusing anything beyond the cap.

    The declared ``Content-Length`` is checked first (when valid), then the
    body is consumed **chunk by chunk** and aborted the moment the running
    total exceeds ``MAX_RESPONSE_BYTES`` — the size check happens during
    streaming, never after loading an unbounded response.
    """
    declared = response.headers.get("content-length")
    if declared is not None:
        try:
            declared_bytes = int(declared)
        except ValueError:
            declared_bytes = -1
        if declared_bytes > MAX_RESPONSE_BYTES:
            raise HttpError(
                f"Response too large for {url} ({declared_bytes} bytes > {MAX_RESPONSE_BYTES})",
                response.status_code,
            )
    chunks: list[bytes] = []
    total = 0
    for chunk in response.iter_bytes():
        total += len(chunk)
        if total > MAX_RESPONSE_BYTES:
            raise HttpError(
                f"Response too large for {url} ({total} bytes > {MAX_RESPONSE_BYTES})",
                response.status_code,
            )
        chunks.append(chunk)
    # UTF-8 with replacement matches the Fetch standard's decoding behaviour.
    return b"".join(chunks).decode("utf-8", errors="replace")


def _json_error_prefix(text: str) -> str:
    """First 120 characters with whitespace collapsed (JS ``slice.replace(/\\s+/g, " ")``)."""
    return _WHITESPACE_RE.sub(" ", text[:120])


def _fetch_json_once(
    client: httpx.Client,
    url: str,
    timeout_ms: int,
    timeout: httpx.Timeout,
) -> object:
    """One bounded GET attempt. Raises :class:`HttpError` on any failure."""
    with client.stream(
        "GET",
        url,
        headers={"accept": "application/json", "user-agent": USER_AGENT},
        timeout=timeout,
        follow_redirects=True,
    ) as response:
        status = response.status_code
        if status == 429:
            retry_after = parse_retry_after(response.headers.get("retry-after"))
            raise HttpError(f"HTTP {status} for {url}", status, retry_after=retry_after)
        if 500 <= status <= 599:
            raise HttpError(f"HTTP {status} for {url}", status)
        if not 200 <= status < 300:
            raise HttpError(f"HTTP {status} for {url}", status)
        text = _read_text_capped(response, url)
    try:
        data: object = json.loads(text)
    except ValueError:
        raise HttpError(
            f"Invalid JSON from {url} (first 120 chars: {_json_error_prefix(text)})",
            status,
        ) from None
    return data


def _transport_error(exc: Exception, url: str, timeout_ms: int) -> HttpError:
    """Translate a transport failure into the TypeScript-style HttpError message."""
    if isinstance(exc, httpx.TimeoutException):
        return HttpError(f"Request timed out after {timeout_ms}ms ({url})")
    return HttpError(f"{exc} ({url})")


def fetch_json(
    client: httpx.Client,
    url: str,
    *,
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
    max_retries: int = MAX_RETRIES,
    sleep: Callable[[float], None] = time.sleep,
    rng: Callable[[], float] = random.random,
) -> object:
    """GET a JSON document with timeout, size cap and bounded retries.

    Mirrors ``fetchJson`` (http.ts:36-82) plus the retry policy documented in
    the module docstring. ``sleep`` and ``rng`` are injectable so tests can
    assert backoff behaviour without waiting or being non-deterministic.

    Raises :class:`HttpError` for HTTP failures, timeouts, oversized bodies
    and invalid JSON. Validation/configuration errors raised by the caller's
    own code are never caught here and therefore never retried.
    """
    effective_timeout_ms = timeout_ms if timeout_ms > 0 else DEFAULT_TIMEOUT_MS
    timeout = httpx.Timeout(effective_timeout_ms / 1000)
    retries_allowed = max(0, max_retries)
    attempt = 0
    while True:
        try:
            return _fetch_json_once(client, url, effective_timeout_ms, timeout)
        except HttpError as exc:
            if not _is_transient_status(exc.status):
                raise
            last_error = exc
            retry_after = exc.retry_after if exc.status == 429 else None
        except (httpx.TimeoutException, httpx.NetworkError) as exc:
            last_error = _transport_error(exc, url, effective_timeout_ms)
            retry_after = None
        if attempt >= retries_allowed:
            raise last_error
        sleep(compute_backoff_delay(attempt, rng=rng, retry_after=retry_after))
        attempt += 1


__all__ = [
    "BASE_DELAY_SECONDS",
    "DEFAULT_TIMEOUT_MS",
    "MAX_DELAY_SECONDS",
    "MAX_RETRIES",
    "MAX_RESPONSE_BYTES",
    "USER_AGENT",
    "HttpError",
    "RequestBudget",
    "compute_backoff_delay",
    "fetch_json",
    "parse_retry_after",
    "take_budget",
]
