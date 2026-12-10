import { describe, expect, it } from "vitest"

import {
  SOURCE_CATALOG,
  catalogEntryForUrl,
  getSourceCatalogEntry,
  isAutoFetchAllowed,
} from "@/features/discovery/source-catalog"

/**
 * The catalog is the single source of truth for how each platform integrates.
 * These tests lock down the honesty guarantees the product depends on:
 * no platform is overstated, the four blocked platforms are never auto-fetched,
 * and URL → platform mapping is correct.
 */
describe("source catalog", () => {
  it("classifies the three real adapters as automated public APIs", () => {
    for (const key of ["greenhouse", "lever", "ashby"]) {
      const entry = getSourceCatalogEntry(key)
      expect(entry?.integrationType).toBe("automated_public_api")
      expect(entry?.autoFetchPolicy).toBe("allowed")
    }
  })

  it("never classifies LinkedIn/Naukri/Internshala/Unstop/Indeed as automated", () => {
    for (const key of ["linkedin", "naukri", "internshala", "unstop", "indeed"]) {
      const entry = getSourceCatalogEntry(key)
      expect(entry).toBeDefined()
      expect(entry?.integrationType).not.toBe("automated_public_api")
      // Every one supports manual import.
      expect(entry?.manualImportSupported).toBe(true)
    }
  })

  it("blocks auto-fetch for the platforms whose robots.txt/ToS forbid it", () => {
    for (const key of ["linkedin", "naukri", "internshala", "indeed"]) {
      expect(getSourceCatalogEntry(key)?.autoFetchPolicy).toBe("blocked")
    }
  })

  it("permits Unstop single-URL import only on its robots-allowed paths", () => {
    const unstop = getSourceCatalogEntry("unstop")
    // Unstop's robots.txt explicitly allows /job and /internship for all bots.
    expect(unstop?.autoFetchPolicy).toBe("allowed")
    expect(unstop?.autoFetchAllowedPaths).toEqual(["/job", "/internship"])
    expect(isAutoFetchAllowed("https://unstop.com/jobs/program-manager-123")).toBe(true)
    expect(isAutoFetchAllowed("https://unstop.com/internships/full-stack-456")).toBe(true)
    expect(isAutoFetchAllowed("https://unstop.com/job/analyst-789")).toBe(true)
    // Paths outside the robots allow-list stay blocked (user profiles, API, etc.).
    expect(isAutoFetchAllowed("https://unstop.com/u/someone")).toBe(false)
    expect(isAutoFetchAllowed("https://unstop.com/api/public/x")).toBe(false)
  })

  it("marks LinkedIn and Indeed as partner-API-required, the Indian sites as manual-only", () => {
    expect(getSourceCatalogEntry("linkedin")?.integrationType).toBe("partner_api_required")
    expect(getSourceCatalogEntry("indeed")?.integrationType).toBe("partner_api_required")
    expect(getSourceCatalogEntry("naukri")?.integrationType).toBe("manual_only")
    expect(getSourceCatalogEntry("internshala")?.integrationType).toBe("manual_only")
    expect(getSourceCatalogEntry("unstop")?.integrationType).toBe("manual_only")
  })

  it("records an access note for every catalogued source", () => {
    for (const entry of SOURCE_CATALOG) {
      expect(entry.accessNote.length).toBeGreaterThan(20)
      expect(entry.status.length).toBeGreaterThan(5)
    }
  })

  it("maps listing URLs to their platform, including www and subdomains", () => {
    expect(catalogEntryForUrl("https://www.linkedin.com/jobs/view/123")?.key).toBe("linkedin")
    expect(catalogEntryForUrl("https://in.indeed.com/viewjob?jk=abc")?.key).toBe("indeed")
    expect(catalogEntryForUrl("https://unstop.com/jobs/xyz")?.key).toBe("unstop")
    expect(catalogEntryForUrl("https://internshala.com/internship/detail/x")?.key).toBe(
      "internshala",
    )
    expect(catalogEntryForUrl("https://www.naukri.com/job-listings-x")?.key).toBe("naukri")
  })

  it("returns no entry for an uncatalogued company site (treated as open)", () => {
    expect(catalogEntryForUrl("https://careers.acme.com/jobs/42")).toBeUndefined()
    // Uncatalogued hosts default to auto-fetch allowed.
    expect(isAutoFetchAllowed("https://careers.acme.com/jobs/42")).toBe(true)
  })

  it("blocks auto-fetch for every ToS-restricted platform", () => {
    expect(isAutoFetchAllowed("https://www.linkedin.com/jobs/view/1")).toBe(false)
    expect(isAutoFetchAllowed("https://www.naukri.com/x")).toBe(false)
    expect(isAutoFetchAllowed("https://internshala.com/x")).toBe(false)
    expect(isAutoFetchAllowed("https://www.indeed.com/x")).toBe(false)
  })

  it("allows auto-fetch for the real ATS hosts", () => {
    expect(isAutoFetchAllowed("https://boards.greenhouse.io/acme/jobs/1")).toBe(true)
    expect(isAutoFetchAllowed("https://jobs.lever.co/acme/1")).toBe(true)
    expect(isAutoFetchAllowed("https://jobs.ashbyhq.com/acme/1")).toBe(true)
  })
})
