import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatDateTime, formatDate, relativeTime } from "@/lib/utils/format";

/**
 * Deterministic date formatting tests.
 *
 * Verifies that formatDateTime and formatDate produce identical output
 * regardless of the runtime environment (server vs client), preventing
 * React hydration mismatches on the Discover page and other SSR pages.
 */
describe("formatDateTime — deterministic hydration-safe output", () => {
  const iso = "2026-11-04T17:33:00.000Z";

  it("produces a consistent string format on every call", () => {
    const a = formatDateTime(iso);
    const b = formatDateTime(iso);
    expect(a).toBe(b);
  });

  it("includes year, month, day, hour, and minute", () => {
    const result = formatDateTime(iso);
    expect(result).toMatch(/\d{4}/); // year
    expect(result).toMatch(/Nov/); // month short name
    expect(result).toMatch(/\d{1,2}/); // day
    expect(result).toMatch(/\d{2}:\d{2}/); // hour:minute
  });

  it("does not depend on the runtime locale", () => {
    // The same input must produce the same output regardless of environment.
    // en-IN locale with explicit options guarantees this.
    const result = formatDateTime(iso);
    expect(result).toContain("2026");
    expect(result).toContain("Nov");
    expect(result).toContain("4");
  });

  it("returns em-dash for null/undefined/empty input", () => {
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime(undefined)).toBe("—");
    expect(formatDateTime("")).toBe("—");
  });

  it("returns em-dash for invalid ISO strings", () => {
    expect(formatDateTime("not-a-date")).toBe("—");
    expect(formatDateTime("")).toBe("—");
  });
});

describe("formatDate — deterministic hydration-safe output", () => {
  const iso = "2026-11-04T17:33:00.000Z";

  it("produces a consistent string format on every call", () => {
    const a = formatDate(iso);
    const b = formatDate(iso);
    expect(a).toBe(b);
  });

  it("includes year, month, and day", () => {
    const result = formatDate(iso);
    expect(result).toMatch(/\d{4}/); // year
    expect(result).toMatch(/Nov/); // month short name
    expect(result).toMatch(/\d{1,2}/); // day
  });

  it("returns em-dash for null/undefined/empty input", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate(undefined)).toBe("—");
    expect(formatDate("")).toBe("—");
  });
});

describe("relativeTime — correct tense and unit", () => {
  // Pin "now" so every case is deterministic regardless of wall-clock time.
  const NOW = new Date("2026-12-10T12:00:00.000Z");

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
  const ahead = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

  const MIN = 60_000;
  const HOUR = 3_600_000;
  const DAY = 86_400_000;
  const MONTH = 2_592_000_000;
  const YEAR = 31_536_000_000;

  it("renders PAST timestamps in the past tense (regression: was 'in 6 years')", () => {
    // The core bug: a past date must never say "in …".
    expect(relativeTime(ago(6 * YEAR))).toContain("ago");
    expect(relativeTime(ago(6 * YEAR))).not.toContain("in ");
    expect(relativeTime(ago(MONTH))).not.toContain("in ");
    expect(relativeTime(ago(MONTH))).not.toBe("next month");
  });

  it("renders FUTURE timestamps in the future tense", () => {
    expect(relativeTime(ahead(3 * DAY))).toContain("in ");
    expect(relativeTime(ahead(3 * DAY))).not.toContain("ago");
  });

  it("selects the right unit for each magnitude (past)", () => {
    expect(relativeTime(ago(2 * YEAR))).toBe("2 years ago");
    expect(relativeTime(ago(3 * MONTH))).toBe("3 months ago");
    expect(relativeTime(ago(5 * DAY))).toBe("5 days ago");
    expect(relativeTime(ago(4 * HOUR))).toBe("4 hours ago");
    expect(relativeTime(ago(10 * MIN))).toBe("10 minutes ago");
  });

  it("selects the right unit for each magnitude (future)", () => {
    expect(relativeTime(ahead(2 * YEAR))).toBe("in 2 years");
    expect(relativeTime(ahead(3 * MONTH))).toBe("in 3 months");
    expect(relativeTime(ahead(5 * DAY))).toBe("in 5 days");
    expect(relativeTime(ahead(4 * HOUR))).toBe("in 4 hours");
    expect(relativeTime(ahead(10 * MIN))).toBe("in 10 minutes");
  });

  it("uses the 'auto' numeric wording at unit boundaries", () => {
    // numeric: "auto" → "yesterday"/"tomorrow"/"last month"/"next month".
    expect(relativeTime(ago(DAY))).toBe("yesterday");
    expect(relativeTime(ahead(DAY))).toBe("tomorrow");
    expect(relativeTime(ago(MONTH))).toBe("last month");
    expect(relativeTime(ahead(MONTH))).toBe("next month");
  });

  it("treats a timestamp at 'now' as seconds, not a future label", () => {
    const result = relativeTime(NOW.toISOString());
    expect(result).not.toContain("in ");
    // "now" or "0 seconds ago" depending on the ICU build, never future.
    expect(/now|second/.test(result)).toBe(true);
  });

  it("returns em-dash for null/undefined/empty/invalid input", () => {
    expect(relativeTime(null)).toBe("—");
    expect(relativeTime(undefined)).toBe("—");
    expect(relativeTime("")).toBe("—");
    expect(relativeTime("not-a-date")).toBe("—");
  });

  it("is unaffected by crossing a UTC day boundary (DST/timezone safety)", () => {
    // 25 hours ago is still '1 day ago', never a future or same-day label.
    expect(relativeTime(ago(25 * HOUR))).toBe("yesterday");
    expect(relativeTime(ahead(25 * HOUR))).toBe("tomorrow");
  });
});

/**
 * Hydration safety for the <RelativeTime> component.
 *
 * <RelativeTime> renders `formatDateTime(iso)` on the server AND on the first
 * client render, only swapping to the wall-clock-dependent `relativeTime`
 * inside a post-mount effect. That is what makes it genuinely hydration-safe
 * (no `suppressHydrationWarning`): the server HTML and the first client render
 * are byte-for-byte identical. This only holds if `formatDateTime` is itself
 * independent of the current time — if it ever started depending on
 * `Date.now()`, the server/client fallback would diverge and the hydration
 * mismatch would silently return. These tests lock that invariant down.
 */
describe("RelativeTime SSR fallback — independent of the wall clock", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("produces the same string no matter what Date.now() is (server vs client clock skew)", () => {
    const iso = "2026-06-15T09:30:00.000Z";

    // Simulate the server rendering at one instant...
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-15T09:30:03.000Z"));
    const serverRender = formatDateTime(iso);

    // ...and the client hydrating a few seconds later (the exact skew that
    // used to make relativeTime render "3 seconds ago" vs "7 seconds ago").
    vi.setSystemTime(new Date("2026-06-15T09:30:07.000Z"));
    const clientRender = formatDateTime(iso);

    expect(clientRender).toBe(serverRender);
  });

  it("only the post-mount label (relativeTime) is allowed to drift with the clock", () => {
    const iso = "2026-06-15T09:30:00.000Z";
    vi.useFakeTimers();

    vi.setSystemTime(new Date("2026-06-15T09:30:05.000Z"));
    const first = relativeTime(iso);
    vi.setSystemTime(new Date("2026-06-15T09:35:05.000Z"));
    const later = relativeTime(iso);

    // The relative label is expected to change over time (that's why it must
    // never be used for the SSR/first-client render), while the fallback above
    // stays constant.
    expect(first).not.toBe(later);
  });
});