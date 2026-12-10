/**
 * Source catalog — the single, honest source of truth for every job platform
 * JobDedo knows about, and exactly how (and whether) it can integrate with each.
 *
 * This exists so the UI, the discovery service and the docs never drift apart or
 * overstate a capability. Each entry records the STRONGEST integration that is
 * both legally and technically available today, verified during the integration
 * investigation (see docs/discovery-sources.md):
 *
 *   - automated_public_api — an official, public, documented JSON endpoint we
 *     read directly (Greenhouse, Lever, Ashby).
 *   - partner_api_required — an official API exists but is gated behind a
 *     partnership/approval we do not have (LinkedIn Job Posting API is
 *     partner-only AND push-only; there is no public read API).
 *   - manual_only — no authorized automated feed of any kind; the legitimate
 *     path is user-initiated import (paste a listing, or import a public URL).
 *
 * `autoFetchPolicy` governs the "import from a public URL" feature: `blocked`
 * hosts are NEVER fetched by the server (their Terms of Service prohibit
 * automated access and/or they enforce anti-bot protection), so for those a
 * candidate pastes the listing content themselves. Any host not in the catalog
 * (e.g. a company careers page) defaults to `allowed`.
 *
 * We never scrape behind authentication, defeat anti-bot controls, bypass
 * CAPTCHAs or use undocumented endpoints — "publicly reachable" is not
 * "authorized".
 */

export type IntegrationType =
  | "automated_public_api"
  | "partner_api_required"
  | "manual_only"

export type AutoFetchPolicy = "allowed" | "blocked"

export interface SourceCatalogEntry {
  /** Stable key (matches adapter keys and `manual:<key>` source keys). */
  key: string
  /** Display name. */
  name: string
  /** Platform home, for links and attribution. */
  baseUrl: string
  /** Strongest integration available today. */
  integrationType: IntegrationType
  /** Whether a candidate can bring listings in via Import a listing. */
  manualImportSupported: boolean
  /**
   * Whether the server may fetch a public listing URL on this host to extract
   * schema.org JobPosting data. `blocked` where ToS/anti-bot forbid it.
   */
  autoFetchPolicy: AutoFetchPolicy
  /**
   * When present, auto-fetch is permitted ONLY for URL paths that start with one
   * of these prefixes — used to honor a host's robots.txt exactly (e.g. Unstop
   * allows /job and /internship but disallows user/profile/API paths). When
   * absent, every path on an `allowed` host is permitted.
   */
  autoFetchAllowedPaths?: string[]
  /** Hostnames that belong to this platform (for URL → source mapping). */
  hostnames: string[]
  /** One-line, user-facing availability status (never overstated). */
  status: string
  /** What was found during the access investigation (ToS / API reality). */
  accessNote: string
}

export const SOURCE_CATALOG: SourceCatalogEntry[] = [
  {
    key: "greenhouse",
    name: "Greenhouse",
    baseUrl: "https://boards.greenhouse.io",
    integrationType: "automated_public_api",
    manualImportSupported: false,
    autoFetchPolicy: "allowed",
    hostnames: ["greenhouse.io", "boards.greenhouse.io", "job-boards.greenhouse.io"],
    status: "Automated — official public job board JSON API.",
    accessNote:
      "Greenhouse publishes a documented public board API (boards-api.greenhouse.io). Read directly, no credentials.",
  },
  {
    key: "lever",
    name: "Lever",
    baseUrl: "https://jobs.lever.co",
    integrationType: "automated_public_api",
    manualImportSupported: false,
    autoFetchPolicy: "allowed",
    hostnames: ["lever.co", "jobs.lever.co", "api.lever.co"],
    status: "Automated — official public postings JSON API.",
    accessNote:
      "Lever publishes a documented public postings API (api.lever.co/v0/postings). Read directly, no credentials.",
  },
  {
    key: "ashby",
    name: "Ashby",
    baseUrl: "https://jobs.ashbyhq.com",
    integrationType: "automated_public_api",
    manualImportSupported: false,
    autoFetchPolicy: "allowed",
    hostnames: ["ashbyhq.com", "jobs.ashbyhq.com", "api.ashbyhq.com"],
    status: "Automated — official public job board JSON API.",
    accessNote:
      "Ashby publishes a documented public job-board API (api.ashbyhq.com/posting-api). Read directly, no credentials.",
  },
  {
    key: "linkedin",
    name: "LinkedIn",
    baseUrl: "https://www.linkedin.com",
    integrationType: "partner_api_required",
    manualImportSupported: true,
    autoFetchPolicy: "blocked",
    hostnames: ["linkedin.com", "www.linkedin.com"],
    status: "Manual import only — partner API is push-only and closed to new partners.",
    accessNote:
      "The only official API is the LinkedIn Talent Solutions Job Posting API: partner-approved, OAuth-gated, and for pushing jobs INTO LinkedIn from an ATS — not reading/searching postings. LinkedIn is not accepting new partnerships for it. No public read API exists. robots.txt sets `User-agent: * / Disallow: /` and states automated access without express permission is strictly prohibited; scraping also violates the User Agreement.",
  },
  {
    key: "naukri",
    name: "Naukri",
    baseUrl: "https://www.naukri.com",
    integrationType: "manual_only",
    manualImportSupported: true,
    autoFetchPolicy: "blocked",
    hostnames: ["naukri.com", "www.naukri.com"],
    status: "Manual import only — no official API; automated access prohibited.",
    accessNote:
      "No official public or partner job API is documented. Even robots.txt returns HTTP 403 to automated clients (aggressive anti-bot), and the Terms of Use prohibit automated data collection. Third-party scrapers exist but are unauthorized.",
  },
  {
    key: "internshala",
    name: "Internshala",
    baseUrl: "https://internshala.com",
    integrationType: "manual_only",
    manualImportSupported: true,
    autoFetchPolicy: "blocked",
    hostnames: ["internshala.com", "www.internshala.com"],
    status: "Manual import only — no public API; listing pages disallowed to bots.",
    accessNote:
      "No official API or developer feed is published. robots.txt disallows the actual listing paths for `User-agent: *` (/internship/details/, /job/details/, /internship/search/, /job/search/) and any query URL (/*?*), and the Terms & Conditions prohibit automated extraction. Third-party scrapers exist but are unauthorized.",
  },
  {
    key: "unstop",
    name: "Unstop",
    baseUrl: "https://unstop.com",
    integrationType: "manual_only",
    manualImportSupported: true,
    // Unstop's robots.txt explicitly `Allow:`s /job and /internship for
    // `User-agent: *`, and those pages publish schema.org JobPosting JSON-LD, so
    // single-URL public import of a listing is authorized. We gate to exactly the
    // robots-allowed path prefixes (covers /job, /jobs, /internship, /internships)
    // and never crawl in bulk — no documented API exists for that.
    autoFetchPolicy: "allowed",
    autoFetchAllowedPaths: ["/job", "/internship"],
    hostnames: ["unstop.com", "www.unstop.com"],
    status: "Manual + public-URL import — robots.txt permits /job & /internship; no bulk feed.",
    accessNote:
      "No official, documented public or partner API exists for bulk discovery (an undocumented endpoint referenced by scrapers is not authorized, so it is unused). However, Unstop's robots.txt explicitly Allows /job and /internship for all user-agents, and those listing pages embed schema.org JobPosting JSON-LD — so a candidate can import a single public listing URL (the server reads only that structured data). A bulk sitemap adapter is technically reachable but deferred pending Terms-of-Service confirmation for automated collection.",
  },
  {
    key: "indeed",
    name: "Indeed",
    baseUrl: "https://www.indeed.com",
    integrationType: "partner_api_required",
    manualImportSupported: true,
    autoFetchPolicy: "blocked",
    hostnames: ["indeed.com", "www.indeed.com", "in.indeed.com"],
    status: "Manual import only — publisher/partner program required; scraping prohibited.",
    accessNote:
      "Indeed's public Publisher Job Search API was retired; job data access now requires an approved partner/employer agreement. Scraping is prohibited by the Terms of Service.",
  },
]

const BY_KEY = new Map(SOURCE_CATALOG.map((entry) => [entry.key, entry]))

export function getSourceCatalogEntry(key: string): SourceCatalogEntry | undefined {
  return BY_KEY.get(key)
}

/** Normalise a hostname: lowercase, strip a leading `www.` and any port. */
function normalizeHost(host: string): string {
  return host
    .toLowerCase()
    .replace(/:\d+$/, "")
    .replace(/^www\./, "")
}

/**
 * Map an absolute http(s) URL to its catalog entry, by registrable-ish host
 * match. Returns undefined for hosts we do not catalog (e.g. company sites) —
 * callers treat an uncatalogued host as an open site (auto-fetch allowed).
 */
export function catalogEntryForUrl(url: string): SourceCatalogEntry | undefined {
  let host: string
  try {
    host = normalizeHost(new URL(url).hostname)
  } catch {
    return undefined
  }
  if (!host) return undefined
  return SOURCE_CATALOG.find((entry) =>
    entry.hostnames.some((h) => {
      const n = normalizeHost(h)
      return host === n || host.endsWith(`.${n}`)
    }),
  )
}

/**
 * Whether the server is permitted to fetch a public listing on this URL's host
 * to extract structured data. Uncatalogued hosts (company sites) are allowed;
 * catalogued hosts follow their `autoFetchPolicy`, and when an entry pins
 * `autoFetchAllowedPaths`, only URLs whose path starts with one of those
 * prefixes are permitted (honoring the host's robots.txt exactly).
 */
export function isAutoFetchAllowed(url: string): boolean {
  const entry = catalogEntryForUrl(url)
  if (!entry) return true
  if (entry.autoFetchPolicy !== "allowed") return false
  if (!entry.autoFetchAllowedPaths || entry.autoFetchAllowedPaths.length === 0) return true
  let path: string
  try {
    path = new URL(url).pathname.toLowerCase()
  } catch {
    return false
  }
  return entry.autoFetchAllowedPaths.some((prefix) => path.startsWith(prefix.toLowerCase()))
}
