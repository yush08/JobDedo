# Screenshots

These images are referenced by the top-level `README.md` and are generated from
the app running in **demo mode** (fictional candidate, real job listings, read-only).

## Regenerate

```bash
npm run build
npm run screenshots   # starts the app in demo mode, captures, and shuts it down
```

This runs `scripts/capture-screenshots.mjs` (requires the `playwright` dev
dependency and its Chromium build: `npx playwright install chromium`). It writes:

- `overview.png` — dashboard overview
- `discover.png` — job discovery
- `analytics.png` — analytics and trends
- `ats.png` — ATS analyzer
- `match.png` — match explanation (if a job is available)

The screenshots show a fictional candidate and public job listings, never real personal data.
