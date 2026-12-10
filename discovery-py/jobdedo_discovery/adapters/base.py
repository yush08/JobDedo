"""Adapter contracts — parity with ``src/features/discovery/types.ts``.

Every source adapter maps its raw payload into the single ``JobDraft`` shape.
Partial failures are reported, never thrown: one broken board never fails the
whole source (``types.ts:93-107``).
"""

from __future__ import annotations

import random
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Protocol

import httpx

from ..http import DEFAULT_TIMEOUT_MS, MAX_RETRIES, RequestBudget
from ..models import JobDraft

__all__ = [
    "AdapterContext",
    "AdapterFailure",
    "AdapterFetchResult",
    "NormaliseResult",
    "SourceAdapter",
]

RawListing = dict[str, object]

#: Shown in a per-target failure when the shared request budget is exhausted.
BUDGET_EXHAUSTED = "Request budget exhausted for this run — target not fetched"


@dataclass
class AdapterContext:
    """Run context handed to every adapter fetch (parity with ``AdapterContext``)."""

    client: httpx.Client
    timeout_ms: int = DEFAULT_TIMEOUT_MS
    budget: RequestBudget | None = None
    max_retries: int = MAX_RETRIES
    sleep: Callable[[float], None] = time.sleep
    rng: Callable[[], float] = random.random


@dataclass(frozen=True)
class AdapterFailure:
    """A per-target failure (board token / company slug / board name)."""

    target: str
    error: str


@dataclass
class AdapterFetchResult:
    source_key: str
    listings: list[RawListing] = field(default_factory=list)
    failures: list[AdapterFailure] = field(default_factory=list)
    requests: int = 0


@dataclass(frozen=True)
class NormaliseResult:
    """Result of validating + normalising one raw listing (``NormaliseResult``)."""

    ok: bool
    draft: JobDraft | None = None
    error: str | None = None

    @staticmethod
    def success(draft: JobDraft) -> NormaliseResult:
        return NormaliseResult(ok=True, draft=draft)

    @staticmethod
    def failure(error: str) -> NormaliseResult:
        return NormaliseResult(ok=False, error=error)


class SourceAdapter(Protocol):
    """A discovery source (``types.ts:152-165``)."""

    key: str
    name: str
    enabled: bool
    status: str
    targets: list[str]

    def fetch_all(self, ctx: AdapterContext) -> AdapterFetchResult: ...

    def normalise(self, raw: RawListing) -> NormaliseResult: ...
