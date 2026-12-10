import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createLocalStore, type LocalStore } from "@/lib/db/local-store";
import {
  MANUAL_IMPORT_SOURCES,
  buildManualImportDraft,
  isManualImportSource,
} from "@/features/discovery/manual-import";

/**
 * Manual import: user-provided listing content -> normalised JobDraft ->
 * non-destructive, idempotent persistence with honest source attribution.
 */

const JD = `
We are hiring a Data Analyst Intern for a 6 month internship.

What you'll do
- Build dashboards and reports for the analytics team every week
- Own the ETL pipelines from source to warehouse

Requirements
- Python and SQL
- 1-2 years of experience with data visualization
`;

function input(overrides: Partial<Parameters<typeof buildManualImportDraft>[0]> = {}) {
  return {
    source: "linkedin" as const,
    original_url: "https://www.linkedin.com/jobs/view/123456/?utm_source=share&refId=abc",
    title: "Data Analyst Intern",
    company: "Acme Analytics",
    description: JD,
    location_text: "Bengaluru, India",
    ...overrides,
  };
}

describe("buildManualImportDraft", () => {
  it("preserves source attribution and derives a stable canonical id", () => {
    const draft = buildManualImportDraft(input());
    expect(draft.source_key).toBe("manual:linkedin");
    expect(draft.source_name).toBe("LinkedIn (manual import)");
    // utm_* is stripped from the canonical dedupe id (refId is not a known
    // tracking param, so it is kept — identical to the adapter canonicaliser);
    // the ORIGINAL URL is never modified.
    expect(draft.source_job_id).toBe("https://linkedin.com/jobs/view/123456?refId=abc");
    expect(draft.original_url).toBe(
      "https://www.linkedin.com/jobs/view/123456/?utm_source=share&refId=abc",
    );
    expect(draft.application_url).toBe(draft.original_url);
  });

  it("infers skills, role and employment only from the pasted text", () => {
    const draft = buildManualImportDraft(input());
    expect(draft.role_tags).toContain("Data Analyst");
    expect(draft.skills).toEqual(expect.arrayContaining(["Python", "SQL"]));
    expect(draft.employment_type).toBe("internship");
    expect(draft.duration_days).toBe(180);
    expect(draft.city).toBe("Bengaluru");
    expect(draft.country).toBe("India");
  });

  it("never invents a deadline or salary", () => {
    const draft = buildManualImportDraft(input());
    expect(draft.closing_date).toBeNull();
    expect(draft.salary_min).toBeNull();
    // An internship with no published stipend records no stipend (not a guess).
    expect(draft.stipend_amount).toBeNull();
  });

  it("falls back to the host for an 'other' source base URL", () => {
    const draft = buildManualImportDraft(
      input({ source: "other", original_url: "https://careers.acme.com/jobs/7" }),
    );
    expect(draft.source_key).toBe("manual:other");
    expect(draft.source_base_url).toBe("https://careers.acme.com");
  });

  it("recognises every advertised manual-import source key", () => {
    for (const source of MANUAL_IMPORT_SOURCES) {
      expect(isManualImportSource(source.key)).toBe(true);
    }
    expect(isManualImportSource("greenhouse")).toBe(false);
  });
});

describe("manual import persistence (local store)", () => {
  let dir: string;
  let store: LocalStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "jobdedo-manual-"));
    store = createLocalStore(dir);
    await store.ensureProfile();
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function importJob(overrides = {}) {
    const draft = buildManualImportDraft(input(overrides));
    const now = new Date().toISOString();
    return store.ingestJob(draft, { run_id: "manual-import", seen_at: now, now });
  }

  it("creates an UNVERIFIED, non-sample job with a job_source row", async () => {
    const { job, created } = await importJob();
    expect(created).toBe(true);
    expect(job.verification_status).toBe("UNVERIFIED");
    expect(job.is_sample).toBe(false);

    const sources = await store.listSources();
    expect(sources.some((s) => s.key === "manual:linkedin")).toBe(true);
  });

  it("is idempotent: re-importing the same URL merges instead of duplicating", async () => {
    const first = await importJob();
    const second = await importJob();
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);

    const jobs = await store.listJobsFull();
    expect(jobs.filter((j) => !j.is_sample)).toHaveLength(1);
  });

  it("creates a separate row for a genuinely different vacancy", async () => {
    await importJob();
    // Different title => different vacancy (composite dedupe key differs), so a
    // second row is created rather than merged.
    await importJob({
      original_url: "https://www.linkedin.com/jobs/view/999/",
      title: "Data Scientist Intern",
    });
    const jobs = (await store.listJobsFull()).filter((j) => !j.is_sample);
    expect(jobs).toHaveLength(2);
  });
});
