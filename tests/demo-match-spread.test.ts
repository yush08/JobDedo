import { describe, expect, it } from "vitest";

import { computeMatch } from "@/features/matching/score";
import {
  DEFAULT_PROFILE_ID,
  buildSampleCollections,
  sampleDemoPreferences,
  sampleProfileData,
} from "@/lib/db/seed";
import type { JobWithRelations } from "@/types";

/**
 * The public demo seeds `is_sample: true` jobs. With the 60 sample cap applied
 * (production), every demo job would flatten to 60 and the matcher would look
 * broken. In demo mode scoring runs uncapped (capSamples: false), so the six
 * jobs show a realistic spread driven by the seeded data-science profile.
 */

const collections = buildSampleCollections(DEFAULT_PROFILE_ID);
const profile = sampleProfileData(DEFAULT_PROFILE_ID);
const preferences = sampleDemoPreferences(DEFAULT_PROFILE_ID);
const roles = collections.roles;

function withRelations(title: string): JobWithRelations {
  const job = collections.jobs.find((j) => j.title === title)!;
  return {
    ...job,
    company: null,
    source: null,
    saved: false,
    match_score: null,
    semantic_score: null,
  };
}

/** Demo match score per job title (as seeded — uncapped). */
function demoScoreByTitle(): Map<string, number> {
  const titleById = new Map(collections.jobs.map((j) => [j.id, j.title]));
  const byTitle = new Map<string, number>();
  for (const match of collections.matches) {
    const title = titleById.get(match.job_id);
    if (title) byTitle.set(title, match.score);
  }
  return byTitle;
}

describe("computeMatch sample cap", () => {
  const mlJob = withRelations("Machine Learning Intern");

  it("caps a sample job at 60 by default", () => {
    const capped = computeMatch(mlJob, profile, preferences, roles);
    expect(capped.score).toBe(60);
  });

  it("does not cap when capSamples is false", () => {
    const uncapped = computeMatch(mlJob, profile, preferences, roles, {
      capSamples: false,
    });
    expect(uncapped.score).toBeGreaterThan(60);
  });
});

describe("public demo match spread", () => {
  it("the six seeded jobs do not all share one score", () => {
    const scores = [...demoScoreByTitle().values()];
    expect(scores).toHaveLength(6);
    expect(new Set(scores).size).toBeGreaterThan(1);
    // None pinned to the sample cap.
    expect(scores.every((s) => s === 60)).toBe(false);
  });

  it("the backend job scores below the ML intern job", () => {
    const byTitle = demoScoreByTitle();
    const backend = byTitle.get("Backend Engineering Intern")!;
    const ml = byTitle.get("Machine Learning Intern")!;
    expect(backend).toBeLessThan(ml);
  });
});
