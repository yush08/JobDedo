"""Discovery source adapters (Greenhouse, Lever, Ashby).

Each adapter maps a public, employer-published ATS feed into the single
``JobDraft`` shape. No unauthorized scraping, no login/CAPTCHA bypass.
"""

from __future__ import annotations

from .ashby import AshbyAdapter, create_ashby_adapter
from .base import (
    AdapterContext,
    AdapterFailure,
    AdapterFetchResult,
    NormaliseResult,
    RawListing,
    SourceAdapter,
)
from .greenhouse import GreenhouseAdapter, create_greenhouse_adapter
from .lever import LeverAdapter, create_lever_adapter
from .shared import assemble_draft

__all__ = [
    "AdapterContext",
    "AdapterFailure",
    "AdapterFetchResult",
    "AshbyAdapter",
    "GreenhouseAdapter",
    "LeverAdapter",
    "NormaliseResult",
    "RawListing",
    "SourceAdapter",
    "assemble_draft",
    "create_ashby_adapter",
    "create_greenhouse_adapter",
    "create_lever_adapter",
]
