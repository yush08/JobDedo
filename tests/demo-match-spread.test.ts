import { describe, expect, it } from "vitest";

import { computeMatch } from "@/features/matching/score";
import { jobIsInIndia } from "@/features/matching/eligibility";
import { demoSnapshot } from "@/lib/db/demo-snapshot";
import {
  DEFAULT_PROFILE_ID,
  buildDemoCollections,
  sampleDemoPreferences,
  sampleProfileData,
} from "@/lib/db/seed";
import { makeJobWithRelations } from "./helpers";

/**
 * The public demo shows real listings from a committed snapshot, scored
 * against a fictional data-science student.
 */

const collections = buildDemoCollections(DEFAULT_PROFILE_ID);

describe("computeMatch sample cap", () => {
  const profile = sampleProfileData(DEFAULT_PROFILE_ID);
  const preferences = sampleDemoPreferences(DEFAULT_PROFILE_ID);
  const sample = makeJobWithRelations({ is_sample: true });

  it("caps a sample job at 60 by default", () => {
    expect(computeMatch(sample, profile, preferences, collections.roles).score).toBe(60);
  });

  it("does not cap when capSamples is false", () => {
    const uncapped = computeMatch(sample, profile, preferences, collections.roles, {
      capSamples: false,
    });
    expect(uncapped.score).toBeGreaterThan(60);
  });
});

describe("public demo data", () => {
  it("contains only real, linked listings in India", () => {
    expect(collections.jobs.length).toBeGreaterThanOrEqual(12);
    for (const job of collections.jobs) {
      expect(job.is_sample).toBe(false);
      expect(job.original_url).toMatch(/^https:\/\//);
      expect(job.original_url).not.toContain(".example");
      expect(jobIsInIndia(job), job.title).toBe(true);
    }
  });

  it("uses the same unique ids on every server instance", () => {
    const again = buildDemoCollections(DEFAULT_PROFILE_ID);
    const ids = collections.jobs.map((j) => j.id);
    expect(again.jobs.map((j) => j.id)).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("resolves every company, source, saved job and application", () => {
    const companies = new Set(collections.companies.map((c) => c.id));
    const sources = new Set(collections.sources.map((s) => s.id));
    const jobs = new Set(collections.jobs.map((j) => j.id));
    expect(collections.jobs.every((j) => companies.has(j.company_id))).toBe(true);
    expect(collections.jobs.every((j) => j.source_id && sources.has(j.source_id))).toBe(true);
    expect(collections.savedJobs.every((s) => jobs.has(s.job_id))).toBe(true);
    expect(collections.applications.every((a) => a.job_id && jobs.has(a.job_id))).toBe(true);
  });

  it("shows a spread of scores and never fakes semantic scores", () => {
    expect(new Set(collections.matches.map((m) => m.score)).size).toBeGreaterThan(3);
    expect(collections.matches.every((m) => m.semantic_score === null)).toBe(true);
  });

  it("keeps descriptions to a short excerpt", () => {
    expect(demoSnapshot.jobs.every((j) => j.draft.description.length <= 321)).toBe(true);
  });
});
