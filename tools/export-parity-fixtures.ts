/**
 * Golden-fixture exporter for the Python parity suite (Milestone 2).
 *
 * Run from the repository root:
 *
 *   npx tsx tools/export-parity-fixtures.ts
 *
 * It EXECUTES the real TypeScript modules (src/lib/locations.ts,
 * src/features/discovery/normalize.ts, src/features/discovery/dedupe.ts)
 * over fixed inputs and records the observed outputs to
 * discovery-py/tests/fixtures/{locations,normalize,dedupe}_fixtures.json.
 *
 * Rules:
 *  - Never hand-edit the generated JSON: it is the recorded behaviour of the
 *    TypeScript engine; the Python suite must reproduce it exactly.
 *  - The private tables of the TS modules (country lists, skill lexicon,
 *    role/section patterns, ...) are not exported, so their literal source
 *    text is sliced out of the real files and evaluated with `new Function`
 *    — a transcription or structure change fails loudly instead of drifting.
 *  - Output is deterministic: no timestamps and no randomness (makeJob's
 *    random fields are neutralised by fixedJob), so re-running produces
 *    byte-identical files.
 */

import fs from "node:fs";
import path from "node:path";

import {
  countryForRegion,
  countryFromText,
  isIndiaPlace,
  isKnownCountryToken,
} from "@/lib/locations";
import {
  canonicalizeUrl,
  decodeEntities,
  domainFromUrl,
  employmentTypeFromText,
  experienceLevelFromText,
  extractRoleTags,
  extractSkills,
  parseCompensation,
  parseDescriptionSections,
  parseDurationDays,
  slug,
  splitLocation,
  squash,
  stripHtml,
  toIsoDate,
  toIsoInstant,
  workModelFromText,
} from "@/features/discovery/normalize";
import {
  candidateDedupeKeys,
  compositeDedupeKey,
  descriptionSimilarity,
  findExistingJob,
  isSameVacancy,
  primaryDedupeKey,
  titleSimilarity,
} from "@/features/discovery/dedupe";
import {
  computeConfidence,
  deriveVerificationStatus,
  interpretConfidence,
} from "@/features/verification/confidence";
import {
  deadlineStatusFor,
  deriveJobStatusAfterCheck,
  isClosingDatePassed,
} from "@/features/verification/deadline";
import type { Job, WorkModel } from "@/types";
import type { JobDraft } from "@/features/discovery/types";
import { makeDraft, makeJob } from "../tests/helpers";

/* ------------------------------------------------------------------ */
/* Failure helper                                                      */
/* ------------------------------------------------------------------ */

function fail(message: string): never {
  throw new Error(`export-parity-fixtures: ${message}`);
}

/* ------------------------------------------------------------------ */
/* Source slicing: extract private table declarations from real TS      */
/* ------------------------------------------------------------------ */

const ROOT = path.join(__dirname, "..");

function readSource(relative: string): string {
  const file = path.join(ROOT, relative);
  if (!fs.existsSync(file)) fail(`source file not found: ${relative}`);
  return fs.readFileSync(file, "utf8");
}

/**
 * Slice `const NAME: Type = <value>;` out of a source file, returning the
 * value expression text. Scans with awareness of strings, comments and
 * regex literals so bracket/semicolon characters inside them are skipped.
 */
function sliceConst(source: string, name: string): string {
  const declStart = source.indexOf(`const ${name}`);
  if (declStart === -1) fail(`declaration not found: ${name}`);
  const afterName = declStart + `const ${name}`.length;
  const next = source[afterName];
  if (next !== " " && next !== ":") fail(`declaration name mismatch: ${name}`);
  const eq = source.indexOf("=", afterName);
  if (eq === -1 || source[eq - 1] !== " ") fail(`assignment not found: ${name}`);
  if (source.slice(afterName, eq).includes(";")) fail(`malformed declaration: ${name}`);
  const from = eq + 1;
  let i = from;
  let depth = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(source, i);
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      const nl = source.indexOf("\n", i);
      i = nl === -1 ? source.length : nl;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end === -1) fail(`unterminated comment in: ${name}`);
      i = end + 2;
      continue;
    }
    if (ch === "/" && startsRegex(source, i)) {
      i = skipRegex(source, i);
      continue;
    }
    if (ch === "[" || ch === "(" || ch === "{") depth += 1;
    else if (ch === "]" || ch === ")" || ch === "}") depth -= 1;
    else if (ch === ";" && depth === 0) return source.slice(from, i);
    i += 1;
  }
  return fail(`unterminated declaration: ${name}`);
}

function skipString(source: string, at: number): number {
  const quote = source[at];
  let i = at + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    i += 1;
  }
  return fail(`unterminated string literal near offset ${at}`);
}

/** Heuristic: is the `/` at `at` the start of a regex literal? */
function startsRegex(source: string, at: number): boolean {
  let i = at - 1;
  while (i >= 0 && " \t\n".includes(source[i])) i -= 1;
  if (i < 0) return true;
  const prev = source[i];
  return "(,=:[!&|?{};+-*%~^<>".includes(prev);
}

function skipRegex(source: string, at: number): number {
  let i = at + 1;
  let inClass = false;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "[") inClass = true;
    else if (ch === "]") inClass = false;
    else if (ch === "/" && !inClass) {
      i += 1;
      while (i < source.length && /[a-z]/.test(source[i])) i += 1;
      return i;
    } else if (ch === "\n") {
      return fail(`unterminated regex literal near offset ${at}`);
    }
    i += 1;
  }
  return fail(`unterminated regex literal near offset ${at}`);
}

/**
 * Evaluate extracted declaration texts in one shared scope and return the
 * named bindings. Each part is a `[name, value]` pair so declarations never
 * collide via ASI. Strips the TypeScript-only syntax the declarations use
 * (`new Set<string>(`, `as const`, `as [T, U][]`) before evaluating.
 */
function evaluate<T extends Record<string, unknown>>(
  decls: readonly (readonly [string, string])[],
  names: readonly string[],
): T {
  const cleaned = decls
    .map(([declName, value]) => `const ${declName} = ${value};`)
    .join("\n")
    .replace(/\bnew (Set|Map)<[^<>]*>\(/g, "new $1(")
    .replace(/\s+as const\b/g, "")
    .replace(/\s+as \[[^\]]*\]\[\]/g, "");
  let out: unknown;
  try {
    out = new Function(`${cleaned}\nreturn { ${names.join(", ")} };`)();
  } catch (err) {
    const debugFile = path.join(
      process.env.TEMP ?? ".",
      "m2-extracted-decls.js",
    );
    fs.writeFileSync(debugFile, cleaned, "utf8");
    return fail(
      `extracted declarations failed to evaluate: ${String(err)} ` +
        `(stack: ${(err as Error).stack ?? ""}) — cleaned source written to ${debugFile}`,
    );
  }
  return out as T;
}

/* ------------------------------------------------------------------ */
/* Case builders                                                       */
/* ------------------------------------------------------------------ */

type FixtureCase = { input: unknown; expected: unknown };

function unaryCases<A, R>(fn: (a: A) => R, inputs: readonly A[]): FixtureCase[] {
  return inputs.map((input) => ({ input, expected: fn(input) }));
}

function binaryCases<A, B, R>(
  fn: (a: A, b: B) => R,
  inputs: readonly (readonly [A, B])[],
): FixtureCase[] {
  return inputs.map(([a, b]) => ({ input: [a, b], expected: fn(a, b) }));
}

type TaggedInput =
  | string
  | number
  | null
  | { $js: "undefined" | "NaN" | "Infinity" | "-Infinity" };

function revive(value: TaggedInput): unknown {
  if (typeof value === "object" && value !== null && "$js" in value) {
    switch (value.$js) {
      case "undefined":
        return undefined;
      case "NaN":
        return Number.NaN;
      case "Infinity":
        return Number.POSITIVE_INFINITY;
      case "-Infinity":
        return Number.NEGATIVE_INFINITY;
    }
  }
  return value;
}

function instantCases(
  fn: (value: unknown) => string | null,
  inputs: readonly TaggedInput[],
): FixtureCase[] {
  return inputs.map((input) => {
    let expected: unknown;
    try {
      expected = fn(revive(input));
    } catch (err) {
      expected = { $throws: err instanceof Error ? err.constructor.name : String(err) };
    }
    return { input, expected };
  });
}

/* ------------------------------------------------------------------ */
/* locations.ts: private tables + public-function cases                */
/* ------------------------------------------------------------------ */

const LOCATIONS_FILE = "src/lib/locations.ts";
const NORMALIZE_FILE = "src/features/discovery/normalize.ts";
const DEDUPE_FILE = "src/features/discovery/dedupe.ts";

function buildLocationsFixture(): unknown {
  const src = readSource(LOCATIONS_FILE);
  const TABLES = [
    "AMBIGUOUS_COUNTRY_NAMES",
    "COUNTRY_NAME_LIST",
    "COUNTRY_CODES",
    "REGION_COUNTRY",
    "INDIAN_CITIES",
    "INDIA_TERMS",
    "SMALL_COUNTRY_WORDS",
  ] as const;
  const tables = evaluate<{
    AMBIGUOUS_COUNTRY_NAMES: Set<string>;
    COUNTRY_NAME_LIST: readonly string[];
    COUNTRY_CODES: Set<string>;
    REGION_COUNTRY: Map<string, string>;
    INDIAN_CITIES: Set<string>;
    INDIA_TERMS: string[];
    SMALL_COUNTRY_WORDS: Set<string>;
  }>(
    TABLES.map((name): [string, string] => [name, sliceConst(src, name)]),
    TABLES,
  );

  return {
    meta: {
      generator: "npx tsx tools/export-parity-fixtures.ts",
      source: LOCATIONS_FILE,
      note: "Generated by executing the real TypeScript module. Do not hand-edit.",
    },
    tables: {
      ambiguous_country_names: [...tables.AMBIGUOUS_COUNTRY_NAMES],
      country_name_list: [...tables.COUNTRY_NAME_LIST],
      country_codes: [...tables.COUNTRY_CODES],
      region_country: [...tables.REGION_COUNTRY],
      indian_cities: [...tables.INDIAN_CITIES],
      india_terms: tables.INDIA_TERMS,
      small_country_words: [...tables.SMALL_COUNTRY_WORDS],
    },
    cases: {
      isKnownCountryToken: unaryCases(isKnownCountryToken, [
        // India / USA / UK / Germany and their aliases
        "India",
        "india",
        "United States",
        "United States of America",
        "United Kingdom",
        "UK",
        "usa",
        "USA",
        "UAE",
        "Germany",
        "germany",
        "holland",
        "britain",
        "england",
        "  India  ",
        "IND",
        // cities and subdivisions are NEVER countries
        "Berlin",
        "Austin",
        "New York",
        "NY",
        "KA",
        "CA",
        "IN",
        "Ontario",
        // ambiguous + digits + empties
        "Georgia",
        "georgia",
        "12345",
        "",
        "ka 2",
        // codes that must stay unpromoted
        "DEU",
        "GBR",
        "SGP",
      ]),
      countryForRegion: unaryCases(countryForRegion, [
        "Karnataka",
        "tamil nadu",
        "Texas",
        "Ontario",
        "England",
        "New South Wales",
        "Quebec",
        "delhi",
        "northern ireland",
        "Georgia",
        "KA",
        "Austin",
        "Berlin",
        "Bavaria",
        "",
      ]),
      isIndiaPlace: unaryCases(isIndiaPlace, [
        "Bengaluru, India",
        "Bengaluru, Karnataka",
        "Mumbai",
        "Chennai, Tamil Nadu, India",
        "Pune",
        "New Delhi",
        "Surat, Gujarat",
        "Indore",
        "goa trip next month",
        "Toronto, Ontario",
        "Berlin",
        "Austin, Texas",
        "Chicago",
        "New York",
        "",
      ]),
      countryFromText: unaryCases(countryFromText, [
        "Bengaluru India",
        "Berlin",
        "Austin, Texas",
        "New York City, USA",
        "united states of america",
        "United States of America",
        "Remote, Germany",
        "holland",
        "atlanta, georgia",
        "Sao Paulo, Brazil",
        "India to Germany",
        "The role sits in the uk",
        "London, UK",
        "Pune, MH, India",
        "office in germany and india",
        "New York",
        "",
      ]),
    },
  };
}

/* ------------------------------------------------------------------ */
/* normalize.ts: private tables + public-function cases                */
/* ------------------------------------------------------------------ */

function regexEntry(re: RegExp): { source: string; flags: string } {
  return { source: re.source, flags: re.flags };
}

const FORTY_SKILLS = Array.from({ length: 40 }, (_, i) => `skill${i}`).join(" ");

type SplitInput = { raw: string; fallback?: NonNullable<Parameters<typeof splitLocation>[1]> };

function splitCases(inputs: readonly SplitInput[]): FixtureCase[] {
  return inputs.map((input) => ({
    input,
    expected: splitLocation(input.raw, input.fallback ?? {}),
  }));
}

type RoleParts = string[];

function roleTagCases(inputs: readonly RoleParts[]): FixtureCase[] {
  return inputs.map((parts) => ({ input: parts, expected: extractRoleTags(...parts) }));
}

function buildNormalizeFixture(): unknown {
  const src = readSource(NORMALIZE_FILE);
  const TABLES = [
    "NAMED_ENTITIES",
    "TRACKING_PARAMS",
    "SKILL_LEXICON",
    "ROLE_KEYWORDS",
    "SECTION_PATTERNS",
    "BULLET",
    "EXPERIENCE_LINE",
  ] as const;
  const tables = evaluate<{
    NAMED_ENTITIES: Record<string, string>;
    TRACKING_PARAMS: Set<string>;
    SKILL_LEXICON: readonly string[];
    ROLE_KEYWORDS: [RegExp, string][];
    SECTION_PATTERNS: [string, RegExp][];
    BULLET: RegExp;
    EXPERIENCE_LINE: RegExp;
  }>(
    TABLES.map((name): [string, string] => [name, sliceConst(src, name)]),
    TABLES,
  );

  const SECTIONED_DESCRIPTION = [
    "What you'll do",
    "- Build dashboards for the analytics team every week",
    "- Own the ETL pipelines from source to warehouse",
    "",
    "Qualifications",
    "- Python and SQL",
    "- 1-2 years of experience in a similar role",
    "",
    "Nice to have",
    "- Tableau",
    "",
    "Benefits",
    "- Health insurance",
  ].join("\n");

  const CAPS_DESCRIPTION = [
    "Responsibilities",
    "- Ship features to production every single week",
    "- Review pull requests and mentor the junior engineers",
    "- Own the on-call rotation for the analytics platform",
    "- Write documentation for every service you change",
    "- Improve test coverage across the repository daily",
    "- Design new data models with the product team",
    "- Partner with stakeholders on the quarterly roadmap",
    "- Present findings to leadership every month",
    "- Ninth responsibility line is dropped by the cap",
    "5+ years of experience building distributed systems",
    "experience of shipping products to customers",
    "Minimum experience 3 years for this role",
    "Eligibility",
    "- Open to final-year students and recent graduates",
    "- Second eligibility line is ignored",
    "Nice to have",
    "- Python",
    "Benefits",
    "- Health insurance",
    "- Equity grants",
  ].join("\n");

  return {
    meta: {
      generator: "npx tsx tools/export-parity-fixtures.ts",
      source: NORMALIZE_FILE,
      note: "Generated by executing the real TypeScript module. Do not hand-edit.",
    },
    tables: {
      named_entities: tables.NAMED_ENTITIES,
      tracking_params: [...tables.TRACKING_PARAMS],
      skill_lexicon: [...tables.SKILL_LEXICON],
      role_keywords: tables.ROLE_KEYWORDS.map(([re, tag]) => ({
        ...regexEntry(re),
        tag,
      })),
      section_patterns: tables.SECTION_PATTERNS.map(([kind, re]) => ({
        kind,
        ...regexEntry(re),
      })),
      bullet: regexEntry(tables.BULLET),
      experience_line: regexEntry(tables.EXPERIENCE_LINE),
    },
    cases: {
      squash: unaryCases(squash, [
        "  a\n\tb  ",
        "",
        "  ",
        "a\u00a0b",
        "line1\n\n\nline2",
        "  multiple inner \t spaces  ",
      ]),
      slug: unaryCases(slug, [
        "Senior / Staff Engineer",
        "Café Analyst",
        "  ",
        "Data Analyst Intern",
        "R&D Engineer",
        "  --hello--  ",
        "Senior Data Analyst For Revenue Growth Analytics And Business Intelligence",
        "2026 Hiring!",
        "Northwind Analytics",
      ]),
      decodeEntities: unaryCases(decodeEntities, [
        "A&amp;B &#8212; C",
        "&lt;p&gt;Hello&lt;/p&gt;",
        "&nbsp;",
        "x&#12abc;y",
        "&copy; &reg; &trade;",
        "&unknown;",
        "100% &amp; 50%",
        "&#x41;",
        "&AMP;",
        "&#0;",
        "&eacute;",
        "&hellip; &mdash; &ndash; &rsquo; &lsquo; &ldquo; &rdquo;",
        "&#128512;",
        "&#1114112;",
        "&#x1F600;",
        "&#xD800;",
        "&amp;amp;",
      ]),
      stripHtml: unaryCases(stripHtml, [
        "&lt;p&gt;Build reports.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Python&lt;/li&gt;&lt;li&gt;SQL&lt;/li&gt;&lt;/ul&gt;",
        "salary &amp;amp; equity",
        "<p>Line one</p><p>Line two</p>",
        "<li>Python</li>",
        "<script>alert(1)</script>Hi",
        "",
        "a&nbsp;b",
        "<div>Alpha</div><div>Beta</div><div>Gamma</div>",
        "<h2>Title</h2><p>Body text</p>",
        "Plain text with <b>bold</b> and <i>italic</i>.",
        "<ul><li>One</li><li>Two</li></ul>",
        "multi\n\n\n\nparagraph",
        "<style>.x{color:red}</style><p>Styled</p>",
      ]),
      canonicalizeUrl: unaryCases(canonicalizeUrl, [
        "HTTPS://WWW.Example.com/jobs/1/?utm_source=nl&b=2&a=1#apply",
        "https://x.dev/j?b=2&a=1",
        "https://x.dev/j?gh_src=abc",
        "/jobs/1",
        "ftp://example.com/x",
        "",
        "  https://x.dev/  ",
        "https://example.com:8080/j",
        "http://example.com",
        "https://x.dev/j?fbclid=abc&id=5",
        "https://x.dev/j?ref=nl&id=1",
        "HTTPS://X.DEV/J",
        "https://x.dev/a b",
        "https://x.dev/j?n=a b",
        "https://x.dev/j?a+b=c+d",
        "https://x.dev/j?a=1&a=2",
        "https://x.dev/j#top",
        "https://x.dev/j?n=%E2%80%94",
        "https://x.dev/j?mc_cid=x&page=2&sort=asc",
        "https://x.dev/j?",
        "https://user:pass@example.com/x",
        "//x.dev/j",
        "https://x.dev/j?a=1&utm_medium=mail&utm_campaign=launch&b=2",
      ]),
      domainFromUrl: unaryCases(domainFromUrl, [
        "https://www.example.com/jobs",
        "not a url",
        "",
        "https://example.com:8080/j",
        "ftp://example.com/x",
        "HTTPS://WWW.Example.COM/Jobs/1",
      ]),
      workModelFromText: unaryCases(workModelFromText, [
        "Remote, India",
        "Work from home",
        "Anywhere",
        "WFH",
        "Bengaluru (Hybrid)",
        "Bengaluru (On-site)",
        "Work from the office in Pune",
        "Bengaluru, India",
        "",
        "Hybrid remote",
        "Onsite or Hybrid",
        "in-office",
        "Hybrid",
        "Remote-first",
      ]),
      employmentTypeFromText: unaryCases(employmentTypeFromText, [
        "Software Engineer",
        "Software Engineer Intern",
        "Internship",
        "Full-time product role",
        "Full time",
        "Part-time",
        "Part time",
        "6 month contract",
        "Contractor",
        "contractual",
        "Freelance",
        "Internal tooling team",
        "Short-term role",
        "Software Engineering Internship",
      ]),
      experienceLevelFromText: binaryCases(experienceLevelFromText, [
        ["Data Analyst Intern", ""],
        ["Software Engineer", "Recent graduates welcome"],
        ["Backend Developer", "1-2 years of experience"],
        ["Staff Engineer", "Own the platform end to end"],
        ["Designer", "5-7 years of experience"],
        ["Engineer", "2+ years"],
        ["Engineer", "1 year experience"],
        ["Engineer", "3-4 years"],
        ["Engineer", "fresher"],
        ["Engineer", "x".repeat(600) + " intern"],
        ["Engineer", "y".repeat(599) + " intern"],
        ["Analyst", "Class of 2026"],
        ["QA Engineer", "no prior experience"],
        ["Engineer", "experience: 0-1 years"],
        ["Engineer", "1 to 2 years"],
        ["Engineer", "1–2 years"],
        ["Engineer", ""],
        ["Intern", ""],
        ["Software Engineer", "This role requires 10+ years of experience"],
      ]),
      parseCompensation: unaryCases(parseCompensation, [
        "₹1,00,000 per month plus equity",
        "CTC 8 LPA",
        "$120,000 - $150,000 per year",
        "Requirements: 8+ years of experience building distributed systems. Compensation: United Kingdom Pay Range £91,400 — £123,600 GBP annual.",
        "Shared with partners over years of service: 50000 annually",
        "Rs. 60,000 per month",
        "Salary: 50000",
        "1000 per month",
        "Competitive salary per month",
        "",
        "€50,000 per annum",
        "GBP 40,000 yearly",
        "$80 per hour",
        "USD 100000 per year",
        "10 LPA",
        "12.5 LPA",
        "8.15 LPA",
        "Rs50000 per month",
        "$50k per month",
        "€30,000 - €40,000 annually",
        "no salary listed",
        "INR 70000 monthly",
      ]),
      parseDurationDays: unaryCases(parseDurationDays, [
        "6 month internship",
        "3-month contract",
        "6 week internship",
        "duration: 10 days",
        "Flexible hours, no fixed duration stated",
        "This role lasts 2 weeks",
        "Data Analyst Intern",
        "2 year contract",
        "contract duration 0 days",
        "internship, 4 months",
        "duration: 5 YEARS",
      ]),
      extractSkills: unaryCases(extractSkills, [
        "Python and SQL required; Golang a plus",
        "We report weekly",
        "We use Go for services and Golang is not GoLang",
        "python PYTHON Python",
        "C++ and C#",
        "SQL Server and PostgreSQL",
        "Required: HTML CSS React",
        "nothing relevant here",
        `${FORTY_SKILLS} Python Java SQL React AWS Docker Kubernetes Terraform Redis MongoDB GraphQL`,
        "R programming and MATLAB",
        "experience with .NET and jQuery",
      ]),
      extractRoleTags: roleTagCases([
        ["Senior Data Analyst"],
        ["Product Manager"],
        ["Mystery Role"],
        ["Full Stack Developer"],
        ["Backend Engineer & DevOps"],
        ["Data Engineer"],
        ["HR Manager"],
        [""],
        ["Senior", "Backend Engineer"],
        ["Data Analyst Intern"],
        ["Product Manager and PM"],
        ["Marketing Manager"],
        [],
        ["Cloud Engineer"],
        ["Mechanical Engineer"],
      ]),
      parseDescriptionSections: unaryCases(parseDescriptionSections, [
        SECTIONED_DESCRIPTION,
        "We build great products for ambitious teams. Come join us and ship.",
        ["Qualifications", "- Python", "", "Nice to have", "- Python and SQL"].join("\n"),
        CAPS_DESCRIPTION,
        [
          "Responsibilities:",
          "- Build internal tooling for deployments",
          "A line that is far too long to ever be treated as a heading by the parser and keeps going",
        ].join("\n"),
        "<p>Responsibilities</p><p>- Build dashboards daily for the team</p>",
        ["Who can apply", "- Final-year students from any stream"].join("\n"),
        ["Requirements", "• Python and SQL are mandatory"].join("\n"),
      ]),
      toIsoInstant: instantCases(toIsoInstant, [
        "2026-11-01T10:00:00Z",
        1730000000000,
        1730000000000.9,
        "2026-11-01T10:00:00.123456Z",
        "2026-11-01",
        "2026-02-30",
        "0000-01-01",
        "2026-11",
        "2026",
        "2026-11-01T10:00:00+0530",
        "2026-11-01T10:00:00+05:30",
        "2026-11-01t10:00:00z",
        "2026-11-01T10:00:00.12Z",
        "2026-11-01 10:00:00Z",
        "2026-11-01T10:00Z",
        "2026-11-01T24:00:00Z",
        "2026-11-01T24:00:00.000Z",
        "2026-11-31",
        "2027-02-29",
        "9999-12-31T23:59:59.999Z",
        "2026-11-01T10:00:00-00:00",
        "2026-11-01T10:00:00+0000",
        "2026-11-01T10:00:00+23:59",
        "2026-11-01T10:00:00.123456789012Z",
        "2026-11-01T10:00:00.123456+05:30",
        null,
        { $js: "undefined" },
        { $js: "NaN" },
        { $js: "Infinity" },
        { $js: "-Infinity" },
        0,
        -100,
        "",
        "   ",
        "not a date",
        "2026-13-01",
        "2026-00-10",
        "2026-11-00",
        "2026-11-32",
        "2026-12-00",
        "2026-11-01T10:60:00Z",
        "2026-11-01T10:00:60Z",
        "2026-11-01T10:00:00+99:00",
        "2026-11-01T10:00:00+24:00",
        "2026-11-01T10:00:00+00:60",
        "20261101",
        "20261101T100000Z",
        "2026-11-01T10:00:00Zextra",
        "2026-11-01T10:00:00.Z",
        "  2026-11-01T10:00:00Z  ",
        "2026-11-01T10:00:00.000Z0",
        "2026-11-01TT10:00:00Z",
        "2026-11-01T10:00:00,123Z",
        "2026-11-01T10:00:00+05:30 ",
        "2026-11-01T24:30:00Z",
        "2026-11-01T24:00:01Z",
        "2026-11-01T23:59:60Z",
        "2026-11-01T10:00:00+05",
        "2026-11-01T10:00:00 z",
        8640000000000000,
        8640000000000001,
        253402300800000,
      ]),
      toIsoDate: instantCases(toIsoDate, [
        "2026-11-01T10:00:00Z",
        1730000000000,
        { $js: "undefined" },
        "2026-02-30",
        "",
        "2026-12-31",
        null,
        8640000000000000,
        "not a date",
      ]),
      splitLocation: splitCases([
        { raw: "Remote, United States" },
        { raw: "New York, NY, USA" },
        { raw: "Bengaluru, KA", fallback: { country: "India" } },
        { raw: "", fallback: {} },
        { raw: "   ", fallback: {} },
        { raw: "Bengaluru, Karnataka, India" },
        { raw: "Bengaluru, Karnataka" },
        { raw: "Austin, Texas" },
        { raw: "Toronto, Ontario" },
        { raw: "New York City, Austin" },
        { raw: "Berlin" },
        { raw: "Austin / New York City" },
        { raw: "Work from home, India" },
        { raw: "Remote, Worldwide" },
        { raw: "Bengaluru India" },
        { raw: "Pune, MH, India" },
        { raw: "Atlanta, Georgia" },
        { raw: "Stockholm", fallback: { country: "Sweden" } },
        { raw: "Berlin, Germany" },
        { raw: "London, UK" },
        { raw: "Munich, Bavaria, Germany" },
        { raw: "New York, USA / London, UK" },
        { raw: "India" },
        { raw: "remote" },
        { raw: "Bengaluru", fallback: { workModel: "hybrid" } },
        { raw: "Austin, Texas", fallback: { country: "India" } },
        { raw: "Mumbai|Pune|Delhi" },
        { raw: "chennai / coimbatore, tamil nadu" },
        { raw: "", fallback: { country: "Germany", workModel: "remote" } },
        { raw: "Hyderabad (Hybrid)" },
        { raw: "Remote", fallback: { country: "India" } },
        { raw: "Bengaluru, India", fallback: { workModel: "onsite" } },
      ]),
    },
  };
}

/* ------------------------------------------------------------------ */
/* dedupe.ts: cases over deterministic drafts/rows                     */
/* ------------------------------------------------------------------ */

/** From tests/dedupe.test.ts (test-local constants, re-declared here). */
const LONG_DESCRIPTION =
  "Build and own the analytics pipelines that power weekly executive reporting " +
  "across the company, partnering closely with finance and operations teams to " +
  "turn raw event data into decisions the business can act on every single day.";

const UNRELATED_DESCRIPTION =
  "Design and ship machine learning models for search ranking, working closely " +
  "with the infrastructure team to serve predictions at low latency worldwide " +
  "while keeping every training pipeline reproducible, monitored and documented.";

const LONG_TITLE =
  "Senior Data Analyst For Revenue Growth Analytics And Business Intelligence";

const COMPANY_ID = "00000000-0000-4000-8000-0000000000c1";
const COMPANY_NAMES: Record<string, string> = {
  [COMPANY_ID]: "Northwind Analytics",
};

const GREENHOUSE_URL = "https://job-boards.greenhouse.io/northwind/jobs/12345";

/** makeJob() with its random/time-derived fields pinned to constants. */
let jobSeq = 0;
function fixedJob(overrides: Partial<Job> = {}): Job {
  jobSeq += 1;
  const job = makeJob(overrides);
  return {
    ...job,
    id: `00000000-0000-4000-8000-${String(jobSeq).padStart(12, "0")}`,
    dedupe_key: overrides.dedupe_key ?? `fixed|${jobSeq}`,
    posted_at: "2026-11-01T00:00:00.000Z",
    first_discovered_at: "2026-11-01T00:00:00.000Z",
  };
}

/** Fresh draft that can never match `base` by source|id or canonical URL. */
let variantSeq = 0;
function variant(overrides: Partial<JobDraft> = {}): JobDraft {
  variantSeq += 1;
  const url = `https://job-boards.greenhouse.io/northwind/jobs/v${variantSeq}`;
  return makeDraft({
    source_job_id: `v${variantSeq}`,
    original_url: url,
    canonical_url: url,
    ...overrides,
  });
}

type FindInput = {
  jobs: Job[];
  draft: JobDraft;
  company_name_by_id: Record<string, string>;
};

function findCases(inputs: readonly FindInput[]): FixtureCase[] {
  return inputs.map((input) => {
    const result = findExistingJob(
      input.jobs,
      input.draft,
      new Map(Object.entries(input.company_name_by_id)),
    );
    return { input, expected: result === null ? null : input.jobs.indexOf(result) };
  });
}

function buildDedupeFixture(): unknown {
  const base = makeDraft();
  const baseCompany = base.company;
  const link = {
    source_key: "greenhouse",
    source_job_id: "12345",
    url: GREENHOUSE_URL,
    first_seen_at: "2026-11-01T00:00:00.000Z",
    last_seen_at: "2026-11-01T00:00:00.000Z",
  };

  const longA = makeDraft({ title: LONG_TITLE, description: LONG_DESCRIPTION });
  const longB = variant({
    source_key: "lever",
    title: `${LONG_TITLE} Remote`,
    description: LONG_DESCRIPTION,
  });

  return {
    meta: {
      generator: "npx tsx tools/export-parity-fixtures.ts",
      source: DEDUPE_FILE,
      note: "Generated by executing the real TypeScript module. Do not hand-edit.",
    },
    cases: {
      primaryDedupeKey: unaryCases(primaryDedupeKey, [
        makeDraft({ source_key: "lever", source_job_id: "abc123" }),
        makeDraft(),
        makeDraft({ source_key: "greenhouse", source_job_id: "" }),
        makeDraft({
          source_key: "ashby",
          source_job_id: "ash-900",
          application_url: "",
          salary_min: null,
          salary_max: null,
          salary_currency: "",
        }),
      ]),
      compositeDedupeKey: unaryCases(compositeDedupeKey, [
        makeDraft(),
        makeDraft({ city: "", location_text: "Bengaluru, India" }),
        makeDraft({ company: { ...baseCompany, name: "Vercel" } }),
        makeDraft({ title: "Senior / Staff Engineer" }),
        makeDraft({ title: "", city: "", location_text: "" }),
        makeDraft({ location_text: "New York, NY, USA", city: "New York" }),
        makeDraft({ application_url: "", description: "" }),
      ]),
      candidateDedupeKeys: unaryCases(candidateDedupeKeys, [
        makeDraft(),
        makeDraft({
          source_key: "northwind-analytics",
          source_job_id: "data-analyst-intern|bengaluru",
        }),
        makeDraft({ source_job_id: "" }),
        makeDraft({
          source_job_id: "678",
          title: "Backend Engineer",
          city: "Pune",
          location_text: "Pune, India",
          canonical_url: "https://job-boards.greenhouse.io/northwind/jobs/678",
          application_url: "",
        }),
      ]),
      findExistingJob: findCases([
        // 1. primary dedupe key
        { jobs: [fixedJob({ dedupe_key: "greenhouse|12345" })], draft: makeDraft(), company_name_by_id: COMPANY_NAMES },
        // 2. canonical URL
        {
          jobs: [
            fixedJob({
              dedupe_key: "other-source|999",
              canonical_url: GREENHOUSE_URL,
            }),
          ],
          draft: makeDraft(),
          company_name_by_id: COMPANY_NAMES,
        },
        // 3. same job reached through a previously merged source link
        {
          jobs: [
            fixedJob({
              dedupe_key: "lever|old-id",
              canonical_url: "",
              source_links: [link],
            }),
          ],
          draft: makeDraft(),
          company_name_by_id: COMPANY_NAMES,
        },
        // 4. source link match when the matching link is not the first entry
        {
          jobs: [
            fixedJob({
              dedupe_key: "ashby|other",
              canonical_url: "",
              source_links: [
                { ...link, source_key: "lever", source_job_id: "zzz" },
                link,
              ],
            }),
          ],
          draft: makeDraft(),
          company_name_by_id: COMPANY_NAMES,
        },
        // 5. cross-source composite key (recomputed from company name)
        {
          jobs: [
            fixedJob({
              dedupe_key: "lever|abc123",
              canonical_url: "https://jobs.lever.co/northwind/abc123",
              title: "Data Analyst Intern",
              city: "Bengaluru",
              location_text: "Bengaluru, India",
            }),
          ],
          draft: makeDraft(),
          company_name_by_id: COMPANY_NAMES,
        },
        // 6. stored row whose stored key already IS the composite key
        {
          jobs: [
            fixedJob({
              dedupe_key: "northwind-analytics|data-analyst-intern|bengaluru",
              canonical_url: "",
            }),
          ],
          draft: makeDraft(),
          company_name_by_id: COMPANY_NAMES,
        },
        // 7. sample rows are never ingestion targets
        {
          jobs: [
            fixedJob({
              is_sample: true,
              dedupe_key: "greenhouse|12345",
              canonical_url: GREENHOUSE_URL,
            }),
          ],
          draft: makeDraft(),
          company_name_by_id: COMPANY_NAMES,
        },
        // 8. first sighting: nothing matches / empty table
        {
          jobs: [
            fixedJob({
              dedupe_key: "greenhouse|777",
              canonical_url: "https://job-boards.greenhouse.io/other/jobs/777",
              title: "Backend Engineer",
              city: "Pune",
              location_text: "Pune, India",
            }),
          ],
          draft: makeDraft(),
          company_name_by_id: COMPANY_NAMES,
        },
        { jobs: [], draft: makeDraft(), company_name_by_id: COMPANY_NAMES },
        // 9. unresolvable company name skips the composite comparison
        {
          jobs: [
            fixedJob({
              dedupe_key: "greenhouse|999",
              canonical_url: "",
              title: "Data Analyst Intern",
              city: "Bengaluru",
              location_text: "Bengaluru, India",
            }),
          ],
          draft: makeDraft(),
          company_name_by_id: {},
        },
        // 10. no key, no URL, different composite
        {
          jobs: [
            fixedJob({
              dedupe_key: "",
              canonical_url: "",
              title: "Backend Engineer",
              city: "Pune",
              location_text: "Pune, India",
            }),
          ],
          draft: makeDraft(),
          company_name_by_id: COMPANY_NAMES,
        },
        // 11. iteration order decides when several rows match
        {
          jobs: [
            fixedJob({ dedupe_key: "greenhouse|12345" }),
            fixedJob({
              dedupe_key: "lever|abc123",
              canonical_url: "https://jobs.lever.co/northwind/abc123",
              title: "Data Analyst Intern",
              city: "Bengaluru",
              location_text: "Bengaluru, India",
            }),
          ],
          draft: makeDraft(),
          company_name_by_id: COMPANY_NAMES,
        },
        {
          jobs: [
            fixedJob({
              dedupe_key: "lever|abc123",
              canonical_url: "https://jobs.lever.co/northwind/abc123",
              title: "Data Analyst Intern",
              city: "Bengaluru",
              location_text: "Bengaluru, India",
            }),
            fixedJob({ dedupe_key: "greenhouse|12345" }),
          ],
          draft: makeDraft(),
          company_name_by_id: COMPANY_NAMES,
        },
        // 12. partial draft (no salary, no application link) still matches
        {
          jobs: [fixedJob({ dedupe_key: "greenhouse|12345" })],
          draft: makeDraft({ application_url: "", salary_min: null, salary_max: null }),
          company_name_by_id: COMPANY_NAMES,
        },
      ]),
      titleSimilarity: binaryCases(titleSimilarity, [
        ["Data Analyst", "Data Analyst"],
        ["Data Analyst", "Backend Engineer"],
        [LONG_TITLE, `${LONG_TITLE} Remote`],
        ["", ""],
        ["data analyst", "DATA ANALYST"],
        ["Senior Engineer", "Senior Engineering"],
        ["Remote", ""],
        ["Data Analyst Intern", "Data Analyst Intern Remote"],
      ]),
      descriptionSimilarity: binaryCases(descriptionSimilarity, [
        ["short", "short text about roles here"],
        ["", ""],
        [LONG_DESCRIPTION, LONG_DESCRIPTION],
        [LONG_DESCRIPTION, LONG_DESCRIPTION.replace("executive", "weekly")],
        ["a".repeat(79), "a".repeat(79)],
        ["a".repeat(80), "a".repeat(80)],
        [LONG_DESCRIPTION, UNRELATED_DESCRIPTION],
        [`  ${LONG_DESCRIPTION}  `, LONG_DESCRIPTION],
        [LONG_DESCRIPTION, ""],
      ]),
      isSameVacancy: binaryCases(isSameVacancy, [
        [base, makeDraft()],
        [base, variant({ title: "Backend Engineer" })],
        [
          base,
          makeDraft({
            source_key: "lever",
            source_job_id: "abc",
            canonical_url: base.canonical_url,
          }),
        ],
        [base, variant({ source_key: "lever" })],
        [base, variant({ company: { ...baseCompany, name: "Vercel" } })],
        [base, variant({ city: "Pune", location_text: "Pune, India" })],
        [
          makeDraft({ title: LONG_TITLE, description: "Short blurb about the role." }),
          variant({
            title: `${LONG_TITLE} Remote`,
            description: "Another short blurb about the role.",
          }),
        ],
        [longA, longB],
        [
          longA,
          variant({
            source_key: "lever",
            title: `${LONG_TITLE} Remote`,
            description: UNRELATED_DESCRIPTION,
          }),
        ],
        [
          longA,
          variant({
            source_key: "lever",
            title: `${LONG_TITLE} Remote`,
            description: LONG_DESCRIPTION,
            city: "Pune",
            location_text: "Pune, India",
          }),
        ],
        [
          longA,
          variant({
            source_key: "lever",
            title: `${LONG_TITLE} Remote`,
            description: LONG_DESCRIPTION,
            company: { ...baseCompany, name: "Vercel" },
          }),
        ],
        [
          makeDraft({ title: LONG_TITLE, description: "" }),
          variant({ title: `${LONG_TITLE} Remote`, description: "" }),
        ],
        [
          makeDraft({
            title: "",
            city: "",
            location_text: "",
            description: "",
            application_url: "",
          }),
          variant({
            title: "",
            city: "",
            location_text: "",
            description: "",
            application_url: "",
          }),
        ],
        [base, variant({ canonical_url: base.canonical_url, source_key: "ashby" })],
      ]),
    },
  };
}

/* ------------------------------------------------------------------ */
/* verification: confidence.ts + deadline.ts (pure, deterministic)      */
/* ------------------------------------------------------------------ */

const CONFIDENCE_FILE = "src/features/verification/confidence.ts";
const DEADLINE_FILE = "src/features/verification/deadline.ts";

type ConfInput = Parameters<typeof computeConfidence>[0];
type ConfJob = Parameters<typeof computeConfidence>[1];

function buildVerificationFixture(): unknown {
  // A single frozen instant keeps freshness/deadline deterministic.
  const NOW_ISO = "2026-12-09T12:00:00.000Z";
  const NOW_MS = Date.parse(NOW_ISO);
  const NOW_DATE = new Date(NOW_MS);

  const base = (over: Partial<ConfInput> = {}): ConfInput => ({
    exact_job_status: "not_checked",
    application_link_status: "not_checked",
    website_status: "not_checked",
    careers_page_url: "",
    careers_evidence_url: "",
    careers_discovery_method: "",
    deadline_status: "not_specified",
    job_status: "open",
    checked_at: null,
    ...over,
  });

  const confInputs: Array<{ verification: ConfInput; job: ConfJob }> = [
    { verification: base(), job: null },
    {
      verification: base({
        exact_job_status: "confirmed_official",
        application_link_status: "working",
        website_status: "confirmed",
        careers_page_url: "https://acme.com/careers",
        careers_evidence_url: "https://acme.com/careers",
        careers_discovery_method: "link",
        deadline_status: "valid",
        job_status: "open",
        checked_at: "2026-12-09T02:00:00.000Z",
      }),
      job: { job_status: "open" },
    },
    {
      verification: base({
        exact_job_status: "confirmed_platform",
        application_link_status: "redirected",
        website_status: "uncertain",
        deadline_status: "not_specified",
        checked_at: "2026-12-07T12:00:00.000Z",
      }),
      job: null,
    },
    {
      verification: base({
        exact_job_status: "confirmed_official",
        application_link_status: "working",
        website_status: "confirmed",
        careers_page_url: "https://acme.com/careers",
        careers_evidence_url: "https://acme.com/careers",
        careers_discovery_method: "link",
        deadline_status: "expired",
        job_status: "open",
        checked_at: "2026-12-09T11:00:00.000Z",
      }),
      job: { job_status: "open" },
    },
    {
      verification: base({
        application_link_status: "working",
        job_status: "open",
        checked_at: "2026-12-04T12:00:00.000Z",
      }),
      job: { job_status: "closed" },
    },
    {
      verification: base({
        application_link_status: "broken",
        website_status: "failed",
        exact_job_status: "not_found_official",
        checked_at: "2026-11-27T00:00:00.000Z",
      }),
      job: null,
    },
    {
      verification: base({
        application_link_status: "unable_to_check",
        deadline_status: "uncertain",
        job_status: "unknown",
        checked_at: "not a date",
      }),
      job: null,
    },
    {
      verification: base({
        exact_job_status: "confirmed_official",
        application_link_status: "working",
        website_status: "confirmed",
        careers_page_url: "https://acme.com/careers",
        careers_evidence_url: "",
        careers_discovery_method: "",
        deadline_status: "valid",
        checked_at: NOW_ISO,
      }),
      job: null,
    },
  ];

  const deadlineDates = [
    "2026-12-10",
    "2026-12-09",
    "2026-12-08",
    "2026-01-01",
    "",
    "not-a-date",
    "2026-13-40",
  ];

  const deriveStatusInputs: Array<[Job["job_status"], ConfInput["application_link_status"], string]> = [
    ["open", "working", "2026-12-10"],
    ["open", "working", "2026-12-08"],
    ["open", "broken", "2026-12-10"],
    ["open", "broken", ""],
    ["open", "unable_to_check", ""],
    ["unknown", "working", ""],
    ["closed", "working", "2026-12-10"],
  ];

  const deriveVerificationInputs: Parameters<typeof deriveVerificationStatus>[0][] = [
    { jobStatus: "open", deadlineStatus: "valid", confidence: 90 },
    { jobStatus: "open", deadlineStatus: "valid", confidence: 70 },
    { jobStatus: "open", deadlineStatus: "valid", confidence: 40 },
    { jobStatus: "closed", deadlineStatus: "valid", confidence: 95 },
    { jobStatus: "open", deadlineStatus: "expired", confidence: 95 },
    { jobStatus: "open", deadlineStatus: "valid", confidence: 95, confirmationInvalid: true },
  ];

  return {
    meta: {
      generator: "npx tsx tools/export-parity-fixtures.ts",
      source: `${CONFIDENCE_FILE}, ${DEADLINE_FILE}`,
      note: "Generated by executing the real TypeScript module. Do not hand-edit.",
    },
    now_iso: NOW_ISO,
    cases: {
      computeConfidence: confInputs.map(({ verification, job }) => ({
        input: { verification, job, now_ms: NOW_MS },
        expected: computeConfidence(verification, job, NOW_MS),
      })),
      interpretConfidence: unaryCases(interpretConfidence, [
        0, 50, 64, 65, 66, 84, 85, 86, 100,
      ]),
      deriveVerificationStatus: deriveVerificationInputs.map((input) => ({
        input,
        expected: deriveVerificationStatus(input),
      })),
      deadlineStatusFor: deadlineDates.map((d) => ({
        input: { closing_date: d, now: NOW_ISO },
        expected: deadlineStatusFor(d, NOW_DATE),
      })),
      isClosingDatePassed: deadlineDates.map((d) => ({
        input: { closing_date: d, now: NOW_ISO },
        expected: isClosingDatePassed(d, NOW_DATE),
      })),
      deriveJobStatusAfterCheck: deriveStatusInputs.map(([current, link, closing]) => ({
        input: { current, application_link_status: link, closing_date: closing, now: NOW_ISO },
        expected: deriveJobStatusAfterCheck(current, link, closing, NOW_DATE),
      })),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Write the fixture files                                             */
/* ------------------------------------------------------------------ */

function writeFixture(name: string, data: unknown): void {
  const file = path.join(ROOT, "discovery-py", "tests", "fixtures", name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  console.log(`wrote ${path.relative(ROOT, file)}`);
}

function main(): void {
  writeFixture("locations_fixtures.json", buildLocationsFixture());
  writeFixture("normalize_fixtures.json", buildNormalizeFixture());
  writeFixture("dedupe_fixtures.json", buildDedupeFixture());
  writeFixture("verification_fixtures.json", buildVerificationFixture());
}

main();


