import type { JobDraft } from "./types";
import { assembleDraft } from "./adapters/shared";
import { canonicalizeUrl, domainFromUrl, squash, stripHtml } from "./normalize";

/**
 * Manual job import.
 *
 * The prioritised Indian/global platforms (LinkedIn, Internshala, Unstop,
 * Naukri, Indeed) publish NO authorized automated feed, and scraping them is
 * prohibited — so their automated connectors stay disabled (see
 * `service.ts`). This module is the legitimate alternative the brief asks for:
 * a candidate who is already looking at a listing pastes its URL and
 * description, and JobDedo normalises that USER-PROVIDED content into the exact
 * same `JobDraft` shape every adapter produces.
 *
 * Nothing is scraped or invented: the title/company/URL/description come from
 * the person importing, and skills/roles/location/compensation are inferred
 * only from the text they pasted (identical honesty rules to the adapters).
 * Source attribution is preserved via a dedicated `manual:<platform>` source
 * key that can never collide with an automated adapter's rows.
 */

export type ManualImportSourceKey =
  | "linkedin"
  | "internshala"
  | "unstop"
  | "naukri"
  | "indeed"
  | "other";

export interface ManualImportSource {
  key: ManualImportSourceKey;
  name: string;
  base_url: string;
}

/** Platforms offered for manual import, in the brief's priority order. */
export const MANUAL_IMPORT_SOURCES: ManualImportSource[] = [
  { key: "linkedin", name: "LinkedIn", base_url: "https://www.linkedin.com" },
  { key: "internshala", name: "Internshala", base_url: "https://internshala.com" },
  { key: "unstop", name: "Unstop", base_url: "https://unstop.com" },
  { key: "naukri", name: "Naukri", base_url: "https://www.naukri.com" },
  { key: "indeed", name: "Indeed", base_url: "https://www.indeed.com" },
  { key: "other", name: "Other / company site", base_url: "" },
];

const SOURCE_BY_KEY = new Map(MANUAL_IMPORT_SOURCES.map((s) => [s.key, s]));

export function isManualImportSource(value: string): value is ManualImportSourceKey {
  return SOURCE_BY_KEY.has(value as ManualImportSourceKey);
}

export interface ManualImportInput {
  source: ManualImportSourceKey;
  /** Original listing URL exactly as the candidate pasted it. */
  original_url: string;
  title: string;
  company: string;
  /** Pasted job description (plain text or HTML — HTML is stripped). */
  description: string;
  /** Optional free-text location ("Bengaluru, India", "Remote"). */
  location_text?: string;
  /** Optional direct application URL (defaults to the listing URL). */
  application_url?: string;
  /** Optional application deadline the listing states (YYYY-MM-DD). */
  closing_date?: string | null;
}

/**
 * Build a `JobDraft` from user-provided listing content.
 *
 * `source_job_id` is the canonical form of the listing URL, so re-importing the
 * same posting updates the existing row (idempotent) instead of duplicating it.
 */
export function buildManualImportDraft(input: ManualImportInput): JobDraft {
  const source = SOURCE_BY_KEY.get(input.source) ?? SOURCE_BY_KEY.get("other")!;
  const originalUrl = squash(input.original_url);
  const canonical = canonicalizeUrl(originalUrl);

  // A stable per-listing identifier for dedupe: prefer the canonical URL, fall
  // back to the raw URL only when it is not an absolute http(s) URL.
  const sourceJobId = canonical || originalUrl;

  const baseUrl = source.base_url || hostBase(originalUrl);
  const description = stripHtml(input.description);

  return assembleDraft({
    source_key: `manual:${source.key}`,
    source_name: `${source.name} (manual import)`,
    source_base_url: baseUrl,
    source_kind: "job_board",
    source_job_id: sourceJobId,
    company: {
      name: squash(input.company),
      domain: "",
      official_website_url: "",
      careers_page_url: "",
      industry: "",
    },
    title: squash(input.title),
    description,
    location_text: squash(input.location_text ?? ""),
    original_url: originalUrl,
    application_url: squash(input.application_url ?? "") || originalUrl,
    posted_at: null,
    closing_date: input.closing_date ?? null,
  });
}

/** `https://host` for an absolute URL, else "" (never invents a domain). */
function hostBase(url: string): string {
  const domain = domainFromUrl(url);
  return domain ? `https://${domain}` : "";
}
