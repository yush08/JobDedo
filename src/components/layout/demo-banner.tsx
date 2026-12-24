import { DEMO_BANNER_TEXT, isDemoMode } from "@/lib/config/demo";
import { demoSnapshot } from "@/lib/db/demo-snapshot";
import { formatDate } from "@/lib/utils/format";

/**
 * Site-wide banner shown on every page while JOBDEDO_DEMO_MODE is on.
 * Renders nothing in normal (non-demo) deployments.
 */
export function DemoBanner() {
  if (!isDemoMode()) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-demo-banner=""
      className="flex items-center justify-center gap-2 border-b border-amber-300 bg-amber-100 px-4 py-2 text-center text-sm font-medium text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200"
    >
      <span aria-hidden="true">🔒</span>
      <span>
        {DEMO_BANNER_TEXT} captured {formatDate(demoSnapshot.captured_at)}. Some may have closed.
      </span>
    </div>
  );
}
