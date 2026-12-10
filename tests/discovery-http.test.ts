import { describe, expect, it } from "vitest";

import { fetchJson, HttpError } from "@/features/discovery/adapters/http";
import type { AdapterContext, FetchLike } from "@/features/discovery/types";

/**
 * Tests for the shared discovery HTTP helper's bounded retry/backoff.
 *
 * Only TRANSIENT failures (network error, HTTP 429, HTTP 5xx) are retried;
 * permanent failures (4xx, invalid JSON) and external aborts are not. Backoff
 * uses exponential delay with full jitter — the clock is injected so the tests
 * are deterministic and never actually sleep.
 */

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A fetch stub returning the given sequence of outcomes, one per call. */
function sequence(outcomes: Array<Response | Error>): {
  fetchImpl: FetchLike;
  calls: () => number;
} {
  let i = 0;
  const fetchImpl: FetchLike = async () => {
    const outcome = outcomes[Math.min(i, outcomes.length - 1)];
    i += 1;
    if (outcome instanceof Error) throw outcome;
    return outcome;
  };
  return { fetchImpl, calls: () => i };
}

function ctxWith(fetchImpl: FetchLike, delays: number[], signal?: AbortSignal): AdapterContext {
  return {
    fetchImpl,
    timeoutMs: 5_000,
    ...(signal ? { signal } : {}),
    retry: {
      maxRetries: 2,
      baseDelayMs: 300,
      maxDelayMs: 4_000,
      rng: () => 0.5, // deterministic "half of the ceiling"
      sleep: async (ms) => {
        delays.push(ms);
      },
    },
  };
}

describe("fetchJson retry/backoff", () => {
  it("retries a transient 503 and succeeds, with exponential backoff", async () => {
    const { fetchImpl, calls } = sequence([
      jsonResponse({}, 503),
      jsonResponse({ jobs: [1] }, 200),
    ]);
    const delays: number[] = [];
    const result = await fetchJson(ctxWith(fetchImpl, delays), "https://x/api");
    expect(result).toEqual({ jobs: [1] });
    expect(calls()).toBe(2);
    // ceiling = min(4000, 300*2^0)=300; delay = floor(300*0.5)=150.
    expect(delays).toEqual([150]);
  });

  it("retries a network error then succeeds", async () => {
    const { fetchImpl, calls } = sequence([
      new TypeError("fetch failed"),
      jsonResponse({ ok: true }, 200),
    ]);
    const delays: number[] = [];
    const result = await fetchJson(ctxWith(fetchImpl, delays), "https://x/api");
    expect(result).toEqual({ ok: true });
    expect(calls()).toBe(2);
    expect(delays).toHaveLength(1);
  });

  it("gives up after maxRetries on a persistent 500 (3 attempts, 2 sleeps)", async () => {
    const { fetchImpl, calls } = sequence([jsonResponse({}, 500)]);
    const delays: number[] = [];
    await expect(fetchJson(ctxWith(fetchImpl, delays), "https://x/api")).rejects.toBeInstanceOf(
      HttpError,
    );
    expect(calls()).toBe(3); // 1 initial + 2 retries
    // Delays: floor(300*0.5)=150, floor(600*0.5)=300.
    expect(delays).toEqual([150, 300]);
  });

  it("does NOT retry a permanent 404", async () => {
    const { fetchImpl, calls } = sequence([jsonResponse({}, 404)]);
    const delays: number[] = [];
    await expect(fetchJson(ctxWith(fetchImpl, delays), "https://x/api")).rejects.toMatchObject({
      status: 404,
    });
    expect(calls()).toBe(1);
    expect(delays).toEqual([]);
  });

  it("does NOT retry invalid JSON", async () => {
    const fetchImpl: FetchLike = async () =>
      new Response("<html>not json</html>", { status: 200 });
    const delays: number[] = [];
    await expect(fetchJson(ctxWith(fetchImpl, delays), "https://x/api")).rejects.toThrow(/Invalid JSON/);
    expect(delays).toEqual([]);
  });

  it("does NOT retry once the external signal is aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const { fetchImpl } = sequence([jsonResponse({}, 503)]);
    const delays: number[] = [];
    await expect(
      fetchJson(ctxWith(fetchImpl, delays, controller.signal), "https://x/api"),
    ).rejects.toBeInstanceOf(HttpError);
    expect(delays).toEqual([]);
  });

  it("defaults to no injected clock without a retry config (transient 404 still fails fast)", async () => {
    const { fetchImpl, calls } = sequence([jsonResponse({}, 404)]);
    const result = fetchJson({ fetchImpl, timeoutMs: 5_000 }, "https://x/api");
    await expect(result).rejects.toMatchObject({ status: 404 });
    expect(calls()).toBe(1);
  });
});
