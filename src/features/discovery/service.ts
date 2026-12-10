import { createAdapters, loadDiscoveryConfig } from "./config"
import {
  SOURCE_CATALOG,
  getSourceCatalogEntry,
  type IntegrationType,
} from "./source-catalog"

/**
 * Discovery service registry.
 *
 * Greenhouse, Lever and Ashby are real adapters over official public JSON
 * endpoints; whether one actually runs depends on its configured targets, which
 * `enabled`/`status` report honestly.
 *
 * Every other platform (LinkedIn, Internshala, Unstop, Naukri, Indeed) has no
 * authorized automated feed — see `source-catalog.ts` for the per-platform
 * investigation. Those are surfaced here too (so the UI can show all sources
 * side by side) but never as "connected": their integration type and status
 * come straight from the catalog, and they are reached via manual / public-URL
 * import, not a run.
 */

export interface DiscoveryAdapter {
  key: string
  name: string
  /** Whether this adapter can actually fetch jobs today. */
  enabled: boolean
  /** Human-readable status shown in the UI. */
  status: string
  /** Strongest integration available for this source. */
  integrationType: IntegrationType
  /** Whether listings can be brought in via Import a listing. */
  manualImportSupported: boolean
}

/**
 * Registered source adapters: the implemented ones first (in run order), then
 * every catalogued source without an automated adapter.
 */
export function listDiscoveryAdapters(): DiscoveryAdapter[] {
  const implemented = createAdapters(loadDiscoveryConfig()).map((adapter) => {
    const entry = getSourceCatalogEntry(adapter.key)
    return {
      key: adapter.key,
      name: adapter.name,
      enabled: adapter.enabled,
      // Prefer the adapter's live status (it knows about configured targets),
      // falling back to the catalog's static description.
      status: adapter.status || entry?.status || "",
      integrationType: entry?.integrationType ?? "automated_public_api",
      manualImportSupported: entry?.manualImportSupported ?? false,
    }
  })

  const implementedKeys = new Set(implemented.map((a) => a.key))
  const rest = SOURCE_CATALOG.filter((entry) => !implementedKeys.has(entry.key)).map((entry) => ({
    key: entry.key,
    name: entry.name,
    enabled: false,
    status: entry.status,
    integrationType: entry.integrationType,
    manualImportSupported: entry.manualImportSupported,
  }))

  return [...implemented, ...rest]
}

/** True when at least one configured source can be fetched right now. */
export function discoveryReady(): boolean {
  return listDiscoveryAdapters().some((adapter) => adapter.enabled)
}

/** How stale the latest run is, in milliseconds (null when no run exists). */
export function stalenessMs(
  lastRun: { finished_at: string | null; started_at: string } | null,
  searchFrequencyHours: number,
  now = Date.now(),
): { stale: boolean; ageMs: number | null; thresholdMs: number } {
  const thresholdMs = searchFrequencyHours * 3_600_000
  if (!lastRun) return { stale: true, ageMs: null, thresholdMs }
  const end = lastRun.finished_at ?? lastRun.started_at
  const ageMs = now - new Date(end).getTime()
  return { stale: ageMs > thresholdMs, ageMs, thresholdMs }
}
