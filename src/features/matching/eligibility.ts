import type { Job, JobPreferences } from "@/types";
import { isIndiaPlace } from "@/lib/locations";

/**
 * India-first eligibility (P0).
 *
 * The product rule this module encodes, applied by DEFAULT:
 *   - jobs located in India are eligible (any work model — on-site, hybrid
 *     or remote);
 *   - jobs published as `remote` are eligible worldwide;
 *   - on-site / hybrid jobs outside India are NOT eligible;
 *   - records whose location or work model is unknown are never presented
 *     as eligible overseas jobs: eligibility requires a positive India or
 *     remote signal, never an absence of one.
 *
 * The gate is driven by the user's existing `preferences.locations`
 * mechanism (defaults: `["India", "Worldwide remote"]`):
 *   - `preferences === null`           → the default policy applies;
 *   - `locations` contains "India"    → Indian jobs are eligible;
 *   - `locations` contains "Worldwide remote" (or any "remote" wording)
 *                                       → worldwide remote jobs are eligible;
 *   - any other entry ("Singapore")    → that location is eligible too, so
 *     the user can widen the gate without touching code;
 *   - `locations` explicitly empty    → the user cleared the preference, so
 *     no location gate is applied (their choice, preserved).
 */

export interface IndiaFirstPolicy {
  /** Whether the location gate applies at all. */
  enabled: boolean;
  allowIndia: boolean;
  allowWorldwideRemote: boolean;
  /** Other user-chosen locations ("singapore", "berlin", …). */
  otherLocations: string[];
}

export type EligibilityReason =
  | "policy_disabled"
  | "india"
  | "worldwide_remote"
  | "preferred_location"
  | "overseas_onsite_hybrid"
  | "india_not_preferred";

export interface EligibilityResult {
  eligible: boolean;
  reason: EligibilityReason;
}

/** Locations used when no preferences row exists yet (default-on gate). */
export const DEFAULT_PREFERRED_LOCATIONS = ["India", "Worldwide remote"] as const;

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

const REMOTE_WORDING = /\bremote\b|\bworldwide\b|\banywhere\b|\bwfh\b|\bwork from home\b/;

/** Build the location policy from the user's preferences (default-on). */
export function indiaFirstPolicy(preferences: JobPreferences | null): IndiaFirstPolicy {
  const stored = preferences?.locations ?? null;

  // The user explicitly cleared their location preference → no gate.
  if (stored && stored.length === 0) {
    return { enabled: false, allowIndia: false, allowWorldwideRemote: false, otherLocations: [] };
  }

  const locations = stored ?? [...DEFAULT_PREFERRED_LOCATIONS];
  let allowIndia = false;
  let allowWorldwideRemote = false;
  const otherLocations: string[] = [];

  for (const raw of locations) {
    const location = norm(raw);
    if (!location) continue;
    if (isIndiaPlace(location)) {
      allowIndia = true;
      continue;
    }
    if (REMOTE_WORDING.test(location)) {
      allowWorldwideRemote = true;
      continue;
    }
    otherLocations.push(location);
  }

  return { enabled: true, allowIndia, allowWorldwideRemote, otherLocations };
}

/**
 * Is the job located in India? A published, KNOWN country wins (a known
 * non-India country ends the question); unknown/polluted country values fall
 * back to the location text (city / state / country wording the source
 * published). Never guesses from an absence of data.
 */
export function jobIsInIndia(job: Pick<Job, "country" | "city" | "location_text">): boolean {
  const country = job.country.trim();
  if (country) {
    const lower = country.toLowerCase();
    if (lower === "india" || lower === "ind" || lower === "in") return true;
    // A known other country ("US", "Sweden", "United States") is decisive.
    if (isKnownStoredCountry(country)) return false;
  }
  return isIndiaPlace(`${job.location_text} ${job.city}`);
}

/** Stored country values we can interpret without guessing. */
function isKnownStoredCountry(country: string): boolean {
  const value = country.trim();
  if (!value || /[0-9]/.test(value)) return false; // "New York City, Austin", "10001"
  const lower = value.toLowerCase();
  if (lower === "georgia") return false; // ambiguous (US state / country)
  return /^[A-Z]{3}$/.test(value) || /^[A-Z]{2}$/.test(value) || KNOWN_COUNTRY_WORDS.has(lower);
}

const KNOWN_COUNTRY_WORDS = new Set(
  [
    "india", "united states", "united kingdom", "usa", "uk", "uae", "canada",
    "germany", "france", "sweden", "netherlands", "spain", "italy", "ireland",
    "australia", "singapore", "japan", "china", "brazil", "mexico",
    "united states of america", "switzerland", "poland", "portugal", "norway",
    "denmark", "finland", "belgium", "austria", "new zealand", "south korea",
    "north macedonia", "sri lanka", "pakistan", "bangladesh", "nepal",
    "united arab emirates", "south africa", "israel", "turkey", "russia",
    "indonesia", "malaysia", "philippines", "vietnam", "thailand", "egypt",
    "hong kong", "taiwan", "czech republic", "czechia", "hungary", "romania",
    "greece", "chile", "argentina", "colombia", "peru", "estonia", "latvia",
    "lithuania", "luxembourg", "slovakia", "slovenia", "croatia", "bulgaria",
  ].map((c) => c.toLowerCase()),
);

/** Eligibility of one job under the current preferences. */
export function jobLocationEligible(
  job: Pick<Job, "country" | "city" | "location_text" | "work_model">,
  preferences: JobPreferences | null,
): EligibilityResult {
  const policy = indiaFirstPolicy(preferences);
  if (!policy.enabled) return { eligible: true, reason: "policy_disabled" };

  const inIndia = jobIsInIndia(job);
  const isRemote = job.work_model === "remote";

  if (inIndia && policy.allowIndia) return { eligible: true, reason: "india" };
  if (isRemote && policy.allowWorldwideRemote) {
    return { eligible: true, reason: "worldwide_remote" };
  }

  // User-chosen locations ("Singapore", "Berlin", …) widen the gate.
  if (policy.otherLocations.length > 0) {
    const haystack = `${job.location_text} ${job.city} ${job.country}`.toLowerCase();
    const matched = policy.otherLocations.some(
      (location) =>
        haystack.includes(location) ||
        (job.city.length > 0 && location.includes(job.city.toLowerCase())) ||
        (job.country.length > 0 && location.includes(job.country.toLowerCase())),
    );
    if (matched) return { eligible: true, reason: "preferred_location" };
  }

  return inIndia
    ? { eligible: false, reason: "india_not_preferred" }
    : { eligible: false, reason: "overseas_onsite_hybrid" };
}

/** Human-readable explanation used as a match warning. */
export function eligibilityWarning(
  job: Pick<Job, "location_text" | "city" | "country">,
  result: EligibilityResult,
): string {
  const place =
    job.location_text || [job.city, job.country].filter(Boolean).join(", ") || "an unpublished location";
  switch (result.reason) {
    case "india_not_preferred":
      return `Job is in ${place}, which is outside your selected preferred locations.`;
    case "overseas_onsite_hybrid":
      return `Job is in ${place} and is not remote — outside your India-first preferences (India + worldwide remote).`;
    default:
      return `Job is in ${place}; it does not match your preferred locations.`;
  }
}
