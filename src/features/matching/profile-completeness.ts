/**
 * Profile completeness for the matching engine.
 *
 * Match scores are computed live from the user's profile (see
 * `scoreJobs` / `computeMatch`). When the profile has no skills, projects,
 * experience or education, several scoring dimensions can only contribute 0, so
 * every listing lands on the same low score. That is correct behaviour, not a
 * bug — but the UI should tell the user WHY, and how to fix it. This helper is
 * the single source of truth for "is the profile rich enough to rank jobs?".
 */

/** The profile dimensions that materially drive the match score. */
export type ProfileDimension = "skills" | "experience" | "projects" | "education";

export interface ProfileCompleteness {
  /** True when every scoring dimension has at least one entry. */
  complete: boolean;
  /** Dimensions with no data yet, in display order. */
  missing: ProfileDimension[];
  /** Rough 0–100 completeness, for a progress hint. */
  percent: number;
  /**
   * True when matching is effectively uninformative — no skills recorded, so
   * the dominant dimensions (technical skills, evidence) cannot score. Used to
   * decide whether to warn that scores are limited.
   */
  scoringLimited: boolean;
}

/** Inputs needed to judge completeness — a subset of `ProfileBundle`. */
export interface CompletenessInput {
  skills: readonly unknown[];
  experiences: readonly unknown[];
  projects: readonly unknown[];
  education: readonly unknown[];
}

export function profileCompleteness(input: CompletenessInput): ProfileCompleteness {
  const checks: Array<[ProfileDimension, boolean]> = [
    ["skills", input.skills.length > 0],
    ["experience", input.experiences.length > 0],
    ["projects", input.projects.length > 0],
    ["education", input.education.length > 0],
  ];
  const missing = checks.filter(([, present]) => !present).map(([name]) => name);
  const present = checks.length - missing.length;
  return {
    complete: missing.length === 0,
    missing,
    percent: Math.round((present / checks.length) * 100),
    // Skills carry the heaviest weight and gate evidence alignment; with none
    // recorded, scores cannot meaningfully rank jobs.
    scoringLimited: input.skills.length === 0,
  };
}
