import { afterEach, describe, expect, it, vi } from "vitest";

import { runManualRecheck } from "@/features/verification/recheck";
import { makeJob } from "./helpers";

/**
 * Regression tests for the manual recheck engine.
 *
 * These cover two previously-broken behaviours:
 *  1. probe results for the company website / careers page / exact job listing
 *     must be written back onto the verification record (so they actually
 *     affect the confidence score) — before the fix they were dropped;
 *  2. the exact-job classification must distinguish a company's own domain
 *     from a known ATS/job-board host, and a network failure must never close
 *     a job.
 */

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

/** A fetch stub that always resolves with the given HTTP status. */
function stubFetchStatus(status: number): void {
  globalThis.fetch = vi.fn(async () => new Response(null, { status })) as typeof fetch;
}

describe("runManualRecheck — probe results persist onto the record", () => {
  it("writes website/careers/exact-job probe outcomes back onto the verification", async () => {
    stubFetchStatus(200);
    const job = makeJob({
      official_company_website_url: "https://acme.com",
      official_careers_url: "https://acme.com/careers",
      exact_official_job_url: "https://jobs.acme.com/123",
      original_url: "https://jobs.acme.com/123",
    });

    const { verification } = await runManualRecheck(job, null);

    // Before the fix these stayed "not_checked" regardless of the probes.
    expect(verification.website_status).toBe("confirmed");
    expect(verification.careers_status).toBe("confirmed");
    // Served from a subdomain of the official company site → official.
    expect(verification.exact_job_status).toBe("confirmed_official");
    expect(verification.application_link_status).toBe("working");

    // Confidence now reflects the persisted evidence instead of ignoring it.
    expect(verification.confidence_score).toBeGreaterThan(50);
    expect(verification.confidence_breakdown.company_identity).toBe(15);
    expect(verification.confidence_breakdown.official_source).toBe(30);
  });

  it("classifies a reachable ATS/job-board listing as platform, not official", async () => {
    stubFetchStatus(200);
    const job = makeJob({
      official_company_website_url: "https://acme.com",
      exact_official_job_url: "https://job-boards.greenhouse.io/acme/jobs/1",
      original_url: "https://job-boards.greenhouse.io/acme/jobs/1",
    });

    const { verification } = await runManualRecheck(job, null);

    expect(verification.exact_job_status).toBe("confirmed_platform");
    // Platform confirmation earns fewer points than an official confirmation.
    expect(verification.confidence_breakdown.official_source).toBe(16);
  });

  it("never closes a job when the network request fails", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch;
    const job = makeJob({
      job_status: "open",
      closing_date: null,
      original_url: "https://jobs.acme.com/123",
    });

    const { verification, jobStatus } = await runManualRecheck(job, null);

    expect(jobStatus).toBe("open");
    expect(verification.job_status).toBe("open");
    // A failed probe is honest about being unable to check, not "broken".
    expect(verification.application_link_status).toBe("unable_to_check");
  });

  it("marks a 404 application link broken but still leaves the job open (unknown at most)", async () => {
    stubFetchStatus(404);
    const job = makeJob({
      job_status: "open",
      closing_date: null,
      original_url: "https://jobs.acme.com/404",
    });

    const { verification, jobStatus } = await runManualRecheck(job, null);

    expect(verification.application_link_status).toBe("broken");
    // A broken link downgrades to "unknown" — it must never read as "closed".
    expect(jobStatus).toBe("unknown");
  });
});
