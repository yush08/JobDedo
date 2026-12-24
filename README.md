# JobDedo

**An India-first job-discovery engine that fetches internships from official ATS feeds, scores your fit with a deterministic, explainable model (plus an optional semantic ML signal), and tracks every application — all with no login and no black-box AI.**

**🔗 [Live demo → job-dedo.vercel.app](https://job-dedo.vercel.app)** (read-only: a fictional candidate and a snapshot of real job listings)

> **Project status.** Discovery, deterministic matching, eligibility checks and rule-based ATS scoring are implemented and tested. Optional embedding-based semantic matching and its evaluation harness are implemented in `discovery-py`/`eval`. Resume tailoring and recruiter outreach are **documented stubs**, and **no external LLM provider is called anywhere in the code today**. See the [Roadmap](#roadmap).

---

## Live demo

- **Live demo:** [job-dedo.vercel.app](https://job-dedo.vercel.app) — read-only: a fictional candidate and a snapshot of real job listings (see [demo mode](#run-locally)).
- No sign-up: the app has no login by design.

### Screenshots

Captured from the app running in demo mode (`npm run screenshots`):

| Overview | Discover |
|---|---|
| ![Overview dashboard](docs/screenshots/overview.png) | ![Job discovery](docs/screenshots/discover.png) |

| Analytics & trends | ATS analyzer |
|---|---|
| ![Analytics and trends](docs/screenshots/analytics.png) | ![ATS analyzer](docs/screenshots/ats.png) |

> If the images above are missing, run `npm run screenshots` to regenerate them.

---

## The problem

Job hunting for Indian students and new graduates is fragmented and noisy:

- **Listings are scattered** across dozens of company career pages and job boards, many stale or duplicated.
- **Eligibility is unclear** — a "remote" role may silently exclude India; an "internship" may want 3 years of experience.
- **Fit is opaque** — most tools either keyword-match or hide ranking behind a black box, so candidates can't tell *why* a role surfaced or what they're missing.
- **The workflow spans many tools** — portals, spreadsheets, resume editors, email drafts — with no single source of truth.

JobDedo collects roles from **official ATS feeds only**, verifies and de-duplicates them, and ranks them with a score you can read line by line — so you spend time on the few roles that actually fit.

---

## Architecture

A GitHub Actions cron drives a Python discovery engine that writes to Supabase; the Next.js app only reads from the store (plus manual URL import).

```mermaid
flowchart LR
  cron["GitHub Actions cron<br/>(.github/workflows/discovery.yml)"] --> py

  subgraph py["Python discovery engine (discovery-py)"]
    direction TB
    fetch["fetch<br/>Greenhouse · Lever · Ashby"]
    norm["normalise<br/>(locations, salary, roles)"]
    skills["skill extraction<br/>(spaCy PhraseMatcher)"]
    dedupe["dedupe<br/>(content + near-duplicate)"]
    verify["verify + eligibility<br/>(official links, India rules)"]
    embed["embed + semantic score (optional, [ml])<br/>all-MiniLM-L6-v2 → job_matches.semantic_score"]
    fetch --> norm --> skills --> dedupe --> verify --> embed
  end

  py --> store[("Supabase / PostgreSQL<br/>(local JSON store in dev)")]
  store --> app["Next.js app<br/>discover · match · ATS · tracker · analytics"]
  import["Manual URL import<br/>(TypeScript)"] --> store
```

- **Discovery is Python-first.** The engine runs on a schedule, independent of the app.
- **Semantic scoring runs in the daily pipeline.** When `discovery-py` is installed with the `[ml]` extra and a candidate profile exists in the store, the scheduled run embeds each job touched that run (bounded by `JOBDEDO_DISCOVERY_SEMANTIC_LIMIT`, default 50) with `all-MiniLM-L6-v2` and writes the cosine-similarity `semantic_score` (0–100) onto `job_matches`. The daily [workflow](.github/workflows/discovery.yml) installs `./discovery-py[nlp,ml]` and caches the model so it is downloaded once. When a profile changes, `jobdedo-discovery --rescore-semantic` recomputes it for all open jobs. Without the `[ml]` extra (or with no profile), the step is skipped and the app shows only the deterministic score.
- **The app reads the store.** It renders discovery results, computes the deterministic match live, surfaces the stored `semantic_score` as a separate "Semantic fit" value, runs the ATS analyzer, and tracks applications.
- A parallel TypeScript discovery path still exists for **manual URL import** and is kept in sync by parity tests (see [Roadmap](#roadmap) / `docs/`).

---

## Results

Metrics are produced **only** by scripts in this repo — never hand-written. Labelling is manual and intentionally left to the maintainer, so some tables are marked TODO until labels exist.

### Skill extraction (`eval/eval_skills.py`)

Precision / recall / F1 of the spaCy skill extractor against a hand-labelled gold set of 50 real job descriptions.

> **TODO(labels):** `eval/skills_gold.jsonl` ships with empty `gold_skills`. Label it, then run `python eval/eval_skills.py` to fill this table.

| Metric | Micro | Macro |
|---|---|---|
| Precision | _TODO_ | _TODO_ |
| Recall | _TODO_ | _TODO_ |
| F1 | _TODO_ | _TODO_ |

### Matching: rule vs. semantic vs. hybrid (`eval/eval_matching.py`)

NDCG@5, NDCG@10 and Precision@5 (a label ≥ 2 counts as relevant) for the deterministic rule score, the embedding-based semantic score, and the hybrid `w·rule + (1−w)·semantic` swept over `w`.

> **TODO(labels):** label pairs with `python eval/label_pairs.py` (interactive, resumable), then run `python eval/eval_matching.py` to generate `eval/results.md` and `eval/ndcg_by_weight.png`. The table below is copied from `eval/results.md` once it exists.

| Method | NDCG@5 | NDCG@10 | Precision@5 |
|---|---|---|---|
| rule-only | _TODO_ | _TODO_ | _TODO_ |
| semantic-only | _TODO_ | _TODO_ |  _TODO_ |
| hybrid (best `w`) | _TODO_ | _TODO_ | _TODO_ |

### Trends (`eval/trends.py`)

Top skills, rising/falling skills, postings per company/source and work-model share over India-eligible data/ML internships. Run `python eval/trends.py` (or view them on the in-app Analytics page). Output reflects whatever real data has been collected; it says so plainly when nothing is in scope.

---

## Engineering decisions

- **Official ATS feeds only (Greenhouse, Lever, Ashby).** Structured, authoritative, and permitted to fetch — no scraping of search portals. This trades breadth for trustworthy source links and clean fields, which makes verification and de-duplication tractable.
- **Deterministic score first, ML alongside — never instead.** The 7-factor match in `src/features/matching/score.ts` is explainable and testable; candidates can see exactly why a role ranked where it did. The optional semantic score is computed in the daily pipeline (when the `[ml]` extra is installed) and surfaced as a separate "Semantic fit" value, and the hybrid weight is *tuned on labelled data*, not guessed.
- **Budgets and bounded work.** Discovery runs under explicit per-run budgets (sources, HTTP probes) so a scheduled job can't run away; verification does bounded link probing rather than open-ended crawling.
- **De-duplication is first-class.** The same role posted to several boards is collapsed, so the ranked list reflects distinct opportunities.
- **No login, by design.** It keeps the public demo safe to host (read-only, in-memory data) and keeps the project focused on discovery and fit rather than account plumbing.
- **Two engines, one source of truth.** Python owns scheduled discovery; the app reads the store. A TypeScript path remains for manual URL import, kept honest by Python↔TypeScript parity tests.

---

## Run locally

### Prerequisites

- Node.js 20+
- npm
- Git
- (optional, for discovery/ML) Python 3.12

### Install and run the app

```bash
git clone https://github.com/yush08/JobDedo.git
cd JobDedo
npm install
cp .env.example .env.local   # configure only what you need
npm run dev                  # http://localhost:3000
```

### Public demo mode (read-only)

JobDedo has no login. To host or try it publicly without exposing a writable, personal instance, set `JOBDEDO_DEMO_MODE=true`:

```bash
JOBDEDO_DEMO_MODE=true npm run dev
```

In demo mode:

- Every mutating API route (`POST`/`PUT`/`PATCH`/`DELETE` under `/api/v1`) and the data export (`GET /api/v1/export`) return **HTTP 403** with code `DEMO_MODE`. The check lives in one place (`withErrorHandling` → `demoGuard` in `src/lib/api/guards.ts`).
- The app uses an **in-memory store seeded with a snapshot of real public listings** (`src/lib/db/demo-snapshot.json`) and a fictional candidate (`src/lib/db/seed.ts`) and ignores Supabase credentials. Nothing is written to disk, so it runs on read-only hosts.
- Every page shows a **read-only demo** banner with the date the listings were captured.
- To refresh the listings, run `npx tsx tools/build-demo-snapshot.ts`, commit the JSON and redeploy. Listings can close after capture.

**Deploy the demo to Vercel:** import the repo at [vercel.com/new](https://vercel.com/new), set `JOBDEDO_DEMO_MODE=true` (leave the Supabase variables unset), and deploy. No database is required; the demo dataset resets on each cold start.

### Discovery engine and evaluation (Python)

```bash
cd discovery-py
pip install -e '.[dev]'          # discovery + tests
pip install -e '.[nlp]'          # spaCy skill extraction
pip install -e '.[ml]'           # sentence-transformers (semantic matching)
pytest
```

### Checks

```bash
npm run lint && npm run typecheck && npm test && npm run build
(cd discovery-py && pytest)
```

### Operational note

Rate limiting (`src/lib/security/rate-limit.ts`) keeps counts **in process memory**: correct for a single instance, but **per-instance** across multiple serverless instances (it degrades permissively, never incorrectly). A shared store (e.g. Upstash/Redis) would be needed for a single global limit.

---

## Roadmap

Tracked in [docs/milestones.md](docs/milestones.md). Not yet finished:

- **Full verification engine** — company/careers-page corroboration, official-job confirmation with evidence URLs, and deterministic scam-risk rules. (Bounded link probing and confidence scoring are already wired.)
- **Resume tailoring** — `/api/v1/resumes/tailor` is a stub; job-specific tailoring grounded only in verified profile facts is planned.
- **Recruiter outreach** — draft generation and approval-gated Gmail sending are stubbed; no email is generated or sent, and no AI provider is called.
- **AI-assisted matching signals** — an optional provider abstraction that adds signals alongside the deterministic score, which stays the source of truth. No LLM is called today.
- **Single discovery engine** — collapse the TypeScript discovery path into Python-only (app reads the store; manual URL import stays in TypeScript). Plan in `docs/`.

---

## Contributing

Contributions and ideas are welcome — job discovery, resume tooling, application workflows, or the overall candidate experience.

## License

Released under the [MIT License](LICENSE) — Copyright (c) 2026 JobDedo contributors.
