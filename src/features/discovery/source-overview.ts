import type { JobSource, JobWithRelations } from "@/types"
import { listDiscoveryAdapters, type DiscoveryAdapter } from "./service"
import type { IntegrationType } from "./source-catalog"

/**
 * Per-source overview for the Discover + Settings UI.
 *
 * Merges three honest signals so the UI can show every platform side by side
 * without ever inventing a connection or a count:
 *   - the catalog/adapter registry (what kind of integration exists),
 *   - the stored `job_sources` row (real last-fetch time, status and error),
 *   - the actual number of stored jobs attributed to the source.
 *
 * Manual-import rows are stored under `manual:<key>`, so a platform's job count
 * includes both its automated rows (if any) and its manually imported rows.
 */

export interface SourceOverview {
  key: string
  name: string
  integrationType: IntegrationType
  /** Short badge label for the integration type. */
  integrationLabel: string
  manualImportSupported: boolean
  /** Whether an automated adapter can fetch right now. */
  enabled: boolean
  /** Honest one-line availability status. */
  availability: string
  /** Stored jobs attributed to this source (automated + manual import). */
  jobCount: number
  /** Last automated fetch time, else null (manual-only sources never fetch). */
  lastFetchAt: string | null
  /** Last automated fetch status, else null. */
  lastStatus: JobSource["last_status"] | null
  /** Latest error from the last fetch when it failed/partially failed, else null. */
  lastError: string | null
}

export const INTEGRATION_LABELS: Record<IntegrationType, string> = {
  automated_public_api: "Automated",
  partner_api_required: "Partner API required",
  manual_only: "Manual import",
}

export function buildSourceOverview(input: {
  jobs: JobWithRelations[]
  sources: JobSource[]
  adapters?: DiscoveryAdapter[]
}): SourceOverview[] {
  const adapters = input.adapters ?? listDiscoveryAdapters()

  // Job counts per catalog key (automated rows + manual:<key> rows).
  const counts = new Map<string, number>()
  for (const job of input.jobs) {
    const sk = job.source?.key
    if (!sk) continue
    const base = sk.startsWith("manual:") ? sk.slice("manual:".length) : sk
    counts.set(base, (counts.get(base) ?? 0) + 1)
  }

  // The automated job_sources row (not the manual: one) carries fetch telemetry.
  const sourceRowByKey = new Map<string, JobSource>()
  for (const row of input.sources) {
    if (!row.key.startsWith("manual:")) sourceRowByKey.set(row.key, row)
  }

  return adapters.map((adapter) => {
    const row = sourceRowByKey.get(adapter.key)
    const failed = row?.last_status === "failure" || row?.last_status === "partial"
    return {
      key: adapter.key,
      name: adapter.name,
      integrationType: adapter.integrationType,
      integrationLabel: INTEGRATION_LABELS[adapter.integrationType],
      manualImportSupported: adapter.manualImportSupported,
      enabled: adapter.enabled,
      availability: adapter.status,
      jobCount: counts.get(adapter.key) ?? 0,
      lastFetchAt: row?.last_run_at ?? null,
      lastStatus: row?.last_status ?? null,
      lastError: failed ? (row?.last_message || null) : null,
    }
  })
}
