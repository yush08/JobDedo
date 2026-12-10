import { describe, expect, it } from "vitest"

import { buildSourceOverview } from "@/features/discovery/source-overview"
import type { DiscoveryAdapter } from "@/features/discovery/service"
import type { JobSource, JobWithRelations } from "@/types"

/**
 * The overview merges the catalog/adapter registry with stored telemetry and
 * real job counts. These tests assert counts attribute manual:<key> rows to the
 * right platform, that fetch telemetry comes through, and that nothing is
 * fabricated for sources that have never run.
 */

const adapters: DiscoveryAdapter[] = [
  {
    key: "greenhouse",
    name: "Greenhouse",
    enabled: true,
    status: "Automated — official public job board JSON API.",
    integrationType: "automated_public_api",
    manualImportSupported: false,
  },
  {
    key: "linkedin",
    name: "LinkedIn",
    enabled: false,
    status: "Manual import only — partner API is push-only.",
    integrationType: "partner_api_required",
    manualImportSupported: true,
  },
  {
    key: "naukri",
    name: "Naukri",
    enabled: false,
    status: "Manual import only — no official API.",
    integrationType: "manual_only",
    manualImportSupported: true,
  },
]

function job(sourceKey: string): JobWithRelations {
  return { source: { key: sourceKey } } as unknown as JobWithRelations
}

function sourceRow(partial: Partial<JobSource> & { key: string }): JobSource {
  return partial as JobSource
}

describe("buildSourceOverview", () => {
  it("counts automated rows and manual:<key> rows under the right platform", () => {
    const overview = buildSourceOverview({
      jobs: [
        job("greenhouse"),
        job("greenhouse"),
        job("manual:linkedin"),
        job("manual:naukri"),
        job("manual:naukri"),
        job("manual:naukri"),
      ],
      sources: [],
      adapters,
    })
    const byKey = Object.fromEntries(overview.map((s) => [s.key, s]))
    expect(byKey.greenhouse.jobCount).toBe(2)
    expect(byKey.linkedin.jobCount).toBe(1)
    expect(byKey.naukri.jobCount).toBe(3)
  })

  it("surfaces last fetch time and status from the automated source row", () => {
    const overview = buildSourceOverview({
      jobs: [],
      sources: [
        sourceRow({
          key: "greenhouse",
          last_run_at: "2026-12-10T05:00:00.000Z",
          last_status: "success",
          last_message: "ok",
        }),
      ],
      adapters,
    })
    const gh = overview.find((s) => s.key === "greenhouse")!
    expect(gh.lastFetchAt).toBe("2026-12-10T05:00:00.000Z")
    expect(gh.lastStatus).toBe("success")
    // No error surfaced on success.
    expect(gh.lastError).toBeNull()
  })

  it("surfaces the latest error only when the last fetch failed or partially failed", () => {
    const overview = buildSourceOverview({
      jobs: [],
      sources: [
        sourceRow({
          key: "greenhouse",
          last_run_at: "2026-12-10T05:00:00.000Z",
          last_status: "partial",
          last_message: "EPERM renaming store file",
        }),
      ],
      adapters,
    })
    const gh = overview.find((s) => s.key === "greenhouse")!
    expect(gh.lastError).toBe("EPERM renaming store file")
  })

  it("reports no fetch telemetry for manual-only platforms", () => {
    const overview = buildSourceOverview({ jobs: [], sources: [], adapters })
    const linkedin = overview.find((s) => s.key === "linkedin")!
    expect(linkedin.manualImportSupported).toBe(true)
    expect(linkedin.enabled).toBe(false)
    expect(linkedin.lastFetchAt).toBeNull()
    expect(linkedin.lastStatus).toBeNull()
    expect(linkedin.jobCount).toBe(0)
    expect(linkedin.integrationLabel).toBe("Partner API required")
  })

  it("ignores the manual:<key> source row for fetch telemetry", () => {
    const overview = buildSourceOverview({
      jobs: [],
      sources: [
        sourceRow({
          key: "manual:linkedin",
          last_run_at: "2026-12-10T05:00:00.000Z",
          last_status: "success",
          last_message: "manual",
        }),
      ],
      adapters,
    })
    const linkedin = overview.find((s) => s.key === "linkedin")!
    // Manual import rows must not masquerade as an automated fetch.
    expect(linkedin.lastFetchAt).toBeNull()
  })
})
