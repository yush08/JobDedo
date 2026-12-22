import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { SupabaseStore } from "@/lib/db/supabase-store";

/**
 * Regression: the app must never overwrite `job_matches.semantic_score` (owned
 * by the Python ML pipeline). `upsertMatch` must omit the column from the
 * payload so PostgREST's merge-duplicates UPDATE leaves an existing value
 * untouched.
 *
 * The fake client emulates `upsert(..., { onConflict: "job_id" })` with
 * merge-duplicates semantics: only the columns present in the payload are
 * written; omitted columns keep their existing value.
 */

interface FakeMatchRow {
  job_id: string;
  score: number;
  semantic_score: number | null;
  [key: string]: unknown;
}

function makeFakeDb(existing: FakeMatchRow) {
  const captured: { payload?: Record<string, unknown> } = {};
  let merged: FakeMatchRow = existing;

  const builder = {
    upsert(payload: Record<string, unknown>) {
      captured.payload = payload;
      // merge-duplicates: provided columns win, omitted columns are preserved.
      merged = { ...existing, ...payload } as FakeMatchRow;
      return builder;
    },
    select() {
      return builder;
    },
    single() {
      return Promise.resolve({ data: merged, error: null });
    },
  };

  const db = {
    from(table: string) {
      expect(table).toBe("job_matches");
      return builder;
    },
  } as unknown as SupabaseClient;

  return { db, captured };
}

const baseMatch = {
  job_id: "00000000-0000-4000-8000-0000000000b1",
  profile_id: "00000000-0000-4000-8000-000000000001",
  breakdown: {} as never,
  matched_skills: [],
  missing_skills: [],
  relevant_projects: [],
  eligibility_warnings: [],
  recommendations: [],
};

describe("SupabaseStore.upsertMatch", () => {
  it("never sends semantic_score and preserves the pipeline-written value", async () => {
    const { db, captured } = makeFakeDb({
      job_id: baseMatch.job_id,
      score: 60,
      semantic_score: 71.4,
    });
    const store = new SupabaseStore(db);

    const result = await store.upsertMatch({ ...baseMatch, score: 85 });

    // The payload the app sends must not carry semantic_score at all.
    expect(captured.payload).toBeDefined();
    expect("semantic_score" in captured.payload!).toBe(false);

    // The stored row keeps its semantic fit and takes the new rule score.
    expect(result.semantic_score).toBe(71.4);
    expect(result.score).toBe(85);
  });
});
