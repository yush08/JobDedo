import type {
  AppNotification,
  Application,
  CandidateSkill,
  Company,
  DiscoveryRun,
  Education,
  Experience,
  Job,
  JobMatch,
  JobPreferences,
  JobSource,
  JobWithRelations,
  ID,
  IsoDateTime,
  PersonalInfo,
  Project,
  ProfileData,
  SkillCategory,
  RolePreference,
} from "@/types";
import type { Collections } from "@/lib/db/types";
import { createJobFromDraft } from "@/features/discovery/ingest";
import { computeMatch } from "@/features/matching/score";
import { demoSnapshot } from "./demo-snapshot";

/**
 * No fictional seeded jobs are included in the production dataset.
 * 
 * Previously, `buildSeedCollections` created 12 fictional companies
 * (`*.example` domains) and 12 sample jobs (`is_sample: true`) that appeared
 * in the UI even when no real discovery run had occurred. That automatic
 * seeding behavior has been removed. A fresh local-store instance will now
 * show an honest empty state until a real discovery run produces listings.
 * 
 * Test fixtures remain inside automated tests only.
 */

/* ------------------------------------------------------------------ */
/* Company seed — intentionally left empty so the local store starts */
/* without fictional companies.  Real companies come from discovery.   */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Job seed — intentionally left empty so the local store starts      */
/* without fictional jobs.  Real jobs come from discovery runs.       */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Sources — unsupported sources are registered with a clear reason.  */
/* ------------------------------------------------------------------ */

export const SAMPLE_SOURCE_KEYS = [
  { key: "internshala", name: "Internshala", base_url: "https://internshala.com", id: "00000000-0000-4000-8000-0000000000a1", kind: "job_board" as const, enabled: false, last_run_at: null },
  { key: "linkedin", name: "LinkedIn Jobs", base_url: "https://linkedin.com/jobs", id: "00000000-0000-4000-8000-0000000000a2", kind: "job_board" as const, enabled: false, last_run_at: null },
  { key: "naukri", name: "Naukri", base_url: "https://naukri.com", id: "00000000-0000-4000-8000-0000000000a3", kind: "job_board" as const, enabled: false, last_run_at: null },
  { key: "indeed", name: "Indeed", base_url: "https://indeed.com", id: "00000000-0000-4000-8000-0000000000a4", kind: "job_board" as const, enabled: false, last_run_at: null },
  { key: "unstop", name: "Unstop", base_url: "https://unstop.com", id: "00000000-0000-4000-8000-0000000000a5", kind: "job_board" as const, enabled: false, last_run_at: null },
] as const;

/** Source keys that have no permitted public feed. */
export const UNSUPPORTED_SOURCE_KEYS = new Set([
  "internshala",
  "linkedin",
  "naukri",
  "indeed",
  "unstop",
]);

/** Source keys that have a permitted public feed (Milestone 2). */
export const SUPPORTED_SOURCE_KEYS = [
  "greenhouse",
  "lever",
  "ashby",
] as const;

/** Build a completely empty local dataset (no sample jobs, no fictional companies). */
export function buildEmptyCollections(profileId: ID): Omit<Collections, "profile"> {
  return {
    education: [],
    skills: [],
    projects: [],
    experiences: [],
    leadership: [],
    certifications: [],
    roles: [
      { id: "00000000-0000-4000-8000-0000000000b1", profile_id: profileId, role: "Data Analyst", is_custom: false, priority: 0 },
      { id: "00000000-0000-4000-8000-0000000000b2", profile_id: profileId, role: "Data Scientist", is_custom: false, priority: 1 },
      { id: "00000000-0000-4000-8000-0000000000b3", profile_id: profileId, role: "Software Developer", is_custom: false, priority: 2 },
    ],
    preferences: defaultPreferences(profileId),
    companies: [],
    sources: buildEmptySources(),
    jobs: [],
    verifications: [],
    verificationHistory: [],
    matches: [],
    savedJobs: [],
    discoveryRuns: [],
    applications: [],
    resumes: [],
    resumeVersions: [],
    resumeProjects: [],
    resumeSourceVersions: [],
    resumeCompilations: [],
    resumeArtifacts: [],
    atsReports: [],
    recruiters: [],
    emailDrafts: [],
    notifications: [],
    integrations: [],
  };
}

export function buildEmptySources(): JobSource[] {
  return SAMPLE_SOURCE_KEYS.map((s) => ({
    id: `00000000-0000-4000-8000-0000000000a${SAMPLE_SOURCE_KEYS.indexOf(s) + 1}`,
    key: s.key,
    name: s.name,
    base_url: s.base_url,
    kind: "job_board" as const,
    enabled: false,
    last_run_at: null,
    last_status: "not_run" as const,
    last_message: "Not integrated — no permitted public feed (see docs/discovery-sources.md).",
  }));
}

export function defaultPreferences(profileId: ID): JobPreferences {
  const now: IsoDateTime = new Date().toISOString();
  return {
    id: "00000000-0000-4000-8000-0000000000c1",
    profile_id: profileId,
    employment_types: ["internship", "full_time"],
    experience_levels: ["student", "fresher", "entry_level", "0_1_years"],
    custom_experience_range: "",
    locations: ["India", "Worldwide remote"],
    work_models: ["remote", "hybrid"],
    prefer_internship_duration_days: 60,
    paid_internship_only: false,
    min_stipend: null,
    min_salary: null,
    compensation_flexible: true,
    required_skills: [],
    preferred_technologies: [],
    industries: [],
    company_size: "any",
    company_stage: "any",
    application_deadline_within_days: null,
    excluded_companies: [],
    excluded_roles: [],
    search_frequency_hours: 24,
    updated_at: now,
  };
}

export const DEFAULT_PROFILE_ID =
  "00000000-0000-4000-8000-000000000001" as const;

/* ================================================================== */
/* Public demo data                                                   */
/*                                                                    */
/* Used ONLY when JOBDEDO_DEMO_MODE is on (see src/lib/config/demo.ts).*/
/* Listings are real, from the committed snapshot in demo-snapshot.json. */
/* The candidate and their activity are fictional.                     */
/* Production (non-demo) datasets stay empty — see buildEmptyCollections.*/
/* ================================================================== */

const DAY_MS = 86_400_000;

/** ISO timestamp `days` in the past (negative = future). */
function daysAgo(days: number): IsoDateTime {
  return new Date(Date.now() - days * DAY_MS).toISOString();
}

function samplePersonal(): PersonalInfo {
  return {
    full_name: "Asha Verma",
    email: "asha.verma@example.com",
    phone: "+91 90000 00000",
    city: "Bengaluru",
    country: "India",
    headline: "Final-year CS student · aspiring data/ML engineer",
    summary:
      "Final-year Computer Science student focused on data analysis and machine " +
      "learning, with hands-on project experience in Python, SQL and scikit-learn.",
    linkedin_url: "https://www.linkedin.com/in/example-asha",
    github_url: "https://github.com/example-asha",
    portfolio_url: "",
    other_links: [],
  };
}

function sampleEducation(profileId: ID): Education[] {
  return [
    {
      id: "00000000-0000-4000-8000-0000000000e1",
      profile_id: profileId,
      institution: "Sample Institute of Technology",
      degree: "B.Tech",
      branch: "Computer Science",
      start_date: "2022-08-01",
      graduation_date: "2026-06-01",
      cgpa: "8.6",
      coursework: ["Data Structures", "Statistics", "Machine Learning", "Databases"],
      sort_order: 0,
    },
  ];
}

function sampleSkills(profileId: ID): CandidateSkill[] {
  const mk = (
    n: number,
    category: SkillCategory,
    name: string,
    level: CandidateSkill["level"],
    years: number | null,
  ): CandidateSkill => ({
    id: `00000000-0000-4000-8000-0000000000f${n}`,
    profile_id: profileId,
    category,
    name,
    level,
    years,
  });
  return [
    mk(1, "programming_languages", "Python", "advanced", 3),
    mk(2, "databases", "SQL", "intermediate", 2),
    mk(3, "tools", "Pandas", "intermediate", 2),
    mk(4, "frameworks", "scikit-learn", "intermediate", 1),
    mk(5, "tools", "Statistics", "intermediate", 2),
    mk(6, "frameworks", "Machine Learning", "intermediate", 1),
    mk(7, "tools", "Excel", "intermediate", 3),
  ];
}

function sampleProjects(profileId: ID): Project[] {
  return [
    {
      id: "00000000-0000-4000-8000-00000000d001",
      profile_id: profileId,
      title: "Retail Sales Dashboard",
      description:
        "Interactive dashboard analysing two years of retail sales data to surface " +
        "seasonal trends and top products.",
      technologies: ["Python", "Pandas", "SQL", "Statistics"],
      responsibilities: [
        "Built ETL scripts to clean and aggregate raw sales exports",
        "Designed dashboard views for regional sales leads",
      ],
      achievements: ["Reduced weekly reporting effort from hours to minutes"],
      metrics: "",
      github_url: "https://github.com/example-asha/sales-dashboard",
      live_demo_url: "",
      sort_order: 0,
    },
    {
      id: "00000000-0000-4000-8000-00000000d002",
      profile_id: profileId,
      title: "Customer Churn Predictor",
      description:
        "Classification model predicting telecom customer churn from usage and billing " +
        "features.",
      technologies: ["Python", "scikit-learn", "Pandas", "Machine Learning"],
      responsibilities: [
        "Engineered features and trained a logistic-regression baseline",
        "Evaluated models with cross-validation and ROC-AUC",
      ],
      achievements: ["Reached 0.84 ROC-AUC on a held-out test set"],
      metrics: "",
      github_url: "https://github.com/example-asha/churn-predictor",
      live_demo_url: "",
      sort_order: 1,
    },
  ];
}

function sampleExperiences(profileId: ID): Experience[] {
  return [
    {
      id: "00000000-0000-4000-8000-00000000c101",
      profile_id: profileId,
      organization: "Example Analytics (sample)",
      role: "Data Analyst Intern",
      start_date: "2025-06-01",
      end_date: "2025-08-15",
      responsibilities: [
        "Wrote SQL queries to support weekly reporting",
        "Automated a recurring report with a Python script",
      ],
      achievements: [],
      sort_order: 0,
    },
  ];
}

/** The filled sample profile used in the public demo. */
export function sampleProfileData(profileId: ID = DEFAULT_PROFILE_ID): ProfileData {
  return {
    id: profileId,
    personal: samplePersonal(),
    education: sampleEducation(profileId),
    skills: sampleSkills(profileId),
    projects: sampleProjects(profileId),
    experiences: sampleExperiences(profileId),
    leadership: [],
    certifications: [],
    created_at: daysAgo(40),
    updated_at: daysAgo(3),
  };
}

/** Companies behind the snapshot listings; only what the job board published. */
function demoCompanies(): Company[] {
  const byId = new Map<ID, Company>();
  for (const { company_id, draft } of demoSnapshot.jobs) {
    if (byId.has(company_id)) continue;
    byId.set(company_id, {
      id: company_id,
      name: draft.company.name,
      domain: draft.company.domain,
      official_website_url: draft.company.official_website_url,
      website_status: "not_checked",
      careers_page_url: draft.company.careers_page_url,
      careers_discovery_method: "",
      careers_evidence_url: "",
      careers_status: "not_checked",
      description: "",
      logo_url: "",
      industry: draft.company.industry,
      size_bucket: "",
      last_checked_at: null,
      created_at: demoSnapshot.captured_at,
    });
  }
  return [...byId.values()];
}

const DEMO_RUN_ID = "00000000-0000-4000-8000-0000000d0001";

/** Same mapping a real discovery run uses, with the snapshot's stable ids. */
function demoJobs(sources: JobSource[]): Job[] {
  const sourceIds = new Map(sources.map((s) => [s.key, s.id]));
  return demoSnapshot.jobs.map(({ id, company_id, draft }) => ({
    ...createJobFromDraft(draft, {
      company_id,
      source_id: sourceIds.get(draft.source_key) ?? null,
      run_id: DEMO_RUN_ID,
      seen_at: demoSnapshot.captured_at,
      now: demoSnapshot.captured_at,
    }),
    id,
  }));
}

function demoSources(): JobSource[] {
  const base = buildEmptySources();
  return [
    ...base,
    ...demoSnapshot.sources.map((s, i) => ({
      id: `00000000-0000-4000-8000-0000000000a${base.length + i + 1}`,
      key: s.key,
      name: s.name,
      base_url: "",
      kind: "ats_api" as const,
      enabled: true,
      last_run_at: demoSnapshot.captured_at,
      last_status: s.failed_targets > 0 ? ("partial" as const) : ("success" as const),
      last_message: `${s.fetched} listings read for the demo snapshot.`,
    })),
  ];
}

/** The capture that produced the snapshot, shown as the demo's one run. */
function demoRun(profileId: ID): DiscoveryRun {
  return {
    id: DEMO_RUN_ID,
    profile_id: profileId,
    status: "completed",
    trigger: "manual",
    queries: [],
    checkpoint: {},
    pages_fetched: demoSnapshot.requests,
    found_count: demoSnapshot.found,
    new_count: demoSnapshot.jobs.length,
    duplicate_count: 0,
    error: "",
    started_at: demoSnapshot.captured_at,
    finished_at: demoSnapshot.finished_at,
  };
}

function sampleRoles(profileId: ID): RolePreference[] {
  return [
    { id: "00000000-0000-4000-8000-0000000000b1", profile_id: profileId, role: "Data Scientist", is_custom: false, priority: 0 },
    { id: "00000000-0000-4000-8000-0000000000b2", profile_id: profileId, role: "Data Analyst", is_custom: false, priority: 1 },
    { id: "00000000-0000-4000-8000-0000000000b3", profile_id: profileId, role: "AI/ML Engineer", is_custom: false, priority: 2 },
  ];
}

/**
 * Demo job preferences: a plausible data-science student (Bengaluru + remote,
 * remote/hybrid work). Built from the shared defaults so only the demo-specific
 * location/work-model intent differs; non-demo defaults are untouched.
 */
export function sampleDemoPreferences(profileId: ID): JobPreferences {
  return {
    ...defaultPreferences(profileId),
    locations: ["Bengaluru", "Remote"],
    work_models: ["remote", "hybrid"],
  };
}

function demoMatches(
  jobs: Job[],
  companies: Company[],
  profile: ProfileData,
  preferences: JobPreferences,
  roles: RolePreference[],
): JobMatch[] {
  const companyById = new Map(companies.map((c) => [c.id, c]));
  return jobs.map((job) => {
    const withRel: JobWithRelations = {
      ...job,
      company: companyById.get(job.company_id) ?? null,
      source: null,
      saved: false,
      match_score: null,
      semantic_score: null,
    };
    const result = computeMatch(withRel, profile, preferences, roles);
    return {
      id: `match-${job.id}`,
      job_id: job.id,
      profile_id: profile.id,
      score: result.score,
      // Only the Python ML pipeline produces this; the demo never fakes it.
      semantic_score: null,
      breakdown: result.breakdown,
      matched_skills: result.matched_skills,
      missing_skills: result.missing_skills,
      relevant_projects: result.relevant_projects,
      eligibility_warnings: result.eligibility_warnings,
      recommendations: result.recommendations,
      created_at: demoSnapshot.captured_at,
    };
  });
}

/**
 * Collections for the public demo: real listings from the committed snapshot,
 * scored against a fictional candidate. Saved jobs, applications and
 * notifications are that candidate's example activity on the best matches.
 */
export function buildDemoCollections(
  profileId: ID,
): Omit<Collections, "profile"> {
  const profile = sampleProfileData(profileId);
  const roles = sampleRoles(profileId);
  const preferences = sampleDemoPreferences(profileId);
  const companies = demoCompanies();
  const sources = demoSources();
  const jobs = demoJobs(sources);
  const matches = demoMatches(jobs, companies, profile, preferences, roles);

  const jobById = new Map(jobs.map((j) => [j.id, j]));
  const companyById = new Map(companies.map((c) => [c.id, c]));
  const best = [...matches]
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((match) => {
      const job = jobById.get(match.job_id)!;
      return { job, match, company: companyById.get(job.company_id)!.name };
    });

  const savedJobs = best.slice(0, 3).map(({ job }, i) => ({
    profile_id: profileId,
    job_id: job.id,
    saved_at: daysAgo(i + 1),
  }));

  const application = (
    n: number,
    { job, match, company }: (typeof best)[number],
    patch: Pick<Application, "stage" | "applied_at" | "follow_up_at">,
  ): Application => ({
    id: `00000000-0000-4000-8000-0000000e000${n}`,
    profile_id: profileId,
    job_id: job.id,
    company_name: company,
    job_title: job.title,
    original_url: job.original_url,
    application_url: job.application_url,
    match_score: match.score,
    verification_status_at_apply: "UNVERIFIED",
    resume_version_id: null,
    email_draft_id: null,
    notes: "Example entry for the demo; no real application was sent.",
    interview_at: null,
    interview_details: "",
    events: [],
    created_at: daysAgo(n + 1),
    updated_at: daysAgo(n),
    ...patch,
  });
  const applications: Application[] = best.slice(0, 2).map((row, i) =>
    application(
      i + 1,
      row,
      i === 0
        ? { stage: "applied", applied_at: daysAgo(1), follow_up_at: daysAgo(-4) }
        : { stage: "shortlisted", applied_at: null, follow_up_at: null },
    ),
  );

  const notifications: AppNotification[] = best.slice(0, 1).map(({ job, match, company }) => ({
    id: "00000000-0000-4000-8000-0000000f0001",
    type: "strong_match",
    title: "Best match in this snapshot",
    body: `${job.title} at ${company} scored ${match.score} against the demo profile.`,
    link: `/discover/${job.id}`,
    read_at: null,
    created_at: daysAgo(1),
  }));

  return {
    ...buildEmptyCollections(profileId),
    education: profile.education,
    skills: profile.skills,
    projects: profile.projects,
    experiences: profile.experiences,
    leadership: profile.leadership,
    certifications: profile.certifications,
    roles,
    preferences,
    companies,
    sources,
    jobs,
    matches,
    savedJobs,
    discoveryRuns: [demoRun(profileId)],
    applications,
    notifications,
  };
}
