// Open the old seat of a verified current incumbent who is certified and seated in a different
// incompatible office, strictly on or after the new office's statutory/cited start date.
// Enforces strict person identity matching, geographic/identity corroboration, state dual-office
// compatibility guards, and pre-start-date holds. Pure.
import { nameKeyReadings, parseName } from '@citizenrun/shared';
import type { BOffice, FieldMetaRow, NameParts } from '@citizenrun/shared';
import { suffixesConflict } from '../../sources/state-local-rosters/party-table.ts';
import { DERIVE_STAGE, bump, byteOrder, proofEvidence } from './output.ts';
import type { Counts, DerivedFact } from './output.ts';

/** Geographic scope metadata for an office, used to corroborate cross-office person identity. */
export type OfficeGeo = {
  readonly state: string;
  readonly jurisdictionKey: string;
  readonly jurisdictionKind?: string | null;
  readonly countyGeoid?: string | null;
  /** Additional county GEOIDs overlapped by a multi-county legislative/congressional district. */
  readonly countyGeoids?: readonly string[];
  readonly parentJurisdictionKey?: string | null;
};

export type VerifiedIncompatibilityRule = {
  readonly id: string;
  /** Two-letter state code, or `'US'` for federal-to-federal constitutional rules only. */
  readonly state: string;
  readonly officeTypesA: readonly string[];
  readonly officeTypesB: readonly string[];
  readonly sameJurisdiction?: boolean;
  readonly citation: string;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type OfficeCompatibilityResult =
  | {
      readonly incompatible: true;
      readonly citation: string;
      readonly sourceUrl?: string | null;
      readonly quote?: string | null;
    }
  | { readonly incompatible: false; readonly review: boolean; readonly reason: string };

export type SeatedWinClaim = {
  readonly officeKey: string;
  readonly personKey: string;
  /** Source key of the underlying officeholder row when `resultKey` is null (sourced-only move). */
  readonly holderKey?: string | null;
  readonly name: string;
  readonly parts: NameParts;
  readonly readings: readonly string[];
  readonly party: string | null;
  readonly electionDate: string;
  /** Statutory/cited start date of the new office (or sourced `since` for canonical-key moves). */
  readonly startDate: string;
  readonly startBasis:
    'cited_term_start' | 'window_start' | 'result_takes_office_on' | 'sourced_since';
  /** `'seated'` when `today >= startDate`; `'pending'` when `today < startDate`. */
  readonly status: 'seated' | 'pending';
  readonly resultKey: string | null;
  readonly sourceUrl: string | null;
  readonly quote: string;
  readonly checkedAt: string;
};

export type IncumbentSeat = {
  readonly source: 'sourced' | 'derived';
  readonly holderKey: string;
  readonly officeKey: string;
  readonly personKey: string;
  /** Normalized winner key used to drop a vacated derived holder from `stackedWinners`. */
  readonly derivedWinnerKey?: string | null;
  readonly name: string;
  readonly parts: NameParts;
  readonly readings: readonly string[];
  readonly party: string | null;
  readonly since: string | null;
  readonly electionDate: string | null;
  readonly checkedAt: string | null;
  readonly inBaseline: boolean;
  readonly hasPriorOfficeElectionWin: boolean;
  readonly resultKey: string | null;
  readonly sourceUrl: string | null;
};

export type PromotedVacancy = {
  readonly status: 'vacated' | 'pending';
  readonly source: 'sourced' | 'derived';
  readonly oldHolderKey: string;
  readonly oldOfficeKey: string;
  readonly oldPersonKey: string;
  readonly newOfficeKey: string;
  readonly newPersonKey: string;
  readonly newResultKey: string | null;
  readonly personName: string;
  readonly effectiveDate: string;
  readonly ruleCitation: string;
  readonly sourceUrl: string | null;
  readonly oldSourceUrl: string | null;
  readonly quote: string;
  readonly checkedAt: string;
};

export type PromotedVacanciesInput = {
  readonly today: string;
  readonly state?: string;
  /** ISO date (`YYYY-MM-DD`) of the baseline snapshot; `inBaseline` only counts for wins strictly after this date. */
  readonly baselinePeriod?: string;
  readonly offices: readonly BOffice[];
  readonly officeGeo?: ReadonlyMap<string, OfficeGeo>;
  readonly incumbents: readonly IncumbentSeat[];
  readonly wins: readonly SeatedWinClaim[];
};

export type PromotedReviewEntry = {
  readonly oldOfficeKey: string;
  readonly oldOfficeTypeId: string;
  readonly newOfficeKey: string;
  readonly newOfficeTypeId: string;
  readonly oldHolderKey: string;
  readonly oldPersonKey: string;
  readonly newPersonKey: string;
  readonly personName: string;
  readonly effectiveDate: string;
  readonly reason: string;
  readonly sourceUrl: string | null;
  readonly checkedAt: string;
};

export type PromotedVacanciesOutput = {
  /** Keys formatted as `${officeKey}|${derivedWinnerKey}` for derived holders vacated on/after start. */
  readonly vacatedDerivedKeys: ReadonlySet<string>;
  /** Sourced officeholder `source_key` values vacated on/after start. */
  readonly vacatedSourcedKeys: ReadonlySet<string>;
  /** `until` facts for sourced holders whose old seat opened on/after the new office's start date. */
  readonly untilFacts: readonly DerivedFact[];
  /** Full provenance records for both vacated and pending-start promotions. */
  readonly promotedVacancies: readonly PromotedVacancy[];
  /** Dual-office pairs without a verified statutory/constitutional rule: both seats kept for review. */
  readonly reviewItems: readonly PromotedReviewEntry[];
  readonly counts: Counts;
};

type OfficeCategory =
  | 'federal'
  | 'state_executive'
  | 'state_legislature'
  | 'judicial'
  | 'justice_of_the_peace'
  | 'state_board'
  | 'county_primary'
  | 'municipal'
  | 'township'
  | 'school'
  | 'special'
  | 'nonpublic'
  | 'other';

const FEDERAL_TYPES: ReadonlySet<string> = new Set([
  'us-president',
  'us-vice-president',
  'us-senate',
  'us-house',
]);

const STATE_EXECUTIVE_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'utility-commission',
  'oil-gas-land-commission',
  'insurance-commissioner',
  'labor-commissioner',
]);

const STATE_LEGISLATURE_TYPES: ReadonlySet<string> = new Set(['state-senate', 'state-house']);

const JUDICIAL_TYPES: ReadonlySet<string> = new Set(['state-appellate-judge', 'trial-judge']);

const STATE_BOARD_TYPES: ReadonlySet<string> = new Set([
  'state-education-board',
  'university-regent',
]);

const COUNTY_PRIMARY_TYPES: ReadonlySet<string> = new Set([
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'board-of-review',
  'county-row-other',
  'school-superintendent',
]);

const MUNICIPAL_TYPES: ReadonlySet<string> = new Set(['mayor', 'city-council', 'city-officer']);

const TOWNSHIP_TYPES: ReadonlySet<string> = new Set(['township-board', 'township-officer']);

const SCHOOL_TYPES: ReadonlySet<string> = new Set(['school-board', 'community-college-board']);

const SPECIAL_TYPES: ReadonlySet<string> = new Set([
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
]);

const NONPUBLIC_TYPES: ReadonlySet<string> = new Set([
  'party-precinct-committee',
  'party-committee',
  'coop-board',
  'pension-board',
]);

/** Multi-seat boards and legislative chambers where one person cannot hold two distinct seats. */
const SAME_BOARD_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'city-council',
  'county-commission',
  'township-board',
  'school-board',
  'community-college-board',
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
  'state-house',
  'state-senate',
  'us-house',
  'us-senate',
]);

const ALL_PUBLIC_OFFICE_TYPES: readonly string[] = [
  ...FEDERAL_TYPES,
  ...STATE_EXECUTIVE_TYPES,
  ...STATE_LEGISLATURE_TYPES,
  ...JUDICIAL_TYPES,
  'justice-of-the-peace',
  ...STATE_BOARD_TYPES,
  ...COUNTY_PRIMARY_TYPES,
  ...MUNICIPAL_TYPES,
  ...TOWNSHIP_TYPES,
  ...SCHOOL_TYPES,
  ...SPECIAL_TYPES,
];

/**
 * Verified constitutional and statutory dual-office prohibitions, each backed by an official URL
 * and direct quote. Only pairs covered here or by the clear universal structural pairs (another
 * seat on the same board, council-to-mayor of the same city, state house to state senate, U.S.
 * House to U.S. Senate) automatically open an incumbent's prior seat. All other pairs keep both
 * seats and are emitted to the review list.
 */
export const VERIFIED_INCOMPATIBILITY_RULES: readonly VerifiedIncompatibilityRule[] = [
  {
    id: 'us-congress-office-under-us',
    state: 'US',
    officeTypesA: ['us-house', 'us-senate'],
    officeTypesB: ['us-president', 'us-vice-president'],
    citation: 'U.S. Const. art. I, § 6, cl. 2',
    sourceUrl: 'https://constitution.congress.gov/browse/article-1/section-6/clause-2/',
    quote:
      'no Person holding any Office under the United States, shall be a Member of either House during his Continuance in Office.',
  },
  {
    id: 'mn-legislator-other-public-office',
    state: 'MN',
    officeTypesA: ['state-senate', 'state-house'],
    officeTypesB: ALL_PUBLIC_OFFICE_TYPES,
    citation: 'Minn. Const. art. IV, § 5',
    sourceUrl: 'https://www.revisor.mn.gov/constitution/',
    quote:
      'No senator or representative shall hold any other office under the authority of the United States or the state of Minnesota, except that of postmaster or of notary public.',
  },
];

const COUNTY_KEY_FIPS = /^county:(\d{5})$/;

function officeCategory(officeTypeId: string): OfficeCategory {
  if (FEDERAL_TYPES.has(officeTypeId)) return 'federal';
  if (STATE_EXECUTIVE_TYPES.has(officeTypeId)) return 'state_executive';
  if (STATE_LEGISLATURE_TYPES.has(officeTypeId)) return 'state_legislature';
  if (JUDICIAL_TYPES.has(officeTypeId)) return 'judicial';
  if (officeTypeId === 'justice-of-the-peace') return 'justice_of_the_peace';
  if (STATE_BOARD_TYPES.has(officeTypeId)) return 'state_board';
  if (COUNTY_PRIMARY_TYPES.has(officeTypeId)) return 'county_primary';
  if (MUNICIPAL_TYPES.has(officeTypeId)) return 'municipal';
  if (TOWNSHIP_TYPES.has(officeTypeId)) return 'township';
  if (SCHOOL_TYPES.has(officeTypeId)) return 'school';
  if (SPECIAL_TYPES.has(officeTypeId)) return 'special';
  if (NONPUBLIC_TYPES.has(officeTypeId)) return 'nonpublic';
  return 'other';
}

type GeoTier = 'high' | 'county' | 'local';

function geoTier(category: OfficeCategory, officeTypeId: string): GeoTier {
  if (
    category === 'federal' ||
    category === 'state_executive' ||
    category === 'state_legislature' ||
    category === 'state_board' ||
    officeTypeId === 'state-appellate-judge'
  ) {
    return 'high';
  }
  if (
    category === 'county_primary' ||
    category === 'justice_of_the_peace' ||
    officeTypeId === 'trial-judge'
  ) {
    return 'county';
  }
  return 'local';
}

function pairHasTypes(
  a: Pick<BOffice, 'office_type_id'>,
  b: Pick<BOffice, 'office_type_id'>,
  typeOne: string,
  typeTwo: ReadonlySet<string>,
): boolean {
  return (
    (a.office_type_id === typeOne && typeTwo.has(b.office_type_id)) ||
    (b.office_type_id === typeOne && typeTwo.has(a.office_type_id))
  );
}

function matchesVerifiedRule(
  rule: VerifiedIncompatibilityRule,
  officeA: Pick<BOffice, 'office_type_id' | 'jurisdiction_key'>,
  officeB: Pick<BOffice, 'office_type_id' | 'jurisdiction_key'>,
  state: string,
): boolean {
  if (rule.state !== 'US' && rule.state !== state) return false;
  if (
    rule.sameJurisdiction === true &&
    (officeA.jurisdiction_key === '' || officeA.jurisdiction_key !== officeB.jurisdiction_key)
  ) {
    return false;
  }
  const setA = new Set(rule.officeTypesA);
  const setB = new Set(rule.officeTypesB);
  return (
    (setA.has(officeA.office_type_id) && setB.has(officeB.office_type_id)) ||
    (setA.has(officeB.office_type_id) && setB.has(officeA.office_type_id))
  );
}

/**
 * Determines whether holding `officeA` and `officeB` simultaneously is clearly incompatible.
 * Acts ONLY on:
 *   1. Clear universal structural pairs:
 *      - another seat on the same board or legislative chamber (same jurisdiction & office type)
 *      - city council member to mayor of the same city
 *      - state house to state senate (same state legislature)
 *      - U.S. House to U.S. Senate (same Congress)
 *   2. Pairs backed by a verified state or federal rule in `VERIFIED_INCOMPATIBILITY_RULES`
 *      (with official URL and direct quote).
 *
 * Every other public-office pair returns `{ incompatible: false, review: true }` so both seats
 * remain intact and a review-list entry is emitted instead of ending the prior seat.
 */
export function evaluateOfficeIncompatibility(
  officeA: Pick<BOffice, 'slug' | 'office_type_id' | 'jurisdiction_key'>,
  officeB: Pick<BOffice, 'slug' | 'office_type_id' | 'jurisdiction_key'>,
  state: string,
): OfficeCompatibilityResult {
  if (officeA.slug === officeB.slug) {
    return { incompatible: false, review: false, reason: 'same_office' };
  }

  const st = state.toUpperCase();
  const catA = officeCategory(officeA.office_type_id);
  const catB = officeCategory(officeB.office_type_id);

  if (catA === 'nonpublic' || catB === 'nonpublic') {
    return { incompatible: false, review: false, reason: 'nonpublic_or_party_office' };
  }

  // 1. Another seat on the same board or legislative chamber (same jurisdiction & office type).
  if (
    officeA.office_type_id === officeB.office_type_id &&
    SAME_BOARD_OFFICE_TYPES.has(officeA.office_type_id) &&
    officeA.jurisdiction_key !== '' &&
    officeA.jurisdiction_key === officeB.jurisdiction_key
  ) {
    return {
      incompatible: true,
      citation: 'One person cannot simultaneously hold two seats on the same board or chamber',
    };
  }

  // 2. City council member and mayor of the same city.
  if (
    pairHasTypes(officeA, officeB, 'mayor', new Set(['city-council'])) &&
    isNonStateJurisdiction(officeA.jurisdiction_key) &&
    officeA.jurisdiction_key === officeB.jurisdiction_key
  ) {
    return {
      incompatible: true,
      citation: 'Same-municipality incompatibility: city council member and mayor of the same city',
    };
  }

  // 3. State house and state senate in the same state legislature.
  if (pairHasTypes(officeA, officeB, 'state-house', new Set(['state-senate']))) {
    return {
      incompatible: true,
      citation:
        'Bicameral legislature incompatibility: state house and state senate seats in the same legislature',
    };
  }

  // 4. U.S. House and U.S. Senate in Congress.
  if (pairHasTypes(officeA, officeB, 'us-house', new Set(['us-senate']))) {
    return {
      incompatible: true,
      citation: 'U.S. Const. art. I, §§ 1–3; simultaneous service in both Houses of Congress',
      sourceUrl: 'https://constitution.congress.gov/browse/article-1/section-1/',
      quote:
        'All legislative Powers herein granted shall be vested in a Congress of the United States, which shall consist of a Senate and House of Representatives.',
    };
  }

  // 5. Verified state or federal statutory/constitutional prohibition from the cited table.
  for (const rule of VERIFIED_INCOMPATIBILITY_RULES) {
    if (matchesVerifiedRule(rule, officeA, officeB, st)) {
      return {
        incompatible: true,
        citation: rule.citation,
        sourceUrl: rule.sourceUrl,
        quote: rule.quote,
      };
    }
  }

  // Every other pair lacks a verified statutory/constitutional ban for this state: keep both seats
  // and emit a review-list entry.
  return { incompatible: false, review: true, reason: 'unverified_pair_review' };
}

function isCanonicalPersonKey(personKey: string): boolean {
  return !personKey.startsWith('result:') && !personKey.startsWith('roster:');
}

function middleNamesConflict(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return false;
  const normA = a.toLowerCase().replace(/[^a-z]/g, '');
  const normB = b.toLowerCase().replace(/[^a-z]/g, '');
  if (normA === '' || normB === '') return false;
  if (normA[0] !== normB[0]) return true;
  if (normA.length > 1 && normB.length > 1 && normA !== normB) return true;
  return false;
}

type PersonMatchKind = 'person_key' | 'strict_name' | null;

/**
 * Strict person identity comparison between an incumbent of Office A and a winner of Office B.
 * Requires either an exact canonical non-office-scoped `person_key` match, or exact first+last
 * name readings with no conflicting middle name/initial, generational suffix, or party affiliation.
 */
export function matchPromotedPerson(
  incumbent: Pick<IncumbentSeat, 'personKey' | 'parts' | 'readings' | 'party'>,
  win: Pick<SeatedWinClaim, 'personKey' | 'parts' | 'readings' | 'party'>,
): PersonMatchKind {
  if (
    incumbent.personKey === win.personKey &&
    isCanonicalPersonKey(incumbent.personKey) &&
    isCanonicalPersonKey(win.personKey)
  ) {
    return 'person_key';
  }
  if (
    incumbent.parts.first === null ||
    incumbent.parts.last === null ||
    win.parts.first === null ||
    win.parts.last === null ||
    incumbent.readings.length === 0 ||
    win.readings.length === 0
  ) {
    return null;
  }
  if (suffixesConflict(incumbent.parts.suffix, win.parts.suffix)) {
    return null;
  }
  if (middleNamesConflict(incumbent.parts.middle, win.parts.middle)) {
    return null;
  }
  if (incumbent.party !== null && win.party !== null && incumbent.party !== win.party) {
    return null;
  }
  const winReadings = new Set(win.readings);
  if (!incumbent.readings.some((reading) => winReadings.has(reading))) {
    return null;
  }
  return 'strict_name';
}

function isNonStateJurisdiction(key: string): boolean {
  return key !== '' && !key.startsWith('state:');
}

function extractCountyToken(key: string | null | undefined): string | null {
  if (key === undefined || key === null || key === '') return null;
  const fips = COUNTY_KEY_FIPS.exec(key);
  if (fips?.[1] !== undefined) return fips[1];
  if (key.startsWith('county:')) return key;
  return null;
}

function countySetOf(geo: OfficeGeo): ReadonlySet<string> {
  const out = new Set<string>();
  if (geo.countyGeoid !== undefined && geo.countyGeoid !== null && geo.countyGeoid !== '') {
    out.add(geo.countyGeoid);
  }
  for (const extra of geo.countyGeoids ?? []) {
    if (extra !== '') out.add(extra);
  }
  const fromJurisdiction = extractCountyToken(geo.jurisdictionKey);
  if (fromJurisdiction !== null) out.add(fromJurisdiction);
  const fromParent = extractCountyToken(geo.parentJurisdictionKey);
  if (fromParent !== null) out.add(fromParent);
  return out;
}

function setsOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  for (const item of a) {
    if (b.has(item)) return true;
  }
  return false;
}

/**
 * Geographic/jurisdiction corroboration guard preventing namesake false matches across unrelated
 * cities, counties, or districts.
 */
export function areGeographicallyCorroborated(
  officeA: Pick<BOffice, 'office_type_id' | 'jurisdiction_key'>,
  geoA: OfficeGeo,
  officeB: Pick<BOffice, 'office_type_id' | 'jurisdiction_key'>,
  geoB: OfficeGeo,
  matchKind: Exclude<PersonMatchKind, null>,
): boolean {
  if (geoA.state !== geoB.state) return false;
  if (matchKind === 'person_key') return true;

  const tierA = geoTier(officeCategory(officeA.office_type_id), officeA.office_type_id);
  const tierB = geoTier(officeCategory(officeB.office_type_id), officeB.office_type_id);
  const countiesA = countySetOf(geoA);
  const countiesB = countySetOf(geoB);

  // Local <-> Local: must be inside the exact same non-state jurisdiction (never cross-city).
  if (tierA === 'local' && tierB === 'local') {
    return (
      isNonStateJurisdiction(geoA.jurisdictionKey) && geoA.jurisdictionKey === geoB.jurisdictionKey
    );
  }

  // County <-> County: must be inside the exact same county.
  if (tierA === 'county' && tierB === 'county') {
    if (countiesA.size > 0 && countiesB.size > 0) {
      return setsOverlap(countiesA, countiesB);
    }
    return (
      isNonStateJurisdiction(geoA.jurisdictionKey) && geoA.jurisdictionKey === geoB.jurisdictionKey
    );
  }

  // Local <-> County: local unit must belong to that exact county.
  if ((tierA === 'local' && tierB === 'county') || (tierA === 'county' && tierB === 'local')) {
    if (countiesA.size > 0 && countiesB.size > 0 && setsOverlap(countiesA, countiesB)) {
      return true;
    }
    return (
      (geoA.parentJurisdictionKey !== undefined &&
        geoA.parentJurisdictionKey !== null &&
        geoA.parentJurisdictionKey === geoB.jurisdictionKey) ||
      (geoB.parentJurisdictionKey !== undefined &&
        geoB.parentJurisdictionKey !== null &&
        geoB.parentJurisdictionKey === geoA.jurisdictionKey)
    );
  }

  // High (State/Federal) <-> High (State/Federal): same state; reject only if both specify
  // disjoint county sets.
  if (tierA === 'high' && tierB === 'high') {
    if (countiesA.size > 0 && countiesB.size > 0) {
      return setsOverlap(countiesA, countiesB);
    }
    return true;
  }

  // High (State/Federal) <-> County or Local: requires explicit county overlap corroboration
  // when matching by name alone (prevents namesake false matches across counties/cities).
  return countiesA.size > 0 && countiesB.size > 0 && setsOverlap(countiesA, countiesB);
}

function defaultGeoForOffice(office: BOffice, stateFallback?: string): OfficeGeo {
  const state = (stateFallback ?? office.slug.slice(0, 2)).toUpperCase();
  const countyToken = extractCountyToken(office.jurisdiction_key);
  return {
    state,
    jurisdictionKey: office.jurisdiction_key,
    countyGeoid: countyToken !== null && /^\d{5}$/.test(countyToken) ? countyToken : null,
    parentJurisdictionKey: null,
  };
}

function incumbentPredatesWin(
  incumbent: IncumbentSeat,
  win: SeatedWinClaim,
  baselinePeriod?: string,
): boolean {
  if (incumbent.source === 'derived') {
    return incumbent.electionDate !== null && win.electionDate > incumbent.electionDate;
  }
  if (incumbent.since !== null) {
    return incumbent.since < win.startDate;
  }
  // Undated sourced roster row: require proof that the person held Office A before Office B began.
  const checkedBeforeStart =
    incumbent.checkedAt !== null && incumbent.checkedAt.slice(0, 10) < win.startDate;
  const baselineApplies =
    incumbent.inBaseline && (baselinePeriod === undefined || win.startDate > baselinePeriod);
  return checkedBeforeStart || baselineApplies || incumbent.hasPriorOfficeElectionWin;
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

/** Convenience helper to build `NameParts` and readings from a raw display name. */
export function parsePromotedName(raw: string): {
  readonly parts: NameParts;
  readonly readings: readonly string[];
} {
  const parts = parseName(raw, 'auto');
  return { parts, readings: nameKeyReadings(parts) };
}

/**
 * Detects verified current incumbents of Office A who are certified/seated (or pending accession)
 * in a different incompatible Office B.
 *
 * - Opens Office A ONLY when `win.status === 'seated'` (`today >= win.startDate`).
 * - Holds Office A open-free (`status: 'pending'`) when `today < win.startDate`.
 * - Never vacates compatible dual offices, same-office re-elections, or uncorroborated namesakes.
 * - Rejects ambiguous name-only matches where one win matches multiple distinct incumbents.
 */
export function detectPromotedVacancies(input: PromotedVacanciesInput): PromotedVacanciesOutput {
  const counts: Counts = {};
  const officeBySlug = new Map(input.offices.map((o) => [o.slug, o]));
  const geoOf = (office: BOffice): OfficeGeo =>
    input.officeGeo?.get(office.slug) ?? defaultGeoForOffice(office, input.state);

  const vacatedDerivedKeys = new Set<string>();
  const vacatedSourcedKeys = new Set<string>();
  const untilFactsByHolder = new Map<string, DerivedFact>();
  const promotedVacancies: PromotedVacancy[] = [];
  const reviewItems: PromotedReviewEntry[] = [];
  const seenVacancyKeys = new Set<string>();
  const seenReviewKeys = new Set<string>();

  // Sort wins deterministically: newest start date first, then byte order of office & person key.
  const sortedWins = [...input.wins].sort(
    (a, b) =>
      (a.startDate === b.startDate ? 0 : a.startDate > b.startDate ? -1 : 1) ||
      byteOrder(a.officeKey, b.officeKey) ||
      byteOrder(a.personKey, b.personKey),
  );

  const sortedIncumbents = [...input.incumbents].sort(
    (a, b) => byteOrder(a.officeKey, b.officeKey) || byteOrder(a.holderKey, b.holderKey),
  );

  // Pre-index sorted incumbents by canonical personKey and normalized name readings so each win
  // only inspects candidate incumbents that can possibly match, while preserving sortedIncumbents order.
  const incumbentsByPersonKey = new Map<string, number[]>();
  const incumbentsByReading = new Map<string, number[]>();
  for (let idx = 0; idx < sortedIncumbents.length; idx += 1) {
    const incumbent = sortedIncumbents[idx];
    if (incumbent === undefined) continue;
    if (isCanonicalPersonKey(incumbent.personKey)) {
      let bucket = incumbentsByPersonKey.get(incumbent.personKey);
      if (bucket === undefined) {
        bucket = [];
        incumbentsByPersonKey.set(incumbent.personKey, bucket);
      }
      bucket.push(idx);
    }
    if (incumbent.parts.first !== null && incumbent.parts.last !== null) {
      for (const reading of incumbent.readings) {
        let bucket = incumbentsByReading.get(reading);
        if (bucket === undefined) {
          bucket = [];
          incumbentsByReading.set(reading, bucket);
        }
        bucket.push(idx);
      }
    }
  }

  for (const win of sortedWins) {
    const officeB = officeBySlug.get(win.officeKey);
    if (officeB === undefined) continue;
    const geoB = geoOf(officeB);

    const candidateIdxSet = new Set<number>();
    if (isCanonicalPersonKey(win.personKey)) {
      for (const idx of incumbentsByPersonKey.get(win.personKey) ?? []) {
        candidateIdxSet.add(idx);
      }
    }
    if (win.startBasis !== 'sourced_since' && win.parts.first !== null && win.parts.last !== null) {
      for (const reading of win.readings) {
        for (const idx of incumbentsByReading.get(reading) ?? []) {
          candidateIdxSet.add(idx);
        }
      }
    }
    if (candidateIdxSet.size === 0) continue;
    const candidateIndices = [...candidateIdxSet].sort((a, b) => a - b);

    type CandidateMatch = {
      readonly incumbent: IncumbentSeat;
      readonly officeA: BOffice;
      readonly matchKind: Exclude<PersonMatchKind, null>;
      readonly citation: string;
    };
    const matches: CandidateMatch[] = [];

    for (const idx of candidateIndices) {
      const incumbent = sortedIncumbents[idx];
      if (incumbent === undefined) continue;
      if (incumbent.officeKey === win.officeKey) continue;
      const officeA = officeBySlug.get(incumbent.officeKey);
      if (officeA === undefined) continue;

      const matchKind = matchPromotedPerson(incumbent, win);
      if (matchKind === null) continue;

      // Sourced-only Office B moves without a certified result require an exact canonical
      // person_key match (never name-only between two rosters without an election result).
      if (win.startBasis === 'sourced_since' && matchKind !== 'person_key') {
        continue;
      }

      const geoA = geoOf(officeA);
      if (!areGeographicallyCorroborated(officeA, geoA, officeB, geoB, matchKind)) {
        continue;
      }

      if (!incumbentPredatesWin(incumbent, win, input.baselinePeriod)) {
        continue;
      }

      const compatibility = evaluateOfficeIncompatibility(officeA, officeB, geoA.state);
      if (!compatibility.incompatible) {
        if (compatibility.review) {
          const reviewKey = `${incumbent.holderKey}|${win.officeKey}|${win.startDate}`;
          if (!seenReviewKeys.has(reviewKey)) {
            seenReviewKeys.add(reviewKey);
            reviewItems.push({
              oldOfficeKey: officeA.slug,
              oldOfficeTypeId: officeA.office_type_id,
              newOfficeKey: officeB.slug,
              newOfficeTypeId: officeB.office_type_id,
              oldHolderKey: incumbent.holderKey,
              oldPersonKey: incumbent.personKey,
              newPersonKey: win.personKey,
              personName: incumbent.name,
              effectiveDate: win.startDate,
              reason: compatibility.reason,
              sourceUrl: win.sourceUrl,
              checkedAt: win.checkedAt,
            });
            bump(counts, 'promoted_review_needed');
          }
        } else if (compatibility.reason !== 'same_office') {
          bump(counts, 'promoted_compatible_kept');
        }
        continue;
      }

      matches.push({ incumbent, officeA, matchKind, citation: compatibility.citation });
    }

    if (matches.length === 0) continue;

    // Ambiguity guard for name-only matches: if one win matches multiple distinct incumbents on
    // different offices or multiple people on the same office without a canonical person_key, do
    // not guess which person moved up.
    const nameOnlyMatches = matches.filter((m) => m.matchKind === 'strict_name');
    if (nameOnlyMatches.length > 1) {
      const distinctOffices = new Set(nameOnlyMatches.map((m) => m.incumbent.officeKey));
      const distinctHolders = new Set(nameOnlyMatches.map((m) => m.incumbent.holderKey));
      // Allow a single office that has both a sourced and a derived row for the same person;
      // reject when multiple distinct seats/people match by name alone.
      const distinctPersonReadings = new Set(
        nameOnlyMatches.map((m) => `${m.incumbent.officeKey}|${m.incumbent.source}`),
      );
      const sameOfficeSourcedAndDerivedPair =
        distinctOffices.size === 1 &&
        nameOnlyMatches.length === 2 &&
        distinctPersonReadings.size === 2;
      if (!sameOfficeSourcedAndDerivedPair && distinctHolders.size > 1) {
        bump(counts, 'promoted_ambiguous_skipped', nameOnlyMatches.length);
        continue;
      }
    }

    for (const match of matches) {
      const { incumbent, officeA, citation } = match;
      const dedupeKey = `${incumbent.holderKey}|${win.officeKey}|${win.startDate}`;
      if (seenVacancyKeys.has(dedupeKey)) continue;
      seenVacancyKeys.add(dedupeKey);

      const effectiveStatus: 'vacated' | 'pending' =
        win.status === 'seated' && input.today >= win.startDate ? 'vacated' : 'pending';
      const quote = truncate(
        effectiveStatus === 'vacated'
          ? `Vacated ${officeA.title} on ${win.startDate} upon taking office as ${officeB.title} (${win.quote})`
          : `Scheduled to leave ${officeA.title} on ${win.startDate} upon taking office as ${officeB.title} (${win.quote})`,
        2000,
      );

      promotedVacancies.push({
        status: effectiveStatus,
        source: incumbent.source,
        oldHolderKey: incumbent.holderKey,
        oldOfficeKey: officeA.slug,
        oldPersonKey: incumbent.personKey,
        newOfficeKey: officeB.slug,
        newPersonKey: win.personKey,
        newResultKey: win.resultKey,
        personName: incumbent.name,
        effectiveDate: win.startDate,
        ruleCitation: truncate(citation, 300),
        sourceUrl: win.sourceUrl,
        oldSourceUrl: incumbent.sourceUrl,
        quote,
        checkedAt: win.checkedAt,
      });

      if (effectiveStatus === 'pending') {
        bump(counts, 'promoted_pending_start');
        continue;
      }

      // Effective on or after the statutory/cited start date of Office B.
      if (incumbent.source === 'derived') {
        if (incumbent.derivedWinnerKey !== undefined && incumbent.derivedWinnerKey !== null) {
          vacatedDerivedKeys.add(`${officeA.slug}|${incumbent.derivedWinnerKey}`);
          bump(counts, 'promoted_old_seat_opened');
        }
        continue;
      }

      if (vacatedSourcedKeys.has(incumbent.holderKey)) continue;
      vacatedSourcedKeys.add(incumbent.holderKey);

      const inputs: string[] = [];
      if (win.resultKey !== null) {
        inputs.push(win.resultKey);
      } else if (win.holderKey !== undefined && win.holderKey !== null) {
        inputs.push(win.holderKey);
      } else {
        inputs.push(win.personKey);
      }
      if (incumbent.resultKey !== null && !inputs.includes(incumbent.resultKey)) {
        inputs.push(incumbent.resultKey);
      } else if (!inputs.includes(incumbent.holderKey)) {
        inputs.push(incumbent.holderKey);
      }

      const proof: FieldMetaRow = {
        source_url: win.sourceUrl,
        quote,
        confidence: 'low',
        checked_at: win.checkedAt,
        rule_citation: truncate(citation, 300),
        derived: {
          rule: 'result_winner',
          inputs,
        },
      };

      untilFactsByHolder.set(incumbent.holderKey, {
        table: 'officeholders',
        key: incumbent.holderKey,
        field: 'until',
        value: win.startDate,
        evidence: proofEvidence(win.startDate, proof),
        origin: DERIVE_STAGE,
        meta: proof,
      });
      bump(counts, 'promoted_old_seat_opened');
    }
  }

  return {
    vacatedDerivedKeys,
    vacatedSourcedKeys,
    untilFacts: [...untilFactsByHolder.values()].sort((a, b) => byteOrder(a.key, b.key)),
    promotedVacancies: promotedVacancies.sort(
      (a, b) =>
        byteOrder(a.oldOfficeKey, b.oldOfficeKey) ||
        byteOrder(a.oldHolderKey, b.oldHolderKey) ||
        byteOrder(a.newOfficeKey, b.newOfficeKey),
    ),
    reviewItems: reviewItems.sort(
      (a, b) =>
        byteOrder(a.oldOfficeKey, b.oldOfficeKey) ||
        byteOrder(a.oldHolderKey, b.oldHolderKey) ||
        byteOrder(a.newOfficeKey, b.newOfficeKey),
    ),
    counts,
  };
}
