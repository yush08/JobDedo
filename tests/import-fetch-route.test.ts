import { afterEach, describe, expect, it, vi } from "vitest"

/**
 * End-to-end test of POST /api/v1/jobs/import/fetch — the public-URL prefill
 * endpoint. It asserts the route returns extracted JobPosting data for an open
 * page, refuses ToS-blocked platforms with a 422 (and never fetches them), and
 * validates its input.
 */

// `withErrorHandling` calls Next's `connection()`; stub only that.
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, connection: async () => {} }
})

const { POST } = await import("@/app/api/v1/jobs/import/fetch/route")

type RouteHandler = (request: Request) => Promise<Response>
const post = POST as unknown as RouteHandler

function request(body: unknown): Request {
  return new Request("http://localhost/api/v1/jobs/import/fetch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

const JOBPOSTING = JSON.stringify({
  "@type": "JobPosting",
  title: "Platform Engineer",
  hiringOrganization: { name: "Acme" },
  description: "Own the deployment platform and developer tooling.".padEnd(60, "."),
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("POST /api/v1/jobs/import/fetch", () => {
  it("returns structured fields extracted from an allowed public page", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        `<html><head><script type="application/ld+json">${JOBPOSTING}</script></head></html>`,
        { headers: { "content-type": "text/html" } },
      ),
    )
    const res = await post(request({ url: "https://careers.acme.com/jobs/platform" }))
    expect(res.status).toBe(200)
    const payload = await res.json()
    expect(payload.ok).toBe(true)
    expect(payload.data.fields.title).toBe("Platform Engineer")
    expect(payload.data.fields.company).toBe("Acme")
    expect(payload.data.source_key).toBe("other")
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("refuses a ToS-blocked platform with 422 and never fetches it", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const res = await post(request({ url: "https://www.linkedin.com/jobs/view/123" }))
    expect(res.status).toBe(422)
    const payload = await res.json()
    expect(payload.error.code).toBe("URL_IMPORT_UNAVAILABLE")
    expect(payload.error.details.reason).toBe("blocked_by_policy")
    expect(payload.error.details.source_key).toBe("linkedin")
    expect(payload.error.details.manual_import_supported).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("rejects a non-URL body with 400", async () => {
    const res = await post(request({ url: "not-a-url" }))
    expect(res.status).toBe(400)
  })

  it("returns 422 when an allowed page has no structured job data", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<html><body>nothing structured</body></html>", {
        headers: { "content-type": "text/html" },
      }),
    )
    const res = await post(request({ url: "https://careers.acme.com/jobs/platform" }))
    expect(res.status).toBe(422)
    const payload = await res.json()
    expect(payload.error.details.reason).toBe("no_jobposting")
  })
})
