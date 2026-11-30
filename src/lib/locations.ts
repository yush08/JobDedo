/**
 * Shared location knowledge used by discovery normalisation (country
 * extraction) and the matching engine (India-first eligibility).
 *
 * HONESTY RULES
 * - A segment is only ever reported as a country when it is a KNOWN country
 *   name/code or a region (state / province / nation) that belongs to exactly
 *   one country. Arbitrary trailing segments ("Austin", "Berlin") are never
 *   promoted — they stay in `location_text` and `country` remains "".
 * - Ambiguous names ("Georgia" is both a US state and a country) are treated
 *   as unknown rather than guessed.
 * - Nothing here fetches or invents data: it is a static, reviewable map.
 */

/* ------------------------------------------------------------------ */
/* Country names (as employers write them in a location string)        */
/* ------------------------------------------------------------------ */

/** Ambiguous words that could be a country OR something else. */
const AMBIGUOUS_COUNTRY_NAMES = new Set(["georgia"]);

const COUNTRY_NAME_LIST = [
  "afghanistan", "albania", "algeria", "andorra", "angola", "argentina",
  "armenia", "australia", "austria", "azerbaijan", "bahamas", "bahrain",
  "bangladesh", "belarus", "belgium", "belize", "benin", "bhutan", "bolivia",
  "bosnia and herzegovina", "botswana", "brazil", "brunei", "bulgaria",
  "burkina faso", "burundi", "cambodia", "cameroon", "canada", "chad",
  "chile", "china", "colombia", "costa rica", "croatia", "cyprus",
  "czech republic", "czechia", "denmark", "djibouti", "dominica",
  "dominican republic", "ecuador", "egypt", "el salvador", "estonia",
  "ethiopia", "fiji", "finland", "france", "gabon", "germany", "ghana",
  "greece", "guatemala", "guyana", "haiti", "honduras", "hungary",
  "iceland", "india", "indonesia", "iran", "iraq", "ireland", "israel",
  "italy", "jamaica", "japan", "jordan", "kazakhstan", "kenya", "kuwait",
  "kyrgyzstan", "laos", "latvia", "lebanon", "libya", "liechtenstein",
  "lithuania", "luxembourg", "madagascar", "malawi", "malaysia", "maldives",
  "mali", "malta", "mauritius", "mexico", "moldova", "monaco", "mongolia",
  "montenegro", "morocco", "mozambique", "myanmar", "namibia", "nepal",
  "netherlands", "new zealand", "nicaragua", "niger", "nigeria",
  "north macedonia", "norway", "oman", "pakistan", "palestine", "panama",
  "papua new guinea", "paraguay", "peru", "philippines", "poland", "portugal",
  "qatar", "romania", "russia", "saudi arabia", "senegal", "serbia",
  "singapore", "slovakia", "slovenia", "somalia", "south africa",
  "south korea", "south sudan", "spain", "sri lanka", "sudan", "suriname",
  "sweden", "switzerland", "syria", "taiwan", "tajikistan", "tanzania",
  "thailand", "tunisia", "turkey", "turkmenistan", "uganda", "ukraine",
  "united arab emirates", "united kingdom", "united states",
  "united states of america", "uruguay", "uzbekistan", "venezuela",
  "vietnam", "zambia", "zimbabwe",
  // Universally written short forms + the UK nations employers publish.
  "usa", "uk", "uae", "holland", "britain", "england", "scotland", "wales",
  "northern ireland",
] as const;

const COUNTRY_NAMES = new Set<string>(COUNTRY_NAME_LIST);

/* ------------------------------------------------------------------ */
/* Country codes                                                       */
/* ------------------------------------------------------------------ */

/**
 * Short tokens that ARE countries even though they are only 2–4 letters.
 *
 * A short trailing token is ambiguous: "NY"/"KA"/"NSW" are subdivisions, but
 * "USA"/"IND"/"UK" are countries — dropping the latter loses a country the
 * source explicitly published. Tokens in this allowlist (ISO alpha-3 plus the
 * universally written short forms "UK", "US", "UAE") are promoted; every other
 * short token stays in `location_text` verbatim — never promoted, never
 * invented. ISO alpha-2 is deliberately absent: "CA"/"IN"/"OR" collide with
 * US state abbreviations.
 */
const COUNTRY_CODES = new Set([
  "UK", "US", "UAE",
  "AGO", "ARE", "ARG", "AUS", "AUT", "BGD", "BEL", "BGR", "BOL", "BRA",
  "CAN", "CHE", "CHL", "CHN", "CMR", "COL", "CIV", "COD", "CRI", "CUB",
  "CZE", "DEU", "DNK", "DOM", "DZA", "ECU", "EGY", "ESP", "EST", "ETH",
  "FIN", "FRA", "GBR", "GHA", "GRC", "GTM", "HKG", "HND", "HRV", "HUN",
  "IDN", "IND", "IRL", "IRN", "IRQ", "ISR", "ITA", "JAM", "JOR", "JPN",
  "KEN", "KOR", "KWT", "LBN", "LKA", "LTU", "LVA", "MAR", "MLT", "MOZ",
  "MEX", "MYS", "NGA", "NIC", "NLD", "NOR", "NZL", "OMN", "PAK", "PAN",
  "PER", "PHL", "POL", "PRT", "PRY", "QAT", "ROU", "SAU", "SEN", "SGP",
  "SLV", "SVK", "SVN", "SWE", "THA", "TTO", "TUN", "TUR", "TWN", "UGA",
  "UKR", "URY", "UZB", "VEN", "VNM", "ZAF", "ZMB", "ZWE",
]);

/* ------------------------------------------------------------------ */
/* Regions (subdivisions that map to exactly one country)              */
/* ------------------------------------------------------------------ */

/**
 * Known states / provinces / national subdivisions → the country they belong
 * to. Used so "Bengaluru, Karnataka" (no country published) can honestly
 * report India instead of leaving the country unknown — and so a state is
 * never mistaken for a country.
 */
const REGION_COUNTRY = new Map<string, string>(
  (
    [
      // India — states and union territories
      ["andhra pradesh", "India"],
      ["arunachal pradesh", "India"],
      ["assam", "India"],
      ["bihar", "India"],
      ["chandigarh", "India"],
      ["chhattisgarh", "India"],
      ["dadra and nagar haveli", "India"],
      ["daman and diu", "India"],
      ["delhi", "India"],
      ["goa", "India"],
      ["gujarat", "India"],
      ["haryana", "India"],
      ["himachal pradesh", "India"],
      ["jammu and kashmir", "India"],
      ["jharkhand", "India"],
      ["karnataka", "India"],
      ["kerala", "India"],
      ["ladakh", "India"],
      ["lakshadweep", "India"],
      ["madhya pradesh", "India"],
      ["maharashtra", "India"],
      ["manipur", "India"],
      ["meghalaya", "India"],
      ["mizoram", "India"],
      ["nagaland", "India"],
      ["odisha", "India"],
      ["puducherry", "India"],
      ["punjab", "India"],
      ["rajasthan", "India"],
      ["sikkim", "India"],
      ["tamil nadu", "India"],
      ["telangana", "India"],
      ["tripura", "India"],
      ["uttar pradesh", "India"],
      ["uttarakhand", "India"],
      ["west bengal", "India"],
      // United States — states and the federal district
      ["alabama", "United States"],
      ["alaska", "United States"],
      ["arizona", "United States"],
      ["arkansas", "United States"],
      ["california", "United States"],
      ["colorado", "United States"],
      ["connecticut", "United States"],
      ["delaware", "United States"],
      ["district of columbia", "United States"],
      ["florida", "United States"],
      ["hawaii", "United States"],
      ["idaho", "United States"],
      ["illinois", "United States"],
      ["indiana", "United States"],
      ["iowa", "United States"],
      ["kansas", "United States"],
      ["kentucky", "United States"],
      ["louisiana", "United States"],
      ["maine", "United States"],
      ["maryland", "United States"],
      ["massachusetts", "United States"],
      ["michigan", "United States"],
      ["minnesota", "United States"],
      ["mississippi", "United States"],
      ["missouri", "United States"],
      ["montana", "United States"],
      ["nebraska", "United States"],
      ["nevada", "United States"],
      ["new hampshire", "United States"],
      ["new jersey", "United States"],
      ["new mexico", "United States"],
      ["new york", "United States"],
      ["north carolina", "United States"],
      ["north dakota", "United States"],
      ["ohio", "United States"],
      ["oklahoma", "United States"],
      ["oregon", "United States"],
      ["pennsylvania", "United States"],
      ["rhode island", "United States"],
      ["south carolina", "United States"],
      ["south dakota", "United States"],
      ["tennessee", "United States"],
      ["texas", "United States"],
      ["utah", "United States"],
      ["vermont", "United States"],
      ["virginia", "United States"],
      ["washington", "United States"],
      ["west virginia", "United States"],
      ["wisconsin", "United States"],
      ["wyoming", "United States"],
      // United Kingdom nations
      ["england", "United Kingdom"],
      ["scotland", "United Kingdom"],
      ["wales", "United Kingdom"],
      ["northern ireland", "United Kingdom"],
      // Canada — provinces and territories
      ["alberta", "Canada"],
      ["british columbia", "Canada"],
      ["manitoba", "Canada"],
      ["new brunswick", "Canada"],
      ["newfoundland and labrador", "Canada"],
      ["northwest territories", "Canada"],
      ["nova scotia", "Canada"],
      ["nunavut", "Canada"],
      ["ontario", "Canada"],
      ["prince edward island", "Canada"],
      ["quebec", "Canada"],
      ["saskatchewan", "Canada"],
      ["yukon", "Canada"],
      // Australia — states and territories
      ["australian capital territory", "Australia"],
      ["new south wales", "Australia"],
      ["northern territory", "Australia"],
      ["queensland", "Australia"],
      ["south australia", "Australia"],
      ["tasmania", "Australia"],
      ["victoria", "Australia"],
      ["western australia", "Australia"],
    ] as [string, string][]
  ).map(([region, country]) => [region.toLowerCase(), country]),
);

/* ------------------------------------------------------------------ */
/* Indian places (for India-first detection when no country is stated) */
/* ------------------------------------------------------------------ */

/** Unambiguous Indian cities — never a city name that also exists abroad. */
const INDIAN_CITIES = new Set(
  [
    "ahmedabad", "agra", "amritsar", "bengaluru", "bangalore", "bhopal",
    "bhubaneswar", "chandigarh", "chennai", "cochin", "coimbatore",
    "cuttack", "dehradun", "delhi", "new delhi", "faridabad", "ghaziabad",
    "goa", "gurgaon", "gurugram", "guwahati", "hyderabad", "indore",
    "jaipur", "jamshedpur", "kanpur", "kochi", "kolhapur", "kolkata",
    "calcutta", "kozhikode", "lucknow", "madurai", "mangalore", "mangaluru",
    "manipal", "mumbai", "bombay", "navi mumbai", "mysore", "mysuru",
    "nagpur", "noida", "greater noida", "patna", "pune", "raipur",
    "ranchi", "surat", "thane", "tirupati", "thrissur", "tiruchirappalli",
    "thiruvananthapuram", "trivandrum", "tirunelveli", "varanasi",
    "vijayawada", "visakhapatnam", "vadodara", "warangal",
  ].map((c) => c.toLowerCase()),
);

/* ------------------------------------------------------------------ */
/* Precompiled matchers                                                */
/* ------------------------------------------------------------------ */

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Any token that proves the text refers to India (country, state, city). */
const INDIA_TERMS = [
  ...new Set([
    "india",
    ...INDIAN_CITIES,
    ...[...REGION_COUNTRY.entries()]
      .filter(([, country]) => country === "India")
      .map(([region]) => region),
  ]),
].sort((a, b) => b.length - a.length);

const INDIA_RE = new RegExp(
  `\\b(?:${INDIA_TERMS.map(escapeRegExp).join("|")})\\b`,
  "i",
);

/** Known country names, matched rightmost-first so "City, Country" wins. */
const COUNTRY_NAME_PATTERNS = COUNTRY_NAME_LIST
  .filter((name) => !AMBIGUOUS_COUNTRY_NAMES.has(name))
  .map((name) => ({ name, pattern: new RegExp(`\\b${escapeRegExp(name)}\\b`, "i") }));

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

function squashPart(part: string): string {
  return part.trim().replace(/\s+/g, " ");
}

/**
 * True when a single location segment may honestly be reported as a country:
 * a known full country name or an allowlisted ISO alpha-3 / short code.
 * Ambiguous names and postal digits are rejected.
 */
export function isKnownCountryToken(part: string): boolean {
  const value = squashPart(part);
  if (!value || /[0-9]/.test(value)) return false;
  const lower = value.toLowerCase();
  if (AMBIGUOUS_COUNTRY_NAMES.has(lower)) return false;
  if (COUNTRY_NAMES.has(lower)) return true;
  return COUNTRY_CODES.has(value.toUpperCase());
}

/**
 * The country a known region belongs to, or null when the segment is not a
 * region we can map with certainty ("KA", "Austin", "Georgia" → null).
 */
export function countryForRegion(part: string): string | null {
  const value = squashPart(part).toLowerCase();
  if (!value || AMBIGUOUS_COUNTRY_NAMES.has(value)) return null;
  return REGION_COUNTRY.get(value) ?? null;
}

/** True when the text refers to India (country name, Indian state or city). */
export function isIndiaPlace(text: string): boolean {
  return INDIA_RE.test(text);
}

/**
 * Canonical display casing for a known country name ("india" → "India",
 * "united states of america" → "United States of America", "usa" → "USA").
 * The name lists are stored lowercase for matching; country fields are
 * reported the way people write them.
 */
const SMALL_COUNTRY_WORDS = new Set(["of", "and", "the"]);

function displayCountryName(lower: string): string {
  if (lower.length <= 3) return lower.toUpperCase(); // usa, uk, uae
  return lower
    .split(" ")
    .map((word, index) =>
      index > 0 && SMALL_COUNTRY_WORDS.has(word)
        ? word
        : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(" ");
}

/**
 * Rightmost known country name in a free-text location, else null.
 * Used only as a last resort when no single segment is a known country
 * (e.g. "Bengaluru India" without a comma). Reported with canonical casing.
 */
export function countryFromText(text: string): string | null {
  let best: { name: string; index: number } | null = null;
  for (const { name, pattern } of COUNTRY_NAME_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const index = match.index ?? 0;
    if (!best || index > best.index || (index === best.index && name.length > best.name.length)) {
      best = { name, index };
    }
  }
  return best ? displayCountryName(best.name) : null;
}
