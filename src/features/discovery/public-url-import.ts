import type { FetchLike } from "./types"
import {
  catalogEntryForUrl,
  isAutoFetchAllowed,
  type SourceCatalogEntry,
} from "./source-catalog"
import { extractJobPostingFromHtml, type ExtractedJobPosting } from "./job-posting-jsonld"

/**
 * Import a listing from a PUBLIC URL by reading the page's schema.org JobPosting
 * JSON-LD (see job-posting-jsonld.ts). This is the "permitted public URL import"
 * path: it only runs for hosts that allow automated access, and it only reads
 * machine-readable structured data the publisher embedded for aggregators.
 *
 * Platforms whose Terms of Service forbid automated access (LinkedIn, Naukri,
 * Internshala, Unstop, Indeed) are `blocked` in the catalog and are NEVER
 * fetched here — the caller falls back to pasted import for those.
 *
 * Safety: this performs a server-side fetch of a user-supplied URL, so it guards
 * against SSRF — only absolute http(s) URLs, no embedded credentials, no
 * loopback/private/link-local hosts, no non-standard ports — and bounds the
 * response size and time. (Hostname-based checks do not defend against DNS
 * rebinding; that is acceptable for a single-user local tool and documented.)
 */

export type PublicUrlImportFailure =
  | "invalid_url"
  | "unsupported_scheme"
  | "private_host"
  | "blocked_by_policy"
  | "fetch_failed"
  | "not_html"
  | "too_large"
  | "no_jobposting"

export type PublicUrlImportResult =
  | { ok: true; fields: ExtractedJobPosting; entry?: SourceCatalogEntry }
  | { ok: false; reason: PublicUrlImportFailure; entry?: SourceCatalogEntry; message: string }

export interface PublicUrlImportOptions {
  fetchImpl?: FetchLike
  timeoutMs?: number
  /** Hard cap on bytes read from the response body. */
  maxBytes?: number
}

const DEFAULT_TIMEOUT_MS = 10_000
const DEFAULT_MAX_BYTES = 2_000_000 // 2 MB is ample for a listing page.

const FAILURE_MESSAGES: Record<PublicUrlImportFailure, string> = {
  invalid_url: "That is not a valid absolute URL.",
  unsupported_scheme: "Only http(s) URLs can be imported.",
  private_host: "That URL points to a private or local address and cannot be fetched.",
  blocked_by_policy:
    "This platform does not permit automated access — paste the listing details instead.",
  fetch_failed: "The page could not be fetched. Paste the listing details instead.",
  not_html: "That URL did not return a web page. Paste the listing details instead.",
  too_large: "That page is too large to import automatically. Paste the listing details instead.",
  no_jobposting:
    "No structured job data was found on that page. Paste the listing details instead.",
}

function fail(
  reason: PublicUrlImportFailure,
  entry?: SourceCatalogEntry,
): PublicUrlImportResult {
  return { ok: false, reason, entry, message: FAILURE_MESSAGES[reason] }
}

/** Reject loopback, private, link-local and obviously-internal hosts (SSRF). */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "")
  if (!host) return true
  if (host === "localhost" || host.endsWith(".localhost")) return true
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".test")) return true
  // A bare single-label host (no dot) is almost certainly internal.
  if (!host.includes(".") && !host.includes(":")) return true

  // IPv4 literals.
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 10) return true
    if (a === 127) return true
    if (a === 0) return true
    if (a === 169 && b === 254) return true // link-local
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a >= 224) return true // multicast / reserved
    return false
  }

  // IPv6 loopback / unique-local / link-local.
  if (host === "::1" || host === "::") return true
  if (host.startsWith("fc") || host.startsWith("fd")) return true // fc00::/7
  if (host.startsWith("fe80")) return true // link-local
  return false
}

/** Validate a user-supplied URL for safe server-side fetching. */
function validateUrl(url: string): { url: URL } | { reason: PublicUrlImportFailure } {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { reason: "invalid_url" }
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { reason: "unsupported_scheme" }
  }
  if (parsed.username || parsed.password) return { reason: "private_host" }
  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
    return { reason: "private_host" }
  }
  if (isPrivateHost(parsed.hostname)) return { reason: "private_host" }
  return { url: parsed }
}

/** Read a response body up to `maxBytes`, aborting if it is larger. */
async function readBounded(response: Response, maxBytes: number): Promise<string | null> {
  const body = response.body
  if (!body) {
    const text = await response.text()
    return text.length > maxBytes ? null : text
  }
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let received = 0
  let text = ""
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.byteLength
    if (received > maxBytes) {
      await reader.cancel().catch(() => {})
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
  text += decoder.decode()
  return text
}

export async function fetchPublicListing(
  url: string,
  options: PublicUrlImportOptions = {},
): Promise<PublicUrlImportResult> {
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as FetchLike | undefined)
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES

  const validated = validateUrl(url)
  if ("reason" in validated) return fail(validated.reason)

  const entry = catalogEntryForUrl(url)
  if (!isAutoFetchAllowed(url)) return fail("blocked_by_policy", entry)
  if (!fetchImpl) return fail("fetch_failed", entry)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response: Response
  try {
    response = await fetchImpl(validated.url.toString(), {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        // A neutral, honest UA — no user data, no impersonation.
        "user-agent": "JobDedo/1.0 (+job-listing-import; schema.org JobPosting)",
        accept: "text/html,application/xhtml+xml",
      },
    })
  } catch {
    return fail("fetch_failed", entry)
  } finally {
    clearTimeout(timer)
  }

  if (!response.ok) return fail("fetch_failed", entry)

  const contentType = response.headers.get("content-type") ?? ""
  if (contentType && !/text\/html|application\/xhtml|text\/plain/i.test(contentType)) {
    return fail("not_html", entry)
  }

  const html = await readBounded(response, maxBytes)
  if (html === null) return fail("too_large", entry)

  const fields = extractJobPostingFromHtml(html)
  if (!fields) return fail("no_jobposting", entry)

  return { ok: true, fields, entry }
}
