/**
 * Public demo mode.
 *
 * When `JOBDEDO_DEMO_MODE` is enabled the deployment is a read-only showcase:
 *  - every mutating `/api/v1` route and the full-data export return 403
 *    (enforced once in `withErrorHandling` via `demoGuard` in `@/lib/api/guards`);
 *  - the data layer is forced to an in-memory local store seeded with a
 *    snapshot of real listings and a fictional candidate
 *    (`buildDemoCollections` in `@/lib/db/seed`),
 *    ignoring any Supabase credentials;
 *  - every page shows a banner (see `DemoBanner`).
 *
 * This module is intentionally dependency-free so it can be imported from the
 * data layer, the API layer and server components without creating cycles.
 */

/** Values that count as "on" for JOBDEDO_DEMO_MODE (default: off). */
export function isDemoMode(): boolean {
  const v = (process.env.JOBDEDO_DEMO_MODE ?? "").trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes" || v === "on";
}

/** The banner text shown on every page while the demo is active. */
export const DEMO_BANNER_TEXT = "Read-only demo · fictional candidate, real job listings";
