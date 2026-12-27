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

export type OfficeCompatibilityResult =
  | { readonly incompatible: true; readonly citation: string }
  | { readonly incompatible: false; readonly reason: string };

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
  readonly offices: readonly BOffice[];
  readonly officeGeo?: ReadonlyMap<string, OfficeGeo>;
  readonly incumbents: readonly IncumbentSeat[];
  readonly wins: readonly SeatedWinClaim[];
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

/** New England states whose constitutions/statutes permit municipal officers in the legislature. */
const NEW_ENGLAND_DUAL_LEGISLATURE_STATES: ReadonlySet<string> = new Set([
  'CT',
  'MA',
  'ME',
  'NH',
  'VT',
]);

const JP_COMPATIBLE_STATES: ReadonlySet<string> = new Set(['NH', 'VT']);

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

/**
 * Determines whether holding `officeA` and `officeB` simultaneously is incompatible under federal
 * or state law, returning a legal citation when incompatible or a skip reason when compatible.
 * Defaults to compatible when incompatibility is not clearly established.
 */
export function evaluateOfficeIncompatibility(
  officeA: Pick<BOffice, 'slug' | 'office_type_id' | 'jurisdiction_key'>,
  officeB: Pick<BOffice, 'slug' | 'office_type_id' | 'jurisdiction_key'>,
  state: string,
): OfficeCompatibilityResult {
  if (officeA.slug === officeB.slug) {
    return { incompatible: false, reason: 'same_office' };
  }

  const st = state.toUpperCase();
  const catA = officeCategory(officeA.office_type_id);
  const catB = officeCategory(officeB.office_type_id);

  if (catA === 'nonpublic' || catB === 'nonpublic') {
    return { incompatible: false, reason: 'nonpublic_or_party_office' };
  }

  // Special district boards are frequently held alongside municipal/county posts; only treat as
  // incompatible when moving into a federal, statewide executive, or judicial office.
  if (catA === 'special' || catB === 'special') {
    if (
      catB === 'federal' ||
      catB === 'state_executive' ||
      catB === 'judicial' ||
      catA === 'federal' ||
      catA === 'state_executive' ||
      catA === 'judicial'
    ) {
      return {
        incompatible: true,
        citation:
          catB === 'federal' || catA === 'federal'
            ? 'U.S. Const. art. I, § 6, cl. 2; incompatible federal and public offices'
            : 'State constitutional separation of powers and dual-office ban',
      };
    }
    return { incompatible: false, reason: 'special_district_compatible' };
  }

  // Explicit state statutory compatible dual-office allowlists.
  if (
    st === 'WI' &&
    pairHasTypes(officeA, officeB, 'county-commission', new Set(['city-council', 'township-board']))
  ) {
    return { incompatible: false, reason: 'state_compatible_dual_office:WI_59_10' };
  }
  if (
    st === 'NY' &&
    pairHasTypes(officeA, officeB, 'county-commission', new Set(['township-board']))
  ) {
    return { incompatible: false, reason: 'state_compatible_dual_office:NY_county_law_150a' };
  }
  if (
    st === 'IL' &&
    pairHasTypes(officeA, officeB, 'county-commission', new Set(['township-board']))
  ) {
    return { incompatible: false, reason: 'state_compatible_dual_office:IL_50_ILCS_105_1' };
  }
  if (
    NEW_ENGLAND_DUAL_LEGISLATURE_STATES.has(st) &&
    ((catA === 'state_legislature' &&
      (catB === 'municipal' || catB === 'township' || catB === 'justice_of_the_peace')) ||
      (catB === 'state_legislature' &&
        (catA === 'municipal' || catA === 'township' || catA === 'justice_of_the_peace')))
  ) {
    return { incompatible: false, reason: `state_compatible_dual_office:${st}_legislature_local` };
  }
  if (
    JP_COMPATIBLE_STATES.has(st) &&
    (catA === 'justice_of_the_peace' || catB === 'justice_of_the_peace') &&
    catA !== 'federal' &&
    catB !== 'federal' &&
    catA !== 'judicial' &&
    catB !== 'judicial' &&
    catA !== 'state_executive' &&
    catB !== 'state_executive'
  ) {
    return { incompatible: false, reason: `state_compatible_dual_office:${st}_jp` };
  }

  // Federal elected offices are incompatible with every other public office.
  if (catA === 'federal' || catB === 'federal') {
    return {
      incompatible: true,
      citation: 'U.S. Const. art. I, § 6, cl. 2; incompatible federal and public offices',
    };
  }

  // Statewide executive offices are incompatible with every other public office.
  if (catA === 'state_executive' || catB === 'state_executive') {
    return {
      incompatible: true,
      citation: 'State constitutional separation of powers and dual-office ban',
    };
  }

  // Trial and appellate judges cannot hold another public office simultaneously.
  if (catA === 'judicial' || catB === 'judicial') {
    return {
      incompatible: true,
      citation: 'State constitutional judicial incompatibility and separation of powers',
    };
  }

  // State legislators cannot hold another legislative seat, a county office, or (outside the
  // New England allowlist above) a municipal/township office.
  if (catA === 'state_legislature' || catB === 'state_legislature') {
    const other = catA === 'state_legislature' ? catB : catA;
    if (
      other === 'state_legislature' ||
      other === 'county_primary' ||
      other === 'municipal' ||
      other === 'township' ||
      other === 'justice_of_the_peace'
    ) {
      return {
        incompatible: true,
        citation:
          st === 'MN'
            ? 'Minn. Const. art. IV, § 5; Minn. Stat. § 412.02 (incompatible legislative and local offices)'
            : 'State constitutional incompatible-office ban for legislators',
      };
    }
    return { incompatible: false, reason: 'legislature_other_board_unestablished' };
  }

  // Same-municipality offices (e.g., city council member elected mayor or another ward).
  if (catA === 'municipal' && catB === 'municipal') {
    return {
      incompatible: true,
      citation:
        st === 'MN'
          ? 'Minn. Stat. § 412.02; common-law incompatibility of municipal offices'
          : 'Common-law and statutory incompatibility of municipal offices',
    };
  }

  // Same-township offices.
  if (catA === 'township' && catB === 'township') {
    return {
      incompatible: true,
      citation: 'Common-law and statutory incompatibility of township offices',
    };
  }

  // Same-county offices (e.g., county commissioner elected sheriff, executive, clerk, treasurer).
  if (
    (catA === 'county_primary' || catA === 'justice_of_the_peace') &&
    (catB === 'county_primary' || catB === 'justice_of_the_peace')
  ) {
    return {
      incompatible: true,
      citation: 'Common-law and statutory incompatibility of county offices',
    };
  }

  // Municipal or township office paired with a county office (outside WI/NY/IL allowlists above).
  if (
    ((catA === 'municipal' || catA === 'township') && catB === 'county_primary') ||
    (catA === 'county_primary' && (catB === 'municipal' || catB === 'township'))
  ) {
    return {
      incompatible: true,
      citation: 'Common-law and statutory incompatibility of county and local offices',
    };
  }

  // Distinct seats on the same school board (same jurisdiction).
  if (catA === 'school' && catB === 'school') {
    return {
      incompatible: true,
      citation: 'Common-law incompatibility of simultaneous seats on the same board',
    };
  }

  return { incompatible: false, reason: 'compatibility_default_safe' };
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

function incumbentPredatesWin(incumbent: IncumbentSeat, win: SeatedWinClaim): boolean {
  if (incumbent.source === 'derived') {
    return incumbent.electionDate !== null && win.electionDate > incumbent.electionDate;
  }
  if (incumbent.since !== null) {
    return incumbent.since < win.startDate;
  }
  // Undated sourced roster row: require proof that the person held Office A before Office B began.
  const checkedBeforeStart =
    incumbent.checkedAt !== null && incumbent.checkedAt.slice(0, 10) < win.startDate;
  return checkedBeforeStart || incumbent.inBaseline || incumbent.hasPriorOfficeElectionWin;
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
  const seenVacancyKeys = new Set<string>();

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

  for (const win of sortedWins) {
    const officeB = officeBySlug.get(win.officeKey);
    if (officeB === undefined) continue;
    const geoB = geoOf(officeB);

    type CandidateMatch = {
      readonly incumbent: IncumbentSeat;
      readonly officeA: BOffice;
      readonly matchKind: Exclude<PersonMatchKind, null>;
      readonly citation: string;
    };
    const matches: CandidateMatch[] = [];

    for (const incumbent of sortedIncumbents) {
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

      if (!incumbentPredatesWin(incumbent, win)) {
        continue;
      }

      const compatibility = evaluateOfficeIncompatibility(officeA, officeB, geoA.state);
      if (!compatibility.incompatible) {
        if (compatibility.reason !== 'same_office') {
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
    counts,
  };
}
