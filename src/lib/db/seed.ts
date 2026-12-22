import type {
  AppNotification,
  Application,
  CandidateSkill,
  Company,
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
import { computeMatch } from "@/features/matching/score";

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
/* Public demo sample data                                            */
/*                                                                    */
/* Used ONLY when JOBDEDO_DEMO_MODE is on (see src/lib/config/demo.ts).*/
/* Every job carries `is_sample: true` so the rest of the app keeps    */
/* sample rows out of real discovery statistics and trend analytics.   */
/* Production (non-demo) datasets stay empty — see buildEmptyCollections.*/
/* ================================================================== */

const DAY_MS = 86_400_000;

/** ISO timestamp `days` in the past (sample `posted_at`, `created_at`, …). */
function daysAgo(days: number): IsoDateTime {
  return new Date(Date.now() - days * DAY_MS).toISOString();
}

/** YYYY-MM-DD `days` in the future (sample closing dates). */
function dateInDays(days: number): string {
  return new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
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

function sampleCompanies(): Company[] {
  const mk = (
    id: string,
    name: string,
    domain: string,
    industry: string,
    description: string,
  ): Company => ({
    id,
    name,
    domain,
    official_website_url: `https://${domain}`,
    website_status: "not_checked",
    careers_page_url: `https://${domain}/careers`,
    careers_discovery_method: "",
    careers_evidence_url: "",
    careers_status: "not_checked",
    description,
    logo_url: "",
    industry,
    size_bucket: "",
    last_checked_at: null,
    created_at: daysAgo(40),
  });
  return [
    mk(
      "00000000-0000-4000-8000-0000000c0001",
      "Northwind Analytics (sample)",
      "northwind.example",
      "Analytics",
      "Sample analytics company used for the public demo.",
    ),
    mk(
      "00000000-0000-4000-8000-0000000c0002",
      "Lumen AI Labs (sample)",
      "lumenai.example",
      "Artificial Intelligence",
      "Sample AI research company used for the public demo.",
    ),
    mk(
      "00000000-0000-4000-8000-0000000c0003",
      "Meridian Data (sample)",
      "meridiandata.example",
      "Data Engineering",
      "Sample data-engineering company used for the public demo.",
    ),
  ];
}

interface SampleJobSpec {
  id: string;
  company_id: string;
  title: string;
  role_tags: string[];
  description: string;
  city: string;
  country: string;
  work_model: Job["work_model"];
  skills: string[];
  required_skills: string[];
  preferred_skills: string[];
  stipend_amount: number | null;
  duration_days: number | null;
  postedDaysAgo: number;
  closingInDays: number | null;
}

function sampleJobFromSpec(spec: SampleJobSpec): Job {
  const posted = daysAgo(spec.postedDaysAgo);
  const url = `https://${spec.city.toLowerCase()}.jobs.example/${spec.id.slice(-4)}`;
  return {
    id: spec.id,
    company_id: spec.company_id,
    source_id: null,
    title: spec.title,
    role_tags: spec.role_tags,
    description: spec.description,
    city: spec.city,
    country: spec.country,
    location_text: `${spec.city}, ${spec.country}`,
    work_model: spec.work_model,
    employment_type: "internship",
    experience_level: "student",
    salary_min: null,
    salary_max: null,
    salary_currency: "INR",
    salary_period: "month",
    stipend_amount: spec.stipend_amount,
    duration_days: spec.duration_days,
    skills: spec.skills,
    requirements: {
      required_skills: spec.required_skills,
      preferred_skills: spec.preferred_skills,
      responsibilities: [],
      eligibility: "Open to current students and recent graduates in India",
      experience_text: "0 years — internship",
      benefits: [],
      about_company: "",
    },
    original_url: url,
    canonical_url: url,
    application_url: url,
    source_job_id: spec.id.slice(-8),
    dedupe_key: `sample|${spec.id}`,
    source_links: [],
    posted_at: posted,
    closing_date: spec.closingInDays === null ? null : dateInDays(spec.closingInDays),
    first_discovered_at: posted,
    last_discovered_at: posted,
    last_discovery_run_id: null,
    last_checked_at: null,
    last_verified_at: null,
    next_check_at: null,
    verification_status: "UNVERIFIED",
    verification_confidence: 0,
    job_status: "open",
    is_sample: true,
    created_at: posted,
    updated_at: posted,
    official_company_website_url: "",
    official_company_website_status: "not_checked",
    official_careers_url: "",
    official_careers_status: "not_checked",
    exact_official_job_url: "",
    exact_job_match_status: "not_checked",
    direct_application_url: "",
    application_url_status: "not_checked",
    deadline_status: spec.closingInDays === null ? "not_specified" : "valid",
    deadline_evidence_url: "",
  };
}

function sampleJobs(): Job[] {
  const specs: SampleJobSpec[] = [
    {
      id: "00000000-0000-4000-8000-00000000a001",
      company_id: "00000000-0000-4000-8000-0000000c0001",
      title: "Data Analyst Intern",
      role_tags: ["Data Analyst"],
      description:
        "Join the analytics team to build dashboards and weekly reports using Python " +
        "and SQL. You will work with large datasets and present findings to stakeholders.",
      city: "Bengaluru",
      country: "India",
      work_model: "hybrid",
      skills: ["Python", "SQL", "Pandas", "Excel"],
      required_skills: ["Python", "SQL"],
      preferred_skills: ["Pandas", "Tableau"],
      stipend_amount: 25_000,
      duration_days: 180,
      postedDaysAgo: 3,
      closingInDays: 21,
    },
    {
      id: "00000000-0000-4000-8000-00000000a002",
      company_id: "00000000-0000-4000-8000-0000000c0002",
      title: "Machine Learning Intern",
      role_tags: ["AI/ML Engineer", "Data Scientist"],
      description:
        "Work on training and evaluating ML models for recommendation. Strong Python and " +
        "familiarity with PyTorch or scikit-learn expected.",
      city: "Remote",
      country: "India",
      work_model: "remote",
      skills: ["Python", "PyTorch", "scikit-learn", "Pandas"],
      required_skills: ["Python", "Machine Learning"],
      preferred_skills: ["scikit-learn", "Pandas"],
      stipend_amount: 40_000,
      duration_days: 180,
      postedDaysAgo: 9,
      closingInDays: 14,
    },
    {
      id: "00000000-0000-4000-8000-00000000a003",
      company_id: "00000000-0000-4000-8000-0000000c0003",
      title: "Data Science Intern",
      role_tags: ["Data Scientist"],
      description:
        "Support the data science team with exploratory analysis, feature engineering and " +
        "model evaluation using Python, Pandas and statistics.",
      city: "Bengaluru",
      country: "India",
      work_model: "hybrid",
      skills: ["Python", "SQL", "Pandas", "Statistics"],
      required_skills: ["Python", "SQL", "Statistics"],
      preferred_skills: ["Pandas", "scikit-learn"],
      stipend_amount: 30_000,
      duration_days: 120,
      postedDaysAgo: 16,
      closingInDays: 30,
    },
    {
      id: "00000000-0000-4000-8000-00000000a004",
      company_id: "00000000-0000-4000-8000-0000000c0003",
      title: "Data Engineering Intern",
      role_tags: ["Data Engineer"],
      description:
        "Help build and maintain data pipelines. Experience with Python and SQL required; " +
        "exposure to Spark or Airflow is a plus.",
      city: "Remote",
      country: "India",
      work_model: "remote",
      skills: ["Python", "SQL", "Spark", "Airflow"],
      required_skills: ["Python", "SQL"],
      preferred_skills: ["Spark", "Airflow"],
      stipend_amount: 35_000,
      duration_days: 180,
      postedDaysAgo: 24,
      closingInDays: null,
    },
    {
      id: "00000000-0000-4000-8000-00000000a005",
      company_id: "00000000-0000-4000-8000-0000000c0001",
      title: "Business Analyst Intern",
      role_tags: ["Business Analyst"],
      description:
        "Analyse business metrics and build reports with SQL, Excel and Power BI. Great for " +
        "students who enjoy turning data into decisions.",
      city: "Bengaluru",
      country: "India",
      work_model: "hybrid",
      skills: ["SQL", "Excel", "Power BI"],
      required_skills: ["SQL", "Excel"],
      preferred_skills: ["Power BI"],
      stipend_amount: 20_000,
      duration_days: 90,
      postedDaysAgo: 31,
      closingInDays: 10,
    },
    {
      id: "00000000-0000-4000-8000-00000000a006",
      company_id: "00000000-0000-4000-8000-0000000c0002",
      title: "Backend Engineering Intern",
      role_tags: ["Software Developer"],
      description:
        "Build backend services in Python. You will write APIs, work with PostgreSQL and " +
        "collaborate with the platform team.",
      city: "Hyderabad",
      country: "India",
      work_model: "onsite",
      skills: ["Python", "Java", "Django", "PostgreSQL"],
      required_skills: ["Python", "Java"],
      preferred_skills: ["Django", "PostgreSQL"],
      stipend_amount: 30_000,
      duration_days: 180,
      postedDaysAgo: 38,
      closingInDays: 18,
    },
  ];
  return specs.map(sampleJobFromSpec);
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

// Illustrative "Semantic fit" values for the demo ONLY. These are hand-picked
// DEMO values so the read-only demo shows the Semantic fit panel working — they
// are NOT real embedding output. In production the Python ML pipeline computes
// real semantic_score values (see discovery-py/jobdedo_discovery/ml/embed.py).
const DEMO_SEMANTIC_SCORES = [71.4, 64.8, 58.2, 61.9, 55.3, 48.7];

function sampleMatches(
  jobs: Job[],
  companies: Company[],
  profile: ProfileData,
  preferences: JobPreferences,
  roles: RolePreference[],
): JobMatch[] {
  const companyById = new Map(companies.map((c) => [c.id, c]));
  return jobs.map((job, i) => {
    const withRel: JobWithRelations = {
      ...job,
      company: companyById.get(job.company_id) ?? null,
      source: null,
      saved: false,
      match_score: null,
      semantic_score: null,
    };
    // Demo sample rows are scored uncapped (capSamples: false) so the read-only
    // demo shows a realistic spread instead of every job pinned at the 60 cap.
    const result = computeMatch(withRel, profile, preferences, roles, {
      capSamples: false,
    });
    return {
      id: `00000000-0000-4000-8000-0000000m000${i + 1}`,
      job_id: job.id,
      profile_id: profile.id,
      score: result.score,
      // DEMO-only illustrative semantic fit (not real embedding output); the
      // Python ML pipeline computes this in production.
      semantic_score: DEMO_SEMANTIC_SCORES[i % DEMO_SEMANTIC_SCORES.length],
      breakdown: result.breakdown,
      matched_skills: result.matched_skills,
      missing_skills: result.missing_skills,
      relevant_projects: result.relevant_projects,
      eligibility_warnings: result.eligibility_warnings,
      recommendations: result.recommendations,
      created_at: job.posted_at ?? daysAgo(1),
    };
  });
}

/**
 * Build the full set of labelled sample collections for the public demo.
 * Mirrors `buildEmptyCollections` but with a filled profile, sample companies
 * and `is_sample: true` jobs, deterministic match rows, a couple of saved jobs,
 * applications and notifications so every page has something to show.
 */
export function buildSampleCollections(
  profileId: ID,
): Omit<Collections, "profile"> {
  const profile = sampleProfileData(profileId);
  const roles = sampleRoles(profileId);
  const preferences = sampleDemoPreferences(profileId);
  const companies = sampleCompanies();
  const jobs = sampleJobs();
  const matches = sampleMatches(jobs, companies, profile, preferences, roles);

  const savedJobs = [
    { profile_id: profileId, job_id: jobs[0].id, saved_at: daysAgo(2) },
    { profile_id: profileId, job_id: jobs[1].id, saved_at: daysAgo(1) },
  ];

  const applications: Application[] = [
    {
      id: "00000000-0000-4000-8000-00000000ap01",
      profile_id: profileId,
      job_id: jobs[0].id,
      company_name: "Northwind Analytics (sample)",
      job_title: "Data Analyst Intern",
      original_url: jobs[0].original_url,
      application_url: jobs[0].application_url,
      match_score: matches[0]?.score ?? null,
      verification_status_at_apply: "UNVERIFIED",
      resume_version_id: null,
      email_draft_id: null,
      applied_at: daysAgo(1),
      stage: "applied",
      notes: "Sample application for the demo.",
      follow_up_at: null,
      interview_at: null,
      interview_details: "",
      events: [],
      created_at: daysAgo(2),
      updated_at: daysAgo(1),
    },
    {
      id: "00000000-0000-4000-8000-00000000ap02",
      profile_id: profileId,
      job_id: jobs[2].id,
      company_name: "Meridian Data (sample)",
      job_title: "Data Science Intern",
      original_url: jobs[2].original_url,
      application_url: jobs[2].application_url,
      match_score: matches[2]?.score ?? null,
      verification_status_at_apply: "UNVERIFIED",
      resume_version_id: null,
      email_draft_id: null,
      applied_at: null,
      stage: "shortlisted",
      notes: "Sample application for the demo.",
      follow_up_at: null,
      interview_at: null,
      interview_details: "",
      events: [],
      created_at: daysAgo(3),
      updated_at: daysAgo(3),
    },
  ];

  const notifications: AppNotification[] = [
    {
      id: "00000000-0000-4000-8000-00000000no01",
      type: "strong_match",
      title: "Strong match found",
      body: "Machine Learning Intern at Lumen AI Labs (sample) scored well against your profile.",
      link: "/discover",
      read_at: null,
      created_at: daysAgo(1),
    },
    {
      id: "00000000-0000-4000-8000-00000000no02",
      type: "deadline",
      title: "Application deadline approaching",
      body: "Business Analyst Intern at Northwind Analytics (sample) closes soon.",
      link: "/discover",
      read_at: null,
      created_at: daysAgo(1),
    },
  ];

  return {
    education: profile.education,
    skills: profile.skills,
    projects: profile.projects,
    experiences: profile.experiences,
    leadership: profile.leadership,
    certifications: profile.certifications,
    roles,
    preferences,
    companies,
    sources: buildEmptySources(),
    jobs,
    verifications: [],
    verificationHistory: [],
    matches,
    savedJobs,
    discoveryRuns: [],
    applications,
    resumes: [],
    resumeVersions: [],
    resumeProjects: [],
    resumeSourceVersions: [],
    resumeCompilations: [],
    resumeArtifacts: [],
    atsReports: [],
    recruiters: [],
    emailDrafts: [],
    notifications,
    integrations: [],
  };
}
