"""Ashby public job-board adapter — parity with
``src/features/discovery/adapters/ashby.ts``.

ACCESS METHOD (documented + public; employer-published data, no login/CAPTCHA):
  GET https://api.ashbyhq.com/posting-api/job-board/{board_name}

Ashby does NOT publish the company name (it is the configured board name), nor a
company website, salary or application deadline. Listings with ``isListed:
false`` are private and are never ingested.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from urllib.parse import quote, unquote, urlsplit

from ..http import HttpError, fetch_json, take_budget
from ..models import CompanyDraft, EmploymentType, WorkModel
from ..normalize import strip_html
from .base import (
    BUDGET_EXHAUSTED,
    AdapterContext,
    AdapterFailure,
    AdapterFetchResult,
    NormaliseResult,
    RawListing,
)
from .shared import as_record, as_str, assemble_draft, error_message

__all__ = ["AshbyAdapter", "AshbyTarget", "create_ashby_adapter", "parse_ashby_targets"]

API_BASE = "https://api.ashbyhq.com/posting-api/job-board"
PLATFORM_URL = "https://api.ashbyhq.com"

EMPLOYMENT_MAP: dict[str, EmploymentType] = {
    "fulltime": "full_time",
    "parttime": "part_time",
    "contract": "contract",
    "intern": "internship",
    "internship": "internship",
    "temporary": "contract",
    "freelance": "freelance",
}

WORKPLACE_MAP: dict[str, WorkModel] = {
    "remote": "remote",
    "hybrid": "hybrid",
    "onsite": "onsite",
    "onsiteoffice": "onsite",
}

_NON_ALPHA = re.compile(r"[^a-z]")


@dataclass(frozen=True)
class AshbyTarget:
    board: str
    name: str  # "" when no display name configured


def parse_ashby_targets(entries: list[str]) -> list[AshbyTarget]:
    """Parse ``Linear=Linear Technologies`` / ``Linear`` config entries."""
    targets: list[AshbyTarget] = []
    for raw in entries:
        entry = raw.strip()
        if not entry:
            continue
        eq = entry.find("=")
        if eq <= 0:
            target = AshbyTarget(board=entry, name="")
        else:
            target = AshbyTarget(board=entry[:eq].strip(), name=entry[eq + 1 :].strip())
        if target.board:
            targets.append(target)
    return targets


def _board_from_url(url: str) -> str | None:
    try:
        parts = [p for p in urlsplit(url).path.split("/") if p]
    except ValueError:
        return None
    return unquote(parts[0]) if parts else None


def _taxonomy_key(value: str | None) -> str | None:
    if value is None:
        return None
    return _NON_ALPHA.sub("", value.lower())


class AshbyAdapter:
    key = "ashby"
    name = "Ashby"

    def __init__(self, entries: list[str]) -> None:
        self._targets = parse_ashby_targets(entries)
        self._name_by_board = {t.board.lower(): t.name for t in self._targets}
        self._sole_target = self._targets[0] if len(self._targets) == 1 else None
        self.targets = [t.board for t in self._targets]
        self.enabled = len(self._targets) > 0
        count = len(self._targets)
        self.status = (
            f"Public Ashby posting API · {count} board{'' if count == 1 else 's'} configured"
            if count
            else "No Ashby boards configured (set DISCOVERY_ASHBY_BOARDS)"
        )

    def fetch_all(self, ctx: AdapterContext) -> AdapterFetchResult:
        result = AdapterFetchResult(source_key=self.key)
        for target in self._targets:
            if not take_budget(ctx.budget):
                result.failures.append(AdapterFailure(target.board, BUDGET_EXHAUSTED))
                continue
            result.requests += 1
            try:
                payload = fetch_json(
                    ctx.client,
                    f"{API_BASE}/{quote(target.board, safe='')}",
                    timeout_ms=ctx.timeout_ms,
                    max_retries=ctx.max_retries,
                    sleep=ctx.sleep,
                    rng=ctx.rng,
                )
                envelope = as_record(payload)
                jobs = envelope.get("jobs") if envelope else None
                if envelope is None or not isinstance(jobs, list):
                    raise HttpError(f'Ashby board "{target.board}" response has no "jobs" array')
                for item in jobs:
                    job = as_record(item)
                    if not job:
                        continue
                    if job.get("isListed") is False:
                        continue  # private listing — never ingest
                    result.listings.append({**job, "_target": target.board})
            except Exception as error:  # noqa: BLE001 - reported per target, never thrown
                result.failures.append(AdapterFailure(target.board, error_message(error)))
        return result

    def normalise(self, raw: RawListing) -> NormaliseResult:
        if raw.get("isListed") is False:
            return NormaliseResult.failure("listing is not public (`isListed: false`)")

        job_id = as_str(raw.get("id"))
        if not job_id:
            return NormaliseResult.failure("missing `id`")

        title = as_str(raw.get("title"))
        if not title:
            return NormaliseResult.failure("missing `title`")

        job_url = as_str(raw.get("jobUrl"))
        if not job_url:
            return NormaliseResult.failure("missing `jobUrl`")

        board = as_str(raw.get("_target")) or _board_from_url(job_url)
        if not board and self._sole_target:
            board = self._sole_target.board
        if not board:
            return NormaliseResult.failure("cannot determine the Ashby board for this listing")

        employment = EMPLOYMENT_MAP.get(_taxonomy_key(as_str(raw.get("employmentType"))) or "")
        workplace = WORKPLACE_MAP.get(_taxonomy_key(as_str(raw.get("workplaceType"))) or "")
        work_model: WorkModel | None = workplace or (
            "remote" if raw.get("isRemote") is True else None
        )

        description = as_str(raw.get("descriptionPlain")) or strip_html(
            as_str(raw.get("descriptionHtml")) or ""
        )

        draft = assemble_draft(
            source_key="ashby",
            source_name="Ashby",
            source_base_url=PLATFORM_URL,
            source_kind="ats_api",
            source_job_id=job_id,
            company=CompanyDraft(name=self._name_by_board.get(board.lower()) or board),
            title=title,
            description=description,
            location_text=as_str(raw.get("location")) or "",
            work_model=work_model,
            employment_type=employment,
            original_url=job_url,
            application_url=as_str(raw.get("applyUrl")) or job_url,
            posted_at=as_str(raw.get("publishedAt")),
            closing_date=None,
        )
        return NormaliseResult.success(draft)


def create_ashby_adapter(entries: list[str]) -> AshbyAdapter:
    return AshbyAdapter(entries)
