# Discovery sources

Milestone 2 turns discovery into a real engine: source adapters fetch
**employer-authorized public feeds**, the pipeline validates, normalises,
deduplicates and persists every listing, and the run/source history is what the
Discover page renders. This document is the operator's reference: what each
source is, how it is accessed, its limits, every environment variable, and how
to test, run and schedule discovery.

## Honesty rules (non-negotiable)

- **No fabricated jobs.** A listing exists only because a source returned it.
  Fields a source does not publish are stored as `null` / `""` / `unknown` —
  never guessed. (Inference such as `employment_type` from the word "Intern"
  in a title is derived only from text the source itself published.)
- **No CAPTCHA/login/anti-bot bypass.** Only endpoints that answer a plain
  `GET` with `JSON` without credentials are used. Sources that need scraping
  of protected pages stay listed as *not integrated*.
- **Mocked tests ≠ live integration.** The unit tests use a fake `fetch` and
  prove mapping/validation/failure behaviour only. Live access was verified
  separately (per source below) and can be re-verified with the smoke test in
  [Testing an adapter](#testing-an-adapter).
- **Failures are recorded, never hidden.** A broken board becomes a per-source
  `partial`/`failure` status with the real error message; a run only fails
  when *every* source fails.

## Supported sources

All three are public JSON endpoints of the ATS itself (Greenhouse, Lever,
Ashby). They require no API key, return `200` for an existing board and `404`
for an unknown one, and publish only employer-authored content.

### Greenhouse — `boards-api.greenhouse.io`

| | |
|---|---|
| Access method | `GET https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs?content=true` |
| Auth | none (public board API) |
| Rate limit | none published; JobDedo still bounds itself (budget, timeout, one board at a time) |
| Verified live | during M2: `dropbox` → 200 (31 listings), `vercel` → 200 (88 listings); unknown token → 404 |
| Published fields used | `id`, `title`, `absolute_url`, `location.name`, `first_published`, `first_deadline` (when present), `content` (HTML-escaped HTML), `company_name` |
| Not published | employment type, work model, salary, separate apply URL (the listing page *is* the apply page), company website — all stay `unknown`/`null`/`""` |

`content` arrives HTML-escaped; the adapter decodes entities and strips tags
to plain text with `•` bullets before section parsing.

- Env: `DISCOVERY_GREENHOUSE_BOARDS` — comma-separated board tokens.
  Default: `dropbox,vercel`. A board token is the path segment in
  `https://job-boards.greenhouse.io/{token}/jobs/…`.
- Request shape: ~0.3–0.8 MB per board with `content=true`.

### Lever — `api.lever.co`

| | |
|---|---|
| Access method | `GET https://api.lever.co/v0/postings/{company_slug}?mode=json` |
| Auth | none (public postings API) |
| Rate limit | none published; one request per slug, bounded by the run budget |
| Verified live | during M2: `spotify` → 200 (85 postings); unknown slug → 404 |
| Published fields used | `id`, `text` (title), `hostedUrl`, `applyUrl`, `createdAt` (epoch ms), `categories.location`, `categories.allLocations`, `categories.commitment`, `workplaceType`, `country`, `descriptionPlain`, `lists[]`, `additionalPlain` |
| Not published | company name (comes from config), application deadline, salary as a field (free text is parsed only when it states an amount **and** a period) |

- Env: `DISCOVERY_LEVER_POSTINGS` — comma-separated entries of
  `slug=Display Name` (or just `slug`, using the slug as the display name).
  Default: `spotify=Spotify`. The display name matters: Lever never publishes
  the company name, and the composite dedupe key is `company|title|location`.
- `categories.commitment` (`Full-time`, `Internship`, `Short Term`, …) maps to
  our employment type; `workplaceType` (`hybrid`/`onsite`/`remote`) to the work
  model. Missing → inferred from published text only, else `unknown`.

### Ashby — `api.ashbyhq.com`

| | |
|---|---|
| Access method | `GET https://api.ashbyhq.com/posting-api/job-board/{board_name}` |
| Auth | none (public posting API) |
| Rate limit | none published; one request per board, bounded by the run budget |
| Verified live | during M2: `Linear` → 200 (31 listings); unknown board → 404 |
| Published fields used | `id`, `title`, `employmentType` (`FullTime`/`PartTime`/`Contract`/`Intern`/`Temporary`), `workplaceType`, `isRemote`, `location`, `publishedAt`, `jobUrl`, `applyUrl`, `descriptionPlain`, `isListed` |
| Not published | company name (board name supplies it), deadline, salary for most boards |

- Env: `DISCOVERY_ASHBY_BOARDS` — comma-separated entries of
  `Board=Display Name` (or just `Board`). Default: `Linear`.
- Listings with `isListed: false` are **skipped** (Ashby marks unlisted
  postings; fetching them would publish jobs the employer hid).

### No authorized automated feed (investigated per platform)

The single source of truth is [`src/features/discovery/source-catalog.ts`](../src/features/discovery/source-catalog.ts).
Each platform was investigated for official developer APIs, authorized job
feeds, partner/affiliate access and permitted public access:

| Source | Finding (why there is no automated connector) |
|---|---|
| LinkedIn | The only official API is the **Talent Solutions Job Posting API** — partner-approved, OAuth-gated, and **push-only** (posting jobs *into* LinkedIn from an ATS, not reading/searching postings). LinkedIn is not accepting new partnerships for it. No public read API; scraping is prohibited by the User Agreement. Classified **partner API required**. |
| Naukri | No official public or partner job API is documented. Listing pages use anti-bot protection and the Terms of Use prohibit automated collection. Only unauthorized third-party scrapers exist. Classified **manual only**. |
| Internshala | No official API or developer feed. The Terms & Conditions prohibit automated extraction. Only unauthorized scrapers exist. Classified **manual only**. |
| Unstop | No official/documented API for *bulk* discovery (an undocumented endpoint referenced by scrapers is not used). But its robots.txt explicitly `Allow:`s `/job` and `/internship` for `User-agent: *`, and those pages embed schema.org `JobPosting` JSON-LD (verified live) — so **single-URL public import is authorized** for those paths. Classified **manual + public-URL import**; a bulk sitemap adapter is deferred pending ToS confirmation. |
| Indeed | The public Publisher Job Search API was retired; data access now requires an approved partner/employer agreement. Scraping is prohibited. Classified **partner API required**. |

Adding an automated connector later requires the same bar as the three
implemented adapters: a documented, permitted access method, live verification
and tests — never a CAPTCHA/login/anti-bot bypass or an undocumented endpoint.

### Integration status taxonomy

Every platform falls into exactly one tier — the UI (Discover + Settings) shows
the tier, status, stored job count, last fetch and any error per source, and
never blurs them or shows a fake connection:

| Tier (`integrationType`) | Platforms | What it means |
|---|---|---|
| **Automated** (`automated_public_api`) | Greenhouse, Lever, Ashby | A permitted public JSON feed; discovery fetches it automatically. |
| **Partner API required** (`partner_api_required`) | LinkedIn, Indeed | An official API exists but is gated behind an approval/partnership we do not have. Reached via import. |
| **Manual import** (`manual_only`) | Naukri, Internshala, Unstop | No authorized *bulk* feed. Naukri/Internshala are paste-only; **Unstop** also supports authorized single-URL public import (its robots.txt permits /job & /internship). |

### Public-URL import (`POST /api/v1/jobs/import/fetch`)

The strongest *authorized automated extraction* available for open pages. For a
listing URL on a host that permits automated access (a company careers site,
etc.), the server reads the page's **schema.org `JobPosting` JSON-LD** — the same
structured data publishers embed for Google for Jobs — and pre-fills the import
form. It only ever parses machine-readable data the publisher provided for
aggregators; it does not scrape rendered HTML, log in, or defeat anti-bot
controls.

Guards (`src/features/discovery/public-url-import.ts`): absolute http(s) only, no
embedded credentials, no loopback/private/link-local hosts, no non-standard
ports, and bounded response size/time (SSRF-safe). Hosts whose robots.txt / Terms of Service
forbid automated access (LinkedIn, Naukri, Internshala, Indeed — the
`autoFetchPolicy: "blocked"` entries) are **never fetched**; the response tells
the user to paste instead. **Unstop** is `allowed` but **path-gated**
(`autoFetchAllowedPaths: ["/job", "/internship"]`) to exactly the prefixes its
robots.txt permits — a pasted Unstop profile/API URL is still refused. The extractor
(`src/features/discovery/job-posting-jsonld.ts`) is pure and fixture-tested, and
leaves any field the markup omits empty/null — nothing is invented. The endpoint
persists nothing; the user reviews the pre-filled form and submits it through the
manual-import route below.

### Manual import (`POST /api/v1/jobs/import`)

The legitimate alternative to scraping the gated platforms: a candidate who is
already looking at a listing pastes its **URL + description** (and title,
company, optional location/apply-URL). JobDedo:

- normalises that text into the exact same `JobDraft` shape every adapter
  produces — skills, role tags, work model, employment type, duration are
  inferred **only** from the pasted description (same honesty rules; nothing is
  scraped or invented);
- records honest attribution via a dedicated `manual:<platform>` source key that
  can never collide with an automated adapter's rows;
- persists through the same idempotent `ingestJob` path — re-importing the same
  listing URL **updates** the existing row (canonical-URL dedupe) instead of
  duplicating it;
- leaves the job `UNVERIFIED` so the existing verification and matching engines
  process it exactly like a discovered job.

In the UI it is the **Import a listing** button on the Discover page. Input is
validated (`manualImportJobSchema`): a real absolute http(s) URL and a
description of at least 40 characters are required, so empty pastes are rejected
with a `400` rather than creating a hollow row.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `DISCOVERY_SOURCES_ENABLED` | `greenhouse,lever,ashby` | Which adapters a run may construct |
| `DISCOVERY_GREENHOUSE_BOARDS` | `dropbox,vercel` | Greenhouse board tokens |
| `DISCOVERY_LEVER_POSTINGS` | `spotify=Spotify` | Lever `slug=Display Name` entries |
| `DISCOVERY_ASHBY_BOARDS` | `Linear` | Ashby `Board=Display Name` entries |
| `JOBDEDO_DISCOVERY_MAX_REQUESTS_PER_RUN` | `12` | Hard cap on HTTP requests per run (range 1–200) |
| `JOBDEDO_DISCOVERY_CONCURRENCY` | `2` | Adapters fetching at the same time (range 1–6) |
| `JOBDEDO_DISCOVERY_TIMEOUT_MS` | `15000` | Per-request timeout (range 1000–60000) |
| `JOBDEDO_DISCOVERY_MAX_JOBS_PER_SOURCE` | `250` | Listings normalised per source per run (range 1–5000) |
| `JOBDEDO_DISCOVERY_VERIFY_LIMIT` | `8` | New listings probed by the verification engine per run (range 0–50; `0` disables) |
| `JOBDEDO_DISCOVERY_MATCH_LIMIT` | `50` | Touched listings scored by the matching engine per run (range 0–500; `0` disables) |

All values come from the environment with safe defaults: a fresh clone runs
real discovery with **no configuration at all**.

## How a run executes

```
POST /api/v1/discovery/run
  → validate body (zod) + rate limit (discovery:run 10/min)
  → claim in-process lock + check persisted pending/running row (< 10 min)
  → create run row (status: pending) → 201 { run } immediately
  → after(): executeDiscoveryRun(...)
       for each adapter (bounded concurrency):
         for each target: GET (shared request budget) → validate envelope
         normalise each listing → JobDraft (missing fields → null/"")
         within-run dedupe (primary key, canonical URL, composite bucket)
         store.ingestJob (idempotent create/merge, source_links preserved)
         checkpoint + per-source status after every source
       verification engine (first verifyLimit new rows, real HTTP probes)
       matching engine (first matchLimit touched rows, existing scorer)
       final status: completed (≥1 source ok) | failed (all sources failed)
  → GET /api/v1/discovery/status[/:id] polls the persisted run
```

### Deduplication rules

A listing is the *same vacancy* when any of these hold — each rule is
conservative, because merging two different jobs would make the loser's
original link unreachable:

1. same `source_key` + same external id (stored as `jobs.dedupe_key`);
2. same canonical URL (tracking parameters stripped, host lowercased);
3. same company + title + location (the classic composite key — also matches
   across sources);
4. near-identical titles (token similarity ≥ 0.9) at the same company **and**
   location, only when both descriptions are ≥ 80 chars and agree
   (similarity ≥ 0.75). Similar titles alone never merge.

Sample rows are never merge targets. On merge, `first_discovered_at`,
verification state, `job_status`, `is_sample` and identity fields are never
touched, published values are never replaced by `null`, and **every** original
source link is kept in `jobs.source_links`. Re-running the same source is
therefore idempotent: `created = 0`, `merged = n`, history preserved.

### Run locking (and its documented limitation)

Two layers prevent overlapping runs:

1. an **in-process claim** — two requests in the same instance cannot race;
2. a **persisted `pending`/`running` row younger than 10 minutes** — a run
   killed mid-flight is marked `failed` ("no heartbeat for 10 minutes") after
   10 minutes instead of blocking discovery forever.

**Limitation:** without a shared lock table, two *separate* serverless
instances can each pass their own layer and start a run at the same time. The
ingestion itself stays idempotent, so the worst case is duplicate fetching, not
duplicate rows. A cross-instance lock (e.g. a row lock in Postgres) is future
work; `discovery_locks` exists in the schema for it.

## Testing an adapter

**Unit level (no network).** `tests/adapters.test.ts` drives each adapter with
a fake `fetch`: envelope validation, per-target failure recording (404, invalid
JSON, missing arrays), budget accounting, field mapping and the honesty rules
(missing salary → `null`, missing employment type → `unknown`, original URL
preserved, canonical URL stripped). `tests/discovery-pipeline.test.ts` runs the
whole pipeline against a temp-dir store: persistence, idempotent re-runs,
within-run dedupe, partial failures, budgets and the verification/matching
stages. These prove *behaviour*, not live access.

```powershell
npm test                                   # full suite
npx vitest run tests/adapters.test.ts      # adapters only
npx vitest run tests/discovery-pipeline.test.ts
```

**Live smoke test (proves real access).** Against the running app:

```powershell
npm run build
npm start
# in another shell:
curl.exe -X POST http://localhost:3000/api/v1/discovery/run `
  -H "content-type: application/json" -d "{}"
curl.exe http://localhost:3000/api/v1/discovery/status
```

Expect `201` with a run id, then a `completed` run with per-source results,
and non-sample rows on `/discover` carrying `original_url`,
`source_links`, `last_discovered_at` and a discovery run id. To confirm a
source end-to-end yourself, point it at a board you know exists and compare
the listing count with the endpoint opened directly in a browser:

```powershell
curl.exe "https://boards-api.greenhouse.io/v1/boards/dropbox/jobs?content=true" -o gh.json
```

A `404` here means the board token is wrong — the run records exactly that
error instead of inventing rows.

## Running discovery locally

1. `npm install && npm run dev` (or `npm run build && npm start`).
2. Open **Discover** and press **Run discovery**, or POST
   `/api/v1/discovery/run` as above. The response returns as soon as the run
   row exists; execution continues in the background (`after()`), so the
   request is never held open.
3. Poll `GET /api/v1/discovery/status` (the UI does this automatically) for
   phase, per-source results and counters. Run history is persisted in
   `discovery_runs` and shown on the Discover page.
4. A run with no configured source returns `503 NO_ADAPTERS` / `503 NO_TARGETS`
   with the adapter list — it never writes a fake run row. A second run while
   one is active returns `409 RUN_IN_PROGRESS`.

## Python discovery engine (`discovery-py/`)

A standalone Python package runs the **same** discovery against the same three
permitted feeds, for environments where running the Next.js app is not wanted
(e.g. a scheduled cloud job writing straight to Supabase). It is behaviourally
compatible with the TypeScript engine by construction:

- `normalize.py`, `dedupe.py` and `locations.py` are proven **byte-for-byte
  equal** to the TypeScript modules by golden-fixture parity tests
  (`discovery-py/tests/test_*_parity.py`, generated by
  `tools/export-parity-fixtures.ts`);
- `ingest.py` reproduces the non-destructive create/merge semantics exactly
  (same `dedupe_key`, same "never erase a known fact", same append-only
  `source_links`);
- the Greenhouse/Lever/Ashby adapters map the identical published fields.

The Supabase writer (`store.py`) writes **only** real `jobs` columns, upserts
idempotently on `dedupe_key` (`resolution=merge-duplicates`) and never issues a
DELETE — so a Python run and a TypeScript run on the same database stay
consistent and never destroy each other's rows.

### CLI

```bash
pip install ./discovery-py
# Safe dry-run (fetches, normalises, dedupes; persists NOTHING):
python -m jobdedo_discovery --dry-run --json
# Persist to Supabase (needs SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY):
python -m jobdedo_discovery --json
# Override sources / guard against concurrent local runs:
python -m jobdedo_discovery --sources greenhouse,lever --lock-file .data/discovery.lock
```

With no Supabase credentials (or `--dry-run`) it runs entirely in memory and
reports what it *would* have ingested — never a silent no-op. It reads the same
`DISCOVERY_*` / `JOBDEDO_DISCOVERY_*` environment variables as the TypeScript
engine. These ATS feeds return a full board snapshot per request (no
incremental cursor), so the engine does **not** claim incremental fetching;
per-source checkpoints record the last successful run for recovery/reporting.

## Daily automation (GitHub Actions, Python → Supabase)

The shipped workflow is **`.github/workflows/discovery.yml`**. It runs the
Python engine once a day (`cron: "30 6 * * *"`, ~12:00 IST) and on demand
(`workflow_dispatch`, with `dry_run` and `sources` inputs), under a
`concurrency` group so a scheduled run never overlaps a manual one.

**Required repository secrets** (Settings → Secrets and variables → Actions):

| Secret | Purpose |
|---|---|
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side service-role key — passed only as an env var to the job, **never** echoed, never exposed to any browser |

**Optional repository variables** (Settings → Variables): `DISCOVERY_SOURCES_ENABLED`,
`DISCOVERY_GREENHOUSE_BOARDS`, `DISCOVERY_LEVER_POSTINGS`, `DISCOVERY_ASHBY_BOARDS`,
`JOBDEDO_DISCOVERY_MAX_REQUESTS_PER_RUN`, `JOBDEDO_DISCOVERY_MAX_JOBS_PER_SOURCE`.

The job installs `./discovery-py`, runs `python -m jobdedo_discovery --json`,
renders the JSON summary into the GitHub **step summary** (a per-source table +
`verified` count) and uploads it as an artifact. If the secrets are absent the
run still executes in dry-run mode and reports it, so a misconfigured schedule
fails visibly rather than silently doing nothing.

**Automatic verification after ingestion.** Immediately after persisting, the
engine runs its own verification pass over the newly-created jobs (bounded by
`JOBDEDO_DISCOVERY_VERIFY_LIMIT`, default 8) — a byte-for-byte parity port of the
app's verification engine (`discovery-py/jobdedo_discovery/verification/`,
proven against golden fixtures from `confidence.ts`/`deadline.ts`). It probes the
application link (HEAD→GET, redirects followed), derives an explainable
confidence score and verification status, and persists a `job_verifications`
record + an append-only `job_verification_history` entry + the job's verification
fields. The honesty guarantees match the app exactly: a transient/failed probe
never closes a job (at most `unknown`), and only a *passed published closing
date* closes it. A dry run and `VERIFY_LIMIT=0` both skip verification.

**Matching** is computed by the app on read (`src/features/jobs/query.ts`
re-scores every listing against your current profile whenever jobs are queried),
and is also persisted by the in-app discovery pipeline. It is therefore *not*
duplicated in the scheduled Python job — a Python-discovered job is matched the
moment you open the dashboard, always against your latest profile.

### Alternative: schedule the app's own endpoint

If you already host the Next.js app, a scheduler can instead POST the bounded,
idempotent run endpoint (this also runs verification + matching inline):

```yaml
# .github/workflows/discovery.yml
name: Scheduled discovery
on:
  schedule:
    - cron: "17 */6 * * *"   # every 6 hours, off the :00 stampede
  workflow_dispatch: {}

jobs:
  discover:
    runs-on: ubuntu-latest
    steps:
      - name: Start a discovery run
        env:
          JOBDEDO_URL: ${{ vars.JOBDEDO_URL }}   # e.g. https://your-app.vercel.app
        run: |
          code=$(curl -sS -o /tmp/run.json -w "%{http_code}" \
            -X POST "$JOBDEDO_URL/api/v1/discovery/run" \
            -H "content-type: application/json" \
            -d '{"trigger":"schedule"}')
          cat /tmp/run.json
          # 201 = started, 409 = already running (fine — skip), 503 = no source configured
          [ "$code" = "201" ] || [ "$code" = "409" ]

      - name: Wait for completion and report
        env:
          JOBDEDO_URL: ${{ vars.JOBDEDO_URL }}
        run: |
          for i in $(seq 1 30); do
            status=$(curl -sS "$JOBDEDO_URL/api/v1/discovery/status" | tr ',' '\n' | grep -o '"status":"[a-z]*"' | head -1)
            case "$status" in
              *completed*|*failed*) echo "$status"; break ;;
            esac
            sleep 10
          done
```

Notes:

- `trigger: "schedule"` is recorded in the run history, so scheduled and
  manual runs are distinguishable.
- The endpoint is rate-limited (`discovery:run`: 10/min) — a stuck scheduler
  fails loudly instead of hammering the sources.
- The same limits apply to scheduled runs (budget, jobs per source, verify/match
  limits), so a schedule can never turn into an unbounded crawl.

## API summary

| Endpoint | Purpose |
|---|---|
| `POST /api/v1/discovery/run` | Validate + start a run; `201` with run id, `409` duplicate, `503` no source, `400` bad body, `429` rate limited |
| `GET /api/v1/discovery/run` | Adapter list, `ready` flag, latest run (never claims a run) |
| `GET /api/v1/discovery/status` | Recent runs + active run for the status panel |
| `GET /api/v1/discovery/status/:id` | Single run (progress polling) |

Full contract: [api.md](./api.md).
