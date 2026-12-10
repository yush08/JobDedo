import { describe, expect, it, vi } from "vitest"

import {
  fetchPublicListing,
  isPrivateHost,
} from "@/features/discovery/public-url-import"
import type { FetchLike } from "@/features/discovery/types"

const JOBPOSTING = JSON.stringify({
  "@type": "JobPosting",
  title: "Backend Engineer",
  hiringOrganization: { name: "Acme" },
  description: "Build resilient services in Go and Postgres.".padEnd(60, "."),
  jobLocation: { address: { addressLocality: "Remote" } },
})

function htmlPage(jsonLd = JOBPOSTING): string {
  return `<!doctype html><html><head><script type="application/ld+json">${jsonLd}</script></head><body></body></html>`
}

function stubFetch(
  body: string,
  init: { status?: number; contentType?: string } = {},
): FetchLike {
  return vi.fn(async () =>
    new Response(body, {
      status: init.status ?? 200,
      headers: { "content-type": init.contentType ?? "text/html; charset=utf-8" },
    }),
  ) as unknown as FetchLike
}

describe("isPrivateHost (SSRF guard)", () => {
  it("rejects loopback, private, link-local and internal hosts", () => {
    for (const host of [
      "localhost",
      "app.localhost",
      "service.internal",
      "db.local",
      "127.0.0.1",
      "10.0.0.5",
      "192.168.1.10",
      "172.16.3.4",
      "172.31.255.255",
      "169.254.1.1",
      "0.0.0.0",
      "::1",
      "fc00::1",
      "fe80::1",
      "intranet", // single label, no dot
    ]) {
      expect(isPrivateHost(host), host).toBe(true)
    }
  })

  it("accepts ordinary public hostnames", () => {
    for (const host of ["careers.acme.com", "boards.greenhouse.io", "example.org", "8.8.8.8"]) {
      expect(isPrivateHost(host), host).toBe(false)
    }
  })
})

describe("fetchPublicListing", () => {
  it("rejects a non-URL / non-http scheme", async () => {
    expect((await fetchPublicListing("not a url")).ok).toBe(false)
    const scheme = await fetchPublicListing("ftp://example.com/x")
    expect(scheme.ok).toBe(false)
    if (!scheme.ok) expect(scheme.reason).toBe("unsupported_scheme")
  })

  it("rejects private/internal addresses without fetching", async () => {
    const fetchImpl = stubFetch(htmlPage())
    const result = await fetchPublicListing("http://127.0.0.1/jobs/1", { fetchImpl })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("private_host")
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it("rejects a URL with embedded credentials or a non-standard port", async () => {
    const creds = await fetchPublicListing("https://user:pass@example.com/x")
    expect(creds.ok).toBe(false)
    const port = await fetchPublicListing("https://example.com:8080/x")
    expect(port.ok).toBe(false)
  })

  it("never fetches a ToS-blocked platform (LinkedIn, Naukri, …)", async () => {
    const fetchImpl = stubFetch(htmlPage())
    const result = await fetchPublicListing("https://www.linkedin.com/jobs/view/999", {
      fetchImpl,
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe("blocked_by_policy")
      expect(result.entry?.key).toBe("linkedin")
    }
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it("fetches an Unstop listing on a robots-allowed path and extracts data", async () => {
    const fetchImpl = stubFetch(htmlPage())
    const result = await fetchPublicListing(
      "https://unstop.com/internships/full-stack-developer-456",
      { fetchImpl },
    )
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.entry?.key).toBe("unstop")
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it("refuses an Unstop URL outside its robots-allowed paths without fetching", async () => {
    const fetchImpl = stubFetch(htmlPage())
    const result = await fetchPublicListing("https://unstop.com/u/some-profile", { fetchImpl })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("blocked_by_policy")
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it("extracts JobPosting data from an allowed open page", async () => {
    const fetchImpl = stubFetch(htmlPage())
    const result = await fetchPublicListing("https://careers.acme.com/jobs/be", { fetchImpl })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.fields.title).toBe("Backend Engineer")
      expect(result.fields.company).toBe("Acme")
    }
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it("reports when the page has no structured job data", async () => {
    const fetchImpl = stubFetch("<html><body>no json-ld here</body></html>")
    const result = await fetchPublicListing("https://careers.acme.com/jobs/be", { fetchImpl })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("no_jobposting")
  })

  it("rejects a non-HTML response", async () => {
    const fetchImpl = stubFetch("{}", { contentType: "application/json" })
    const result = await fetchPublicListing("https://careers.acme.com/jobs/be", { fetchImpl })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("not_html")
  })

  it("enforces the response size cap", async () => {
    const big = `${htmlPage()}${"x".repeat(5000)}`
    const fetchImpl = stubFetch(big)
    const result = await fetchPublicListing("https://careers.acme.com/jobs/be", {
      fetchImpl,
      maxBytes: 100,
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("too_large")
  })

  it("maps a fetch exception to fetch_failed", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network down")
    }) as unknown as FetchLike
    const result = await fetchPublicListing("https://careers.acme.com/jobs/be", { fetchImpl })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("fetch_failed")
  })

  it("maps a non-2xx response to fetch_failed", async () => {
    const fetchImpl = stubFetch("not found", { status: 404 })
    const result = await fetchPublicListing("https://careers.acme.com/jobs/be", { fetchImpl })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("fetch_failed")
  })
})
