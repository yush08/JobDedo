/**
 * Refresh the real job listings shown by the public demo.
 *
 *   npx tsx tools/build-demo-snapshot.ts
 *
 * Runs the app's own Greenhouse / Lever / Ashby adapters against boards of
 * companies hiring in India, keeps early-career data roles, and writes
 * src/lib/db/demo-snapshot.json. Commit the result and redeploy the demo.
 *
 * Nothing is invented: every row is a listing the employer was publishing at
 * `captured_at`. Descriptions are cut to a short excerpt; the full text stays
 * on the employer's page, which each job links to.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { createAdapters, loadDiscoveryConfig } from "@/features/discovery/config";
import { isSameVacancy, primaryDedupeKey } from "@/features/discovery/dedupe";
import { jobIsInIndia } from "@/features/matching/eligibility";
import type { JobDraft } from "@/features/discovery/types";
import type { DemoSnapshot } from "@/lib/db/demo-snapshot";

const OUT = path.join(process.cwd(), "src/lib/db/demo-snapshot.json");
const MAX_JOBS = 30;
const MAX_PER_COMPANY = 4;
const MIN_JOBS = 12;
const EXCERPT_CHARS = 320;

const config = loadDiscoveryConfig({
  ...process.env,
  DISCOVERY_SOURCES_ENABLED: "greenhouse,lever,ashby",
  DISCOVERY_GREENHOUSE_BOARDS:
    "razorpaysoftwareprivatelimited,stripe,rubrik,mongodb,sigmoid,inmobi,glance,highradius,pubmatic,truecaller,tide,celonis,hackerrank,groww",
  DISCOVERY_LEVER_POSTINGS:
    "paytm=Paytm,meesho=Meesho,cred=CRED,fampay=FamPay,drivetrain=Drivetrain,levelai=Level AI,nium=Nium,zeta=Zeta,mindtickle=Mindtickle",
  DISCOVERY_ASHBY_BOARDS: "sarvam=Sarvam AI,atlan=Atlan,ema=Ema,lyzr=Lyzr",
  JOBDEDO_DISCOVERY_MAX_REQUESTS_PER_RUN: "60",
  JOBDEDO_DISCOVERY_TIMEOUT_MS: "30000",
});

const ROLE = /\bdata\b|machine learning|\bml\b|\bai\b|analyst|analytics|scientist|\bintern\b|software engineer|\bsde\b/i;
const TOO_SENIOR =
  /senior|\bsr\b|staff|principal|lead(er)?\b|manager|director|head\b|architect|\bvp\b|president|\b(iii|iv|v|[3-9])\b/i;
/** Roles outside the demo candidate's field, even when the title says "data" or "intern". */
const OFF_FIELD =
  /sales|talent|people|recruit|marketing|learning & development|\bhr\b|legal|payable|accounting|payroll|procure|\bgrc\b|privacy|real estate|service desk/i;
const MAX_AGE_DAYS = 365;
const EARLY = /\bintern\b|internship|junior|graduate|trainee|associate|\banalyst\b/i;

/** Early-career data roles first; everything else keeps feed order. */
function rank(d: JobDraft): number {
  const data = /\bdata\b|machine learning|\bml\b|\bai\b|analytics|scientist|business analyst|product analyst/i;
  return (
    (d.employment_type === "internship" ? 4 : 0) +
    (data.test(d.title) ? 3 : 0) +
    (EARLY.test(d.title) ? 2 : 0) +
    (d.skills.length > 0 ? 1 : 0)
  );
}

function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= EXCERPT_CHARS) return flat;
  return `${flat.slice(0, EXCERPT_CHARS).replace(/\s+\S*$/, "")}…`;
}

/** Fix-ups that only ever make a claim weaker or cleaner, never add one. */
function tidy(d: JobDraft): JobDraft {
  // The normaliser can read "internship experience" in the body as an internship.
  const guessedIntern = d.employment_type === "internship" && !/\bintern(ship)?\b/i.test(d.title);
  return {
    ...d,
    company: { ...d.company, name: d.company.name.replace(/\s+Job Board$/i, "") },
    employment_type: guessedIntern ? "unknown" : d.employment_type,
    duration_days: guessedIntern ? null : d.duration_days,
    posted_at: d.posted_at ? new Date(d.posted_at).toISOString() : null,
  };
}

/** Same listing, same id on every refresh and every server instance. */
function stableId(key: string): string {
  const h = createHash("sha256").update(key).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function main() {
  const startedAt = new Date().toISOString();
  const budget = { remaining: config.maxRequestsPerRun };
  const drafts: JobDraft[] = [];
  const sources: DemoSnapshot["sources"] = [];
  let found = 0;
  let requests = 0;

  const adapters = createAdapters(config);
  const results = await Promise.all(
    adapters.map((a) =>
      a.fetchAll({ fetchImpl: fetch, timeoutMs: config.timeoutMs, budget }),
    ),
  );
  adapters.forEach((adapter, i) => {
    const result = results[i]!;
    found += result.listings.length;
    requests += result.requests;
    for (const f of result.failures) console.warn(`! ${adapter.key}/${f.target}: ${f.error}`);
    sources.push({
      key: adapter.key,
      name: adapter.name,
      fetched: result.listings.length,
      failed_targets: result.failures.length,
    });
    for (const raw of result.listings) {
      const n = adapter.normalise(raw);
      if (n.ok) drafts.push(tidy(n.draft));
    }
  });

  const today = startedAt.slice(0, 10);
  const oldest = new Date(Date.now() - MAX_AGE_DAYS * 86_400_000).toISOString();
  const candidates = drafts
    .filter(
      (d) =>
        jobIsInIndia(d) &&
        ROLE.test(d.title) &&
        !TOO_SENIOR.test(d.title) &&
        !OFF_FIELD.test(d.title) &&
        d.posted_at !== null &&
        d.posted_at >= oldest &&
        d.original_url.startsWith("https://") &&
        (!d.closing_date || d.closing_date >= today),
    )
    .sort((a, b) => rank(b) - rank(a) || (b.posted_at ?? "").localeCompare(a.posted_at ?? ""));

  const kept: JobDraft[] = [];
  const perCompany = new Map<string, number>();
  for (const d of candidates) {
    if (kept.length >= MAX_JOBS) break;
    const n = perCompany.get(d.company.name) ?? 0;
    if (n >= MAX_PER_COMPANY || kept.some((k) => isSameVacancy(k, d))) continue;
    perCompany.set(d.company.name, n + 1);
    kept.push(d);
  }
  if (kept.length < MIN_JOBS) {
    throw new Error(`Only ${kept.length} listings matched; keeping the existing snapshot.`);
  }

  const snapshot: DemoSnapshot = {
    captured_at: startedAt,
    finished_at: new Date().toISOString(),
    found,
    requests,
    sources,
    jobs: kept.map((d) => ({
      id: stableId(primaryDedupeKey(d)),
      company_id: stableId(`company|${d.company.name.toLowerCase()}`),
      draft: {
        ...d,
        description: excerpt(d.description),
        requirements: {
          ...d.requirements,
          responsibilities: [],
          benefits: [],
          about_company: "",
          eligibility: excerpt(d.requirements.eligibility),
          experience_text: excerpt(d.requirements.experience_text),
        },
      },
    })),
  };
  fs.writeFileSync(OUT, `${JSON.stringify(snapshot, null, 2)}\n`);
  console.log(`Kept ${kept.length} of ${found} listings (${candidates.length} candidates).`);
  for (const d of kept) console.log(`- ${d.company.name}: ${d.title} [${d.employment_type}/${d.experience_level}/${d.work_model}] ${d.location_text}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
