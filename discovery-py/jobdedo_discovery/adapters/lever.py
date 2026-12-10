"""Lever public postings adapter — parity with
``src/features/discovery/adapters/lever.ts``.

ACCESS METHOD (documented + public; employer-published data, no login/CAPTCHA):
  GET https://api.lever.co/v0/postings/{company_slug}?mode=json

Lever does NOT publish the company name (it comes from the configured slug), no
salary field (only free text in ``additional``) and no application deadline
(``closing_date`` stays null).
"""

from __future__ import annotations

from dataclasses import dataclass
from urllib.parse import quote, unquote, urlsplit

from ..http import HttpError, fetch_json, take_budget
from ..models import CompanyDraft, EmploymentType, WorkModel
from ..normalize import strip_html, to_iso_instant
from .base import (
    BUDGET_EXHAUSTED,
    AdapterContext,
    AdapterFailure,
    AdapterFetchResult,
    NormaliseResult,
    RawListing,
)
from .shared import as_num, as_record, as_str, assemble_draft, error_message

__all__ = ["LeverAdapter", "LeverTarget", "create_lever_adapter", "parse_lever_targets"]

API_BASE = "https://api.lever.co/v0/postings"
PLATFORM_URL = "https://api.lever.co"

COMMITMENT_MAP: dict[str, EmploymentType] = {
    "permanent": "full_time",
    "full-time": "full_time",
    "full time": "full_time",
    "part-time": "part_time",
    "part time": "part_time",
    "short term": "contract",
    "short-term": "contract",
    "fixed-term": "contract",
    "fixed term": "contract",
    "contract": "contract",
    "internship": "internship",
}

WORKPLACE_MAP: dict[str, WorkModel] = {
    "remote": "remote",
    "hybrid": "hybrid",
    "onsite": "onsite",
}


@dataclass(frozen=True)
class LeverTarget:
    slug: str
    name: str  # "" when no display name configured


def parse_lever_targets(entries: list[str]) -> list[LeverTarget]:
    """Parse ``spotify=Spotify`` / ``spotify`` config entries."""
    targets: list[LeverTarget] = []
    for raw in entries:
        entry = raw.strip()
        if not entry:
            continue
        eq = entry.find("=")
        if eq <= 0:
            target = LeverTarget(slug=entry, name="")
        else:
            target = LeverTarget(slug=entry[:eq].strip(), name=entry[eq + 1 :].strip())
        if target.slug:
            targets.append(target)
    return targets


def _slug_from_url(url: str) -> str | None:
    try:
        parts = [p for p in urlsplit(url).path.split("/") if p]
    except ValueError:
        return None
    return unquote(parts[0]) if parts else None


def _first_location(value: object) -> str | None:
    return as_str(value[0]) if isinstance(value, list) and value else None


def _compose_description(raw: RawListing) -> str:
    parts: list[str] = []
    plain = as_str(raw.get("descriptionPlain"))
    if plain:
        parts.append(plain)

    lists = raw.get("lists")
    if isinstance(lists, list):
        for entry in lists:
            item = as_record(entry)
            if not item:
                continue
            heading = as_str(item.get("text"))
            body = strip_html(as_str(item.get("content")) or "")
            if body:
                parts.append(f"{heading}\n{body}" if heading else body)

    additional = as_str(raw.get("additionalPlain")) or strip_html(
        as_str(raw.get("additional")) or ""
    )
    if additional:
        parts.append(additional)

    text = "\n\n".join(parts)
    text = _collapse_inline_ws(text)
    return text


def _collapse_inline_ws(text: str) -> str:
    import re

    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" ?\n ?", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


class LeverAdapter:
    key = "lever"
    name = "Lever"

    def __init__(self, entries: list[str]) -> None:
        self._targets = parse_lever_targets(entries)
        self._name_by_slug = {t.slug.lower(): t.name for t in self._targets}
        self._sole_target = self._targets[0] if len(self._targets) == 1 else None
        self.targets = [t.slug for t in self._targets]
        self.enabled = len(self._targets) > 0
        count = len(self._targets)
        self.status = (
            f"Public Lever postings API · {count} company "
            f"slug{'' if count == 1 else 's'} configured"
            if count
            else "No Lever company slugs configured (set DISCOVERY_LEVER_POSTINGS)"
        )

    def fetch_all(self, ctx: AdapterContext) -> AdapterFetchResult:
        result = AdapterFetchResult(source_key=self.key)
        for target in self._targets:
            if not take_budget(ctx.budget):
                result.failures.append(AdapterFailure(target.slug, BUDGET_EXHAUSTED))
                continue
            result.requests += 1
            try:
                payload = fetch_json(
                    ctx.client,
                    f"{API_BASE}/{quote(target.slug, safe='')}?mode=json",
                    timeout_ms=ctx.timeout_ms,
                    max_retries=ctx.max_retries,
                    sleep=ctx.sleep,
                    rng=ctx.rng,
                )
                if not isinstance(payload, list):
                    raise HttpError(
                        f'Lever slug "{target.slug}" did not return a JSON array of postings'
                    )
                for item in payload:
                    posting = as_record(item)
                    if posting:
                        result.listings.append({**posting, "_target": target.slug})
            except Exception as error:  # noqa: BLE001 - reported per target, never thrown
                result.failures.append(AdapterFailure(target.slug, error_message(error)))
        return result

    def normalise(self, raw: RawListing) -> NormaliseResult:
        job_id = as_str(raw.get("id"))
        if not job_id:
            return NormaliseResult.failure("missing `id`")

        title = as_str(raw.get("text"))
        if not title:
            return NormaliseResult.failure("missing `text` (title)")

        hosted_url = as_str(raw.get("hostedUrl"))
        if not hosted_url:
            return NormaliseResult.failure("missing `hostedUrl`")

        slug = as_str(raw.get("_target")) or _slug_from_url(hosted_url)
        if not slug and self._sole_target:
            slug = self._sole_target.slug
        if not slug:
            return NormaliseResult.failure("cannot determine the company slug for this posting")

        categories = as_record(raw.get("categories"))
        commitment = as_str(categories.get("commitment")) if categories else None
        workplace_raw = as_str(raw.get("workplaceType"))
        workplace = workplace_raw.lower() if workplace_raw else None
        description = _compose_description(raw)

        location_text = ""
        if categories:
            location_text = (
                as_str(categories.get("location"))
                or _first_location(categories.get("allLocations"))
                or ""
            )

        work_model: WorkModel | None = WORKPLACE_MAP.get(workplace) if workplace else None
        employment: EmploymentType | None = (
            COMMITMENT_MAP.get(commitment.lower()) if commitment else None
        )

        draft = assemble_draft(
            source_key="lever",
            source_name="Lever",
            source_base_url=PLATFORM_URL,
            source_kind="ats_api",
            source_job_id=job_id,
            company=CompanyDraft(name=self._name_by_slug.get(slug.lower()) or slug),
            title=title,
            description=description,
            location_text=location_text,
            source_country=as_str(raw.get("country")),
            work_model=work_model,
            employment_type=employment,
            original_url=hosted_url,
            application_url=as_str(raw.get("applyUrl")) or hosted_url,
            posted_at=_to_iso(raw.get("createdAt")),
            closing_date=None,
        )
        return NormaliseResult.success(draft)


def _to_iso(value: object) -> str | None:
    ms = as_num(value)
    if ms is None or ms <= 0:
        return None
    try:
        return to_iso_instant(ms)
    except ValueError:
        return None


def create_lever_adapter(entries: list[str]) -> LeverAdapter:
    return LeverAdapter(entries)
