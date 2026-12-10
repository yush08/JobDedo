import type { AdapterContext, FetchLike } from "../types";

/**
 * Bounded HTTP helper shared by every source adapter (Milestone 2).
 *
 * Guarantees:
 * - a per-request timeout (AbortController) so one dead board cannot hang a run;
 * - a response size cap, because some boards publish multi-MB payloads;
 * - JSON parse errors surface as thrown `HttpError`s with the body prefix
 *   attached, so the adapter records a per-target failure instead of crashing;
 * - the caller's AbortSignal is honoured alongside the timeout.
 */

/** Largest response body the adapters will read (16 MB — OpenAI's board is 13.5 MB). */
export const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

/** Default per-request timeout when the context does not specify one. */
export const DEFAULT_TIMEOUT_MS = 15_000;

export const USER_AGENT = "JobDedo/1.0 (+job discovery; public ATS feed reader)";

export class HttpError extends Error {
  /** True only for transient conditions worth retrying (network / 429 / 5xx). */
  readonly retryable: boolean;
  constructor(
    message: string,
    readonly status?: number,
    retryable = false,
  ) {
    super(message);
    this.name = "HttpError";
    this.retryable = retryable;
  }
}

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_DELAY_MS = 300;
const DEFAULT_MAX_DELAY_MS = 4_000;

const realSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * GET a JSON document with timeout + size cap, retrying ONLY transient
 * failures (network error, HTTP 429, HTTP 5xx) with exponential backoff and
 * full jitter. Throws `HttpError` once retries are exhausted or the failure is
 * permanent. Each attempt gets its own per-request timeout; an external abort
 * (run timeout / shutdown) stops retrying immediately.
 */
export async function fetchJson(ctx: AdapterContext, url: string): Promise<unknown> {
  const maxRetries = Math.max(0, ctx.retry?.maxRetries ?? DEFAULT_MAX_RETRIES);
  const baseDelay = ctx.retry?.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelay = ctx.retry?.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const sleep = ctx.retry?.sleep ?? realSleep;
  const rng = ctx.retry?.rng ?? Math.random;

  let attempt = 0;
  for (;;) {
    try {
      return await fetchJsonOnce(ctx, url);
    } catch (error) {
      const retryable = error instanceof HttpError && error.retryable;
      const externalAborted = ctx.signal?.aborted ?? false;
      if (!retryable || externalAborted || attempt >= maxRetries) {
        throw error;
      }
      // Exponential backoff with full jitter: delay in [0, min(max, base*2^n)].
      const ceiling = Math.min(maxDelay, baseDelay * 2 ** attempt);
      await sleep(Math.floor(ceiling * rng()));
      attempt += 1;
    }
  }
}

/** A single attempt: timeout + size cap. The retry policy lives in fetchJson. */
async function fetchJsonOnce(ctx: AdapterContext, url: string): Promise<unknown> {
  const timeoutMs = ctx.timeoutMs > 0 ? ctx.timeoutMs : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  const external = ctx.signal;
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    let response: Response;
    try {
      response = await ctx.fetchImpl(url, {
        method: "GET",
        headers: { accept: "application/json", "user-agent": USER_AGENT },
        signal: controller.signal,
        redirect: "follow",
      });
    } catch (error) {
      if (controller.signal.aborted && !external?.aborted) {
        // A per-request timeout is NOT retried — it already spent the budget.
        throw new HttpError(`Request timed out after ${timeoutMs}ms (${url})`);
      }
      if (external?.aborted) {
        throw new HttpError(`Request aborted (${url})`);
      }
      // A genuine network/connection failure is transient → retryable.
      throw new HttpError(
        `${error instanceof Error ? error.message : String(error)} (${url})`,
        undefined,
        true,
      );
    }

    if (!response.ok) {
      // 429 (rate limited) and 5xx (server) are transient; 4xx are permanent.
      const retryable = response.status === 429 || response.status >= 500;
      throw new HttpError(`HTTP ${response.status} for ${url}`, response.status, retryable);
    }

    const text = await readTextCapped(response, url);
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new HttpError(
        `Invalid JSON from ${url} (first 120 chars: ${text.slice(0, 120).replace(/\s+/g, " ")})`,
        response.status,
      );
    }
  } finally {
    clearTimeout(timer);
    external?.removeEventListener("abort", onExternalAbort);
  }
}

/** Read a response body as text, refusing anything beyond `MAX_RESPONSE_BYTES`. */
export async function readTextCapped(response: Response, url: string): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    throw new HttpError(
      `Response too large for ${url} (${declared} bytes > ${MAX_RESPONSE_BYTES})`,
      response.status,
    );
  }
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) {
    throw new HttpError(
      `Response too large for ${url} (${text.length} bytes > ${MAX_RESPONSE_BYTES})`,
      response.status,
    );
  }
  return text;
}

/** The global fetch, typed as the adapter contract requires. */
export const defaultFetch: FetchLike = (input, init) => fetch(input, init);

/**
 * Consume one unit of the run's request budget.
 * Returns false (and consumes nothing) when the budget is already spent, so
 * the adapter can report the remaining targets as unfetched instead of
 * silently dropping them.
 */
export function takeBudget(ctx: AdapterContext): boolean {
  if (!ctx.budget) return true;
  if (ctx.budget.remaining <= 0) return false;
  ctx.budget.remaining -= 1;
  return true;
}
