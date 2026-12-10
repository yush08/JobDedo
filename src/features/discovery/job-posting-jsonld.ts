import type { EmploymentType, WorkModel } from "@/types"
import { stripHtml, squash } from "./normalize"

/**
 * schema.org JobPosting extraction from a page's embedded JSON-LD.
 *
 * This is the SAME structured data that employers publish for Google for Jobs
 * (`<script type="application/ld+json">` with `"@type": "JobPosting"`). Reading
 * it from an open public page is the legitimate, authorized way to import a
 * listing — there is no scraping of rendered HTML, no login, no anti-bot
 * circumvention: we only parse machine-readable data the publisher put there on
 * purpose. Hosts whose Terms of Service forbid automated access are never
 * fetched in the first place (see `source-catalog.ts` / `public-url-import.ts`).
 *
 * Everything here is pure and network-free, so it is fully unit-testable with
 * HTML fixtures. Fields the markup does not contain stay empty/null — nothing is
 * invented.
 */

export interface ExtractedJobPosting {
  title: string
  company: string
  /** Plain text (HTML in the JSON-LD description is stripped). */
  description: string
  location_text: string
  /** Only set when the markup is explicit (e.g. TELECOMMUTE → remote). */
  work_model: WorkModel
  /** Only set when the markup maps cleanly, else "unknown". */
  employment_type: EmploymentType
  salary_min: number | null
  salary_max: number | null
  salary_currency: string
  salary_period: "month" | "year" | "one_time"
  /** ISO timestamp when `datePosted` is present and valid, else null. */
  posted_at: string | null
  /** YYYY-MM-DD when `validThrough` is present and valid, else null. */
  closing_date: string | null
  /** `url`/`sameAs` from the markup when present (application link candidate). */
  application_url: string
}

/* ------------------------------------------------------------------ */
/* JSON-LD block extraction                                            */
/* ------------------------------------------------------------------ */

const LDJSON_RE =
  /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi

/** Parse every JSON-LD block in an HTML string (tolerant of malformed blocks). */
export function parseJsonLdBlocks(html: string): unknown[] {
  const out: unknown[] = []
  let match: RegExpExecArray | null
  LDJSON_RE.lastIndex = 0
  while ((match = LDJSON_RE.exec(html)) !== null) {
    const raw = match[1]?.trim()
    if (!raw) continue
    try {
      out.push(JSON.parse(raw))
    } catch {
      // Some sites emit multiple concatenated JSON objects or trailing commas;
      // a single unparseable block must never break the others.
    }
  }
  return out
}

/** Flatten nested JSON-LD (arrays + `@graph`) into a flat list of objects. */
function flatten(node: unknown, acc: Record<string, unknown>[]): void {
  if (Array.isArray(node)) {
    for (const item of node) flatten(item, acc)
    return
  }
  if (node && typeof node === "object") {
    const obj = node as Record<string, unknown>
    acc.push(obj)
    if (Array.isArray(obj["@graph"])) flatten(obj["@graph"], acc)
  }
}

function isJobPosting(obj: Record<string, unknown>): boolean {
  const type = obj["@type"]
  if (typeof type === "string") return type === "JobPosting"
  if (Array.isArray(type)) return type.some((t) => t === "JobPosting")
  return false
}

/* ------------------------------------------------------------------ */
/* Field mapping                                                       */
/* ------------------------------------------------------------------ */

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
    return Number(value)
  }
  return null
}

function orgName(value: unknown): string {
  if (typeof value === "string") return squash(value)
  if (value && typeof value === "object") {
    return squash(asString((value as Record<string, unknown>).name))
  }
  return ""
}

/** Build a human location string from one schema.org `jobLocation` entry. */
function placeToText(place: Record<string, unknown>): string {
  const address = place.address
  if (typeof address === "string") return squash(address)
  const addr = (address && typeof address === "object" ? address : {}) as Record<string, unknown>
  const parts = [addr.addressLocality, addr.addressRegion, addr.addressCountry]
    .map((p) => (typeof p === "string" ? p : orgName(p)))
    .map((p) => p.trim())
    .filter(Boolean)
  // De-duplicate repeated components (some feeds set locality = region = country,
  // e.g. "India, India, India") while preserving order, case-insensitively.
  const seen = new Set<string>()
  const unique = parts.filter((p) => {
    const key = p.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return unique.join(", ")
}

function locationText(value: unknown): string {
  const places: string[] = []
  const collect = (v: unknown) => {
    if (Array.isArray(v)) {
      for (const item of v) collect(item)
    } else if (v && typeof v === "object") {
      const text = placeToText(v as Record<string, unknown>)
      if (text) places.push(text)
    } else if (typeof v === "string") {
      const t = v.trim()
      if (t) places.push(t)
    }
  }
  collect(value)
  // De-duplicate while preserving order.
  return [...new Set(places)].join(" · ")
}

const EMPLOYMENT_MAP: Record<string, EmploymentType> = {
  FULL_TIME: "full_time",
  PART_TIME: "part_time",
  CONTRACTOR: "contract",
  TEMPORARY: "contract",
  INTERN: "internship",
  INTERNSHIP: "internship",
}

function employmentType(value: unknown): EmploymentType {
  const first = Array.isArray(value) ? value[0] : value
  const token = asString(first).toUpperCase().replace(/[\s-]+/g, "_")
  return EMPLOYMENT_MAP[token] ?? "unknown"
}

function salaryPeriod(unit: unknown): "month" | "year" | "one_time" {
  const token = asString(unit).toUpperCase()
  if (token === "YEAR" || token === "ANNUAL" || token === "YEARLY") return "year"
  // HOUR/DAY/WEEK/MONTH all normalise to the app's monthly bucket for display;
  // we never fabricate a period, defaulting to month when unspecified.
  return "month"
}

function toIsoOrNull(value: unknown): string | null {
  const s = asString(value)
  if (!s) return null
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function toDateOrNull(value: unknown): string | null {
  const iso = toIsoOrNull(value)
  return iso ? iso.slice(0, 10) : null
}

function firstUrl(...values: unknown[]): string {
  for (const v of values) {
    if (typeof v === "string" && /^https?:\/\//i.test(v.trim())) return v.trim()
    if (Array.isArray(v)) {
      const found = v.find((x) => typeof x === "string" && /^https?:\/\//i.test(x))
      if (typeof found === "string") return found.trim()
    }
  }
  return ""
}

function mapJobPosting(obj: Record<string, unknown>): ExtractedJobPosting {
  const salaryObj = (obj.baseSalary && typeof obj.baseSalary === "object"
    ? (obj.baseSalary as Record<string, unknown>)
    : {}) as Record<string, unknown>
  const salaryValue = (salaryObj.value && typeof salaryObj.value === "object"
    ? (salaryObj.value as Record<string, unknown>)
    : {}) as Record<string, unknown>

  const min = asNumber(salaryValue.minValue) ?? asNumber(salaryValue.value)
  const max = asNumber(salaryValue.maxValue) ?? asNumber(salaryValue.value)
  const currency = asString(salaryObj.currency) || asString(salaryValue.currency)

  const remote =
    asString(obj.jobLocationType).toUpperCase() === "TELECOMMUTE"
  const work_model: WorkModel = remote ? "remote" : "unknown"

  return {
    title: squash(asString(obj.title)),
    company: orgName(obj.hiringOrganization),
    description: stripHtml(asString(obj.description)),
    location_text:
      locationText(obj.jobLocation) ||
      locationText(obj.applicantLocationRequirements) ||
      (remote ? "Remote" : ""),
    work_model,
    employment_type: employmentType(obj.employmentType),
    salary_min: min,
    salary_max: max,
    salary_currency: currency,
    salary_period: salaryPeriod(salaryValue.unitText),
    posted_at: toIsoOrNull(obj.datePosted),
    closing_date: toDateOrNull(obj.validThrough),
    application_url: firstUrl(obj.url, obj.sameAs),
  }
}

/**
 * Extract the first JobPosting found in a page's JSON-LD, or null if none.
 * `title` is treated as the minimum viable signal — a JobPosting block with no
 * title is ignored rather than returned as an empty husk.
 */
export function extractJobPostingFromHtml(html: string): ExtractedJobPosting | null {
  const blocks = parseJsonLdBlocks(html)
  const flat: Record<string, unknown>[] = []
  for (const block of blocks) flatten(block, flat)
  for (const obj of flat) {
    if (isJobPosting(obj)) {
      const mapped = mapJobPosting(obj)
      if (mapped.title) return mapped
    }
  }
  return null
}
