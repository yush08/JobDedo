import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Phase 2 — public demo mode.
 *
 * With JOBDEDO_DEMO_MODE on, every mutating /api/v1 route (POST/PUT/PATCH/DELETE)
 * and GET /api/v1/export must return 403 with error code "DEMO_MODE", while plain
 * GET reads keep working. The check is implemented once in `withErrorHandling`
 * (via `demoGuard`), so this test drives EVERY versioned route handler to prove
 * no route was missed and none has to repeat the check.
 */

// `withErrorHandling` calls Next's `connection()` to force dynamic rendering;
// outside a real request scope it throws, so stub only that function.
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, connection: async () => {} };
});

const MUTATING = ["POST", "PUT", "PATCH", "DELETE"] as const;

type Handler = (req: Request, ctx?: unknown) => Promise<Response>;

// Every versioned API route handler module (statically analysable glob).
const routeModules = import.meta.glob("../src/app/api/v1/**/route.ts");

/** `../src/app/api/v1/jobs/[id]/save/route.ts` -> `/api/v1/jobs/[id]/save` */
function pathFor(file: string): string {
  const m = file.match(/api\/v1\/(.*)\/route\.ts$/);
  const sub = m ? m[1] : "";
  return `/api/v1/${sub}`.replace(/\/+$/, "");
}

const ctx = { params: Promise.resolve({ id: "x", versionId: "x" }) };

beforeAll(() => {
  process.env.JOBDEDO_DEMO_MODE = "true";
});
afterAll(() => {
  delete process.env.JOBDEDO_DEMO_MODE;
});

describe("public demo mode blocks writes (JOBDEDO_DEMO_MODE=true)", () => {
  let totalMutatingTested = 0;

  for (const [file, load] of Object.entries(routeModules)) {
    const routePath = pathFor(file);
    it(`${routePath}: mutating methods return 403 DEMO_MODE`, async () => {
      const mod = (await load()) as Record<string, unknown>;
      for (const method of MUTATING) {
        const handler = mod[method] as Handler | undefined;
        if (typeof handler !== "function") continue;
        totalMutatingTested += 1;
        const req = new Request(`http://localhost${routePath}`, { method });
        const res = await handler(req, ctx);
        expect(res.status, `${method} ${routePath}`).toBe(403);
        const body = (await res.json()) as { error?: { code?: string } };
        expect(body.error?.code, `${method} ${routePath}`).toBe("DEMO_MODE");
      }
    });
  }

  it("covered at least a dozen mutating handlers across the API", () => {
    // Guards against the glob silently matching nothing.
    expect(totalMutatingTested).toBeGreaterThan(12);
  });

  it("GET /api/v1/export is blocked with 403 DEMO_MODE", async () => {
    const mod = await import("@/app/api/v1/export/route");
    const res = await (mod.GET as Handler)(
      new Request("http://localhost/api/v1/export", { method: "GET" }),
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      "DEMO_MODE",
    );
  });

  it("plain GET reads still work in demo mode (not 403)", async () => {
    const mod = await import("@/app/api/v1/health/route");
    const res = await (mod.GET as Handler)(
      new Request("http://localhost/api/v1/health", { method: "GET" }),
    );
    expect(res.status).not.toBe(403);
  });
});
