import { describe, expect, it } from "vitest";

import { selectDefaultResumeVersion } from "@/features/outreach/select-resume-version";
import type { ResumeVersion } from "@/types";

function version(id: string, created_at: string): ResumeVersion {
  return {
    id,
    resume_id: `resume-${id}`,
    profile_id: "profile-1",
    version_number: 1,
    raw_text: "",
    parsed: null,
    tailored_for_job_id: null,
    created_at,
  };
}

describe("selectDefaultResumeVersion", () => {
  const seeded = version("fixture", "2026-12-10T05:07:00.000Z"); // oldest (seed fixture)
  const uploaded = version("mine", "2026-12-10T15:19:00.000Z"); // newest (user upload)

  it("defaults to the most recently created version, not the oldest row", () => {
    // Order as the API happens to return it (oldest first) — the bug was picking [0].
    expect(selectDefaultResumeVersion([seeded, uploaded])).toBe("mine");
    // And regardless of input ordering.
    expect(selectDefaultResumeVersion([uploaded, seeded])).toBe("mine");
  });

  it("keeps the user's current selection when one is set", () => {
    expect(selectDefaultResumeVersion([seeded, uploaded], "fixture")).toBe("fixture");
  });

  it("honours an explicit initial version id over the newest", () => {
    expect(selectDefaultResumeVersion([seeded, uploaded], undefined, "fixture")).toBe("fixture");
  });

  it("returns an empty string when there are no versions", () => {
    expect(selectDefaultResumeVersion([])).toBe("");
  });
});
