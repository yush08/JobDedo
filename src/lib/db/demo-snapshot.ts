import type { ID, IsoDateTime } from "@/types";
import type { JobDraft } from "@/features/discovery/types";
import data from "./demo-snapshot.json";

/**
 * Real listings shown by the public demo, captured from employers' public job
 * boards by `tools/build-demo-snapshot.ts`. Never edit the JSON by hand.
 */
export interface DemoSnapshot {
  captured_at: IsoDateTime;
  finished_at: IsoDateTime;
  /** Listings returned by every board; only a few are kept in `jobs`. */
  found: number;
  requests: number;
  sources: { key: string; name: string; fetched: number; failed_targets: number }[];
  /** Ids are derived from the listing, so they match on every server instance. */
  jobs: { id: ID; company_id: ID; draft: JobDraft }[];
}

export const demoSnapshot = data as DemoSnapshot;
