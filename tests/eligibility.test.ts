import { describe, expect, it } from "vitest";

import {
  DEFAULT_PREFERRED_LOCATIONS,
  indiaFirstPolicy,
  jobIsInIndia,
  jobLocationEligible,
} from "@/features/matching/eligibility";
import type { Job, JobPreferences } from "@/types";
import { makeJobWithRelations, makePreferences } from "./helpers";

/**
 * India-first eligibility (P0).
 *
 * The product rule, under default preferences (`India` + `Worldwide remote`):
 *   India (any work model) ✓ · published remote anywhere ✓ ·
 *   overseas on-site/hybrid ✗ · unknown location/model never ✓ unless a
 *   positive India or remote signal exists.
 */

const job = (overrides: Partial<Job> = {}): Pick<
  Job,
  "country" | "city" | "location_text" | "work_model"
> => {
  const row = makeJobWithRelations(overrides);
  return {
    country: row.country,
    city: row.city,
    location_text: row.location_text,
    work_model: row.work_model,
  };
};

const defaultPrefs = (locations: string[]): JobPreferences =>
  makePreferences({ locations });

describe("indiaFirstPolicy — derived from preferences.locations", () => {
  it("applies the default India + worldwide-remote policy when no preferences exist", () => {
    const policy = indiaFirstPolicy(null);
    expect(policy.enabled).toBe(true);
    expect(policy.allowIndia).toBe(true);
    expect(policy.allowWorldwideRemote).toBe(true);
    expect(policy.otherLocations).toEqual([]);
    expect([...DEFAULT_PREFERRED_LOCATIONS]).toEqual(["India", "Worldwide remote"]);
  });

  it("turns the gate off when the user explicitly clears their locations", () => {
    const policy = indiaFirstPolicy(makePreferences({ locations: [] }));
    expect(policy.enabled).toBe(false);
  });

  it("derives each clause from the stored wording", () => {
    expect(indiaFirstPolicy(defaultPrefs(["India", "Worldwide remote"]))).toMatchObject({
      enabled: true,
      allowIndia: true,
      allowWorldwideRemote: true,
      otherLocations: [],
    });
    expect(
      indiaFirstPolicy(defaultPrefs(["Bengaluru", "remote"])),
    ).toMatchObject({
      enabled: true,
      allowIndia: true, // an Indian city implies India
      allowWorldwideRemote: true,
      otherLocations: [],
    });
    expect(indiaFirstPolicy(defaultPrefs(["India"]))).toMatchObject({
      allowIndia: true,
      allowWorldwideRemote: false,
    });
    expect(indiaFirstPolicy(defaultPrefs(["Singapore"]))).toMatchObject({
      allowIndia: false,
      allowWorldwideRemote: false,
      otherLocations: ["singapore"],
    });
  });
});

describe("jobIsInIndia — known signals only", () => {
  it("trusts a published India country", () => {
    expect(jobIsInIndia(job({ country: "India" }))).toBe(true);
    expect(jobIsInIndia(job({ country: "IND" }))).toBe(true);
  });

  it("trusts a known non-India country as decisive", () => {
    expect(jobIsInIndia(job({ country: "US", location_text: "New York, NY, USA" }))).toBe(false);
    expect(jobIsInIndia(job({ country: "SE", location_text: "Stockholm, Sweden" }))).toBe(false);
    expect(jobIsInIndia(job({ country: "Germany", location_text: "Berlin" }))).toBe(false);
  });

  it("falls back to the published location text when the country is unknown", () => {
    expect(jobIsInIndia(job({ country: "", city: "Bengaluru", location_text: "Bengaluru, Karnataka" }))).toBe(true);
    expect(jobIsInIndia(job({ country: "", city: "New Delhi", location_text: "New Delhi, India" }))).toBe(true);
    expect(jobIsInIndia(job({ country: "", city: "Berlin", location_text: "Berlin" }))).toBe(false);
  });

  it("never reads a polluted country value as India", () => {
    expect(
      jobIsInIndia(
        job({
          country: "New York City, Austin",
          city: "New York City",
          location_text: "New York City, Austin",
        }),
      ),
    ).toBe(false);
  });
});

describe("jobLocationEligible — default policy (India + worldwide remote)", () => {
  const prefs = defaultPrefs(["India", "Worldwide remote"]);

  it("allows Indian jobs of every work model", () => {
    for (const work_model of ["onsite", "hybrid", "remote", "unknown"] as const) {
      const result = jobLocationEligible(job({ country: "India", city: "Pune", location_text: "Pune, India", work_model }), prefs);
      expect(result, `${work_model} in India`).toEqual({ eligible: true, reason: "india" });
    }
  });

  it("allows Indian jobs detected from state/city wording alone", () => {
    const result = jobLocationEligible(
      job({ country: "", city: "Bengaluru", location_text: "Bengaluru, Karnataka", work_model: "hybrid" }),
      prefs,
    );
    expect(result).toEqual({ eligible: true, reason: "india" });
  });

  it("allows published remote jobs anywhere", () => {
    const result = jobLocationEligible(
      job({ country: "US", city: "Remote", location_text: "Remote, United States", work_model: "remote" }),
      prefs,
    );
    expect(result).toEqual({ eligible: true, reason: "worldwide_remote" });
  });

  it("excludes overseas on-site and hybrid jobs", () => {
    for (const work_model of ["onsite", "hybrid"] as const) {
      const result = jobLocationEligible(
        job({ country: "US", city: "Austin", location_text: "Austin, TX, USA", work_model }),
        prefs,
      );
      expect(result, `${work_model} abroad`).toEqual({
        eligible: false,
        reason: "overseas_onsite_hybrid",
      });
    }
  });

  it("never presents an unknown-location record as an eligible overseas job", () => {
    const cases: Array<Partial<Job>> = [
      { country: "", city: "", location_text: "", work_model: "unknown" },
      { country: "", city: "Somewhere", location_text: "Somewhere", work_model: "hybrid" },
      { country: "New York City, Austin", city: "New York City", location_text: "New York City, Austin", work_model: "hybrid" },
      { country: "Berlin", city: "Berlin", location_text: "Berlin", work_model: "onsite" },
    ];
    for (const overrides of cases) {
      const result = jobLocationEligible(job(overrides), prefs);
      expect(result.eligible, JSON.stringify(overrides)).toBe(false);
    }
  });

  it("keeps a remote job with an unknown location eligible (the model is published)", () => {
    const result = jobLocationEligible(
      job({ country: "", city: "", location_text: "", work_model: "remote" }),
      prefs,
    );
    expect(result).toEqual({ eligible: true, reason: "worldwide_remote" });
  });
});

describe("jobLocationEligible — preference overrides", () => {
  it("applies the default gate when preferences are missing entirely", () => {
    const overseasHybrid = job({
      country: "US",
      city: "Austin",
      location_text: "Austin, TX, USA",
      work_model: "hybrid",
    });
    expect(jobLocationEligible(overseasHybrid, null).eligible).toBe(false);
    expect(
      jobLocationEligible(job({ country: "India", location_text: "Pune, India", work_model: "onsite" }), null).eligible,
    ).toBe(true);
  });

  it("shows everything when the user cleared their location preference", () => {
    const prefs = makePreferences({ locations: [] });
    expect(
      jobLocationEligible(job({ country: "US", city: "Austin", location_text: "Austin, TX, USA", work_model: "hybrid" }), prefs).eligible,
    ).toBe(true);
    expect(
      jobLocationEligible(job({ country: "", city: "", location_text: "", work_model: "hybrid" }), prefs).eligible,
    ).toBe(true);
  });

  it("honours an India-only preference by dropping worldwide remote", () => {
    const prefs = makePreferences({ locations: ["India"] });
    expect(
      jobLocationEligible(job({ country: "India", location_text: "Pune, India", work_model: "hybrid" }), prefs).eligible,
    ).toBe(true);
    expect(
      jobLocationEligible(job({ country: "US", city: "Remote", location_text: "Remote, US", work_model: "remote" }), prefs),
    ).toEqual({ eligible: false, reason: "overseas_onsite_hybrid" });
  });

  it("honours a remote-only preference by dropping Indian on-site roles", () => {
    const prefs = makePreferences({ locations: ["Worldwide remote"] });
    expect(
      jobLocationEligible(job({ country: "India", location_text: "Pune, India", work_model: "hybrid" }), prefs),
    ).toEqual({ eligible: false, reason: "india_not_preferred" });
    expect(
      jobLocationEligible(job({ country: "US", city: "Remote", location_text: "Remote, US", work_model: "remote" }), prefs).eligible,
    ).toBe(true);
  });

  it("widens the gate with a user-chosen location", () => {
    const prefs = makePreferences({ locations: ["India", "Worldwide remote", "Berlin"] });
    expect(
      jobLocationEligible(job({ country: "", city: "Berlin", location_text: "Berlin", work_model: "hybrid" }), prefs),
    ).toEqual({ eligible: true, reason: "preferred_location" });
    // …and an overseas job outside every chosen location stays out.
    expect(
      jobLocationEligible(job({ country: "US", city: "Austin", location_text: "Austin, TX, USA", work_model: "hybrid" }), prefs).eligible,
    ).toBe(false);
  });

  it("treats an Indian city preference as an India preference", () => {
    const prefs = makePreferences({ locations: ["Bengaluru"] });
    expect(
      jobLocationEligible(job({ country: "", city: "Pune", location_text: "Pune, Maharashtra", work_model: "hybrid" }), prefs),
    ).toEqual({ eligible: true, reason: "india" });
  });
});
