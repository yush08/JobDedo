import { NextResponse } from "next/server";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";
import { fail } from "./responses";
import { isDemoMode } from "@/lib/config/demo";

/** Methods that mutate state and are therefore blocked in demo mode. */
const DEMO_BLOCKED_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Enforce public demo mode for a single `/api/v1` request.
 *
 * Returns a 403 `DEMO_MODE` envelope when `JOBDEDO_DEMO_MODE` is on AND the
 * request would mutate data (POST/PUT/PATCH/DELETE) or export the full dataset
 * (GET /api/v1/export); otherwise returns `null` so the request proceeds.
 *
 * Wired once inside `withErrorHandling` (see `@/lib/api/responses`) so that
 * every route is covered without repeating the check in each handler.
 */
export function demoGuard(request: Request): NextResponse | null {
  if (!isDemoMode()) return null;

  const method = (request.method ?? "GET").toUpperCase();

  let pathname = "";
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    pathname = "";
  }
  const normalized = pathname.replace(/\/+$/, "");
  const isExport = method === "GET" && normalized.endsWith("/api/v1/export");

  if (DEMO_BLOCKED_METHODS.has(method) || isExport) {
    return fail(
      "DEMO_MODE",
      "This is a read-only public demo with sample data. Creating, changing, deleting and exporting data are disabled.",
      403,
    );
  }
  return null;
}

/**
 * Rate-limit a mutating /api/v1 route.
 * Returns `null` when the request may proceed, otherwise a 429 response.
 */
export function guard(
  request: Request,
  scope: string,
  limit = 60,
  windowMs = 60_000,
): NextResponse | null {
  const result = rateLimit(clientKey(request, scope), limit, windowMs);
  if (result.allowed) return null;
  return fail(
    "RATE_LIMITED",
    `Too many requests. Retry in ${result.retryAfterSeconds}s.`,
    429,
    { retryAfterSeconds: result.retryAfterSeconds },
  );
}

/** Parse + validate a JSON body, returning a 400 envelope on failure. */
export async function readJson<T>(
  request: Request,
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false; error: unknown } },
): Promise<T | NextResponse> {
  let raw: unknown;
  try {
    const text = await request.text();
    raw = text.trim().length > 0 ? JSON.parse(text) : {};
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON", 400);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION_ERROR", "Request body failed validation", 400, parsed.error);
  }
  return parsed.data;
}
