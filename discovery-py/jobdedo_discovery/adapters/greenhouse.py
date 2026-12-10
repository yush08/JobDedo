"""Greenhouse public board adapter — parity with
``src/features/discovery/adapters/greenhouse.ts``.

ACCESS METHOD (documented + public; employer-published data, no login/CAPTCHA):
  GET https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs?content=true

Greenhouse does NOT publish employment type, work model, salary or deadline for
most boards — those stay unknown/null.
"""

from __future__ import annotations

from urllib.parse import quote, unquote, urlsplit

from ..http import HttpError, fetch_json, take_budget
from ..models import CompanyDraft
from ..normalize import strip_html
from .base import (
    BUDGET_EXHAUSTED,
    AdapterContext,
    AdapterFailure,
    AdapterFetchResult,
    NormaliseResult,
    RawListing,
)
from .shared import as_num, as_record, as_str, assemble_draft, error_message, js_number_to_string

__all__ = ["GreenhouseAdapter", "create_greenhouse_adapter"]

API_BASE = "https://boards-api.greenhouse.io/v1/boards"
PLATFORM_URL = "https://boards-api.greenhouse.io"


def _board_token_from_url(url: str) -> str | None:
    try:
        parts = [p for p in urlsplit(url).path.split("/") if p]
    except ValueError:
        return None
    if "jobs" in parts:
        index = parts.index("jobs")
        if index > 0:
            return unquote(parts[index - 1])
    return None


def _extract_jobs(payload: object, token: str) -> list[RawListing]:
    envelope = as_record(payload)
    if envelope is None:
        raise HttpError(f'Greenhouse board "{token}" did not return a JSON object')
    jobs = envelope.get("jobs")
    if not isinstance(jobs, list):
        raise HttpError(f'Greenhouse board "{token}" response has no "jobs" array')
    return [record for record in (as_record(job) for job in jobs) if record is not None]


class GreenhouseAdapter:
    key = "greenhouse"
    name = "Greenhouse"

    def __init__(self, board_tokens: list[str]) -> None:
        self.targets = [t.strip() for t in board_tokens if t.strip()]
        self.enabled = len(self.targets) > 0
        count = len(self.targets)
        self.status = (
            f"Public Greenhouse board API · {count} board{'' if count == 1 else 's'} configured"
            if count
            else "No Greenhouse boards configured (set DISCOVERY_GREENHOUSE_BOARDS)"
        )

    def fetch_all(self, ctx: AdapterContext) -> AdapterFetchResult:
        result = AdapterFetchResult(source_key=self.key)
        for token in self.targets:
            if not take_budget(ctx.budget):
                result.failures.append(AdapterFailure(token, BUDGET_EXHAUSTED))
                continue
            result.requests += 1
            try:
                payload = fetch_json(
                    ctx.client,
                    f"{API_BASE}/{quote(token, safe='')}/jobs?content=true",
                    timeout_ms=ctx.timeout_ms,
                    max_retries=ctx.max_retries,
                    sleep=ctx.sleep,
                    rng=ctx.rng,
                )
                for job in _extract_jobs(payload, token):
                    result.listings.append({**job, "_target": token})
            except Exception as error:  # noqa: BLE001 - reported per target, never thrown
                result.failures.append(AdapterFailure(token, error_message(error)))
        return result

    def normalise(self, raw: RawListing) -> NormaliseResult:
        job_id = as_num(raw.get("id"))
        if job_id is None:
            return NormaliseResult.failure("missing or invalid `id`")

        title = as_str(raw.get("title"))
        if not title:
            return NormaliseResult.failure("missing `title`")

        url = as_str(raw.get("absolute_url"))
        if not url:
            return NormaliseResult.failure("missing `absolute_url`")

        target = as_str(raw.get("_target")) or _board_token_from_url(url)
        company = as_str(raw.get("company_name")) or target
        if not company:
            return NormaliseResult.failure(
                "missing `company_name` and no board token to derive it from"
            )

        location_record = as_record(raw.get("location"))
        location_name = as_str(location_record.get("name")) if location_record else None
        description = strip_html(as_str(raw.get("content")) or "")

        draft = assemble_draft(
            source_key="greenhouse",
            source_name="Greenhouse",
            source_base_url=PLATFORM_URL,
            source_kind="ats_api",
            source_job_id=js_number_to_string(job_id),
            company=CompanyDraft(name=company),
            title=title,
            description=description,
            location_text=location_name or "",
            original_url=url,
            application_url=url,
            posted_at=as_str(raw.get("first_published")),
            closing_date=as_str(raw.get("first_deadline")),
        )
        return NormaliseResult.success(draft)


def create_greenhouse_adapter(board_tokens: list[str]) -> GreenhouseAdapter:
    return GreenhouseAdapter(board_tokens)
