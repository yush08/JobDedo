# JobDedo

### Find jobs. Get noticed. Get hired.

**JobDedo** is a job discovery and application-tracking assistant designed to simplify the job search journey. It brings job discovery, eligibility verification, rule-based resume analysis, and application tracking into one unified platform.

Instead of switching between multiple job portals, spreadsheets, resume tools, and email drafts, JobDedo aims to help candidates manage their entire job search from a single place.

Built with an **India-first approach**, JobDedo focuses on helping students, fresh graduates, and job seekers discover relevant opportunities, understand their fit, and apply with confidence.

> **Project status.** JobDedo is an active work in progress. Job discovery, deterministic matching, eligibility checks and rule-based ATS scoring are implemented and tested. Resume tailoring and recruiter outreach are **stubs** with documented contracts, and **no external AI/LLM provider is called anywhere in the code today**. See the [Roadmap](#roadmap) for what is still unfinished.

---

## What is JobDedo?

Finding a job is more than just searching for openings. Candidates need to identify relevant opportunities, verify whether they are eligible, tailor their resumes, communicate with recruiters, and keep track of applications.

JobDedo brings these activities together through an integrated workflow built on automation and deterministic, explainable matching.

The goal is simple: make job searching more organized, transparent, and effective.

## Key Features

### 1. Smart Job Discovery

Discover job and internship opportunities from supported recruitment platforms and company career pages.

- Discover internships and full-time opportunities.
- Explore remote, hybrid, and on-site roles.
- Filter opportunities by location, role, experience, and other criteria.
- View job descriptions and application details.
- Save interesting opportunities for later.
- Reduce irrelevant listings through profile-based matching.

### 2. Job Verification and Eligibility

JobDedo aims to help users distinguish relevant opportunities from unsuitable or unverifiable listings.

- Identify the original job posting and its source.
- Preserve official company and application links separately.
- Evaluate location and applicant eligibility.
- Distinguish eligible, ineligible, and unknown opportunities.
- Surface relevant company and listing information.
- Help users make more informed application decisions.

### 3. Deterministic Job Matching

Understand how closely a job aligns with your skills, experience, education, and preferences using a deterministic, explainable 7-factor score (no black-box model).

- Compare job requirements with your profile.
- Identify matching skills and qualifications.
- Highlight missing or insufficiently supported requirements.
- Provide explanations behind job-match results.
- Help prioritize opportunities based on relevance.

### 4. Resume Studio

Create and manage resumes with a dedicated resume workspace.

- Upload existing PDF and DOCX resumes.
- Extract resume content into editable source material.
- Work with LaTeX-based resume content.
- Compile and preview PDF resumes.
- Maintain resume versions and compilation history.
- Restore previous versions when needed.

### 5. ATS Analyzer (rule-based, explainable scoring)

Evaluate your resume against a specific job description using transparent, rule-based scoring — every number is explainable and traceable to the rules that produced it. No proprietary ATS is emulated and no external model is called.

The analyzer focuses on:

- **Document Quality:** Resume structure, readability, and formatting.
- **Job Coverage:** How well the resume covers the job requirements.
- **Evidence Alignment:** Whether the resume demonstrates the required skills through actual evidence.
- **Missing Keywords:** Important requirements not represented in the resume.
- **Improvement Suggestions:** Actionable recommendations to improve your resume.

The objective is not simply to insert keywords, but to help candidates communicate their actual qualifications more effectively.

### 6. Cold Email Assistant *(planned — stub)*

Recruiter outreach drafting is **not yet implemented**. The `/api/v1/outreach/send` and draft endpoints are stubs that validate input and return placeholder responses; no email is generated or sent, and no AI provider is called. When built, this feature is intended to:

- Extract relevant recruiter contact information when explicitly available, preserving the public source URL.
- Generate editable outreach drafts grounded in the candidate's actual experience.
- Keep users in control of sending — approval-gated, one email at a time, never bulk.

See the [Roadmap](#roadmap).

### 7. Application Tracking

Keep your job search organized with a centralized application tracker.

- Track saved and applied opportunities.
- Maintain application statuses.
- Record important application details.
- Monitor progress throughout the recruitment process.
- Keep your job search history organized.

### 8. Analytics and Insights

Get a clearer picture of your job search activity.

- Monitor application activity.
- Understand application trends.
- Track progress across opportunities.
- Review job search performance through a centralized dashboard.

---

## How JobDedo Works

```text
        YOUR PROFILE
             |
             v
      SMART JOB DISCOVERY
             |
             v
     JOB VERIFICATION
             |
             v
       JOB MATCHING
             |
       +-----+------+
       |            |
       v            v
  RESUME STUDIO  SAVE JOB
       |
       v
    ATS ANALYSIS
       |
       v
  COLD EMAIL ASSISTANT
       |
       v
 APPLICATION TRACKER
       |
       v
    ANALYTICS
```

JobDedo aims to connect every stage of the job search into one continuous workflow.

---

## Built for an India-First Job Market

JobDedo is designed with Indian students, fresh graduates, and job seekers in mind.

Its approach prioritizes:

- Internship and entry-level opportunities.
- Indian on-site and hybrid opportunities.
- Remote opportunities that explicitly accept applicants from India.
- Clear applicant eligibility information.
- Salary presentation with INR as the default currency.
- Access to opportunities from supported company career pages and recruitment platforms.

International remote opportunities can also be considered when applicants based in India are eligible.

---

## Technology Stack

| Category | Technologies |
|---|---|
| Frontend | Next.js, React, TypeScript |
| Styling | Tailwind CSS |
| UI Components | shadcn/ui |
| Backend | Next.js API Routes |
| Validation | Zod |
| Database | Supabase / PostgreSQL |
| Local Data | JSON-based local storage |
| Scoring & Analysis | Deterministic, rule-based matching and ATS scoring (no external LLM) |
| Job Discovery | Greenhouse, Lever, Ashby integrations |
| Resume Processing | PDF, DOCX, LaTeX, Tectonic |
| Testing | Vitest, automated test suites |
| Development | Node.js, npm, Git, GitHub |

---

## Platform Architecture

JobDedo uses a modular architecture to organize its major capabilities.

- **Discovery:** Job sourcing, filtering, and opportunity management.
- **Verification:** Source information and eligibility evaluation.
- **Matching:** Profile-based job relevance and requirement analysis.
- **Resume Management:** Resume projects, versions, source content, and PDF compilation.
- **ATS Analysis:** Rule-based resume-to-job-description evaluation.
- **Outreach:** Recruiter information and email drafting *(planned — currently stubbed)*.
- **Application Management:** Application status and activity tracking.
- **Analytics:** Job search insights and performance metrics.

The platform is designed around a data-store abstraction that supports local development and Supabase-backed persistence.

---

## Getting Started

### Prerequisites

Make sure you have the following installed:

- Node.js 20 or later
- npm
- Git

### Installation

**1. Clone the repository**

```bash
git clone https://github.com/yush08/JobDedo.git
```

**2. Navigate to the project directory**

```bash
cd JobDedo
```

**3. Install dependencies**

```bash
npm install
```

**4. Configure environment variables**

Create a local environment file using the example configuration:

```bash
cp .env.example .env.local
```

Configure the required values for the services you intend to use.

**5. Start the development server**

```bash
npm run dev
```

**6. Open JobDedo**

Visit:

```text
http://localhost:3000
```

---

## Public demo mode

JobDedo has no login (a deliberate decision). To host it publicly without
exposing a writable, personal instance, set the `JOBDEDO_DEMO_MODE` environment
variable to `true`. In demo mode:

- Every mutating API route (`POST`/`PUT`/`PATCH`/`DELETE` under `/api/v1`) and
  the full-data export (`GET /api/v1/export`) return **HTTP 403** with the error
  code `DEMO_MODE`. The check is implemented once (in `withErrorHandling` via
  `demoGuard` in `src/lib/api/guards.ts`), so every route is covered.
- The app uses an **in-memory store seeded with clearly labelled sample data**
  (`src/lib/db/seed.ts`) and ignores any Supabase credentials. Nothing is
  written to disk, so it runs on read-only hosts.
- Every page shows a **"Read-only demo with sample data"** banner.

```bash
JOBDEDO_DEMO_MODE=true npm run dev
```

### Deploy the demo to Vercel

1. Push this repository to GitHub and import it into [Vercel](https://vercel.com/new).
2. In **Project → Settings → Environment Variables**, add:
   - `JOBDEDO_DEMO_MODE` = `true`
   - (optional) `NEXT_PUBLIC_APP_URL` = your Vercel URL
   Leave the Supabase variables unset — demo mode ignores them.
3. Deploy. Vercel builds with `next build` and serves the read-only demo.

Because demo mode keeps all data in memory and blocks writes, no database is
required and the read-only filesystem on Vercel is never a problem. The sample
dataset resets on each cold start.

---

## Project Vision

JobDedo aims to evolve beyond a conventional job portal.

The long-term vision is to build a personal job-search assistant that understands a candidate's profile, discovers relevant opportunities, verifies eligibility, helps improve application materials, assists with recruiter communication, and organizes the entire application journey.

Rather than simply showing users hundreds of job listings, JobDedo aims to help them focus on opportunities that genuinely make sense for them.

**One platform. One organized workflow. A smarter way to get hired.**

---

## Operational notes

- **Rate limiting is in-memory and single-instance.** The limiter in
  `src/lib/security/rate-limit.ts` keeps request counts in process memory. It is
  correct for a single instance (local `next start` or one warm serverless
  instance). Across multiple instances the limits become **per-instance** (each
  instance counts independently) rather than global — they degrade permissively,
  never incorrectly. A shared store (e.g. Upstash/Redis) would be needed to
  enforce a single global limit across instances.

---

## Roadmap

The following capabilities are **not finished** and are tracked in
[docs/milestones.md](docs/milestones.md):

- **Full verification engine** — company/careers-page corroboration, official-job
  confirmation with evidence URLs, and deterministic scam-risk rules. (Bounded HTTP
  link probing and confidence scoring are already wired.)
- **AI-assisted matching signals** — an optional provider abstraction that adds signals
  alongside the deterministic 7-factor score, which stays the source of truth. No AI
  provider is called today.
- **Resume tailoring** — `/api/v1/resumes/tailor` is a stub; job-specific tailoring
  grounded only in verified profile facts is planned.
- **Recruiter outreach** — draft generation and approval-gated Gmail sending are stubbed.
- **Semantic (embedding-based) matching** — an optional ML path and evaluation harness
  (see `discovery-py` and `eval/`).

---

## Contributing

Contributions, suggestions, and ideas are welcome.

If you are interested in improving job discovery, resume tooling, application workflows, or the overall candidate experience, feel free to explore the project and contribute.

---

## License

JobDedo is released under the [MIT License](LICENSE).

```
Copyright (c) 2026 JobDedo contributors
```

You are free to use, copy, modify, and distribute this software under the terms of
the MIT License. See the [LICENSE](LICENSE) file for the full text.
