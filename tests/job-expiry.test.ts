import { describe, expect, it } from "vitest";

import {
  deadlineStatusFor,
  deriveJobStatusAfterCheck,
  isClosingDatePassed,
  jobIsExpired,
  utcDateKey,
} from "@/features/verification/deadline";

/**
 * Closing-date expiry (P0).
 *
 * Rules under test:
 *  1. only a PUBLISHED closing date can expire a job — a failed or transient
 *     URL probe never closes anything (see `deriveJobStatusAfterCheck`);
 *  2. the comparison happens on the UTC calendar day, so a listing is never
 *     closed before its closing day has ended in UTC and the server's local
 *     timezone cannot change the outcome;
 *  3. values that are not `YYYY-MM-DD` are "no usable date", never expired.
 */

const day = (offset: number): string =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe("utcDateKey", () => {
  it("reports the UTC calendar day of an instant, not the local one", () => {
    expect(utcDateKey(new Date("2026-11-09T02:00:00+05:30"))).toBe("2026-11-08");
    expect(utcDateKey(new Date("2026-11-08T23:30:00-05:00"))).toBe("2026-11-09");
    expect(utcDateKey(new Date("2026-11-08T12:00:00.000Z"))).toBe("2026-11-08");
  });
});

describe("isClosingDatePassed — calendar boundaries", () => {
  it("is false on the closing day itself, all the way to 23:59:59Z", () => {
    expect(isClosingDatePassed("2026-11-08", new Date("2026-11-08T00:00:00.000Z"))).toBe(false);
    expect(isClosingDatePassed("2026-11-08", new Date("2026-11-08T23:59:59.000Z"))).toBe(false);
  });

  it("becomes true the instant the UTC day rolls over", () => {
    expect(isClosingDatePassed("2026-11-08", new Date("2026-11-09T00:00:00.000Z"))).toBe(true);
    expect(isClosingDatePassed("2026-11-08", new Date("2026-11-09T00:00:00.001Z"))).toBe(true);
  });

  it("keeps future and same-day closing dates open", () => {
    const now = new Date("2026-11-08T12:00:00.000Z");
    expect(isClosingDatePassed("2026-11-09", now)).toBe(false);
    expect(isClosingDatePassed(day(7), now)).toBe(false);
  });

  it("never expires a job without a usable YYYY-MM-DD closing date", () => {
    const now = new Date("2026-11-08T12:00:00.000Z");
    expect(isClosingDatePassed(null, now)).toBe(false);
    expect(isClosingDatePassed(undefined, now)).toBe(false);
    expect(isClosingDatePassed("", now)).toBe(false);
    expect(isClosingDatePassed("not-a-date", now)).toBe(false);
    expect(isClosingDatePassed("08/11/2026", now)).toBe(false);
    expect(isClosingDatePassed("2026-11-08T23:59:00.000Z", now)).toBe(false); // not a date key
    expect(isClosingDatePassed("2026-13-45", now)).toBe(false);
  });
});

describe("isClosingDatePassed — timezone independence", () => {
  it("does not expire a closing day that has only ended in a far-east timezone", () => {
    // 02:00 on the 9th in IST (+05:30) is still 20:30 on the 8th in UTC → open.
    const ist = new Date("2026-11-09T02:00:00+05:30");
    expect(utcDateKey(ist)).toBe("2026-11-08");
    expect(isClosingDatePassed("2026-11-08", ist)).toBe(false);
  });

  it("expires only after the closing day has ended in UTC, even west of UTC", () => {
    // 23:30 on the 8th in US Central (−05:00) is already 04:30 on the 9th UTC.
    const central = new Date("2026-11-08T23:30:00-05:00");
    expect(utcDateKey(central)).toBe("2026-11-09");
    expect(isClosingDatePassed("2026-11-08", central)).toBe(true);
    // …but the day itself was not passed while it was still the 8th UTC:
    expect(isClosingDatePassed("2026-11-09", central)).toBe(false);
  });

  it("produces the same verdict at 23:59Z and 00:00Z the next day regardless of server zone", () => {
    const closing = day(-1); // yesterday, UTC
    expect(isClosingDatePassed(closing, new Date(`${closing}T23:59:59.000Z`))).toBe(false);
    const nextDay = new Date(`${closing}T23:59:59.000Z`).getTime() + 1000;
    expect(isClosingDatePassed(closing, new Date(nextDay))).toBe(true);
  });
});

describe("deadlineStatusFor", () => {
  const now = new Date("2026-11-08T12:00:00.000Z");

  it("reports not_specified when nothing usable was published", () => {
    expect(deadlineStatusFor(null, now)).toBe("not_specified");
    expect(deadlineStatusFor("", now)).toBe("not_specified");
    expect(deadlineStatusFor("soon", now)).toBe("not_specified");
  });

  it("reports valid through the closing day and expired from the next UTC day", () => {
    expect(deadlineStatusFor("2026-11-08", now)).toBe("valid");
    expect(deadlineStatusFor("2026-11-09", now)).toBe("valid");
    expect(deadlineStatusFor("2026-11-07", now)).toBe("expired");
  });
});

describe("jobIsExpired", () => {
  const now = new Date("2026-11-08T12:00:00.000Z");

  it("is driven only by the published closing date", () => {
    expect(jobIsExpired({ closing_date: "2026-11-07" }, now)).toBe(true);
    expect(jobIsExpired({ closing_date: "2026-11-08" }, now)).toBe(false);
    expect(jobIsExpired({ closing_date: null }, now)).toBe(false);
  });
});

describe("deriveJobStatusAfterCheck — probe results never fabricate closure", () => {
  const expired = day(-1);
  const future = day(30);

  it("marks a broken link as unknown, never as closed", () => {
    expect(deriveJobStatusAfterCheck("open", "broken", null)).toBe("unknown");
    expect(deriveJobStatusAfterCheck("open", "broken", future)).toBe("unknown");
    expect(deriveJobStatusAfterCheck("open", "broken", "")).toBe("unknown");
  });

  it("keeps the current status when the probe is inconclusive", () => {
    expect(deriveJobStatusAfterCheck("open", "unable_to_check", null)).toBe("open");
    expect(deriveJobStatusAfterCheck("open", "redirected", null)).toBe("open");
    expect(deriveJobStatusAfterCheck("unknown", "unable_to_check", null)).toBe("unknown");
  });

  it("closes a job only on a passed published closing date", () => {
    expect(deriveJobStatusAfterCheck("open", "working", expired)).toBe("closed");
    // The closing date comes from the source, so it wins even when the link
    // check itself failed — closure is not derived from the probe.
    expect(deriveJobStatusAfterCheck("open", "broken", expired)).toBe("closed");
    expect(deriveJobStatusAfterCheck("open", "unable_to_check", expired)).toBe("closed");
  });

  it("never re-opens a closed job and never closes an undated one", () => {
    expect(deriveJobStatusAfterCheck("closed", "working", null)).toBe("closed");
    expect(deriveJobStatusAfterCheck("open", "working", null)).toBe("open");
    expect(deriveJobStatusAfterCheck("open", "working", future)).toBe("open");
  });
});
