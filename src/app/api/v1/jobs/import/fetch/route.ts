import type { NextRequest } from "next/server"
import { ok, fail, withErrorHandling } from "@/lib/api/responses"
import { guard, readJson } from "@/lib/api/guards"
import { publicUrlImportSchema } from "@/lib/validation/schemas"
import { fetchPublicListing } from "@/features/discovery/public-url-import"

/**
 * POST /api/v1/jobs/import/fetch — prefill a manual import from a public URL.
 *
 * Reads the schema.org JobPosting JSON-LD that a publisher embedded on an open
 * public page (the data Google for Jobs consumes) and returns it so the Import
 * dialog can pre-fill the form for the candidate to review and submit. It does
 * NOT persist anything — the user still confirms via POST /api/v1/jobs/import.
 *
 * Hosts whose Terms of Service forbid automated access (LinkedIn, Naukri,
 * Internshala, Unstop, Indeed) are never fetched; the response explains that the
 * listing must be pasted instead. SSRF and size/time bounds live in
 * `fetchPublicListing`.
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  // Tighter budget than paste import: this makes an outbound network request.
  const limited = guard(request, "jobs:import:fetch", 10, 60_000)
  if (limited) return limited

  const body = await readJson(request, publicUrlImportSchema)
  if (body instanceof Response) return body

  const result = await fetchPublicListing(body.url)

  if (!result.ok) {
    // 422: the URL was understood but could not be auto-imported (blocked host,
    // no structured data, not reachable). The client falls back to paste import.
    return fail("URL_IMPORT_UNAVAILABLE", result.message, 422, {
      reason: result.reason,
      source_key: result.entry?.key ?? null,
      manual_import_supported: result.entry?.manualImportSupported ?? true,
    })
  }

  return ok({
    source_key: result.entry?.key ?? "other",
    source_name: result.entry?.name ?? "Company site",
    fields: result.fields,
  })
})
