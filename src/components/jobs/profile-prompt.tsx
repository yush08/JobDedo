import Link from "next/link";
import { UserPlus } from "lucide-react";

import type { ProfileCompleteness } from "@/features/matching/profile-completeness";

const DIMENSION_LABELS: Record<string, string> = {
  skills: "skills",
  experience: "experience",
  projects: "projects",
  education: "education",
};

/** Join a list with commas and a trailing "and": [a,b,c] → "a, b and c". */
function humanJoin(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0]!;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]!}`;
}

/**
 * Banner shown when the profile is too sparse for the matching engine to rank
 * jobs well. It names the missing dimensions and links to the profile editor.
 * Rendered only when `completeness.complete` is false.
 */
export function ProfileCompletenessPrompt({
  completeness,
}: {
  completeness: ProfileCompleteness;
}) {
  if (completeness.complete) return null;

  const missingLabels = completeness.missing.map((d) => DIMENSION_LABELS[d] ?? d);

  return (
    <div
      role="status"
      className="mb-4 flex items-start gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm"
    >
      <UserPlus className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0">
        <p className="font-semibold">
          {completeness.scoringLimited
            ? "Match scores are limited until you complete your profile"
            : "Improve your match scores"}
        </p>
        <p className="mt-0.5 text-muted-foreground">
          {completeness.scoringLimited
            ? "Matching ranks jobs against your profile. With no skills recorded, every listing scores the same. "
            : "Matching ranks jobs against your profile. "}
          Add your {humanJoin(missingLabels)} so JobDedo can score and rank these
          listings for you.{" "}
          <Link
            href="/profile"
            className="font-medium text-primary underline-offset-2 hover:underline"
          >
            Complete your profile →
          </Link>
        </p>
      </div>
    </div>
  );
}
