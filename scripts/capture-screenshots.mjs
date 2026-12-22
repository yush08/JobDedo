// Capture README screenshots from the app running in demo mode.
//
// Usage:
//   JOBDEDO_DEMO_MODE=true npm run build && JOBDEDO_DEMO_MODE=true npm start -- -p 3100
//   node scripts/capture-screenshots.mjs            # in a second terminal
//
// Or let it manage the server for you:
//   node scripts/capture-screenshots.mjs --serve
//
// Writes PNGs to docs/screenshots/. Requires the dev dependency `playwright`
// and its Chromium build (`npx playwright install chromium`).

import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "docs", "screenshots");
const PORT = Number(process.env.PORT || 3100);
const BASE = process.env.BASE_URL || `http://localhost:${PORT}`;
const SERVE = process.argv.includes("--serve");

const SHOTS = [
  { path: "/overview", name: "overview" },
  { path: "/discover", name: "discover" },
  { path: "/analytics", name: "analytics" },
  { path: "/ats", name: "ats" },
];

async function waitForServer(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status < 500) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Server at ${url} did not become ready in time.`);
}

async function firstJobId() {
  try {
    const res = await fetch(`${BASE}/api/v1/jobs?limit=1&include_sample=true`);
    const body = await res.json();
    const jobs = body?.data?.items ?? body?.data?.jobs ?? body?.data ?? [];
    return Array.isArray(jobs) && jobs[0]?.id ? jobs[0].id : null;
  } catch {
    return null;
  }
}

async function main() {
  await mkdir(OUT, { recursive: true });

  let server;
  if (SERVE) {
    server = spawn("npm", ["start", "--", "-p", String(PORT)], {
      cwd: ROOT,
      env: { ...process.env, JOBDEDO_DEMO_MODE: "true" },
      stdio: "inherit",
      shell: process.platform === "win32",
    });
  }

  try {
    await waitForServer(BASE);
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

    for (const shot of SHOTS) {
      await page.goto(`${BASE}${shot.path}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(800);
      await page.screenshot({ path: join(OUT, `${shot.name}.png`) });
      console.log(`captured ${shot.name}.png`);
    }

    const jobId = await firstJobId();
    if (jobId) {
      await page.goto(`${BASE}/discover/${jobId}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(800);
      await page.screenshot({ path: join(OUT, "match.png") });
      console.log("captured match.png");
    } else {
      console.warn("No job id found; skipped match.png.");
    }

    await browser.close();
  } finally {
    if (server) server.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
