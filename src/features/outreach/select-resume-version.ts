import type { ResumeVersion } from "@/types";

/**
 * Choose which stored resume version should be selected by default in the Cold
 * Email Assistant (and anywhere else that auto-picks a resume for the user).
 *
 * Precedence:
 *   1. a version the user already selected (`current`), left untouched;
 *   2. an explicit `initial` version id from the caller (e.g. a saved draft);
 *   3. otherwise the **most recently created** version.
 *
 * Picking the newest version matters: resume versions include seeded fixtures
 * and older uploads, and defaulting to the oldest row (`versions[0]`) would load
 * someone else's resume ahead of the one the user just uploaded, producing a
 * draft with the wrong name, school and skills.
 */
export function selectDefaultResumeVersion(
  versions: ResumeVersion[],
  current?: string,
  initial?: string,
): string {
  if (current) return current;
  if (initial) return initial;
  const newest = [...versions].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return newest?.id ?? "";
}
