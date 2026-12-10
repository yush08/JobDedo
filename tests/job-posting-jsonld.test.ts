import { describe, expect, it } from "vitest"

import {
  extractJobPostingFromHtml,
  parseJsonLdBlocks,
} from "@/features/discovery/job-posting-jsonld"

/**
 * schema.org JobPosting extraction. These fixtures mirror the real markup
 * publishers embed for Google for Jobs — direct objects, arrays and @graph
 * wrappers — and assert we map fields honestly and never invent missing ones.
 */

function page(jsonLd: string): string {
  return `<!doctype html><html><head><title>Job</title>
    <script type="application/ld+json">${jsonLd}</script>
    </head><body><h1>irrelevant rendered text</h1></body></html>`
}

const FULL_JOBPOSTING = JSON.stringify({
  "@context": "https://schema.org/",
  "@type": "JobPosting",
  title: "Senior Frontend Engineer",
  description: "<p>Build <b>accessible</b> UIs with React &amp; TypeScript.</p>",
  datePosted: "2026-11-01T08:00:00Z",
  validThrough: "2026-12-31T23:59:00Z",
  employmentType: "FULL_TIME",
  hiringOrganization: { "@type": "Organization", name: "Acme Analytics" },
  jobLocation: {
    "@type": "Place",
    address: {
      "@type": "PostalAddress",
      addressLocality: "Bengaluru",
      addressRegion: "KA",
      addressCountry: "IN",
    },
  },
  baseSalary: {
    "@type": "MonetaryAmount",
    currency: "INR",
    value: { "@type": "QuantitativeValue", minValue: 1800000, maxValue: 2400000, unitText: "YEAR" },
  },
  url: "https://careers.acme.com/jobs/senior-frontend",
})

describe("parseJsonLdBlocks", () => {
  it("reads every well-formed block and skips malformed ones", () => {
    const html = `
      <script type="application/ld+json">{"@type":"WebSite"}</script>
      <script type="application/ld+json">{ this is not json }</script>
      <script type="application/ld+json">${FULL_JOBPOSTING}</script>`
    const blocks = parseJsonLdBlocks(html)
    // The two valid blocks are parsed; the malformed one is dropped silently.
    expect(blocks).toHaveLength(2)
  })
})

describe("extractJobPostingFromHtml", () => {
  it("maps a full JobPosting into draft fields", () => {
    const result = extractJobPostingFromHtml(page(FULL_JOBPOSTING))
    expect(result).not.toBeNull()
    expect(result!.title).toBe("Senior Frontend Engineer")
    expect(result!.company).toBe("Acme Analytics")
    // HTML entities decoded only insofar as stripHtml handles; tags removed.
    expect(result!.description).toContain("accessible")
    expect(result!.description).not.toContain("<b>")
    expect(result!.location_text).toBe("Bengaluru, KA, IN")
    expect(result!.employment_type).toBe("full_time")
    expect(result!.salary_min).toBe(1800000)
    expect(result!.salary_max).toBe(2400000)
    expect(result!.salary_currency).toBe("INR")
    expect(result!.salary_period).toBe("year")
    expect(result!.posted_at).toBe("2026-11-01T08:00:00.000Z")
    expect(result!.closing_date).toBe("2026-12-31")
    expect(result!.application_url).toBe("https://careers.acme.com/jobs/senior-frontend")
  })

  it("finds a JobPosting nested inside @graph", () => {
    const graph = JSON.stringify({
      "@context": "https://schema.org",
      "@graph": [{ "@type": "Organization", name: "Acme" }, JSON.parse(FULL_JOBPOSTING)],
    })
    const result = extractJobPostingFromHtml(page(graph))
    expect(result?.title).toBe("Senior Frontend Engineer")
  })

  it("finds a JobPosting inside a top-level array", () => {
    const arr = `[{"@type":"BreadcrumbList"}, ${FULL_JOBPOSTING}]`
    const result = extractJobPostingFromHtml(page(arr))
    expect(result?.company).toBe("Acme Analytics")
  })

  it("handles @type given as an array", () => {
    const multi = JSON.stringify({
      "@type": ["JobPosting", "Thing"],
      title: "Data Intern",
      hiringOrganization: "Acme",
      description: "Intern role".padEnd(50, "."),
      employmentType: "INTERN",
    })
    const result = extractJobPostingFromHtml(page(multi))
    expect(result?.title).toBe("Data Intern")
    expect(result?.company).toBe("Acme")
    expect(result?.employment_type).toBe("internship")
  })

  it("de-duplicates repeated address components (locality = region = country)", () => {
    const dupLoc = JSON.stringify({
      "@type": "JobPosting",
      title: "Analyst",
      hiringOrganization: { name: "Acme" },
      description: "A role based in one country repeated thrice.".padEnd(50, "."),
      jobLocation: {
        "@type": "Place",
        name: "India",
        address: {
          "@type": "PostalAddress",
          addressLocality: "India",
          addressRegion: "India",
          addressCountry: "India",
        },
      },
    })
    const result = extractJobPostingFromHtml(page(dupLoc))
    expect(result?.location_text).toBe("India")
  })

  it("maps TELECOMMUTE to a remote work model", () => {
    const remote = JSON.stringify({
      "@type": "JobPosting",
      title: "Remote Engineer",
      jobLocationType: "TELECOMMUTE",
      hiringOrganization: { name: "Acme" },
      description: "Work from anywhere".padEnd(50, "."),
    })
    const result = extractJobPostingFromHtml(page(remote))
    expect(result?.work_model).toBe("remote")
    expect(result?.location_text).toBe("Remote")
  })

  it("leaves unknown/absent fields empty rather than inventing them", () => {
    const minimal = JSON.stringify({
      "@type": "JobPosting",
      title: "Mystery Role",
      hiringOrganization: { name: "Acme" },
      description: "Only a title and company here".padEnd(50, "."),
    })
    const result = extractJobPostingFromHtml(page(minimal))
    expect(result?.salary_min).toBeNull()
    expect(result?.salary_currency).toBe("")
    expect(result?.posted_at).toBeNull()
    expect(result?.closing_date).toBeNull()
    expect(result?.work_model).toBe("unknown")
    expect(result?.employment_type).toBe("unknown")
  })

  it("returns null when there is no JobPosting, or it has no title", () => {
    expect(extractJobPostingFromHtml(page('{"@type":"WebSite"}'))).toBeNull()
    expect(extractJobPostingFromHtml("<html><body>no json-ld</body></html>")).toBeNull()
    expect(
      extractJobPostingFromHtml(page('{"@type":"JobPosting","hiringOrganization":"Acme"}')),
    ).toBeNull()
  })
})
