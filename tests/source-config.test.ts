import { describe, expect, it } from "vitest";

import { listDiscoveryAdapters } from "@/features/discovery/service";
import {
  SAMPLE_SOURCE_KEYS,
  SUPPORTED_SOURCE_KEYS,
  UNSUPPORTED_SOURCE_KEYS,
  buildEmptySources,
} from "@/lib/db/seed";

/**
 * Source registry consistency (P0).
 *
 * The product must never pretend a source is integrated (or offers an
 * import path) when it is not, and the seeded rows must line up exactly
 * with the registry the Settings page renders — same keys, same claims.
 */

describe("discovery source registry", () => {
  const adapters = listDiscoveryAdapters();

  it("lists all eight sources: three implemented, five not integrated", () => {
    expect(adapters).toHaveLength(8);
    const keys = adapters.map((a) => a.key);
    expect([...new Set(keys)].sort()).toEqual([
      "ashby",
      "greenhouse",
      "indeed",
      "internshala",
      "lever",
      "linkedin",
      "naukri",
      "unstop",
    ]);
    expect(adapters.filter((a) => a.enabled).map((a) => a.key).sort()).toEqual([
      "ashby",
      "greenhouse",
      "lever",
    ]);
  });

  it("marks every unsupported source as not integrated with an honest reason", () => {
    for (const key of UNSUPPORTED_SOURCE_KEYS) {
      const adapter = adapters.find((a) => a.key === key);
      expect(adapter, `adapter for ${key} missing`).toBeDefined();
      expect(adapter!.enabled).toBe(false);
      expect(adapter!.status).toContain("Not integrated");
      expect(adapter!.status.length).toBeGreaterThan("Not integrated".length);
    }
  });

  it("claims no manual-import path that does not exist (Unstop P0)", () => {
    const unstop = adapters.find((a) => a.key === "unstop");
    expect(unstop).toBeDefined();
    expect(unstop!.enabled).toBe(false);
    expect(unstop!.status).toBe("Not integrated — no public or partner feed is available.");
    // No adapter may advertise an import/entry path the app does not provide.
    for (const adapter of adapters) {
      expect(adapter.status.toLowerCase()).not.toMatch(/manual (url )?import/);
      expect(adapter.status.toLowerCase()).not.toMatch(/import available/);
    }
  });
});

describe("seeded sources vs supported sources (P0 mismatch)", () => {
  it("UNSUPPORTED_SOURCE_KEYS matches the seeded source keys exactly", () => {
    const seeded = new Set(SAMPLE_SOURCE_KEYS.map((s) => s.key));
    expect(new Set(UNSUPPORTED_SOURCE_KEYS)).toEqual(seeded);
  });

  it("keeps supported and unsupported keys disjoint and complete", () => {
    for (const key of SUPPORTED_SOURCE_KEYS) {
      expect(UNSUPPORTED_SOURCE_KEYS.has(key)).toBe(false);
    }
    const registry = new Set(listDiscoveryAdapters().map((a) => a.key));
    for (const key of [...SAMPLE_SOURCE_KEYS.map((s) => s.key), ...SUPPORTED_SOURCE_KEYS]) {
      expect(registry.has(key), `${key} is seeded/supported but not registered`).toBe(true);
    }
    expect(registry.size).toBe(
      SAMPLE_SOURCE_KEYS.length + SUPPORTED_SOURCE_KEYS.length,
    );
  });

  it("seeds Unstop as a disabled, never-run source row", () => {
    const rows = buildEmptySources();
    expect(rows).toHaveLength(SAMPLE_SOURCE_KEYS.length);
    const unstop = rows.find((s) => s.key === "unstop");
    expect(unstop).toBeDefined();
    expect(unstop!.enabled).toBe(false);
    expect(unstop!.last_status).toBe("not_run");
    expect(unstop!.last_run_at).toBeNull();
    expect(unstop!.base_url).toBe("https://unstop.com");
    // Seed ids are unique — a repair adding this row can never collide.
    expect(new Set(rows.map((s) => s.id)).size).toBe(rows.length);
  });
});
