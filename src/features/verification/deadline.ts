import type { DeadlineStatus, Job, JobStatus, LinkStatus } from "@/types";

/**
 * Closing-date expiry (P0).
 *
 * `jobs.closing_date` is a calendar date (`YYYY-MM-DD`) exactly as the
 * employer published it — not an instant. Two rules keep the transition
 * honest and stable:
 *
 *  1. **Date-only comparison in UTC.** A listing is expired only once the
 *     UTC calendar date is strictly after its published closing day, so a
 *     job is never closed before its closing day has finished, and the
 *     result never depends on the server's local timezone or on DST.
 *  2. **Only a published closing date can expire a job.** A failed or
 *     transient URL check never does: at most it marks a job `unknown`
 *     (see `deriveJobStatusAfterCheck`). Garbage values that are not
 *     `YYYY-MM-DD` are treated as "no usable date" rather than as expired.
 */

/** UTC calendar key (`YYYY-MM-DD`) of an instant. */
export function utcDateKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** True when the published closing date is in the past (strictly before today). */
export function isClosingDatePassed(
  closingDate: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!closingDate) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(closingDate)) return false; // unusable → never expire
  return closingDate < utcDateKey(now);
}

/** `not_specified` / `valid` / `expired` for a stored closing date. */
export function deadlineStatusFor(
  closingDate: string | null | undefined,
  now: Date = new Date(),
): DeadlineStatus {
  if (!closingDate || !/^\d{4}-\d{2}-\d{2}$/.test(closingDate)) return "not_specified";
  return isClosingDatePassed(closingDate, now) ? "expired" : "valid";
}

/**
 * True when the listing's published closing date has passed — the query-time
 * expiry check that keeps dead listings out of the default active view even
 * before a recheck has persisted `job_status = "closed"`.
 */
export function jobIsExpired(
  job: Pick<Job, "closing_date">,
  now: Date = new Date(),
): boolean {
  return isClosingDatePassed(job.closing_date, now);
}

/**
 * The honest job status after a recheck, in priority order:
 *   1. a passed published closing date → `closed` (confirmed by the source);
 *   2. a broken application link → `unknown` (a failed probe never closes a
 *      job — the page may be down, redirected or temporarily unreachable);
 *   3. otherwise the status we already had.
 */
export function deriveJobStatusAfterCheck(
  current: JobStatus,
  applicationLinkStatus: LinkStatus,
  closingDate: string | null | undefined,
  now: Date = new Date(),
): JobStatus {
  if (isClosingDatePassed(closingDate, now)) return "closed";
  if (applicationLinkStatus === "broken") return "unknown";
  return current;
}
