import { afterAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLocalStore, type LocalStore } from "@/lib/db/local-store";

/**
 * End-to-end test of the POST /api/v1/jobs/import route handler against a real
 * (isolated, temp-dir) local store — the full path a user's "Import a listing"
 * submission travels: validation -> normalisation -> idempotent persistence.
 */

let _store: LocalStore | null = null;
let tmpDir = "";

// Function declaration is hoisted above the vi.mock factory; it initialises the
// store lazily at request time (when the ESM imports above are resolved).
function getStore(): LocalStore {
  if (_store === null) {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "jobdedo-import-"));
    _store = createLocalStore(tmpDir);
  }
  return _store;
}

vi.mock("@/lib/db", () => ({ getDataStore: () => getStore() }));

// `withErrorHandling` calls Next's `connection()` to force dynamic rendering;
// outside a real request scope it throws, so stub only that function.
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, connection: async () => {} };
});

const { POST } = await import("@/app/api/v1/jobs/import/route");

type RouteHandler = (request: Request) => Promise<Response>;
const post = POST as unknown as RouteHandler;

function request(body: unknown): Request {
  return new Request("http://localhost/api/v1/jobs/import", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const VALID = {
  source: "linkedin",
  original_url: "https://www.linkedin.com/jobs/view/123456789",
  title: "Data Analyst Intern",
  company: "Northwind Analytics",
  description:
    "We are hiring a Data Analyst Intern to build dashboards using Python and SQL. " +
    "You will work with the analytics team on weekly reporting and data pipelines.",
  location_text: "Bengaluru, India",
};

afterAll(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("POST /api/v1/jobs/import", () => {
  it("creates a job from a pasted listing with honest manual attribution", async () => {
    const res = await post(request(VALID));
    expect(res.status).toBe(201);
    const payload = await res.json();
    expect(payload.ok).toBe(true);
    expect(payload.data.created).toBe(true);
    expect(payload.data.source_key).toBe("manual:linkedin");
    expect(payload.data.job.title).toBe("Data Analyst Intern");
    expect(payload.data.job.verification_status).toBe("UNVERIFIED");
    // Skills were inferred from the pasted description only (nothing scraped).
    expect(payload.data.job.skills).toEqual(expect.arrayContaining(["Python", "SQL"]));

    const stored = await getStore().listJobsFull();
    const imported = stored.filter((j) => !j.is_sample);
    expect(imported).toHaveLength(1);
    const sources = await getStore().listSources();
    expect(sources.some((s) => s.key === "manual:linkedin")).toBe(true);
  });

  it("is idempotent: re-importing the same URL merges instead of duplicating", async () => {
    const res = await post(request({ ...VALID, title: "Data Analyst Intern (Updated)" }));
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.data.created).toBe(false);

    const imported = (await getStore().listJobsFull()).filter((j) => !j.is_sample);
    expect(imported).toHaveLength(1); // still one row — merged, not duplicated
  });

  it("creates a separate row for a genuinely different listing", async () => {
    const res = await post(
      request({
        ...VALID,
        original_url: "https://www.linkedin.com/jobs/view/987654321",
        title: "Backend Engineer",
      }),
    );
    expect(res.status).toBe(201);
    const imported = (await getStore().listJobsFull()).filter((j) => !j.is_sample);
    expect(imported).toHaveLength(2);
  });

  it("rejects an empty/too-short description with 400 (no hollow row)", async () => {
    const before = (await getStore().listJobsFull()).length;
    const res = await post(request({ ...VALID, description: "too short" }));
    expect(res.status).toBe(400);
    const payload = await res.json();
    expect(payload.error.code).toBe("VALIDATION_ERROR");
    const after = (await getStore().listJobsFull()).length;
    expect(after).toBe(before); // nothing persisted
  });

  it("rejects a non-URL original_url with 400", async () => {
    const res = await post(request({ ...VALID, original_url: "not-a-url" }));
    expect(res.status).toBe(400);
  });
});
