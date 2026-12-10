import { describe, expect, it } from "vitest";

import { profileCompleteness } from "@/features/matching/profile-completeness";

/**
 * The matching engine scores jobs against the profile. When the profile is
 * empty, every listing scores the same low number — correct, but the UI must
 * explain it. `profileCompleteness` decides whether to prompt the user.
 */
describe("profileCompleteness", () => {
  const empty = { skills: [], experiences: [], projects: [], education: [] };

  it("flags a completely empty profile as incomplete and scoring-limited", () => {
    const result = profileCompleteness(empty);
    expect(result.complete).toBe(false);
    expect(result.scoringLimited).toBe(true); // no skills → scores can't rank
    expect(result.percent).toBe(0);
    expect(result.missing).toEqual(["skills", "experience", "projects", "education"]);
  });

  it("reports a fully populated profile as complete", () => {
    const result = profileCompleteness({
      skills: [{}],
      experiences: [{}],
      projects: [{}],
      education: [{}],
    });
    expect(result.complete).toBe(true);
    expect(result.missing).toEqual([]);
    expect(result.percent).toBe(100);
    expect(result.scoringLimited).toBe(false);
  });

  it("lists only the dimensions that are still missing, in order", () => {
    const result = profileCompleteness({
      skills: [{}],
      experiences: [],
      projects: [{}],
      education: [],
    });
    expect(result.complete).toBe(false);
    expect(result.missing).toEqual(["experience", "education"]);
    expect(result.percent).toBe(50);
    // Skills are present, so scoring is no longer fundamentally limited.
    expect(result.scoringLimited).toBe(false);
  });

  it("treats skills as the gate for meaningful scoring", () => {
    // Everything but skills is filled — still scoring-limited.
    const result = profileCompleteness({
      skills: [],
      experiences: [{}],
      projects: [{}],
      education: [{}],
    });
    expect(result.scoringLimited).toBe(true);
    expect(result.missing).toEqual(["skills"]);
  });
});
