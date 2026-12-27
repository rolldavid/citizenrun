// Illinois county clerk JSONP elected-officials feed reader for Will County and Macoupin County.
// Both county clerks serve the same public voter-app endpoint:
//   GET https://<host>/ce/mobile/seam/resource/rest/voter/getelectedofficials?lang=en-US&callback=cb
//
// Guards enforced strictly:
// 1. Empty holder guard: an empty/blank holder cell can be either a genuine vacancy or a row that
//    was never typed in. Never assume vacant and never invent a name; skip empty/placeholder rows.
// 2. Kind-first matching guard: library, park, fire, water, sanitary, college, and regional school
//    trustee districts frequently share names with cities or villages (e.g., Joliet Park District
//    vs. City of Joliet; Brighton Memorial Library District vs. Village of Brighton). Always
//    classify the jurisdiction kind first from vrSystemCode, jurisdictionLevel, and district
//    service cues, and preserve special-district service suffixes so a special district never
//    lands on a municipality or vice versa.
// 3. Date & scope guard: keep only elected local rows whose nextElectionDate is valid, strictly
//    after readOn, and in 2027 or later. Skip federal, state, judicial, precinct committee,
//    multi-township assessment, appointed/contracted, hidden, and archived rows.
// 4. Zero-PII guard: stream transiently in memory, never call getelectedofficial?officeId=, strip
//    HTML tags, and filter through cleanRows (rowCarriesContact === false).
import { IsoDateSchema } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { cleanHolder, normalizeParty, streamTransient } from './batch23-shared.ts';
import { byteOrder } from './pdf-roster-helpers.ts';
import { cleanRows, countsOf, directoryRow, readFailure, withoutContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['il-will-clerk-feed', 'il-macoupin-clerk-feed'] as const;

export type IlClerkFeedId = (typeof SOURCE_IDS)[number];

export const WILL_CLERK_FEED_URL =
  'https://www.willcountyclerk.gov/ce/mobile/seam/resource/rest/voter/getelectedofficials?lang=en-US&callback=cb';

export const MACOUPIN_CLERK_FEED_URL =
  'https://www.macoupinvotes.gov/ce/mobile/seam/resource/rest/voter/getelectedofficials?lang=en-US&callback=cb';

export const IL_WILL_CLERK_FEED: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IL',
  name: 'Will County Clerk — Elected Officials JSON Feed',
  publisher: 'Will County Clerk',
  url: WILL_CLERK_FEED_URL,
  hosts: ['www.willcountyclerk.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://soesoftware.com/privacy-policy/',
    sentence:
      'Election data and other information provided by government clients remain under the ownership and control of the respective election offices; no restriction on automated reading.',
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'party',
    'termYears',
    'electionMonth',
    'electionYears',
    'selection',
  ],
  notes:
    'Streams Will County Clerk voter-app JSONP elected-officials feed transiently, skipping empty/unentered holders, party committees, appointed rows, and pre-2027 dates while classifying jurisdiction kind before unit matching.',
};

export const IL_MACOUPIN_CLERK_FEED: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'IL',
  name: 'Macoupin County Clerk — Elected Officials JSON Feed',
  publisher: 'Macoupin County Clerk',
  url: MACOUPIN_CLERK_FEED_URL,
  hosts: ['www.macoupinvotes.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'party',
    'termYears',
    'electionMonth',
    'electionYears',
    'selection',
  ],
  notes:
    'Streams Macoupin County Clerk voter-app JSONP elected-officials feed transiently, skipping empty/unentered holders, party committees, appointed rows, and pre-2027 dates while classifying jurisdiction kind before unit matching.',
};

export const IL_CLERK_FEED_SOURCES = [IL_WILL_CLERK_FEED, IL_MACOUPIN_CLERK_FEED] as const;

export type IlClerkFeedConfig = {
  readonly key: IlClerkFeedId;
  readonly county: string;
  readonly url: string;
};

export const IL_CLERK_FEED_CONFIGS: readonly IlClerkFeedConfig[] = [
  { key: SOURCE_IDS[0], county: 'Will', url: WILL_CLERK_FEED_URL },
  { key: SOURCE_IDS[1], county: 'Macoupin', url: MACOUPIN_CLERK_FEED_URL },
];

export type RawClerkOfficeHolder = {
  readonly ballotDisplay?: string | null | undefined;
  readonly archive?: boolean | null | undefined;
  readonly politicalParty?: { readonly name?: string | null | undefined } | null | undefined;
};

export type RawClerkOffice = {
  readonly title?: string | null | undefined;
  readonly designationName?: string | null | undefined;
  readonly termLength?: number | string | null | undefined;
  readonly nextElectionDate?: string | null | undefined;
  readonly postAtVacant?: boolean | null | undefined;
  readonly hideOnWebpage?: boolean | null | undefined;
  readonly archive?: boolean | null | undefined;
  readonly district?: { readonly vrSystemCode?: string | null | undefined } | null | undefined;
  readonly officeHolder?: RawClerkOfficeHolder | null | undefined;
};

export type RawClerkDistrict = {
  readonly name?: string | null | undefined;
  readonly jurisdictionLevel?: string | null | undefined;
  readonly vrSystemCode?: string | null | undefined;
  readonly offices?: readonly RawClerkOffice[] | null | undefined;
};

export type RawClerkFeedPayload = {
  readonly districts?: readonly RawClerkDistrict[] | null | undefined;
};

export type ClassifiedClerkUnit = {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
  readonly seatFromDistrict: string | null;
  readonly specialFamily:
    | 'library'
    | 'park'
    | 'fire'
    | 'water'
    | 'sanitary'
    | 'college'
    | 'regional_school_trustees'
    | 'other'
    | null;
};

export type ClerkFeedParseStats = {
  readonly emitted: number;
  readonly skippedEmptyHolder: number;
  readonly skippedStaleOrUndated: number;
  readonly skippedAppointedOrExcluded: number;
  readonly skippedHiddenOrArchived: number;
  readonly skippedUnclassified: number;
};

const MIN_NEXT_VOTE_ISO = '2027-01-01';

const MONTHS: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const EXCLUDED_LEVEL =
  /^(?:federal|state|judicial(?:\s+and\s+proposition)?|precinct\s+committee\w*|party(?:\s+committee)?)$/iu;

const EXCLUDED_DISTRICT =
  /\b(?:precinct\s+committee\w*|central\s+committee|appointed\s+county\s+officers?|multi[-\s]?township\s+assessment|judicial\s+circuit|appellate|supreme\s+court|u\.?s\.?\s+(?:senate|house|representative)|congressional|state\s+(?:senate|representative)|general\s+assembly)\b/iu;

const EXCLUDED_TITLE =
  /(?:\(\s*(?:appointed|contracted|non[-\s]?elected)\s*\)|\b(?:appointed|contracted|precinct\s+committee\w*|state\s+central\s+committee|animal\s+control|probation\s+officer|emergency\s+management|emergency\s+telephone|public\s+defender|chief\s+court\s+services|administrator|superintendent\s+of\s+highways|chief\s+of\s+police|police\s+chief|fire\s+chief|city\s+manager|village\s+manager|business\s+manager|county\s+engineer|corporation\s+counsel|village\s+attorney|city\s+attorney|director|coordinator)\b)/iu;

const PLACEHOLDER_HOLDER =
  /^(?:vacant|vacancy|position\s+vacant|open|open\s+seat|unfilled|none|n\/a|na|tbd|to\s+be\s+determined|no\s+candidate|no\s+officeholder|no\s+incumbent|pending|unknown|[–—-]+)$/iu;

const SPECIAL_DISTRICT_CUES: readonly (readonly [RegExp, ClassifiedClerkUnit['specialFamily']])[] =
  [
    [/\blibrar(?:y|ies)\b/iu, 'library'],
    [/\bpark\s+district\b|\bforest\s+preserve\b|\bconservation\s+district\b/iu, 'park'],
    [/\bfire\s+protection\b|\bfire\s+district\b/iu, 'fire'],
    [/\bwater\s+(?:district|commission|reclamation|authority)\b/iu, 'water'],
    [/\bsanitary\s+district\b|\bsewer\s+district\b/iu, 'sanitary'],
    [/\bcommunity\s+college\b|\bjunior\s+college\b|\bcollege\s+district\b/iu, 'college'],
    [/\bregional\s+board\s+of\s+school\s+trustees\b/iu, 'regional_school_trustees'],
  ];

const SPECIAL_VR_CODES: Readonly<Record<string, ClassifiedClerkUnit['specialFamily']>> = {
  LI: 'library',
  PK: 'park',
  FI: 'fire',
  WR: 'water',
  SN: 'sanitary',
  JC: 'college',
  ED: 'regional_school_trustees',
};

const SCHOOL_VR_CODES = new Set(['SC', 'SU', 'HS']);
const MUNICIPAL_VR_CODES = new Set(['CI', 'WD', 'MU', 'VL']);
const TOWNSHIP_VR_CODES = new Set(['TW']);
const COUNTY_VR_CODES = new Set(['CB', 'CO']);

const SCHOOL_DISTRICT_CUE =
  /\b(?:school\s+district|community\s+unit\s+school|community\s+consolidated|consolidated\s+school|unit\s+school|high\s+school\s+district|elementary\s+school|grade\s+school|cusd|ccsd|hsd|esd|sd\s*#?\s*\d+)\b/iu;

const GENERIC_GROUP_DISTRICT =
  /^(?:elementary\s+school\s+districts?|high\s+school\s+districts?|unit\s+school\s+districts?|school\s+districts?|county\s+mayors?|municipalities|cities\s+and\s+villages|townships|special\s+districts?|library\s+districts?|park\s+districts?|fire\s+districts?)$/iu;

/** Removes HTML tags and decodes common HTML entities in clerk feed fields. */
export function stripFeedHtml(raw: string): string {
  return words(
    raw
      .replace(/<[^>]+>/gu, ' ')
      .replace(/&amp;/giu, '&')
      .replace(/&#39;|&apos;/giu, "'")
      .replace(/&quot;/giu, '"')
      .replace(/&nbsp;/giu, ' '),
  );
}

/**
 * Unwraps a SOE/Clarity JSONP callback envelope (`cb(...)`, `null(...)`, etc.) or plain JSON text.
 * Returns null if the body is empty, looks like an HTML error/challenge page, or fails JSON parse.
 */
export function unwrapJsonp(raw: string): RawClerkFeedPayload | null {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.startsWith('<')) return null;

  let jsonText = trimmed;
  const wrapped = trimmed.match(/^(?:[A-Za-z_$][A-Za-z0-9_$.]*|null)\s*\(([\s\S]*)\)\s*;?$/u);
  if (wrapped?.[1] !== undefined) {
    jsonText = wrapped[1].trim();
  }
  if (!jsonText.startsWith('{')) return null;

  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Parses a clerk feed `nextElectionDate` such as `"Apr 6, 2027 12:00:00 AM"` or `"2027-04-06"`
 * into a strict `YYYY-MM-DD` ISO date string. Returns null when missing or unparseable.
 */
export function parseClerkNextElectionDate(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const text = stripFeedHtml(raw);
  if (text === '') return null;

  const iso = text.match(/^(\d{4}-\d{2}-\d{2})\b/u);
  if (iso?.[1] !== undefined && IsoDateSchema.safeParse(iso[1]).success) {
    return iso[1];
  }

  const mdy = text.match(/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})\b/u);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const month = MONTHS[mdy[1].toLowerCase()];
    if (month === undefined) return null;
    const day = mdy[2].padStart(2, '0');
    const candidate = `${mdy[3]}-${month}-${day}`;
    return IsoDateSchema.safeParse(candidate).success ? candidate : null;
  }

  const slash = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/u);
  if (slash?.[1] !== undefined && slash[2] !== undefined && slash[3] !== undefined) {
    const candidate = `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
    return IsoDateSchema.safeParse(candidate).success ? candidate : null;
  }

  return null;
}

/**
 * Returns true only when `nextVoteIso` is a valid ISO date in 2027 or later AND strictly after
 * `readOn`, dropping stale historical elections (e.g. 2015–2026) and expired rows.
 */
export function isNextElectionCurrent(nextVoteIso: string | null, readOn: string): boolean {
  if (nextVoteIso === null) return false;
  if (!IsoDateSchema.safeParse(nextVoteIso).success || !IsoDateSchema.safeParse(readOn).success) {
    return false;
  }
  return nextVoteIso >= MIN_NEXT_VOTE_ISO && nextVoteIso > readOn;
}

function detectSpecialFamily(
  name: string,
  vrCode: string | null,
): ClassifiedClerkUnit['specialFamily'] {
  if (vrCode !== null) {
    const byCode = SPECIAL_VR_CODES[vrCode];
    if (byCode !== undefined) return byCode;
  }
  for (const [pattern, family] of SPECIAL_DISTRICT_CUES) {
    if (pattern.test(name)) return family;
  }
  return null;
}

function normalizeMunicipalDistrictName(rawName: string): {
  readonly name: string;
  readonly kind: 'city' | 'village' | 'town';
  readonly seat: string | null;
} {
  let working = words(rawName);
  let seat: string | null = null;

  const wardMatch = working.match(/\bWard\s+#?\s*(\d+[A-Za-z]?)\b/iu);
  if (wardMatch?.[1] !== undefined) {
    seat = `Ward ${wardMatch[1]}`;
    working = words(working.replace(/\s*,?\s*\bWard\s+#?\s*\d+[A-Za-z]?\b.*$/iu, ''));
  }

  let kind: 'city' | 'village' | 'town' = 'city';
  if (/^Village\s+of\s+/iu.test(working) || /\bVillage$/iu.test(working)) {
    kind = 'village';
    working = words(working.replace(/^Village\s+of\s+/iu, '').replace(/\s+Village$/iu, ''));
  } else if (/^Town\s+of\s+/iu.test(working) || /\bTown$/iu.test(working)) {
    kind = 'town';
    working = words(working.replace(/^Town\s+of\s+/iu, '').replace(/\s+Town$/iu, ''));
  } else {
    working = words(working.replace(/^City\s+of\s+/iu, '').replace(/\s+City$/iu, ''));
  }

  return { name: working, kind, seat };
}

function extractBodyFromGenericTitle(
  officeTitle: string,
  jurisdictionLevel: string,
): { readonly unitName: string; readonly cleanTitle: string } | null {
  const dash = officeTitle.match(/^(.+?)\s*[-–:]\s*(.+)$/u);
  if (dash?.[1] !== undefined && dash[2] !== undefined) {
    const left = words(dash[1]);
    const right = words(dash[2]);
    if (left.length >= 3 && right.length >= 3) {
      if (/\b(?:school|district|library|park|fire|city|village|township|college)\b/iu.test(left)) {
        return { unitName: left, cleanTitle: right };
      }
      if (/\b(?:school|district|library|park|fire|city|village|township|college)\b/iu.test(right)) {
        return { unitName: right, cleanTitle: left };
      }
    }
  }
  const mayorOf = officeTitle.match(/^(Mayor|President)\s+(?:of\s+)?(?:the\s+)?(.+)$/iu);
  if (
    mayorOf?.[1] !== undefined &&
    mayorOf[2] !== undefined &&
    /mayor|city|village|municipal/iu.test(jurisdictionLevel)
  ) {
    return { unitName: words(mayorOf[2]), cleanTitle: words(mayorOf[1]) };
  }
  return null;
}

/**
 * Kind-first jurisdiction classifier for Illinois county clerk feeds.
 *
 * Always determines the jurisdiction kind BEFORE any name normalization so that library, park,
 * fire, water, sanitary, college, and regional school trustee districts can NEVER land on a city
 * or village that shares the same base place name (e.g., "Joliet Park District" vs "City of Joliet").
 */
export function classifyIlClerkDistrict(
  rawDistrictName: string,
  rawJurisdictionLevel: string | null | undefined,
  rawVrSystemCode: string | null | undefined,
  countyName: string,
  rawOfficeTitle: string,
): ClassifiedClerkUnit | null {
  const level = stripFeedHtml(rawJurisdictionLevel ?? '');
  let districtName = stripFeedHtml(rawDistrictName);
  const vrCode = rawVrSystemCode ? words(rawVrSystemCode).toUpperCase() : null;
  const officeTitle = stripFeedHtml(rawOfficeTitle);

  if (districtName === '') return null;
  if (EXCLUDED_LEVEL.test(level) || EXCLUDED_DISTRICT.test(districtName)) return null;

  // Generic container districts ("Elementary School Districts", "County Mayors"): derive body from title.
  if (GENERIC_GROUP_DISTRICT.test(districtName)) {
    const extracted = extractBodyFromGenericTitle(officeTitle, `${level} ${districtName}`);
    if (extracted === null) return null;
    districtName = extracted.unitName;
  }

  // 1. Special districts FIRST (library, park, fire, water, sanitary, college, regional school trustees).
  // Check explicit special-district vrSystemCode and service-noun cues BEFORE municipality matching
  // so a library or park district named after a city NEVER resolves as a city/village.
  const specialFamily = detectSpecialFamily(districtName, vrCode);
  if (specialFamily !== null) {
    return {
      name: districtName,
      kind: 'special_district',
      seatFromDistrict: null,
      specialFamily,
    };
  }
  if (/^special\s+district$/iu.test(level)) {
    return {
      name: districtName,
      kind: 'special_district',
      seatFromDistrict: null,
      specialFamily: 'other',
    };
  }

  // 2. School districts (by vrSystemCode, jurisdictionLevel, or district name cue).
  if (
    (vrCode !== null && SCHOOL_VR_CODES.has(vrCode)) ||
    /^school\s+district$/iu.test(level) ||
    SCHOOL_DISTRICT_CUE.test(districtName)
  ) {
    return {
      name: districtName,
      kind: 'school_district',
      seatFromDistrict: null,
      specialFamily: null,
    };
  }

  // 3. County offices and county board.
  if (
    (vrCode !== null && COUNTY_VR_CODES.has(vrCode)) ||
    /^county$/iu.test(level) ||
    /^(?:countywide\s+officials?|board\s+members?|county\s+board)$/iu.test(districtName) ||
    new RegExp(`^${countyName}\\s+county(?:\\s+board(?:\\s+district\\s+\\d+)?)?$`, 'iu').test(
      districtName,
    )
  ) {
    const distMatch = districtName.match(/\bDistrict\s+#?\s*(\d+[A-Za-z]?)\b/iu);
    return {
      name: countyName,
      kind: 'county',
      seatFromDistrict: distMatch?.[1] !== undefined ? `District ${distMatch[1]}` : null,
      specialFamily: null,
    };
  }

  // 4. Townships.
  if (
    (vrCode !== null && TOWNSHIP_VR_CODES.has(vrCode)) ||
    /^township$/iu.test(level) ||
    /\btownship$/iu.test(districtName)
  ) {
    const cleanTwp = words(
      districtName.replace(/^Township\s+of\s+/iu, '').replace(/\s+Township$/iu, ''),
    );
    if (cleanTwp === '') return null;
    return {
      name: cleanTwp,
      kind: 'township',
      seatFromDistrict: null,
      specialFamily: null,
    };
  }

  // 5. Municipalities (cities, villages, towns).
  if (
    (vrCode !== null && MUNICIPAL_VR_CODES.has(vrCode)) ||
    /^(?:city\s+and\s+village|city|village|municipality|municipal)$/iu.test(level) ||
    /^(?:City|Village|Town)\s+of\s+/iu.test(districtName) ||
    /\bWard\s+#?\s*\d+/iu.test(districtName)
  ) {
    const muni = normalizeMunicipalDistrictName(districtName);
    if (muni.name === '') return null;
    return {
      name: muni.name,
      kind: muni.kind,
      seatFromDistrict: muni.seat,
      specialFamily: null,
    };
  }

  return null;
}

function normalizeClerkOffice(
  unit: ClassifiedClerkUnit,
  rawTitle: string,
  rawDesignation: string,
): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly role: string | null;
} | null {
  const title = stripFeedHtml(rawTitle);
  const designation = stripFeedHtml(rawDesignation);
  if (title === '' || EXCLUDED_TITLE.test(title)) return null;

  let seat = unit.seatFromDistrict;
  if (seat === null && designation !== '') {
    if (/^(?:District|Ward|Precinct|Seat|Subdistrict)\s+#?\s*[A-Za-z0-9]+$/iu.test(designation)) {
      seat = designation;
    } else if (/^\d+[A-Za-z]?$/u.test(designation)) {
      seat = unit.kind === 'city' ? `Ward ${designation}` : `District ${designation}`;
    }
  }

  const distInTitle = title.match(/\bDistrict\s+#?\s*(\d+[A-Za-z]?)\b/iu);
  const wardInTitle = title.match(/\bWard\s+#?\s*(\d+[A-Za-z]?)\b/iu);
  if (seat === null && distInTitle?.[1] !== undefined) seat = `District ${distInTitle[1]}`;
  if (seat === null && wardInTitle?.[1] !== undefined) seat = `Ward ${wardInTitle[1]}`;

  if (unit.kind === 'county') {
    if (/\b(?:board\s+member|county\s+board|commissioner)\b/iu.test(title)) {
      const role = /\bvice\s+chair/iu.test(title)
        ? 'Vice Chair'
        : /\bchair/iu.test(title)
          ? 'Chair'
          : null;
      return {
        officeTitle: 'County Board Member',
        bodyName: 'County Board',
        seat,
        role,
      };
    }
    if (/\bcircuit\s+clerk\b|\bclerk\s+of\s+(?:the\s+)?circuit\s+court\b/iu.test(title)) {
      return { officeTitle: 'Clerk of the Circuit Court', bodyName: null, seat: null, role: null };
    }
    if (/\bcounty\s+clerk\b/iu.test(title)) {
      return { officeTitle: 'County Clerk', bodyName: null, seat: null, role: null };
    }
    if (/\bcounty\s+treasurer\b|^treasurer$/iu.test(title)) {
      return { officeTitle: 'County Treasurer', bodyName: null, seat: null, role: null };
    }
    if (/\bsheriff\b/iu.test(title)) {
      return { officeTitle: 'Sheriff', bodyName: null, seat: null, role: null };
    }
    if (/\bcoroner\b/iu.test(title)) {
      return { officeTitle: 'Coroner', bodyName: null, seat: null, role: null };
    }
    if (/\bstate'?s\s+attorney\b/iu.test(title)) {
      return { officeTitle: "State's Attorney", bodyName: null, seat: null, role: null };
    }
    if (/\brecorder\b/iu.test(title)) {
      return { officeTitle: 'Recorder', bodyName: null, seat: null, role: null };
    }
    if (/\bauditor\b/iu.test(title)) {
      return { officeTitle: 'County Auditor', bodyName: null, seat: null, role: null };
    }
    if (/\bcounty\s+executive\b/iu.test(title)) {
      return { officeTitle: 'County Executive', bodyName: null, seat: null, role: null };
    }
    if (/\bregional\s+superintendent\b/iu.test(title)) {
      return {
        officeTitle: 'Regional Superintendent of Schools',
        bodyName: null,
        seat: null,
        role: null,
      };
    }
    return null;
  }

  if (unit.kind === 'township') {
    if (/\b(?:highway|road|hwy)\s+comm/iu.test(title)) {
      return { officeTitle: 'Highway Commissioner', bodyName: null, seat: null, role: null };
    }
    if (/\bsupervisor\b/iu.test(title)) {
      return { officeTitle: 'Supervisor', bodyName: 'Township Board', seat: null, role: null };
    }
    if (/\bclerk\b/iu.test(title)) {
      return { officeTitle: 'Township Clerk', bodyName: null, seat: null, role: null };
    }
    if (/\bassessor\b/iu.test(title)) {
      return { officeTitle: 'Assessor', bodyName: null, seat: null, role: null };
    }
    if (/\bcollector\b/iu.test(title)) {
      return { officeTitle: 'Township Collector', bodyName: null, seat: null, role: null };
    }
    if (/\btrustee\b/iu.test(title)) {
      return { officeTitle: 'Trustee', bodyName: 'Township Board', seat, role: null };
    }
    return null;
  }

  if (unit.kind === 'city' || unit.kind === 'village' || unit.kind === 'town') {
    if (/\bmayor\b/iu.test(title)) {
      return { officeTitle: 'Mayor', bodyName: null, seat: null, role: null };
    }
    if (/\bpresident\b/iu.test(title)) {
      return {
        officeTitle: unit.kind === 'village' ? 'Village President' : 'President',
        bodyName: unit.kind === 'village' ? 'Village Board' : null,
        seat: null,
        role: 'President',
      };
    }
    if (
      /\b(?:alderman|alderperson|alderwoman|council\s*(?:member|man|woman)|commissioner)\b/iu.test(
        title,
      )
    ) {
      return {
        officeTitle: 'Alderperson',
        bodyName: 'City Council',
        seat,
        role: null,
      };
    }
    if (/\btrustee\b/iu.test(title)) {
      return {
        officeTitle: unit.kind === 'village' ? 'Village Trustee' : 'Trustee',
        bodyName: unit.kind === 'village' ? 'Village Board' : 'Town Board',
        seat,
        role: null,
      };
    }
    if (/\bclerk\b/iu.test(title)) {
      return {
        officeTitle: unit.kind === 'village' ? 'Village Clerk' : 'City Clerk',
        bodyName: null,
        seat: null,
        role: null,
      };
    }
    if (/\btreasurer\b/iu.test(title)) {
      return {
        officeTitle: unit.kind === 'village' ? 'Village Treasurer' : 'City Treasurer',
        bodyName: null,
        seat: null,
        role: null,
      };
    }
    return null;
  }

  if (unit.kind === 'school_district') {
    if (/\b(?:board|member|trustee|president|secretary)\b/iu.test(title)) {
      const role = /\bvice[-\s]+president\b/iu.test(title)
        ? 'Vice President'
        : /\bpresident\b/iu.test(title)
          ? 'President'
          : /\bsecretary\b/iu.test(title)
            ? 'Secretary'
            : null;
      return {
        officeTitle: 'Board Member',
        bodyName: 'Board of Education',
        seat,
        role,
      };
    }
    return null;
  }

  // Special districts (library, park, fire, water, sanitary, college, regional school trustees).
  const role = /\bvice\s+president\b/iu.test(title)
    ? 'Vice President'
    : /\bpresident\b/iu.test(title)
      ? 'President'
      : /\bsecretary\b/iu.test(title)
        ? 'Secretary'
        : null;
  const bodyName =
    unit.specialFamily === 'park'
      ? 'Board of Park Commissioners'
      : unit.specialFamily === 'library'
        ? 'Board of Library Trustees'
        : unit.specialFamily === 'fire'
          ? 'Board of Fire Trustees'
          : unit.specialFamily === 'college'
            ? 'Board of Trustees'
            : unit.specialFamily === 'regional_school_trustees'
              ? 'Regional Board of School Trustees'
              : 'Board of Trustees';
  const officeTitle = unit.specialFamily === 'park' ? 'Park Commissioner' : 'Trustee';
  return { officeTitle, bodyName, seat, role };
}

function parseTermYears(raw: number | string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const n = typeof raw === 'number' ? raw : Number.parseInt(raw.trim(), 10);
  if (!Number.isInteger(n) || n < 1 || n > 12) return null;
  return n;
}

function isArrayOf<T>(value: readonly T[] | null | undefined): value is readonly T[] {
  return Array.isArray(value);
}

/**
 * Parses a Will or Macoupin County clerk JSONP/JSON payload into validated, contact-free
 * `DirectoryRow` records plus parse diagnostics.
 */
export function parseIlClerkFeedWithStats(
  rawBody: string,
  options: {
    readonly directory: IlClerkFeedId;
    readonly county: string;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): {
  readonly ok: boolean;
  readonly rows: DirectoryRow[];
  readonly unread: string[];
  readonly stats: ClerkFeedParseStats;
} {
  const emptyStats: ClerkFeedParseStats = {
    emitted: 0,
    skippedEmptyHolder: 0,
    skippedStaleOrUndated: 0,
    skippedAppointedOrExcluded: 0,
    skippedHiddenOrArchived: 0,
    skippedUnclassified: 0,
  };
  if (!IsoDateSchema.safeParse(options.readOn).success) {
    return { ok: false, rows: [], unread: [], stats: emptyStats };
  }

  const payload = unwrapJsonp(rawBody);
  if (payload === null || !isArrayOf(payload.districts)) {
    return { ok: false, rows: [], unread: [], stats: emptyStats };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let skippedEmptyHolder = 0;
  let skippedStaleOrUndated = 0;
  let skippedAppointedOrExcluded = 0;
  let skippedHiddenOrArchived = 0;
  let skippedUnclassified = 0;

  for (const district of payload.districts) {
    const rawDistrictName = district.name ?? '';
    const rawLevel = district.jurisdictionLevel ?? null;
    const districtVr = district.vrSystemCode ?? null;
    const offices = isArrayOf(district.offices) ? district.offices : [];

    for (const office of offices) {
      if (
        office.hideOnWebpage === true ||
        office.archive === true ||
        office.officeHolder?.archive === true
      ) {
        skippedHiddenOrArchived += 1;
        continue;
      }

      const rawTitle = stripFeedHtml(office.title ?? '');
      if (rawTitle === '' || EXCLUDED_TITLE.test(rawTitle)) {
        skippedAppointedOrExcluded += 1;
        continue;
      }

      // Guard 1 (Empty holder): An empty holder cell can be either a vacancy or a row never
      // typed in — never assume vacant and never invent a name.
      const rawHolderText = stripFeedHtml(office.officeHolder?.ballotDisplay ?? '');
      if (rawHolderText === '' || PLACEHOLDER_HOLDER.test(rawHolderText)) {
        skippedEmptyHolder += 1;
        continue;
      }

      // Require a valid future election date in 2027 or later.
      const nextVote = parseClerkNextElectionDate(office.nextElectionDate);
      if (!isNextElectionCurrent(nextVote, options.readOn) || nextVote === null) {
        skippedStaleOrUndated += 1;
        continue;
      }

      // Guard 2 (Kind-first matching): Classify jurisdiction kind before unit normalization.
      const vrCode = office.district?.vrSystemCode ?? districtVr;
      const unit = classifyIlClerkDistrict(
        rawDistrictName,
        rawLevel,
        vrCode,
        options.county,
        rawTitle,
      );
      if (unit === null) {
        if (
          EXCLUDED_LEVEL.test(stripFeedHtml(rawLevel ?? '')) ||
          EXCLUDED_DISTRICT.test(rawDistrictName)
        ) {
          skippedAppointedOrExcluded += 1;
        } else {
          skippedUnclassified += 1;
        }
        continue;
      }

      const normalizedOffice = normalizeClerkOffice(unit, rawTitle, office.designationName ?? '');
      if (normalizedOffice === null) {
        skippedAppointedOrExcluded += 1;
        continue;
      }

      const holder = cleanHolder(rawHolderText);
      if (holder === null) {
        skippedEmptyHolder += 1;
        continue;
      }

      const nextYear = Number.parseInt(nextVote.slice(0, 4), 10);
      const nextMonth = Number.parseInt(nextVote.slice(5, 7), 10);
      const termYears = parseTermYears(office.termLength);
      const party = normalizeParty(office.officeHolder?.politicalParty?.name ?? undefined);

      const dedupeKey = [
        unit.kind,
        unit.name.toLowerCase(),
        normalizedOffice.officeTitle.toLowerCase(),
        (normalizedOffice.seat ?? '').toLowerCase(),
        holder.full.toLowerCase(),
      ].join('|');
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const seatSegment = normalizedOffice.seat !== null ? ` (${normalizedOffice.seat})` : '';
      const quote = words(
        `${unit.name} | ${normalizedOffice.officeTitle}${seatSegment} | ${holder.full} | Next election ${nextVote}`,
      );

      rows.push(
        directoryRow({
          directory: options.directory,
          unit: {
            state: 'IL',
            county: options.county,
            kind: unit.kind,
            name: unit.name,
          },
          officeTitle: normalizedOffice.officeTitle,
          bodyName: normalizedOffice.bodyName,
          seat: normalizedOffice.seat,
          holder,
          role: normalizedOffice.role,
          party,
          termYears,
          selection: 'elected',
          electionMonth: nextMonth,
          electionYears: [nextYear],
          sourceUrl: options.sourceUrl,
          quote,
          readOn: options.readOn,
        }),
      );
    }
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.kind ?? '', b.unit.kind ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  const clean = cleanRows(rows);
  return {
    ok: true,
    rows: clean.rows,
    unread: withoutContact(unread),
    stats: {
      emitted: clean.rows.length,
      skippedEmptyHolder,
      skippedStaleOrUndated,
      skippedAppointedOrExcluded,
      skippedHiddenOrArchived,
      skippedUnclassified,
    },
  };
}

/** Parses one Will or Macoupin clerk JSONP feed into a `DirectoryRead`. */
export function parseIlClerkFeed(
  rawBody: string,
  options: {
    readonly directory: IlClerkFeedId;
    readonly county: string;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): DirectoryRead {
  const parsed = parseIlClerkFeedWithStats(rawBody, options);
  if (!parsed.ok || parsed.rows.length === 0) {
    return { kind: 'format', directory: options.directory, url: options.sourceUrl };
  }
  return {
    kind: 'ok',
    directory: options.directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, 0, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}

/** Streams and parses one Illinois county clerk elected-officials JSONP feed via `ctx.fetcher`. */
export async function readIlClerkFeed(
  ctx: RunContext,
  config: IlClerkFeedConfig,
): Promise<DirectoryRead> {
  const file = await streamTransient(ctx, config.url, 'IL', 12_000_000);
  if (file.kind !== 'ok') return readFailure(config.key, file);
  const text = new TextDecoder('utf-8').decode(file.bytes);
  return parseIlClerkFeed(text, {
    directory: config.key,
    county: config.county,
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
}

/** Reader entries for Will and Macoupin County clerk feeds, wired into `readers/il.ts`. */
export const IL_CLERK_FEED_READERS: readonly (readonly [
  string,
  (ctx: RunContext) => Promise<DirectoryRead>,
])[] = IL_CLERK_FEED_CONFIGS.map((cfg) => [cfg.key, (ctx) => readIlClerkFeed(ctx, cfg)]);
