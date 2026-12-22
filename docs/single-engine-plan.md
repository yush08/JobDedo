# Plan: make Python the only discovery engine

**Status: plan only — not implemented.** This change touches live API routes and
the Python↔TypeScript parity tests, so it cannot be done without breaking tests
in a single safe step. It is written up here for a deliberate, staged migration.

## Today

Discovery logic exists twice:

- **TypeScript** — `src/features/discovery/` (`adapters/`, `normalize.ts`,
  `dedupe.ts`, `ingest.ts`, `pipeline.ts`, `run.ts`, `service.ts`,
  `manual-import.ts`, `public-url-import.ts`, `verification` via feature code).
  Wired into live routes:
  - `POST /api/v1/discovery/run`, `GET /api/v1/discovery/status[/:id]`
  - `POST /api/v1/jobs/import`, `POST /api/v1/jobs/import/fetch`
  - `GET /api/v1/health`, and `discover` / `settings` pages.
- **Python** — `discovery-py/jobdedo_discovery/` (`adapters/`, `normalize`,
  `dedupe`, `verification/`, `nlp/`, `ml/`, `analytics/`), run on a schedule by
  `.github/workflows/discovery.yml`.

The two are kept in lock-step by parity tests that replay golden fixtures
exported from the TypeScript side:

- `tools/export-parity-fixtures.ts` → fixtures
- `discovery-py/tests/test_{normalize,dedupe,locations,verification}_parity.py`

So the TypeScript code is currently the **source of truth** the Python engine is
tested against. Deleting it naively would delete the parity oracle.

## Target

- **Python owns scheduled discovery end-to-end** (fetch → normalise → skill
  extraction → dedupe → verify → embed) and writes to Supabase.
- **The Next.js app only reads** the store for discovery results.
- **Manual URL import stays in TypeScript** (`manual-import.ts`,
  `public-url-import.ts`, `job-posting-jsonld.ts`) — it is interactive,
  single-URL, and belongs with the request/response path.

## Migration, staged (each stage keeps all tests green)

1. **Flip the parity oracle.** Re-express the parity fixtures so Python is the
   reference and TypeScript normalise/dedupe/verify are tested against *it*
   (or freeze the current fixtures as static JSON checked into the repo, owned
   by neither side). This removes TypeScript as the authority without deleting
   anything yet.

2. **Make `POST /api/v1/discovery/run` a thin trigger.** Instead of executing the
   TypeScript pipeline in-process, have it either (a) record a "run requested"
   row the scheduled Python job consumes, or (b) return `409`/guidance that
   scheduled discovery is authoritative. Keep `status` endpoints reading the
   store. Update the `discover`/`settings` pages accordingly. Adjust route tests.

3. **Point `GET /api/v1/health`** at store/Supabase health rather than the
   TypeScript discovery service.

4. **Delete the TypeScript discovery *pipeline* only** — `pipeline.ts`, `run.ts`,
   `service.ts`, `ingest.ts`, the ATS `adapters/`, `normalize.ts`, `dedupe.ts`,
   `config.ts`, `source-catalog.ts`, `source-overview.ts` — after steps 1–3 make
   them unreferenced. Keep manual-import modules and `types.ts`.

5. **Retire the now-redundant parity tests** for the deleted modules; keep any
   that still guard manual import.

## Why it's deferred

- Steps 1–2 change behaviour of live, tested routes; doing them "all at once"
  with the deletion would break `tests/` and `discovery-py/tests/` mid-flight,
  violating the per-phase "all green before commit" rule.
- The payoff (one engine) is real but the TypeScript discovery code is not
  currently *wrong* — it is duplicated. This is a refactor to schedule
  deliberately, not a bug to rush.

**Recommendation:** do stages 1–3 in one PR (behaviour-preserving, tests
updated), then stages 4–5 in a follow-up PR (pure deletion). Leave as-is until
then.
