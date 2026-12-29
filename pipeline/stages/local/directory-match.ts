// Local directory unit normalization, canonical row-officer title matching, governing-body role
// classification, party precinct title normalization, and zero-PII per-directory match telemetry.
// Pure functions only: no I/O, no clock, no guessing on ambiguity.
import { looksPersonal } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  COUNTY_COMBINED_OFFICE_FAMILY_SET,
  activeCountyCombinedRows,
  hasCountyCombinedCoverage,
} from '../../lib/county-combined-offices.ts';
import type {
  CountyCombinedOfficeFamily,
  CountyCombinedOfficeIndex,
  CountyCombinedOfficeRow,
} from '../../lib/county-combined-offices.ts';
import { placeKey } from '../../sources/corpus-charters.ts';
import { parseStatePrecinctKey } from '../../sources/precinct-keys.ts';
import { districtFallbackKey, districtNameKey } from '../../sources/sd-rosters.ts';
import type { BodyOffice } from './bodies.ts';
import { areCountiesAdjacentOrSame, countyGeoidsFor } from './county-adjacency.ts';
import type { DirectoryHolder } from './state.ts';

/** Minimal jurisdiction fields required for directory unit matching. */
export type DirectoryUnitRef = Pick<BJurisdiction, 'source_key' | 'kind' | 'name'> & {
  readonly state?: string | undefined;
  readonly parent_key?: string | null | undefined;
  readonly county?: string | null | undefined;
};

/** Minimal office record fields required for exact and canonical row-officer matching. */
export type DirectoryOfficeRecord = Pick<BOffice, 'title' | 'placeholder'> &
  Partial<Pick<BOffice, 'district_key' | 'partisan' | 'seat_count_known'>>;

// ---------------------------------------------------------------------------------------------
// 1. Unit-name & jurisdiction normalization

const PLACE_LEADING_QUALIFIER =
  /^(?:the\s+)?(?:city\s+and\s+(?:county|borough)|municipality|parish|county|borough|plantation|charter\s+township|civil\s+township|consolidated\s+city(?:-county)?|consolidated\s+municipality|unified\s+government|urban\s+county(?:\s+government)?|metropolitan\s+government)\s+of\s+/iu;

const PLACE_TRAILING_QUALIFIER =
  /\s+(?:\(balance\)|city\s+and\s+(?:county|borough)|plantation|cdp|civil\s+township|charter\s+township|consolidated\s+city(?:-county)?|consolidated\s+municipality|consolidated\s+government|unified\s+government|metropolitan\s+government|metro\s+government|urban\s+county(?:\s+government)?|independent\s+city|twp\.?|boro\.?|vlg\.?|vil\.?|muni\.?|\((?:independent\s+)?(?:city|county|town|village|borough|township|parish)\))$/iu;

const INDEPENDENT_CITY_STATES: ReadonlySet<string> = new Set(['VA', 'MD', 'MO', 'NV', 'DC']);

const CONSOLIDATED_UNIT_CUE =
  /\b(?:city\s+and\s+(?:county|borough)|consolidated\s+(?:city|government|municipality)|unified\s+government|metropolitan\s+government|urban\s+county|municipality)\b/iu;

const KNOWN_CONSOLIDATED_KEYS: ReadonlySet<string> = new Set([
  'anchorage',
  'baltimore',
  'broomfield',
  'carsoncity',
  'denver',
  'honolulu',
  'juneau',
  'philadelphia',
  'sanfrancisco',
  'stlouis',
  'washington',
]);

/** Consolidated city-county governments whose Census listing holds only the city under a different name. */
const CONSOLIDATED_COUNTY_CITY_ALIASES: Readonly<
  Record<string, readonly { readonly state: string; readonly cityKey: string }[]>
> = {
  duval: [{ state: 'FL', cityKey: 'jacksonville' }],
};

import { CONSOLIDATED_STATE_ALIASES } from '../../lib/consolidated-aliases.ts';
export { CONSOLIDATED_STATE_ALIASES } from '../../lib/consolidated-aliases.ts';

const PARTY_UNIT_CUE =
  /^(.+?)\s+(democratic|republican|libertarian|green|conservative|working\s+families)\s+(?:party(?:\s+(?:state\s+)?(?:central|executive)\s+committee)?|(?:state\s+(?:central|executive)|central|executive|county|town|ward|city|municipal|state)\s+committee|committee)$/iu;

const EXPLICIT_CITY_CUE =
  /^(?:the\s+)?city\s+of\s+|\((?:independent\s+)?city\)$|\bindependent\s+city$|\bcity$/iu;
const EXPLICIT_COUNTY_CUE =
  /^(?:the\s+)?(?:county|parish|borough)\s+of\s+|\((?:county|parish|borough)\)$|\b(?:county|parish|borough)$/iu;
const EXPLICIT_TOWNSHIP_CUE =
  /^(?:the\s+)?(?:(?:charter|civil)\s+)?township\s+of\s+|\(township\)$|\b(?:(?:charter|civil)\s+)?township$|\btwp\.?$/iu;

/** The jurisdiction kinds a directory's unit kind can match directly. */
export function unitKinds(kind: DirectoryHolder['unit_kind']): readonly BJurisdiction['kind'][] {
  switch (kind) {
    case 'county':
      return ['county'];
    case 'township':
      return ['township'];
    case 'city':
    case 'town':
    case 'village':
    case 'borough':
    case 'municipality':
      return ['city', 'township'];
    case 'school_district':
      return ['school_district'];
    case 'special_district':
      return ['special_district'];
    case null:
      return ['county', 'city', 'township'];
  }
}

/**
 * Place key with Mount/Mt, Saint/St, Sainte/Ste, Fort/Ft (including dot-without-space forms),
 * parenthetical locality qualifiers, and charter/civil township, parish, plantation, and
 * consolidated city-county folding for directory unit matching.
 */
export function directoryPlaceKey(name: string): string {
  let normalized = name
    .replace(/\bmt\.(?=\S)/giu, 'mount ')
    .replace(/\bmt\.?\s+/giu, 'mount ')
    .replace(/\bste\.(?=\S)/giu, 'sainte ')
    .replace(/\bste\.?\s+/giu, 'sainte ')
    .replace(/\bst\.(?=\S)/giu, 'saint ')
    .replace(/\bft\.(?=\S)/giu, 'fort ')
    .replace(/\bft\.?\s+/giu, 'fort ')
    .replace(/\b(?:twp\.?|township)\s+township$/iu, 'township')
    .replace(/\b(?:boro\.?|borough)\s+(?:borough|township)$/iu, 'borough')
    .replace(/\b(?:vlg\.?|vil\.?|village)\s+(?:village|township)$/iu, 'village')
    .replace(PLACE_LEADING_QUALIFIER, '')
    .trim();
  for (let i = 0; i < 3 && PLACE_TRAILING_QUALIFIER.test(normalized); i += 1) {
    normalized = normalized.replace(PLACE_TRAILING_QUALIFIER, '').trim();
  }
  return placeKey(normalized);
}

function sortedTokensKey(spaced: string): string {
  const tokens = spaced.split(' ').filter((token) => token !== '');
  return tokens.length >= 2 ? [...tokens].sort().join(' ') : '';
}

const SPECIAL_DISTRICT_ABBREVS: readonly (readonly [RegExp, string])[] = [
  [/\bswcd\b/giu, 'soil and water conservation district'],
  [/\bscd\b/giu, 'soil conservation district'],
  [/\brcd\b/giu, 'resource conservation district'],
  [/\bpud\b/giu, 'public utility district'],
  [/\bfpd\b/giu, 'fire protection district'],
  [/\bwsd\b/giu, 'water and sanitation district'],
];

function expandSpecialDistrictName(name: string): string {
  let result = name
    .replace(/\bmt\.(?=\S)/giu, 'mount ')
    .replace(/\bmt\.?\s+/giu, 'mount ')
    .replace(/\bst\.(?=\S)/giu, 'saint ')
    .replace(/\bst\.?\s+/giu, 'saint ')
    .replace(/\bste\.(?=\S)/giu, 'sainte ')
    .replace(/\bste\.?\s+/giu, 'sainte ')
    .replace(/\bft\.(?=\S)/giu, 'fort ')
    .replace(/\bft\.?\s+/giu, 'fort ');
  for (const [pattern, replacement] of SPECIAL_DISTRICT_ABBREVS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

const SPECIAL_SERVICE_NOUNS: ReadonlySet<string> = new Set([
  'hospital',
  'conservation',
  'fire',
  'water',
  'sewer',
  'utility',
  'port',
  'park',
  'cemetery',
  'library',
  'irrigation',
  'transit',
  'sanitation',
  'drainage',
  'recreation',
]);

function specialDistrictRelaxedBag(name: string): string {
  const tokens = districtFallbackKey(expandSpecialDistrictName(name))
    .split(' ')
    .filter((token) => token !== '');
  if (tokens.length < 2) return '';
  const hasHospital = tokens.includes('hospital');
  const hasServiceNoun = tokens.some((token) => SPECIAL_SERVICE_NOUNS.has(token));
  const filtered = tokens.filter((token) => {
    if (token === 'and') return false;
    if (hasServiceNoun && token === 'county') return false;
    if (hasHospital && token === 'public') return false;
    if (hasServiceNoun && token === 'district') return false;
    return true;
  });
  return filtered.length >= 2 ? [...filtered].sort().join(' ') : '';
}

function specialDistrictNumberedPrefixBag(name: string): string {
  const tokens = districtFallbackKey(expandSpecialDistrictName(name))
    .split(' ')
    .filter((token) => token !== '');
  let lastNumIdx = -1;
  for (let i = 0; i < tokens.length; i += 1) {
    if (/^\d+[a-z]?$/u.test(tokens[i] ?? '')) lastNumIdx = i;
  }
  if (lastNumIdx < 2 || lastNumIdx >= tokens.length - 1) return '';
  const prefixTokens = tokens.slice(0, lastNumIdx + 1);
  if (!prefixTokens.some((token) => SPECIAL_SERVICE_NOUNS.has(token))) return '';
  return specialDistrictRelaxedBag(prefixTokens.join(' '));
}

function specialDistrictNumberlessStem(name: string): string {
  const tokens = specialDistrictRelaxedBag(name)
    .split(' ')
    .filter((token) => token !== '' && !/^\d+$/u.test(token));
  return tokens.length >= 2 ? tokens.join(' ') : '';
}

const FIRE_DISTRICT_MUNICIPAL_KINDS: ReadonlySet<string> = new Set([
  'township',
  'borough',
  'city',
  'town',
  'village',
]);

function fireDistrictKindRelaxedBag(name: string): string {
  const tokens = specialDistrictRelaxedBag(name)
    .split(' ')
    .filter((token) => token !== '');
  if (!tokens.includes('fire') || !tokens.some((token) => /^\d+[a-z]?$/u.test(token))) {
    return '';
  }
  const filtered = tokens.filter((token) => !FIRE_DISTRICT_MUNICIPAL_KINDS.has(token));
  return filtered.length >= 3 ? [...filtered].sort().join(' ') : '';
}

const SCHOOL_TOKENS: Readonly<Record<string, string>> = {
  sd: 'school district',
  isd: 'independent school district',
  cisd: 'consolidated independent school district',
  usd: 'unified school district',
  cusd: 'community unit school district',
  ccsd: 'community consolidated school district',
  uhsd: 'union high school district',
  csd: 'central school district',
  ufsd: 'union free school district',
  rsd: 'regional school district',
  lsd: 'local school district',
  evsd: 'exempted village school district',
  jvsd: 'joint vocational school district',
  msad: 'school administrative district',
  rsu: 'regional school unit',
  dist: 'district',
  distr: 'district',
  dept: 'department',
  hist: 'historical',
  loc: 'local',
  exemp: 'exempted',
  vlg: 'village',
  vil: 'village',
  cty: 'city',
  voc: 'vocational',
  sch: 'school',
  schl: 'school',
  schs: 'schools',
  schls: 'schools',
  pub: 'public',
  co: 'county',
  cnty: 'county',
  ind: 'independent',
  indep: 'independent',
  unif: 'unified',
  cons: 'consolidated',
  consol: 'consolidated',
  comm: 'community',
  elem: 'elementary',
  jt: 'joint',
  jnt: 'joint',
  twp: 'township',
  boro: 'borough',
  st: 'saint',
  ste: 'sainte',
  mt: 'mount',
  ft: 'fort',
  vly: 'valley',
  spgs: 'springs',
  crk: 'creek',
  hts: 'heights',
  hgts: 'heights',
  pk: 'park',
  lk: 'lake',
  isl: 'island',
  is: 'island',
  wa: 'washington',
};

const SCHOOL_DROPPED: ReadonlySet<string> = new Set(['the', 'of', 'no', 'number', 'num', 'in']);
const SCHOOL_BOILERPLATE: ReadonlySet<string> = new Set([
  'school',
  'schools',
  'district',
  'public',
  'unified',
  'independent',
  'consolidated',
  'community',
  'central',
  'regional',
  'administrative',
  'free',
  'unit',
  'union',
  'joint',
  'elementary',
  'high',
  'division',
  'department',
  'system',
  'board',
  'education',
]);

const SPACED_PROPER_PREFIX =
  /\b(de|la|du)\s+(kalb|soto|witt|baca|porte|crosse|salle|grange|rue|paz|plata|moure|page)\b/giu;
const SPACED_MC_PREFIX = /\bmc\s+([a-z]{2,})\b/giu;

const ROMAN_DISTRICT_NUMBERS: Readonly<Record<string, string>> = {
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  x: '10',
  xi: '11',
  xii: '12',
  xiii: '13',
  xiv: '14',
  xv: '15',
  o: '0',
};

/** Normalized school-district comparison key handling abbreviations, `No.`, leading zeros, and codes. */
export function schoolDistrictKey(name: string): string {
  const prepared = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\bk\s*-\s*12\b/gu, ' ')
    .replace(/['’]/gu, '')
    .replace(/&/gu, ' and ')
    .replace(/#/gu, ' ')
    .replace(SPACED_PROPER_PREFIX, '$1$2')
    .replace(SPACED_MC_PREFIX, 'mc$1')
    .replace(/(\d+)\s*\(\s*([a-z])\s*\)/gu, '$1$2')
    .replace(/\b0*(\d+)\s*-\s*([a-z])\b/gu, '$1$2')
    .replace(
      /\br\s*-\s*(xv|xiv|xiii|xii|xi|x|ix|viii|vii|vi|v|iv|iii|ii|i|o)\b/gu,
      (_m, rom: string) => `r${ROMAN_DISTRICT_NUMBERS[rom] ?? rom}`,
    )
    .replace(
      /\br\s+(xv|xiv|xiii|xii|xi|ix|viii|vii|vi|v|iv|iii|ii)\b/gu,
      (_m, rom: string) => `r${ROMAN_DISTRICT_NUMBERS[rom] ?? rom}`,
    )
    .replace(/\b(re|r|jt|j|c)\s*-\s*0*(\d+[a-z]?)\b/gu, '$1$2')
    .replace(/\b(j|jt)\s+0*(\d+)\b/gu, '$1$2')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  const rawTokens = prepared === '' ? [] : prepared.split(' ');
  const expanded: string[] = [];
  for (let i = 0; i < rawTokens.length; i += 1) {
    const token = rawTokens[i] ?? '';
    if (token === '') continue;
    const next = rawTokens[i + 1] ?? '';
    if ((token === 're' || token === 'r' || token === 'jt') && /^\d+[a-z]?$/u.test(next)) {
      expanded.push(`${token}${next.replace(/^0+(?=\d)/u, '')}`);
      i += 1;
      continue;
    }
    if (/^\d+$/u.test(token)) {
      expanded.push(String(Number(token)));
      continue;
    }
    if (/^0+\d+[a-z]$/u.test(token)) {
      expanded.push(token.replace(/^0+(?=\d)/u, ''));
      continue;
    }
    const mapped = SCHOOL_TOKENS[token];
    if (mapped !== undefined) {
      expanded.push(...mapped.split(' '));
    } else {
      expanded.push(token);
    }
  }
  return expanded.filter((token) => token !== '' && !SCHOOL_DROPPED.has(token)).join(' ');
}

/** Secondary school-district key keeping parenthetical disambiguators while removing boilerplate. */
function schoolDistrictParensBagKey(name: string): string {
  const base = schoolDistrictKey(name);
  if (base === '') return '';
  const kept = base.split(' ').filter((token) => token !== '' && !SCHOOL_BOILERPLATE.has(token));
  return kept.length >= 2 ? [...kept].sort().join(' ') : '';
}

/** Secondary school-district key removing generic organizational words while preserving geographic words and numbers. */
export function schoolDistrictFallbackKey(name: string): string {
  const preserveJoint = name.replace(/(\d+)\s*\(\s*([A-Za-z])\s*\)/gu, '$1$2');
  const withoutParens = preserveJoint.replace(/\s*\([^)]*\)\s*/gu, ' ').trim();
  const base = schoolDistrictKey(withoutParens !== '' ? withoutParens : preserveJoint);
  if (base === '') return '';
  const kept = base.split(' ').filter((token) => token !== '' && !SCHOOL_BOILERPLATE.has(token));
  return kept.join(' ');
}

function schoolDistrictCityRelaxedBag(name: string): string {
  const base = schoolDistrictFallbackKey(name);
  if (base === '') return '';
  const tokens = base.split(' ').filter((token) => token !== '');
  if (tokens.includes('county')) return '';
  const withoutCity = tokens.filter((token) => token !== 'city');
  return withoutCity.length >= 1 ? [...withoutCity].sort().join(' ') : '';
}

function isCityNamedCounty(unitName: string, rowName: string): boolean {
  // Counties whose proper name ends in "City" before "County" (e.g., Charles City County, James City County).
  const rawRow = rowName
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const rawUnit = unitName
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return rawUnit === `${rawRow} county` || rawUnit === `${rawRow} parish`;
}

function normalizePartyLocality(locality: string): string {
  return locality
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/gu, '')
    .replace(/\bst\.(?=\S)/gu, 'saint ')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bste\.(?=\S)/gu, 'sainte ')
    .replace(/\bste\.?\s+/gu, 'sainte ')
    .replace(/\bmt\.(?=\S)/gu, 'mount ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/\bft\.(?=\S)/gu, 'fort ')
    .replace(/\bft\.?\s+/gu, 'fort ')
    .replace(/[^a-z0-9\s]+/gu, ' ')
    .replace(/\bward\s+0*(\d+)\b/gu, 'ward $1')
    .replace(/\s+/gu, ' ')
    .trim();
}

function foldBoroSpelling(text: string): string {
  return text.replace(/borough\b/gu, 'boro');
}

function parsePartyUnitName(name: string): {
  readonly locality: string;
  readonly party: string;
  readonly exactKey: string;
} | null {
  const match = PARTY_UNIT_CUE.exec(name.trim());
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const locality = match[1].trim();
  const party = match[2].toLowerCase().replace(/\s+/gu, ' ');
  const exactLocality = normalizePartyLocality(locality);
  if (exactLocality === '') return null;
  return { locality, party, exactKey: `${exactLocality}|${party}` };
}

function extractWardNumberFromSeat(seat: string | null | undefined): string | null {
  if (seat === null || seat === undefined) return null;
  const m = /\bward\s+0*(\d+)\b/iu.exec(seat);
  return m?.[1] ?? null;
}

function matchPartyLocalityKey(
  exactKey: string,
  locality: string,
  party: string,
  partyUnits: readonly DirectoryUnitRef[],
): string | null {
  const exact = partyUnits.filter((unit) => parsePartyUnitName(unit.name)?.exactKey === exactKey);
  if (exact.length === 1) return exact[0]?.source_key ?? null;
  if (exact.length > 1) return null;

  // Fold -borough / -boro spelling variants (e.g. Foxboro <-> Foxborough, North Attleboro <-> North Attleborough).
  const foldedExactKey = foldBoroSpelling(exactKey);
  if (foldedExactKey !== exactKey || partyUnits.some((u) => /borough\b/iu.test(u.name))) {
    const folded = partyUnits.filter((unit) => {
      const parsed = parsePartyUnitName(unit.name);
      return parsed !== null && foldBoroSpelling(parsed.exactKey) === foldedExactKey;
    });
    if (folded.length === 1) return folded[0]?.source_key ?? null;
    if (folded.length > 1) return null;
  }

  const targetPlace = directoryPlaceKey(locality);
  if (targetPlace === '') return null;
  const byPlace = partyUnits.filter((unit) => {
    const parsed = parsePartyUnitName(unit.name);
    return (
      parsed !== null &&
      parsed.party === party &&
      directoryPlaceKey(parsed.locality) === targetPlace
    );
  });
  if (byPlace.length === 1) return byPlace[0]?.source_key ?? null;
  if (byPlace.length > 1) {
    const hasCounty = EXPLICIT_COUNTY_CUE.test(locality);
    const hasCity = EXPLICIT_CITY_CUE.test(locality) && !hasCounty;
    if (hasCounty) {
      const counties = byPlace.filter((unit) => {
        const parsed = parsePartyUnitName(unit.name);
        return parsed !== null && EXPLICIT_COUNTY_CUE.test(parsed.locality);
      });
      if (counties.length === 1) return counties[0]?.source_key ?? null;
    }
    if (hasCity) {
      const cities = byPlace.filter((unit) => {
        const parsed = parsePartyUnitName(unit.name);
        return (
          parsed !== null &&
          EXPLICIT_CITY_CUE.test(parsed.locality) &&
          !EXPLICIT_COUNTY_CUE.test(parsed.locality)
        );
      });
      if (cities.length === 1) return cities[0]?.source_key ?? null;
    }
  }
  return null;
}

function matchPartyUnit(
  rowName: string,
  units: readonly DirectoryUnitRef[],
  seat?: string | null,
): string | null {
  const target = parsePartyUnitName(rowName);
  if (target === null) return null;
  const partyUnits = units.filter((unit) => unit.kind === 'party');
  if (partyUnits.length === 0) return null;

  // When a municipal committee row names a specific ward in its seat field (e.g. unit "Boston
  // Democratic Committee", seat "Boston — Ward 1"), resolve strictly to that ward's dedicated
  // party committee unit. When no dedicated ward unit exists (e.g. Fall River, Brockton), leave
  // the ward row unplaced rather than routing it onto the single city committee.
  const seatWard = extractWardNumberFromSeat(seat);
  const localityHasWard = /\bward\s+\d+\b/iu.test(target.exactKey);
  const seatHasWard = seatWard !== null || /\bward\s+[a-z0-9-]+\b/iu.test(seat ?? '');
  const isCountyParty = EXPLICIT_COUNTY_CUE.test(target.locality);
  if (seatHasWard && !localityHasWard && !isCountyParty) {
    if (seatWard !== null) {
      const wardLocality = `${target.locality} Ward ${seatWard}`;
      const wardExactKey = `${normalizePartyLocality(wardLocality)}|${target.party}`;
      const wardHit = matchPartyLocalityKey(wardExactKey, wardLocality, target.party, partyUnits);
      if (wardHit !== null) return wardHit;
    }
    return null;
  }

  const direct = matchPartyLocalityKey(target.exactKey, target.locality, target.party, partyUnits);
  if (direct !== null) return direct;

  return null;
}

const SCHOOL_LEGAL_CLASS_TOKENS: ReadonlySet<string> = new Set([
  'local',
  'exempted',
  'village',
  'city',
]);

type SchoolLegalClass = 'local' | 'exempted_village' | 'city';

function schoolDistrictLegalClass(key: string): SchoolLegalClass | null {
  if (/\bexempted\s+village\b/u.test(key)) return 'exempted_village';
  if (/\blocal\b/u.test(key)) return 'local';
  if (/\bcity\b/u.test(key)) return 'city';
  return null;
}

function schoolDistrictClasslessFallbackKey(name: string): string {
  const fallback = schoolDistrictFallbackKey(name);
  if (fallback === '') return '';
  return fallback
    .split(' ')
    .filter((token) => token !== '' && !SCHOOL_LEGAL_CLASS_TOKENS.has(token))
    .join(' ');
}

function schoolDistrictsConflictInClass(rowKey: string, unitKey: string): boolean {
  const rowClass = schoolDistrictLegalClass(rowKey);
  const unitClass = schoolDistrictLegalClass(unitKey);
  return rowClass !== null && unitClass !== null && rowClass !== unitClass;
}

function narrowSchoolDistrictByGradeLevel(
  rowKey: string,
  candidates: readonly DirectoryUnitRef[],
): readonly DirectoryUnitRef[] {
  if (candidates.length <= 1) return candidates;
  const rowIsHigh = /\b(?:high|secondary)\b/u.test(rowKey);
  const rowIsElem = /\belementary\b/u.test(rowKey);
  if (rowIsHigh && !rowIsElem) {
    const highs = candidates.filter((unit) =>
      /\b(?:high|secondary)\b/u.test(schoolDistrictKey(unit.name)),
    );
    return highs.length > 0 ? highs : candidates;
  }
  if (rowIsElem && !rowIsHigh) {
    const elems = candidates.filter((unit) => {
      const uk = schoolDistrictKey(unit.name);
      return /\belementary\b/u.test(uk) && !/\bhigh\b/u.test(uk);
    });
    return elems.length > 0 ? elems : candidates;
  }
  if (!rowIsHigh && !rowIsElem) {
    const nonHigh = candidates.filter((unit) => {
      const uk = schoolDistrictKey(unit.name);
      return !/\b(?:high|secondary)\b/u.test(uk) || /\b(?:unified|elementary)\b/u.test(uk);
    });
    if (nonHigh.length === 1) return nonHigh;
  }
  return candidates;
}
function unitBelongsToCounty(
  unit: DirectoryUnitRef,
  countyKey: string,
  matchingCountyKeys: ReadonlySet<string>,
): boolean {
  if (unit.kind === 'county') {
    return directoryPlaceKey(unit.name) === countyKey;
  }
  if (unit.county !== undefined && unit.county !== null && unit.county.trim() !== '') {
    return directoryPlaceKey(unit.county) === countyKey;
  }
  if (unit.parent_key !== undefined && unit.parent_key !== null) {
    return matchingCountyKeys.has(unit.parent_key);
  }
  if (
    unit.kind === 'city' &&
    matchingCountyKeys.size === 0 &&
    directoryPlaceKey(unit.name) === countyKey &&
    ((unit.state !== undefined && INDEPENDENT_CITY_STATES.has(unit.state)) ||
      CONSOLIDATED_UNIT_CUE.test(unit.name) ||
      KNOWN_CONSOLIDATED_KEYS.has(countyKey))
  ) {
    return true;
  }
  return false;
}

/**
 * Restricts candidate units to the row's named county so a missing municipality, township, or
 * district never falls back to a same-named unit in a different county.
 */
function filterUnitsByCounty(
  units: readonly DirectoryUnitRef[],
  rawCounty: string,
): readonly DirectoryUnitRef[] {
  const countyKey = directoryPlaceKey(rawCounty);
  if (countyKey === '') return [];
  const matchingCountyKeys = new Set(
    units
      .filter((unit) => unit.kind === 'county' && directoryPlaceKey(unit.name) === countyKey)
      .map((unit) => unit.source_key),
  );
  return units.filter((unit) => unitBelongsToCounty(unit, countyKey, matchingCountyKeys));
}

type DirectoryUnitRow = Pick<DirectoryHolder, 'unit_name' | 'unit_kind'> & {
  readonly unit_county?: string | null | undefined;
  readonly county?: string | null | undefined;
  readonly office_title?: string | null | undefined;
  readonly body_name?: string | null | undefined;
  readonly seat?: string | null | undefined;
};

/**
 * The one conservation district of the state with the row's name. A state gives each of them a name
 * of its own, and one that covers several counties is listed under one while its rows print another.
 * Fire, water and other districts share names across counties, and the listing can lack the one a
 * row means, so they stay in their county. Refused when a second district shares the name apart from
 * a number, a county in brackets or the word county, or when only that part differs.
 */
function matchStatewideConservationDistrict(
  name: string,
  units: readonly DirectoryUnitRef[],
): string | null {
  const stem = specialDistrictNumberlessStem(name);
  if (!stem.split(' ').includes('conservation')) return null;
  const namesakes = units.filter(
    (unit) => unit.kind === 'special_district' && specialDistrictNumberlessStem(unit.name) === stem,
  );
  const only = namesakes[0];
  if (only === undefined || namesakes.length !== 1) return null;
  const written = (text: string) =>
    sortedTokensKey(districtFallbackKey(expandSpecialDistrictName(text.replace(/[()]/gu, ' '))));
  return written(only.name) === written(name) ? only.source_key : null;
}

const SCHOOL_STATE_CODE_TAIL =
  /^(.*\bs\.?d\.?|.*\bschool\s+dist(?:rict)?\.?)\s+(?:no\.?\s*)?[a-z]{0,2}\d[\da-z/-]*$/iu;

const COUNTY_OR_PARISH_CUE = /\b(?:county|parish|borough)\b/iu;
const WRITTEN_NAME_KIND_SUFFIX = /\s+(?:city|town|village|borough|township|cdp)$/iu;

function printedNumbersOf(text: string): ReadonlySet<string> {
  const matches = text.match(/\d+/gu);
  if (matches === null) return new Set();
  return new Set(matches.map((token) => String(Number(token))));
}

function normalizeWrittenWords(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim()
    .replace(/\bst\b/gu, 'saint')
    .replace(/\bste\b/gu, 'sainte')
    .replace(/\bmt\b/gu, 'mount')
    .replace(/\bft\b/gu, 'fort');
}

function bracketedQualifier(text: string): string | null {
  const match = /\(([^()]*)\)/u.exec(text);
  const inner = match?.[1]?.trim() ?? '';
  return inner === '' ? null : inner;
}

/**
 * Extracts alternate written forms from a unit or row name:
 * - `Urban <Place> CDP` -> `<Place>`
 * - `<A> (<Alias>) <B>` -> `<A> <B>`, and `<Alias> <B>` when `<Alias>` is not a county/number
 * - `<A>/<B>` -> each side longer than 5 characters
 */
function alternateUnitNames(name: string): readonly string[] {
  const out: string[] = [];
  const urban = /^Urban\s+(.+)\s+CDP$/u.exec(name.trim());
  if (urban?.[1] !== undefined) {
    out.push(urban[1].trim());
  }
  const parens = /^(.*?)\s*\(([^()]{3,})\)\s*(.*)$/u.exec(name);
  if (parens !== null) {
    const without = `${parens[1] ?? ''} ${parens[3] ?? ''}`.replace(/\s+/gu, ' ').trim();
    if (without !== '') out.push(without);
    const inner = (parens[2] ?? '').trim();
    if (inner !== '' && !COUNTY_OR_PARISH_CUE.test(inner) && !/\d/u.test(inner)) {
      const fromInner = `${inner} ${parens[3] ?? ''}`.replace(/\s+/gu, ' ').trim();
      if (fromInner !== '') out.push(fromInner);
    }
  }
  if (/\S\/\S/u.test(name)) {
    for (const part of name.split('/')) {
      const trimmed = part.trim();
      if (trimmed.length > 5) out.push(trimmed);
    }
  }
  return out;
}

/**
 * Verifies that a wide cross-county lookup preserves the written place name (so e.g. `Orange` in
 * Orange County never matches `Orange City` in neighboring Volusia County) and does not cross two
 * differing parenthetical qualifiers on special districts (e.g. Spartanburg vs Greenville County).
 */
export function sameWrittenUnitName(
  printed: string,
  unit: Pick<DirectoryUnitRef, 'kind' | 'name'>,
): boolean {
  if (unit.kind === 'special_district') {
    const a = bracketedQualifier(printed);
    const b = bracketedQualifier(unit.name);
    if (a !== null && b !== null && normalizeWrittenWords(a) !== normalizeWrittenWords(b)) {
      return false;
    }
    return true;
  }
  if (unit.kind !== 'city' && unit.kind !== 'township') return true;
  if (COUNTY_OR_PARISH_CUE.test(printed)) return true;
  const candidateNames = [unit.name, ...alternateUnitNames(unit.name)];
  const strippedPrinted = printed
    .replace(/^(?:the\s+)?(?:city|town|village|borough|township)\s+of\s+/iu, '')
    .trim();
  const printedForms = [
    strippedPrinted,
    strippedPrinted.replace(WRITTEN_NAME_KIND_SUFFIX, '').trim(),
  ].map(normalizeWrittenWords);
  for (const candidate of candidateNames) {
    const bare = candidate.replace(WRITTEN_NAME_KIND_SUFFIX, '').trim();
    const unitForms = [normalizeWrittenWords(candidate), normalizeWrittenWords(bare)];
    if (printedForms.some((pf) => pf !== '' && unitForms.includes(pf))) {
      return true;
    }
  }
  return false;
}

function expandTxSchoolCodes(name: string, state: string | undefined): string {
  if (state !== 'TX') return name;
  return name
    .replace(/\bCSD\b/gu, 'Common School District')
    .replace(/\bMSD\b/gu, 'Municipal School District');
}

function stripSchoolCommonWord(name: string): string {
  return name
    .replace(/\bcommon\b/giu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function stripParenthetical(name: string): string {
  return name
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function matchSchoolByCodeOrCommon(
  row: DirectoryUnitRow,
  units: readonly DirectoryUnitRef[],
): string | null {
  if (row.unit_kind !== 'school_district') return null;
  const rawCounty = (row.unit_county ?? row.county)?.trim() ?? '';
  let scopedUnits: readonly DirectoryUnitRef[] = units;
  if (rawCounty !== '') {
    const hasCountyMetadata = units.some(
      (unit) =>
        unit.kind === 'school_district' &&
        ((unit.county !== undefined && unit.county !== null && unit.county.trim() !== '') ||
          (unit.parent_key !== undefined && unit.parent_key !== null)),
    );
    if (hasCountyMetadata) {
      scopedUnits = filterUnitsByCounty(units, rawCounty);
      if (scopedUnits.length === 0) return null;
    }
  }
  const state = scopedUnits.find((u) => u.state !== undefined)?.state;
  const schools = scopedUnits.filter((u) => u.kind === 'school_district');
  if (schools.length === 0) return null;

  const expandedRow = stripSchoolCommonWord(expandTxSchoolCodes(row.unit_name, state));
  const codeMatch = SCHOOL_STATE_CODE_TAIL.exec(expandedRow);
  if (codeMatch?.[1] !== undefined) {
    const stemKey = schoolDistrictKey(codeMatch[1]);
    const stripGenericSchoolTail = (raw: string): string =>
      schoolDistrictKey(raw)
        .replace(/\b(?:public\s+schools?|school\s+district|schools?|district)\b/gu, ' ')
        .replace(/\s+/gu, ' ')
        .trim();
    const coreStem = stripGenericSchoolTail(codeMatch[1]);
    if (coreStem !== '') {
      const coreMatches = schools.filter(
        (u) =>
          stripGenericSchoolTail(
            stripSchoolCommonWord(stripParenthetical(expandTxSchoolCodes(u.name, state))),
          ) === coreStem,
      );
      if (coreMatches.length === 1) return coreMatches[0]?.source_key ?? null;
      if (coreMatches.length > 1) return null;
    }
    const fallbackStem = schoolDistrictFallbackKey(codeMatch[1]);
    if (
      fallbackStem !== '' &&
      schools.filter(
        (u) =>
          schoolDistrictFallbackKey(
            stripSchoolCommonWord(stripParenthetical(expandTxSchoolCodes(u.name, state))),
          ) === fallbackStem,
      ).length > 1
    ) {
      return null;
    }
    if (stemKey !== '') {
      const exactStem = schools.filter(
        (u) =>
          schoolDistrictKey(
            stripSchoolCommonWord(stripParenthetical(expandTxSchoolCodes(u.name, state))),
          ) === stemKey,
      );
      if (exactStem.length === 1) return exactStem[0]?.source_key ?? null;
      if (exactStem.length > 1) return null;

      const strippedRow = { ...row, unit_name: codeMatch[1] };
      const plainUnits = scopedUnits.map((u) =>
        u.kind === 'school_district'
          ? { ...u, name: stripSchoolCommonWord(expandTxSchoolCodes(u.name, state)) }
          : u,
      );
      const viaCore = matchUnitByName(strippedRow, plainUnits);
      if (viaCore !== null) return viaCore;
    }
  }

  const normalizedRow = { ...row, unit_name: expandedRow };
  if (
    expandedRow !== row.unit_name ||
    schools.some((u) => /\b(?:common|csd|msd)\b/iu.test(u.name))
  ) {
    const plainUnits = scopedUnits.map((u) =>
      u.kind === 'school_district'
        ? { ...u, name: stripSchoolCommonWord(expandTxSchoolCodes(u.name, state)) }
        : u,
    );
    const viaPlain = matchUnitByName(normalizedRow, plainUnits);
    if (viaPlain !== null) return viaPlain;
  }
  return null;
}

function matchUnitByAlias(
  row: DirectoryUnitRow,
  units: readonly DirectoryUnitRef[],
  matcher: (r: DirectoryUnitRow, u: readonly DirectoryUnitRef[]) => string | null,
): string | null {
  const rowAlts = alternateUnitNames(row.unit_name);
  const hits = new Set<string>();
  for (const alt of rowAlts) {
    const hit = matcher({ ...row, unit_name: alt }, units);
    if (hit !== null) hits.add(hit);
  }
  const aliasedUnits: DirectoryUnitRef[] = [];
  for (const unit of units) {
    for (const alt of alternateUnitNames(unit.name)) {
      aliasedUnits.push({ ...unit, name: alt });
    }
  }
  if (aliasedUnits.length > 0) {
    for (const candidateName of [row.unit_name, ...rowAlts]) {
      const hit = matcher({ ...row, unit_name: candidateName }, aliasedUnits);
      if (hit !== null) hits.add(hit);
    }
  }
  if (hits.size !== 1) return null;
  const matchedKey = [...hits][0];
  const unit = units.find((candidate) => candidate.source_key === matchedKey);
  if (unit === undefined) return null;
  // Every printed number in the row name must remain present in the matched unit's name so
  // numbered districts never collapse onto an unnumbered or differently numbered namesake
  // (e.g. `Port of Grant Co Dist 03` must never match `Grant County Port District/port of Warden`).
  const unitNums = printedNumbersOf(unit.name);
  for (const num of printedNumbersOf(row.unit_name)) {
    if (!unitNums.has(num)) return null;
  }
  return unit.source_key;
}

function unitCountyName(unit: DirectoryUnitRef, units: readonly DirectoryUnitRef[]): string {
  const direct = unit.county?.trim() ?? '';
  if (direct !== '') return direct;
  if (unit.parent_key !== undefined && unit.parent_key !== null) {
    const parent = units.find((u) => u.source_key === unit.parent_key && u.kind === 'county');
    if (parent !== undefined) return parent.name;
  }
  return '';
}

function countSameNamedUnits(unit: DirectoryUnitRef, units: readonly DirectoryUnitRef[]): number {
  if (unit.kind === 'school_district') {
    const target = schoolDistrictKey(stripParenthetical(unit.name));
    if (target === '') return 1;
    return units.filter(
      (u) =>
        u.kind === 'school_district' && schoolDistrictKey(stripParenthetical(u.name)) === target,
    ).length;
  }
  if (unit.kind === 'special_district') {
    const target = districtNameKey(expandSpecialDistrictName(stripParenthetical(unit.name)));
    if (target === '') return 1;
    return units.filter(
      (u) =>
        u.kind === 'special_district' &&
        districtNameKey(expandSpecialDistrictName(stripParenthetical(u.name))) === target,
    ).length;
  }
  const target = directoryPlaceKey(unit.name);
  if (target === '') return 1;
  return units.filter((u) => u.kind === unit.kind && directoryPlaceKey(u.name) === target).length;
}

function matchUnitDirect(row: DirectoryUnitRow, units: readonly DirectoryUnitRef[]): string | null {
  return matchUnitByName(row, units) ?? matchSchoolByCodeOrCommon(row, units);
}

/**
 * Second look in the whole state for a row whose stated county holds no unit of its name:
 * - Splits multi-county cells (`Big Horn, Park`, `Delaware / Franklin`) and retries each county.
 * - Accepts a conservation district uniquely named statewide.
 * - Accepts a unique unit whose county touches the row's county in the Census county adjacency
 *   table (for places straddling county lines), or when the row's county name is misspelled /
 *   missing from the state's counties, or when the unit carries no county and its county has no
 *   county government in our listing (e.g. Massachusetts counties, merged parishes).
 * - Never matches a county or township across county lines, never matches across non-adjacent
 *   counties, and refuses any cross-county match whose written name disagrees.
 */
function matchUnitOutsideCounty(
  row: DirectoryUnitRow,
  rawCounty: string,
  units: readonly DirectoryUnitRef[],
): string | null {
  if (row.unit_kind === null || row.unit_kind === 'county') return null;

  if (row.unit_kind === 'special_district') {
    return matchStatewideConservationDistrict(row.unit_name, units);
  }

  if (directoryPlaceKey(rawCounty) === '') return null;

  const countyParts = [
    ...new Set(
      rawCounty
        .split(/\s*(?:,|;|\/|&|\band\b)\s*/iu)
        .map((part) => part.trim())
        .filter((part) => part !== '' && directoryPlaceKey(part) !== ''),
    ),
  ];
  if (countyParts.length === 0) return null;
  if (countyParts.length > 1) {
    const partHits = new Set<string>();
    for (const part of countyParts) {
      const hit = matchUnitDirect({ ...row, unit_county: part, county: part }, units);
      if (hit !== null) partHits.add(hit);
    }
    if (partHits.size === 1) return [...partHits][0] ?? null;
    if (partHits.size > 1) return null;
  }

  const wideRow: DirectoryUnitRow = { ...row, unit_county: null, county: null };
  const key =
    matchUnitDirect(wideRow, units) ??
    matchUnitByAlias(wideRow, units, (r, u) => matchUnitDirect(r, u));
  if (key === null) return null;

  const unit = units.find((candidate) => candidate.source_key === key);
  if (unit === undefined || unit.kind === 'county' || unit.kind === 'state') return null;
  if (countSameNamedUnits(unit, units) !== 1) return null;
  if (!sameWrittenUnitName(row.unit_name, unit)) return null;

  const state = unit.state ?? units.find((u) => u.state !== undefined)?.state ?? null;
  const resolvedUnitCounty = unitCountyName(unit, units);
  const unitHasCounty = resolvedUnitCounty !== '' || (unit.parent_key ?? null) !== null;

  const rowGeos =
    state === null ? [] : [...new Set(countyParts.flatMap((part) => countyGeoidsFor(state, part)))];
  const unitGeos =
    state === null || resolvedUnitCounty === '' ? [] : countyGeoidsFor(state, resolvedUnitCounty);

  if (!unitHasCounty) {
    // A unit without county metadata (e.g., MA municipalities where county government is abolished,
    // or merged city-parish school boards): accept only when the row's county has no county unit
    // in our listing.
    if (filterUnitsByCounty(units, rawCounty).length === 0) return unit.source_key;
    if (state !== null && rowGeos.length > 0) {
      const rowHasCountyUnit = units.some(
        (u) =>
          u.kind === 'county' && countyGeoidsFor(state, u.name).some((g) => rowGeos.includes(g)),
      );
      if (!rowHasCountyUnit) return unit.source_key;
    }
    return null;
  }

  // Civil townships belong strictly to a single county and never straddle county lines.
  if (unit.kind === 'township') return null;

  if (unitGeos.length === 0) return null;

  // Misspelled county name not matching any county of the state (e.g. `Tualre` -> Tulare County CA):
  // accept the unique statewide unit only when the raw county matches no county in the state.
  if (rowGeos.length === 0) {
    const matchesKnownCountyUnit = countyParts.some((part) => {
      const pk = directoryPlaceKey(part);
      return (
        pk !== '' && units.some((u) => u.kind === 'county' && directoryPlaceKey(u.name) === pk)
      );
    });
    return matchesKnownCountyUnit ? null : unit.source_key;
  }

  // County-line place lookup: accept ONLY when the row's county and the unit's county are the same
  // or share a border in the Census county adjacency table.
  return rowGeos.some((rowGeo) =>
    unitGeos.some((unitGeo) => areCountiesAdjacentOrSame(rowGeo, unitGeo)),
  )
    ? unit.source_key
    : null;
}

/**
 * Resolves a directory row's unit name and kind to the unique matching jurisdiction key,
 * returning null whenever zero or multiple candidates match. When the row supplies a county
 * and candidate units carry county metadata, matching is restricted to that county, with a
 * guarded second look across the state for county-line neighbors, unlinked-county units, and
 * alternate written names.
 */
export function matchDirectoryUnit(
  row: DirectoryUnitRow,
  units: readonly DirectoryUnitRef[],
): string | null {
  const direct = matchUnitDirect(row, units);
  if (direct !== null) return direct;

  const aliased = matchUnitByAlias(row, units, (r, u) => matchUnitDirect(r, u));
  if (aliased !== null) return aliased;

  const rawCounty = (row.unit_county ?? row.county)?.trim() ?? '';
  if (rawCounty === '') return null;
  return matchUnitOutsideCounty(row, rawCounty, units);
}

/** The unique unit of the row's name and kind, inside the row's county when it prints one. */
function matchUnitByName(row: DirectoryUnitRow, units: readonly DirectoryUnitRef[]): string | null {
  if (row.unit_kind === null && PARTY_UNIT_CUE.test(row.unit_name.trim())) {
    return matchPartyUnit(row.unit_name, units, row.seat);
  }
  const trimmedName = row.unit_name.trim();
  const hasCountyCue = EXPLICIT_COUNTY_CUE.test(trimmedName);
  const hasTownshipCue = EXPLICIT_TOWNSHIP_CUE.test(trimmedName);
  const hasCityCue =
    EXPLICIT_CITY_CUE.test(trimmedName) &&
    !hasCountyCue &&
    !CONSOLIDATED_UNIT_CUE.test(trimmedName);
  const hasTownshipOfficeCue =
    row.unit_kind === null &&
    !hasCountyCue &&
    !hasCityCue &&
    /\btownship\b/iu.test(`${row.office_title ?? ''} ${row.body_name ?? ''}`);

  const kinds = hasTownshipOfficeCue ? (['township'] as const) : unitKinds(row.unit_kind);

  const rawCounty = (row.unit_county ?? row.county)?.trim() ?? '';
  let scopedUnits: readonly DirectoryUnitRef[] = units;
  if (rawCounty !== '') {
    const hasCountyMetadata = units.some(
      (unit) =>
        kinds.includes(unit.kind) &&
        (unit.kind === 'county' ||
          (unit.county !== undefined && unit.county !== null && unit.county.trim() !== '') ||
          (unit.parent_key !== undefined && unit.parent_key !== null)),
    );
    if (hasCountyMetadata) {
      scopedUnits = filterUnitsByCounty(units, rawCounty);
      if (scopedUnits.length === 0) return null;
    }
  }

  if (row.unit_kind === 'special_district') {
    const key = districtNameKey(row.unit_name);
    if (key === '') return null;
    const exact = scopedUnits.filter(
      (unit) => kinds.includes(unit.kind) && districtNameKey(unit.name) === key,
    );
    if (exact.length === 1) return exact[0]?.source_key ?? null;
    if (exact.length > 1) return null;

    const expandedKey = districtNameKey(expandSpecialDistrictName(row.unit_name));
    if (expandedKey !== '' && expandedKey !== key) {
      const expanded = scopedUnits.filter(
        (unit) =>
          kinds.includes(unit.kind) &&
          districtNameKey(expandSpecialDistrictName(unit.name)) === expandedKey,
      );
      if (expanded.length === 1) return expanded[0]?.source_key ?? null;
      if (expanded.length > 1) return null;
    }

    const fallbackKey = districtFallbackKey(expandSpecialDistrictName(row.unit_name));
    if (fallbackKey === '') return null;
    const fallback = scopedUnits.filter(
      (unit) =>
        kinds.includes(unit.kind) &&
        districtFallbackKey(expandSpecialDistrictName(unit.name)) === fallbackKey,
    );
    if (fallback.length === 1) return fallback[0]?.source_key ?? null;
    if (fallback.length > 1) return null;

    const bagKey = sortedTokensKey(fallbackKey);
    if (bagKey !== '') {
      const byBag = scopedUnits.filter(
        (unit) =>
          kinds.includes(unit.kind) &&
          sortedTokensKey(districtFallbackKey(expandSpecialDistrictName(unit.name))) === bagKey,
      );
      if (byBag.length === 1) return byBag[0]?.source_key ?? null;
      if (byBag.length > 1) return null;
    }

    const relaxedKey = specialDistrictRelaxedBag(row.unit_name);
    if (relaxedKey !== '') {
      const byRelaxed = scopedUnits.filter(
        (unit) => kinds.includes(unit.kind) && specialDistrictRelaxedBag(unit.name) === relaxedKey,
      );
      if (byRelaxed.length === 1) return byRelaxed[0]?.source_key ?? null;
      if (byRelaxed.length > 1) return null;

      // Safe municipal-kind fallback for numbered fire districts (e.g. `Woodbridge Fire District No. 1`
      // vs `Woodbridge Township FD No. 1`), preserving exact district number and county scope.
      const fireKindBag = fireDistrictKindRelaxedBag(row.unit_name);
      if (fireKindBag !== '') {
        const byFireKind = scopedUnits.filter(
          (unit) =>
            kinds.includes(unit.kind) && fireDistrictKindRelaxedBag(unit.name) === fireKindBag,
        );
        if (byFireKind.length === 1) return byFireKind[0]?.source_key ?? null;
        if (byFireKind.length > 1) return null;
      }

      // Safe trailing-locality fallback when a numbered special district carries a trailing city or
      // alias (`King Co Hosp Dist 2 Kirkland` vs `King County Public Hospital District 2`) and the
      // numbered prefix matches a unique district with the same service noun and exact number.
      const numberedPrefix = specialDistrictNumberedPrefixBag(row.unit_name);
      if (numberedPrefix !== '' && numberedPrefix !== relaxedKey) {
        const byPrefix = scopedUnits.filter(
          (unit) =>
            kinds.includes(unit.kind) && specialDistrictRelaxedBag(unit.name) === numberedPrefix,
        );
        if (byPrefix.length === 1) return byPrefix[0]?.source_key ?? null;
        if (byPrefix.length > 1) return null;
      }

      // Safe unique-stem fallback when one side carries a trailing district number (e.g., `Prosser
      // Hosp Dist 1` vs `Prosser Public Hospital District`, or `Kennewick Hosp Dist` vs `Kennewick
      // Public Hospital District 1`) and no other numbered district shares the stem.
      const rowHasNum = /\b\d+\b/u.test(relaxedKey);
      const stem = specialDistrictNumberlessStem(row.unit_name);
      if (stem !== '') {
        const stemMatches = scopedUnits.filter((unit) => {
          if (!kinds.includes(unit.kind)) return false;
          if (specialDistrictNumberlessStem(unit.name) !== stem) return false;
          const unitHasNum = /\b\d+\b/u.test(specialDistrictRelaxedBag(unit.name));
          // Never cross-match two different explicit numbers (`Dist 1` vs `Dist 2`).
          return rowHasNum !== unitHasNum;
        });
        if (stemMatches.length === 1) return stemMatches[0]?.source_key ?? null;
      }
    }
    return null;
  }

  if (row.unit_kind === 'school_district') {
    const key = schoolDistrictKey(row.unit_name);
    if (key === '') return null;
    const exact = scopedUnits.filter(
      (unit) => kinds.includes(unit.kind) && schoolDistrictKey(unit.name) === key,
    );
    if (exact.length === 1) return exact[0]?.source_key ?? null;
    if (exact.length > 1) return null;

    if (row.unit_name.includes('(')) {
      const parensBag = schoolDistrictParensBagKey(row.unit_name);
      if (parensBag !== '') {
        const byParensBag = scopedUnits.filter(
          (unit) =>
            kinds.includes(unit.kind) && schoolDistrictParensBagKey(unit.name) === parensBag,
        );
        if (byParensBag.length === 1) return byParensBag[0]?.source_key ?? null;
        if (byParensBag.length > 1) return null;
      }
    }

    const fallbackKey = schoolDistrictFallbackKey(row.unit_name);
    if (fallbackKey === '') return null;
    const fallback = narrowSchoolDistrictByGradeLevel(
      key,
      scopedUnits.filter(
        (unit) => kinds.includes(unit.kind) && schoolDistrictFallbackKey(unit.name) === fallbackKey,
      ),
    );
    if (fallback.length === 1) return fallback[0]?.source_key ?? null;
    if (fallback.length > 1) return null;

    const bagKey = sortedTokensKey(fallbackKey);
    if (bagKey !== '') {
      const byBag = narrowSchoolDistrictByGradeLevel(
        key,
        scopedUnits.filter(
          (unit) =>
            kinds.includes(unit.kind) &&
            sortedTokensKey(schoolDistrictFallbackKey(unit.name)) === bagKey,
        ),
      );
      if (byBag.length === 1) return byBag[0]?.source_key ?? null;
      if (byBag.length > 1) return null;
    }

    const classlessKey = schoolDistrictClasslessFallbackKey(row.unit_name);
    if (classlessKey !== '') {
      const byClassless = narrowSchoolDistrictByGradeLevel(
        key,
        scopedUnits.filter((unit) => {
          if (!kinds.includes(unit.kind)) return false;
          if (schoolDistrictClasslessFallbackKey(unit.name) !== classlessKey) return false;
          return !schoolDistrictsConflictInClass(key, schoolDistrictKey(unit.name));
        }),
      );
      if (byClassless.length === 1) return byClassless[0]?.source_key ?? null;
      if (byClassless.length > 1) return null;
    }

    // Safe optional `city` token fallback (`Logan City School District` <-> `Logan School District`,
    // `Salt Lake School District` <-> `Salt Lake City School District`), strictly excluding `county`.
    const cityRelaxed = schoolDistrictCityRelaxedBag(row.unit_name);
    if (cityRelaxed !== '') {
      const rowHasCity = fallbackKey.split(' ').includes('city');
      const byCityRelaxed = scopedUnits.filter((unit) => {
        if (!kinds.includes(unit.kind)) return false;
        if (schoolDistrictCityRelaxedBag(unit.name) !== cityRelaxed) return false;
        if (schoolDistrictsConflictInClass(key, schoolDistrictKey(unit.name))) return false;
        const unitHasCity = schoolDistrictFallbackKey(unit.name).split(' ').includes('city');
        return rowHasCity !== unitHasCity;
      });
      if (byCityRelaxed.length === 1) return byCityRelaxed[0]?.source_key ?? null;
      if (byCityRelaxed.length > 1) return null;
    }

    const stemMatch = /^(.+?)\s+\d+$/u.exec(fallbackKey);
    const stem = stemMatch?.[1]?.trim() ?? '';
    if (stem !== '' && !/\d/u.test(stem)) {
      const byStem = scopedUnits.filter((unit) => {
        if (!kinds.includes(unit.kind)) return false;
        return schoolDistrictFallbackKey(unit.name) === stem;
      });
      if (byStem.length === 1) return byStem[0]?.source_key ?? null;
    } else if (!/\d/u.test(fallbackKey)) {
      const byNumberedUnit = scopedUnits.filter((unit) => {
        if (!kinds.includes(unit.kind)) return false;
        const unitFallback = schoolDistrictFallbackKey(unit.name);
        const m = /^(.+?)\s+\d+$/u.exec(unitFallback);
        return m?.[1]?.trim() === fallbackKey;
      });
      if (byNumberedUnit.length === 1) return byNumberedUnit[0]?.source_key ?? null;
    }
    return null;
  }

  const key = directoryPlaceKey(row.unit_name);
  if (key === '') return null;

  // When a county-level directory explicitly names an independent city (`Baltimore City`,
  // `Richmond City`, `St. Louis City`, `Fairfax City`, `City of Norfolk`) and a unique city unit
  // exists (and no county is literally named `<Name> County` like `Charles City County`), bind to
  // the independent city rather than mis-routing to the same-named county.
  if (row.unit_kind === 'county' && hasCityCue) {
    const literalCounty = scopedUnits.filter(
      (unit) => unit.kind === 'county' && isCityNamedCounty(unit.name, trimmedName),
    );
    if (literalCounty.length === 1) return literalCounty[0]?.source_key ?? null;
    const matchingCities = scopedUnits.filter(
      (unit) => unit.kind === 'city' && directoryPlaceKey(unit.name) === key,
    );
    if (matchingCities.length === 1) return matchingCities[0]?.source_key ?? null;
  }

  const found = scopedUnits.filter(
    (unit) => kinds.includes(unit.kind) && directoryPlaceKey(unit.name) === key,
  );
  if (found.length === 1) return found[0]?.source_key ?? null;

  // Disambiguate collisions when multiple kinds share a name (e.g., city vs township, city vs county).
  if (found.length > 1) {
    // Disambiguate first by explicit Census legal-class suffix (e.g., NY/NJ/PA/WI towns vs villages/townships).
    const classSuffix =
      row.unit_kind === 'town'
        ? /\s+town$/iu
        : row.unit_kind === 'village'
          ? /\s+village$/iu
          : row.unit_kind === 'city'
            ? /\s+city$/iu
            : row.unit_kind === 'borough'
              ? /\s+borough$/iu
              : row.unit_kind === 'township'
                ? /\s+(?:charter\s+)?township$/iu
                : null;
    if (classSuffix !== null) {
      const byClass = found.filter((unit) => classSuffix.test(unit.name));
      if (byClass.length === 1) return byClass[0]?.source_key ?? null;
    }
    if (row.unit_kind === 'city' || row.unit_kind === 'village' || row.unit_kind === 'borough') {
      const cities = found.filter((unit) => unit.kind === 'city');
      if (cities.length === 1) return cities[0]?.source_key ?? null;
    }
    if (hasCountyCue && !hasCityCue && !hasTownshipCue) {
      const counties = found.filter((unit) => unit.kind === 'county');
      if (counties.length === 1) return counties[0]?.source_key ?? null;
    }
    if (hasCityCue) {
      const cities = found.filter((unit) => unit.kind === 'city');
      if (cities.length === 1) return cities[0]?.source_key ?? null;
    }
    if (hasTownshipCue && !hasCityCue && !hasCountyCue) {
      const townships = found.filter((unit) => unit.kind === 'township');
      if (townships.length === 1) return townships[0]?.source_key ?? null;
    }
    return null;
  }

  // Zero direct matches: safely check independent cities and consolidated city-counties/boroughs.
  if (row.unit_kind === 'county') {
    const cityFallback = scopedUnits.filter((unit) => {
      if (unit.kind !== 'city') return false;
      if (directoryPlaceKey(unit.name) !== key) return false;
      return (
        (unit.state !== undefined && INDEPENDENT_CITY_STATES.has(unit.state)) ||
        CONSOLIDATED_UNIT_CUE.test(unit.name) ||
        KNOWN_CONSOLIDATED_KEYS.has(key)
      );
    });
    if (cityFallback.length === 1) return cityFallback[0]?.source_key ?? null;

    const aliases = CONSOLIDATED_COUNTY_CITY_ALIASES[key];
    if (aliases !== undefined) {
      const aliasMatches = scopedUnits.filter(
        (unit) =>
          unit.kind === 'city' &&
          aliases.some(
            (alias) => unit.state === alias.state && directoryPlaceKey(unit.name) === alias.cityKey,
          ),
      );
      if (aliasMatches.length === 1) return aliasMatches[0]?.source_key ?? null;
    }
  }

  if (row.unit_kind === 'municipality' || row.unit_kind === 'city') {
    const consolidatedCounty = scopedUnits.filter(
      (unit) =>
        unit.kind === 'county' &&
        directoryPlaceKey(unit.name) === key &&
        (CONSOLIDATED_UNIT_CUE.test(unit.name) || KNOWN_CONSOLIDATED_KEYS.has(key)),
    );
    if (consolidatedCounty.length === 1) return consolidatedCounty[0]?.source_key ?? null;
  }

  if (
    row.unit_kind === 'county' ||
    row.unit_kind === 'city' ||
    row.unit_kind === 'town' ||
    row.unit_kind === 'municipality' ||
    row.unit_kind === null
  ) {
    const aliasMatches = scopedUnits.filter((unit) => {
      if (unit.kind !== 'city' && unit.kind !== 'county') return false;
      if (unit.state === undefined) return false;
      const targets = CONSOLIDATED_STATE_ALIASES[unit.state]?.[key];
      if (targets === undefined) return false;
      return targets.includes(directoryPlaceKey(unit.name));
    });
    if (aliasMatches.length === 1) return aliasMatches[0]?.source_key ?? null;
  }

  // Statewide directories (e.g., judicial-circuit District Attorneys modeled on `state:XX`)
  // carry `unit_kind: null` and the state's own name (`Georgia`, `Tennessee`, `Kentucky`).
  if (
    rawCounty === '' &&
    row.unit_kind === null &&
    !hasCountyCue &&
    !hasCityCue &&
    !hasTownshipCue &&
    !hasTownshipOfficeCue
  ) {
    const stateMatch = units.filter(
      (unit) => unit.kind === 'state' && directoryPlaceKey(unit.name) === key,
    );
    if (stateMatch.length === 1) return stateMatch[0]?.source_key ?? null;
  }

  return null;
}

// ---------------------------------------------------------------------------------------------
// 2. Governing-body role classification & exact title normalization

/** Words naming a seat on a general-purpose or special-district governing body. */
const BODY_WORDS =
  /\b(?:council(?:member|man|woman|person|lor|or)?s?|supervisors?|commissioners?|county\s+commission|city\s+commission|town\s+commission|village\s+commission|borough\s+commission|municipal\s+commission|commissioners'?\s+court|alder(?:m[ae]n|wom[ae]n|persons?)|select(?:m[ae]n|wom[ae]n|persons?)|select\s?board|assembly(?:member|man|woman|person)?s?|borough\s+assembly|municipal\s+assembly|police\s+jur(?:y|ors?)|quorum\s+court|fiscal\s+court|trustees?|legislature|legislators?|board\s+of\s+education|school\s+board|school\s+committee|school\s+directors?|board\s+of\s+school\s+directors|board\s+of\s+directors|board\s+of\s+governors|board\s+of\s+regents|(?:soil\s+(?:and|&)\s+water\s+)?conservation\s+district\s+(?:directors?|supervisors?|commissioners?)|governing\s+board|freeholders?|township\s+committee|town\s+board|village\s+board|county\s+board|prudential\s+committee|city\s+representatives?)\b/iu;

/** Non-governing appointed or specialized boards that must never route to a general governing board. */
const ALWAYS_OTHER_BODY_WORDS =
  /\b(?:elections?|canvass|zoning|planning|appeals|assessment|equalization|review|ethics|personnel|civil\s+service|drain\s+commissioner|license\s+commissioner|revenue\s+commissioner|commissioner\s+of\s+(?:the\s+)?revenue|tax\s+commissioner|highway\s+commissioners?|road\s+commissioners?|commissioners?\s+of\s+(?:roads|highways)|supervisors?\s+of\s+(?:the\s+)?checklist|checklist\s+supervisors?|checklist|trust\s+funds?|public\s+funds?|listers?|auditors?)\b/iu;

const GENERAL_UNIT_OTHER_BODY_WORDS =
  /\b(?:library|health|public\s+affairs|cemeter(?:y|ies)|(?:hwy\.?|road)\s+commissioners?|budget\s+committee)\b/iu;

const TOWNSHIP_SCHOOL_BOARD_WORDS =
  /\b(?:board\s+of\s+education|board\s+of\s+school\s+commissioners|school\s+(?:board|committee|district|trustees?|directors?))\b/iu;

/** States where a township Trustee is a separate single-seat executive officer, not a board seat. */
const TOWNSHIP_EXECUTIVE_TRUSTEE_STATES: ReadonlySet<string> = new Set(['IN', 'MO']);

const TOWNSHIP_EXECUTIVE_TRUSTEE_TITLE =
  /^(?:(?:(?:[a-z.'-]+\s+){0,3}township|town)\s+)?trustee(?:\s*(?:\(\s*ex\s+officio\s+treasurer\s*\)|(?:(?:and|&|or)\s+|[-–—/]\s*)(?:ex\s+officio\s+)?treasurer))?$/iu;

const DEPUTY_OR_ASSISTANT_BODY_ROLE =
  /\b(?:deputy|assistant|asst\.?|acting|interim)\s+(?:town(?:ship)?\s+)?(?:supervisor|trustee)\b/iu;

const TOWNSHIP_BOARD_MEMBER_TITLE =
  /^(?:(?:(?:[a-z.'-]+\s+){0,3}(?:township|town)\s+)?(?:advisory\s+)?board(?:\s+(?:members?|directors?|chair(?:man|woman|person)?|vice[-\s]?chair(?:man|woman|person)?|president|vice[-\s]?president|secretary))?|(?:(?:district|dist\.?|seat|position|ward)\s+[a-z0-9-]+\s+)?(?:(?:township|town)\s+)?(?:advisory\s+)?board\s+members?|(?:(?:township|town)\s+)?(?:advisory\s+)?board\s*[-–—,:]\s*(?:member|district|dist\.?|seat|position|ward|at[-\s]large).*)$/iu;

const TOWNSHIP_BOARD_BODY_NAME = /\b(?:township|town)\s+(?:advisory\s+)?board\b/iu;

const GENERIC_BOARD_MEMBER_TITLE =
  /^(?:member|board\s+member|chair(?:man|woman|person)?|vice[-\s]?chair(?:man|woman|person)?|president|vice[-\s]?president|secretary)$/iu;

const TOWN_SUPERVISOR_TITLE = /\bsupervisor\b/iu;
const NON_TOWN_SUPERVISOR_QUALIFIER =
  /\b(?:deputy|assistant|asst\.?|acting|interim|vice|highway|highways|elections?|assessments?|checklist|conservation|water|sewer|drain|council(?:member|man|woman|person|lor|or)?|trustee|board\s+member)\b/iu;

/** True when a town/township directory title specifically names the town supervisor office. */
export function isTownSupervisorTitle(officeTitle: string | null | undefined): boolean {
  const trimmed = officeTitle?.trim() ?? '';
  if (trimmed === '') return false;
  return TOWN_SUPERVISOR_TITLE.test(trimmed) && !NON_TOWN_SUPERVISOR_QUALIFIER.test(trimmed);
}

/**
 * Selects the governing-body office type(s) for a township unit. New York towns model their
 * single-seat Supervisor as `township-board` and their multi-seat Town Council / Town Board as
 * `city-council`, so when a township carries a `city-council` office only Supervisor rows route
 * to `township-board` while council, town-board, and trustee rows route to `city-council`.
 */
export function townshipBodyOfficeTypes(
  offices: readonly Pick<BodyOffice, 'officeTypeId'>[],
  officeTitle?: string | null,
): readonly string[] {
  if (offices.some((o) => o.officeTypeId === 'city-council')) {
    if (
      isTownSupervisorTitle(officeTitle) &&
      offices.some((o) => o.officeTypeId === 'township-board')
    ) {
      return ['township-board'];
    }
    return ['city-council'];
  }
  return ['township-board'];
}

/**
 * Specialized municipal/county boards and commissions whose members are often titled "Commissioner"
 * or "Trustee" but must never be placed on a city council, select board, or county commission.
 */
const GENERAL_PURPOSE_SPECIALIZED_BOARD_WORDS =
  /\b(?:parks?|cemeter(?:y|ies)|water|sewer|wastewater|light|electric|utilit(?:y|ies)|housing|redevelopment|conservation|trust\s+funds?|recreation|playground|finance|public\s+works|dpw|harbor|waterway|airport|parking|transit|hospital|veterans|historic(?:al)?|cultural|community\s+preservation|open\s+space|retirement|pension|sinking\s+fund|memorial|endowment|scholarship|cable|energy|forestry|shade\s+tree|solid\s+waste|sanitation|assessors?|appraisal\s+district|fire\s+(?:commission|board|district)|police\s+(?:commission|board))\b/iu;

/**
 * In Massachusetts cities and towns, ONLY Select Board / Board of Selectmen / Town Council /
 * City Council / Board of Aldermen posts belong on the municipal governing body.
 */
const MA_MUNICIPAL_GOVERNING_BODY_WORDS =
  /\b(?:select\s?board|board\s+of\s+selectm[ae]n|select(?:m[ae]n|wom[ae]n|persons?)|(?:city|town|common)\s+council|council(?:member|man|woman|person|lor|or)?s?|board\s+of\s+alder(?:m[ae]n|wom[ae]n|persons?)|alder(?:m[ae]n|wom[ae]n|persons?))\b/iu;

const VICE_MAYOR = /\b(?:vice|deputy)[-\s]+mayor\b|\bmayor\s+pro[-\s]?tem/iu;

const MAYOR_AND_BODY =
  /\bmayor\s*(?:&|and)\s*(?:(?:city|town|village|borough|municipal)\s+)?(?:council|alder(?:m[ae]n|wom[ae]n|persons?)|commission(?:ers?)?|board|trustees?|burgesses?)\b/iu;

const COUNTY_EXECUTIVE_TITLE =
  /\b(?:county\s+(?:executive|mayor|board\s+president|chief\s+executive)|parish\s+president|borough\s+(?:president|mayor)|president\s+of\s+the\s+county\s+board)\b|^\s*county\s+judge\s*[-–—/]?\s*executive\s*$/iu;

const COUNTY_JUDGE_EXECUTIVE_TITLE = /^\s*county\s+judge\s*$/iu;

const MUNICIPAL_CHIEF_EXECUTIVE_TITLE =
  /^(?:(?:village|town|borough|city)\s+president|president|mayor[-\s]president|chief\s+elected\s+official|town\s+chairman|village\s+chair(?:man|woman|person)?)$/iu;

const EXPLICIT_MUNICIPAL_PRESIDENT_TITLE =
  /^(?:(?:village|town)\s+president|president\s+of\s+the\s+(?:village|town)|mayor[-\s]president)$/iu;

const COUNCIL_PRESIDENT_TITLE =
  /\b(?:(?:city|town|village|borough|common|municipal|metro(?:politan)?)\s+)?council\s+(?:vice\s+)?president\b|\bpresident(?:\s+pro\s+tem(?:pore)?)?\s+of\s+(?:the\s+)?(?:(?:city|town|village|borough|common|municipal|metro(?:politan)?)\s+)?council\b/iu;

const NATIONAL_PRESIDENT_TITLE =
  /^(?:u\.?\s?s\.?\s+|united\s+states?\s+)?president(?:\s+of\s+(?:the\s+)?united\s+states.*)?$/iu;

const EXPLICIT_US_PRESIDENT_TITLE =
  /^(?:u\.?\s?s\.?\s+|united\s+states?\s+)president\b|\bpresident\s+of\s+(?:the\s+)?united\s+states\b/iu;

const COUNTY_BOARD_CHAIR_TITLE =
  /^(?:county\s+board\s+chair(?:man|woman|person)?|chair(?:man|woman|person)?\s+of\s+the\s+(?:county\s+board|board\s+of\s+(?:county\s+)?(?:commissioners|supervisors)))$/iu;

const COUNTY_MAGISTRATE_TITLE = /^\s*(?:county\s+)?magistrate\s*$/iu;

/**
 * True when a row names the President of the United States (e.g. a county roster listing
 * `President` under a consolidated city-county such as Duval/Jacksonville) so it never routes
 * onto a municipal chief-executive office.
 */
export function isNationalPresidentRow(
  row: Pick<DirectoryHolder, 'office_title'> & {
    readonly unit_kind?: DirectoryHolder['unit_kind'];
  },
): boolean {
  const title = (row.office_title ?? '').trim();
  if (title === '') return false;
  if (EXPLICIT_US_PRESIDENT_TITLE.test(title)) return true;
  return row.unit_kind === 'county' && NATIONAL_PRESIDENT_TITLE.test(title);
}

const UNIT_TYPE_PREFIX_RE = /^(?:(?:city|town|village|borough|township|county|parish)\s+of\s+)/iu;
const UNIT_TYPE_SUFFIX_RE =
  /\s+(?:city|town|village|borough|township|charter\s+township|county|parish|municipality)$/iu;

function stripUnitNameFromText(text: string, unitName: string | null | undefined): string {
  const raw = unitName?.trim() ?? '';
  if (raw === '') return text;
  const base = raw.replace(UNIT_TYPE_PREFIX_RE, '').replace(UNIT_TYPE_SUFFIX_RE, '').trim();
  if (base.length < 2) return text;
  const escaped = base
    .split(/\s+/u)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
    .join('\\s+');
  return text.replace(new RegExp(`\\b${escaped}\\b`, 'giu'), ' ');
}

/** Classifies a directory row's office title/body into mayor, county executive, governing-body member, or null. */
export function classifyDirectoryRole(
  row: Pick<DirectoryHolder, 'office_title' | 'body_name' | 'role'> & {
    readonly unit_kind?: DirectoryHolder['unit_kind'];
    readonly unit_name?: DirectoryHolder['unit_name'];
  },
  unitKind?: BJurisdiction['kind'],
  unitState?: string,
  unitName?: string,
): 'mayor' | 'executive' | 'member' | null {
  const title = row.office_title ?? '';
  const body = row.body_name ?? '';
  if (isNationalPresidentRow(row)) return null;
  if (COUNTY_EXECUTIVE_TITLE.test(title)) return 'executive';
  if (COUNCIL_PRESIDENT_TITLE.test(title)) return 'member';
  // County Judge is an executive office in states such as TX and AR, but a judicial office in NY.
  if (COUNTY_JUDGE_EXECUTIVE_TITLE.test(title) && unitState !== 'NY') return 'executive';
  if (/\bmayor\b/iu.test(title) && !VICE_MAYOR.test(title) && !MAYOR_AND_BODY.test(title)) {
    return 'mayor';
  }
  if (
    (unitKind === 'city' || unitKind === undefined) &&
    EXPLICIT_MUNICIPAL_PRESIDENT_TITLE.test(title.trim())
  ) {
    return 'mayor';
  }
  if (
    unitKind === 'city' &&
    body.trim() === '' &&
    MUNICIPAL_CHIEF_EXECUTIVE_TITLE.test(title.trim())
  ) {
    return 'mayor';
  }
  if (unitKind === 'county' && COUNTY_BOARD_CHAIR_TITLE.test(title.trim())) {
    return 'member';
  }
  const named = `${title} ${body}`;
  // Strip the municipality/county's own name before testing side-board words (park, water, light,
  // harbor, etc.) so places like Winter Park, Oak Park, and Menlo Park keep their city council.
  const effectiveUnitName = unitName ?? row.unit_name;
  const namedForSideBoardCheck = stripUnitNameFromText(named, effectiveUnitName);
  if (ALWAYS_OTHER_BODY_WORDS.test(namedForSideBoardCheck)) return null;
  if (
    unitKind !== 'special_district' &&
    GENERAL_UNIT_OTHER_BODY_WORDS.test(namedForSideBoardCheck)
  ) {
    return null;
  }
  if (unitKind === 'township' && TOWNSHIP_SCHOOL_BOARD_WORDS.test(namedForSideBoardCheck)) {
    return null;
  }
  if (
    (unitKind === 'city' || unitKind === 'township' || unitKind === 'county') &&
    GENERAL_PURPOSE_SPECIALIZED_BOARD_WORDS.test(namedForSideBoardCheck)
  ) {
    return null;
  }
  // In Massachusetts cities and towns, never classify bare "Commissioner", "Trustee", or
  // specialized town boards onto the Select Board or City/Town Council.
  if (unitState === 'MA' && (unitKind === 'city' || unitKind === 'township')) {
    return MA_MUNICIPAL_GOVERNING_BODY_WORDS.test(named) || VICE_MAYOR.test(title)
      ? 'member'
      : null;
  }
  if (unitKind === 'township' && DEPUTY_OR_ASSISTANT_BODY_ROLE.test(title)) {
    return null;
  }
  // County Trustee in Tennessee is the county treasurer, not a board trustee.
  if (unitKind === 'county' && /^\s*(?:county\s+)?trustee\s*$/iu.test(title) && body === '') {
    return null;
  }
  // Township Trustee in Indiana and Missouri is a single-seat executive officer, not a member of
  // the separate multi-seat township board.
  if (
    unitKind === 'township' &&
    unitState !== undefined &&
    TOWNSHIP_EXECUTIVE_TRUSTEE_STATES.has(unitState) &&
    TOWNSHIP_EXECUTIVE_TRUSTEE_TITLE.test(title.trim())
  ) {
    return null;
  }
  if (
    unitKind === 'township' &&
    (TOWNSHIP_BOARD_MEMBER_TITLE.test(title.trim()) ||
      (TOWNSHIP_BOARD_BODY_NAME.test(body) &&
        (title.trim() === '' || GENERIC_BOARD_MEMBER_TITLE.test(title.trim()))))
  ) {
    return 'member';
  }
  if (
    BODY_WORDS.test(named) ||
    VICE_MAYOR.test(title) ||
    (unitKind === 'county' && COUNTY_MAGISTRATE_TITLE.test(title))
  ) {
    return 'member';
  }
  return null;
}

/**
 * Fallback placement for municipal mayors in jurisdictions (such as general-law towns where the
 * mayor sits on the undivided at-large council and no separate `mayor` office is modeled) and for
 * elected municipal chief executives (`First Selectman`, `Borough Warden`). Never creates a seat
 * when no matching office exists, and never routes onto a districted or placeholder body.
 */
export function matchMayorWithoutSeparateOffice(input: {
  readonly role: 'mayor' | 'executive' | 'member' | null;
  readonly officeTitle: string | null;
  readonly bodyOffices: readonly BodyOffice[];
  readonly unitOffices: readonly BodyOffice[];
  readonly records: ReadonlyMap<string, DirectoryOfficeRecord> | undefined;
}): { readonly slug: string; readonly seat: null } | null {
  if (input.role !== 'mayor' || input.records === undefined) return null;
  // If any separate mayor office already exists on the unit, never fall back to the council.
  if (input.unitOffices.some((o) => o.officeTypeId === 'mayor')) return null;

  // 1. Check for a single-seat `county-executive` office explicitly titled Mayor (consolidated cities/boroughs).
  const execMayors = input.unitOffices.filter((o) => {
    if (o.officeTypeId !== 'county-executive' || o.seats !== 1) return false;
    const rec = input.records?.get(o.slug);
    return rec !== undefined && !rec.placeholder && /\bmayor\b/iu.test(rec.title);
  });
  if (execMayors.length === 1 && execMayors[0] !== undefined) {
    return { slug: execMayors[0].slug, seat: null };
  }

  // 2. Check for an undivided, non-placeholder at-large multi-seat `city-council` (e.g., general-law
  // towns whose mayor is selected from or sits on the council as one of its members).
  const councils = input.bodyOffices.filter((o) => {
    if (o.officeTypeId !== 'city-council' || o.seats < 2) return false;
    if (
      o.label !== null &&
      o.jurisdictionDistrictLabel !== true &&
      !/^at[- ]large$/iu.test(o.label)
    ) {
      return false;
    }
    const rec = input.records?.get(o.slug);
    return rec !== undefined && !rec.placeholder;
  });
  if (councils.length === 1 && councils[0] !== undefined && input.bodyOffices.length === 1) {
    return { slug: councils[0].slug, seat: null };
  }

  return null;
}

/**
 * Normalizes an exact office title for case-, diacritic-, punctuation-, abbreviation-,
 * spaced-prefix-, and leading-zero-tolerant comparison without merging distinct offices.
 */
export function normalizeExactTitle(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[‘’`]/gu, "'")
    .replace(/[–—]/gu, '-')
    .replace(/\s*&\s*/gu, ' and ')
    .replace(/[']/gu, '')
    .replace(/\bst\.(?=\S)/gu, 'saint ')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bste\.(?=\S)/gu, 'sainte ')
    .replace(/\bste\.?\s+/gu, 'sainte ')
    .replace(/\bft\.(?=\S)/gu, 'fort ')
    .replace(/\bft\.?\s+/gu, 'fort ')
    .replace(/\bmt\.(?=\S)/gu, 'mount ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/\bco\.(?=\s|$)/gu, 'county')
    .replace(/\btwp\.?(?=\s|$)/gu, 'township')
    .replace(/\bvlg\.?(?=\s|$)/gu, 'village')
    .replace(/\bhbr\.?(?=\s|$)/gu, 'harbor')
    .replace(/\bdist\.?\s+/gu, 'district ')
    .replace(/\bpct\.?\s+/gu, 'precinct ')
    .replace(/\bwd\.?\s+/gu, 'ward ')
    .replace(/\bld\.?\s+0*(\d+[a-z]?)\b/gu, 'legislative district $1')
    .replace(/\bsmd\.?\s+/gu, 'single member district ')
    .replace(SPACED_PROPER_PREFIX, '$1$2')
    .replace(SPACED_MC_PREFIX, 'mc$1')
    .replace(
      /\b(precinct|ward|district|division|seat|place|post|position|zone|subdistrict|legislative district)\s+(?:no\.?\s*|number\s*|#\s*)?0+(\d+[a-z]?)\b/gu,
      '$1 $2',
    )
    .replace(/\b0+(\d+)\s*-\s*0*(\d+)\b/gu, '$1-$2')
    .replace(/\b(\d+)\s*-\s*0+(\d+)\b/gu, '$1-$2')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Normalizes party precinct/ward/committee title variants while strictly preserving gender
 * qualifiers (`committeeman` vs `committeewoman`, `male` vs `female`) so gendered seats never mix.
 */
export function normalizePartyTitle(title: string): string {
  return normalizeExactTitle(title)
    .replace(/\bpco\b/gu, 'precinct committee officer')
    .replace(/\bprecinct\s+committee\s+member\b/gu, 'precinct committeeperson')
    .replace(/\bchair(?:man|woman|person)\b/gu, 'chair')
    .replace(/\bward\s+(\d+)\s*,?\s*(?:-?\s*)?precinct\s+(\d+)\b/gu, 'ward $1 precinct $2')
    .replace(/\bward\s+(\d+)\s*-\s*(\d+)\b/gu, 'ward $1 precinct $2');
}

/**
 * Matches an exact party title when an office models a combined gender-neutral seat
 * (`Precinct Committeeman or Committeewoman` / `Precinct Committeeman and Committeewoman`)
 * and the directory row reports `Precinct Committeeman`, `Committeewoman`, or `Committeeperson`.
 */
export function matchesCombinedPartyOfficeTitle(targetTitle: string, officeTitle: string): boolean {
  const normOffice = normalizePartyTitle(officeTitle);
  const normTarget = normalizePartyTitle(targetTitle);
  if (normOffice === normTarget) return true;

  // Allow `Ward 1 Precinct 2` <-> `1-2` when the rest of the party title agrees.
  const wardCompactTarget = normTarget.replace(/\bward\s+(\d+)\s+precinct\s+(\d+)\b/gu, '$1-$2');
  const wardCompactOffice = normOffice.replace(/\bward\s+(\d+)\s+precinct\s+(\d+)\b/gu, '$1-$2');
  if (wardCompactTarget === wardCompactOffice) return true;

  // Combined office: `... committeeman (or|and) committeewoman ...`
  const combinedRe = /\bcommitteeman\s+(?:or|and)\s+committeewoman\b/gu;
  if (!combinedRe.test(wardCompactOffice)) return false;
  const collapsedOffice = wardCompactOffice.replace(combinedRe, 'committeeperson');
  const collapsedTarget = wardCompactTarget.replace(
    /\bcommittee(?:man|woman|person)\b/gu,
    'committeeperson',
  );
  return collapsedOffice === collapsedTarget;
}

// ---------------------------------------------------------------------------------------------
// 3. Canonical elected row-officer matching

export type CanonicalRowOfficerFamily =
  | 'sheriff'
  | 'prosecutor'
  | 'assessor'
  | 'tax_assessor_collector'
  | 'tax_collector'
  | 'treasurer'
  | 'auditor'
  | 'comptroller'
  | 'register_of_deeds'
  | 'clerk_recorder'
  | 'clerk_treasurer'
  | 'county_clerk'
  | 'circuit_court_clerk'
  | 'superior_court_clerk'
  | 'district_court_clerk'
  | 'chancery_clerk'
  | 'common_pleas_clerk'
  | 'prothonotary_clerk_of_courts'
  | 'prothonotary'
  | 'court_clerk'
  | 'probate_judge'
  | 'assistant_judge'
  | 'surrogate'
  | 'register_of_wills'
  | 'register_of_probate'
  | 'coroner'
  | 'elections_supervisor'
  | 'surveyor'
  | 'engineer'
  | 'public_administrator'
  | 'public_defender'
  | 'jailer'
  | 'drain_commissioner'
  | 'school_superintendent'
  | 'city_attorney'
  | 'constable'
  | 'justice_of_the_peace'
  | 'city_judge'
  | 'city_marshal'
  | 'city_court_clerk'
  | 'parish_court_judge'
  | 'juvenile_court_judge'
  | 'family_court_judge'
  | 'municipal_traffic_judge'
  | 'moderator'
  | 'lister'
  | 'checklist_supervisor'
  | 'trust_fund_trustee'
  | 'tree_warden'
  | 'highway_superintendent'
  | 'township_trustee'
  | 'high_bailiff'
  | 'public_advocate'
  | 'police_chief'
  | 'board_of_assessment_appeals'
  | 'appraisal_district_director'
  | 'board_of_finance'
  | 'planning_and_zoning'
  | 'zoning_board_of_appeals'
  | 'library_board'
  | 'police_fire_commission'
  | 'water_sewer_commission'
  | 'town_justice'
  | 'village_justice'
  | 'local_justice'
  | 'county_judge';

const NON_PRINCIPAL_OFFICER =
  /\b(?:deputy|assistant|asst\.?|associate|under-?sheriff|undersheriff|chief\s+deputy|acting|interim|former|retired|candidate|elect|vacant|vacancy|pro\s+tem)\b/iu;

/**
 * True when an office title or role carries a non-principal qualifier (`Deputy`, `Assistant`,
 * `Acting`, `Former`, etc.). Strips the constitutional elected office `Assistant Judge`
 * (Vt. Const. ch. II, § 50) before testing so `Acting Assistant Judge` or `Assistant Clerk`
 * remain rejected while `Assistant Judge` and `<County> Assistant Judge` are accepted.
 */
function hasNonPrincipalOfficerQualifier(raw: string): boolean {
  return NON_PRINCIPAL_OFFICER.test(raw.replace(/\bassistant\s+judges?\b/giu, ''));
}

const NON_PRINCIPAL_HOLDER_MARK =
  /\(\s*(?:acting|interim|associate|pro\s+tem)\b|\b(?:acting|interim|pro\s+tem)\b\s*[,)]|^\s*(?:acting|interim|pro\s+tem)\b/iu;

const APPOINTED_MARK = /\b(?:appointed|appt\.?)\b/iu;

const ROW_OFFICER_OFFICE_TYPES: Readonly<Record<CanonicalRowOfficerFamily, ReadonlySet<string>>> = {
  sheriff: new Set(['sheriff', 'city-officer']),
  prosecutor: new Set(['district-attorney']),
  assessor: new Set(['county-assessor', 'city-officer', 'township-officer']),
  tax_assessor_collector: new Set(['county-assessor', 'county-treasurer']),
  tax_collector: new Set([
    'county-treasurer',
    'county-row-other',
    'county-assessor',
    'city-officer',
    'township-officer',
  ]),
  treasurer: new Set(['county-treasurer', 'city-officer', 'township-officer']),
  auditor: new Set(['county-clerk', 'county-row-other', 'city-officer', 'township-officer']),
  comptroller: new Set(['county-row-other', 'city-officer']),
  register_of_deeds: new Set(['county-row-other', 'county-clerk', 'city-officer']),
  clerk_recorder: new Set(['county-clerk', 'county-row-other']),
  clerk_treasurer: new Set([
    'county-clerk',
    'county-treasurer',
    'city-officer',
    'township-officer',
  ]),
  county_clerk: new Set(['county-clerk', 'city-officer', 'township-officer']),
  circuit_court_clerk: new Set(['county-row-other', 'county-clerk']),
  superior_court_clerk: new Set(['county-row-other', 'county-clerk']),
  district_court_clerk: new Set(['county-row-other', 'county-clerk']),
  chancery_clerk: new Set(['county-row-other', 'county-clerk']),
  common_pleas_clerk: new Set(['county-row-other', 'county-clerk']),
  prothonotary_clerk_of_courts: new Set(['county-row-other', 'county-clerk']),
  prothonotary: new Set(['county-row-other']),
  court_clerk: new Set(['county-row-other', 'county-clerk', 'city-officer']),
  probate_judge: new Set(['trial-judge', 'county-row-other']),
  assistant_judge: new Set(['trial-judge']),
  surrogate: new Set(['county-row-other']),
  register_of_wills: new Set(['county-row-other']),
  register_of_probate: new Set(['county-row-other']),
  coroner: new Set(['county-row-other']),
  elections_supervisor: new Set([
    'county-clerk',
    'county-row-other',
    'city-officer',
    'township-officer',
  ]),
  surveyor: new Set(['county-row-other']),
  engineer: new Set(['county-row-other']),
  public_administrator: new Set(['county-row-other']),
  public_defender: new Set(['county-row-other']),
  jailer: new Set(['county-row-other']),
  drain_commissioner: new Set(['county-row-other']),
  school_superintendent: new Set(['school-superintendent']),
  city_attorney: new Set(['city-officer']),
  constable: new Set(['county-row-other', 'city-officer', 'township-officer']),
  justice_of_the_peace: new Set(['trial-judge', 'justice-of-the-peace']),
  city_judge: new Set(['trial-judge']),
  city_marshal: new Set(['city-officer']),
  city_court_clerk: new Set(['city-officer']),
  parish_court_judge: new Set(['trial-judge']),
  juvenile_court_judge: new Set(['trial-judge']),
  family_court_judge: new Set(['trial-judge']),
  municipal_traffic_judge: new Set(['trial-judge']),
  moderator: new Set(['township-officer', 'city-officer']),
  lister: new Set(['township-officer', 'city-officer']),
  checklist_supervisor: new Set(['township-officer', 'city-officer']),
  trust_fund_trustee: new Set(['township-officer', 'city-officer']),
  tree_warden: new Set(['township-officer', 'city-officer']),
  highway_superintendent: new Set(['township-officer']),
  township_trustee: new Set(['township-officer']),
  high_bailiff: new Set(['county-row-other']),
  public_advocate: new Set(['city-officer']),
  police_chief: new Set(['city-officer', 'township-officer']),
  board_of_assessment_appeals: new Set(['township-officer', 'city-officer']),
  appraisal_district_director: new Set(['board-of-review']),
  board_of_finance: new Set(['township-officer', 'city-officer']),
  planning_and_zoning: new Set(['township-officer', 'city-officer']),
  zoning_board_of_appeals: new Set(['township-officer', 'city-officer']),
  library_board: new Set(['township-officer', 'city-officer']),
  police_fire_commission: new Set(['township-officer', 'city-officer']),
  water_sewer_commission: new Set(['township-officer', 'city-officer']),
  town_justice: new Set(['trial-judge', 'justice-of-the-peace']),
  village_justice: new Set(['trial-judge', 'justice-of-the-peace']),
  local_justice: new Set(['trial-judge', 'justice-of-the-peace']),
  county_judge: new Set(['trial-judge']),
  assistant_judge: new Set(['trial-judge']),
};

/** Canonical elected officer families that legitimately sit on multi-seat boards or offices. */
const MULTI_SEAT_ROW_FAMILIES: ReadonlySet<CanonicalRowOfficerFamily> = new Set([
  'appraisal_district_director',
  'assistant_judge',
  'auditor',
  'board_of_assessment_appeals',
  'board_of_finance',
  'checklist_supervisor',
  'city_judge',
  'constable',
  'county_judge',
  'elections_supervisor',
  'justice_of_the_peace',
  'library_board',
  'lister',
  'local_justice',
  'planning_and_zoning',
  'police_fire_commission',
  'town_justice',
  'trust_fund_trustee',
  'village_justice',
  'water_sewer_commission',
  'zoning_board_of_appeals',
]);

/** Officer families whose unsized placeholder county/precinct court offices accept directory rows. */
const PLACEHOLDER_ROW_FAMILIES: ReadonlySet<CanonicalRowOfficerFamily> = new Set([
  'constable',
  'justice_of_the_peace',
]);

function cleanRolePhrase(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[‘’`]/gu, "'")
    .replace(/[–—]/gu, '-')
    .replace(/\s*&\s*/gu, ' and ')
    .replace(/[']/gu, '')
    .replace(/\s*\/\s*/gu, ' - ')
    .replace(/[^a-z0-9\s-]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

const CONSOLIDATED_UNIT_ALIASES: Readonly<Record<string, readonly string[]>> = {
  'baton rouge': ['east baton rouge parish', 'east baton rouge'],
  lafayette: ['lafayette parish'],
  houma: ['terrebonne parish', 'terrebonne'],
  'new orleans': ['orleans parish', 'orleans'],
};

function stripJurisdictionFromOfficeTitle(
  officeTitle: string,
  unitName: string | undefined,
): string {
  let text = cleanRolePhrase(officeTitle);
  // Remove trailing seat qualifier after comma if present in raw title (handled separately via seat check).
  const commaIdx = officeTitle.indexOf(',');
  if (commaIdx !== -1) {
    const before = cleanRolePhrase(officeTitle.slice(0, commaIdx));
    const after = cleanRolePhrase(officeTitle.slice(commaIdx + 1));
    if (unitName !== undefined && directoryPlaceKey(after) === directoryPlaceKey(unitName)) {
      text = before;
    } else if (
      /^(?:north(?:ern)?|south(?:ern)?|east(?:ern)?|west(?:ern)?|districts?|divisions?|place|post|seat|wards?|precinct|area|zone|sections?|election\s+(?:district|section)|\d+(?:st|nd|rd|th)\s+(?:city|justice|parish)\s+court)\b/u.test(
        after,
      )
    ) {
      text = before;
    }
  }
  if (unitName !== undefined) {
    const cleanUnit = cleanRolePhrase(unitName);
    const bareUnit = cleanUnit
      .replace(
        /\s+(?:county|parish|borough|city|town|village|township|municipality|city and county|city and borough)$/u,
        '',
      )
      .trim();
    const aliases = CONSOLIDATED_UNIT_ALIASES[bareUnit] ?? [];
    const candidates = [cleanUnit, bareUnit, ...aliases]
      .filter((s) => s !== '')
      .sort((a, b) => b.length - a.length);
    for (const candidate of candidates) {
      if (text.startsWith(`${candidate} `)) {
        text = text.slice(candidate.length).trim();
        break;
      }
      if (text.endsWith(` of ${candidate}`)) {
        text = text.slice(0, -` of ${candidate}`.length).trim();
        break;
      }
      if (text.endsWith(` for ${candidate}`)) {
        text = text.slice(0, -` for ${candidate}`.length).trim();
        break;
      }
      if (text.endsWith(` ${candidate}`)) {
        text = text.slice(0, -(candidate.length + 1)).trim();
        break;
      }
    }
  }
  return text
    .replace(/^of\s+/u, '')
    .replace(/\s+for$/u, '')
    .trim();
}

const CANONICAL_ROW_PATTERNS: readonly (readonly [RegExp, CanonicalRowOfficerFamily])[] = [
  // Combined offices first (most specific)
  [/^(?:county\s+)?tax\s+assessor(?:\s+and\s+|\s*-\s*)collector$/u, 'tax_assessor_collector'],
  [/^(?:county\s+)?clerk(?:\s+and\s+|\s*-\s*)recorder$/u, 'clerk_recorder'],
  [
    /^(?:(?:county|city|town|township|village|municipal)\s+)?(?:clerk(?:\s+or\s+clerk)?|recorder)(?:\s+and\s+|\s*[-/]\s*|\s+)treasurer$/u,
    'clerk_treasurer',
  ],
  [
    /^(?:(?:county|city|town|village)\s+)?(?:treasurer\s+or\s+clerk-treasurer|clerk\s+or\s+clerk-treasurer)$/u,
    'clerk_treasurer',
  ],

  // Sheriff
  [/^(?:(?:county|parish|city|high)\s+)?sheriff$/u, 'sheriff'],

  // Prosecutors (DA / State's Attorney / County Attorney / Prosecuting Attorney / Commonwealth's Attorney / Solicitor)
  [
    /^(?:(?:county|parish|criminal|circuit)\s+)?(?:district\s+attorney(?:\s+general)?|states?\s+attorney|prosecuting\s+attorney|county\s+and\s+prosecuting\s+attorney|county\s+attorney|county\s+prosecutor|prosecutor|commonwealths?\s+attorney|circuit\s+solicitor|solicitor(?:\s*-\s*general|\s+general)?)$/u,
    'prosecutor',
  ],

  // City / Town Attorney (strictly distinct from County Attorney / DA)
  [
    /^(?:(?:city|town|village|municipal)\s+(?:attorney|prosecutor)|director\s+of\s+law)$/u,
    'city_attorney',
  ],

  // Court clerks (sub-typed so separate court clerks never collide)
  [
    /^(?:(?:county|parish)\s+)?(?:clerk\s+of\s+(?:the\s+)?circuit\s+courts?|circuit\s+(?:court\s+)?clerk)$/u,
    'circuit_court_clerk',
  ],
  [
    /^(?:(?:county|parish)\s+)?(?:clerk\s+of\s+(?:the\s+)?superior\s+courts?|superior\s+court\s+clerk)$/u,
    'superior_court_clerk',
  ],
  [
    /^(?:(?:county|parish)\s+)?(?:clerk\s+of\s+(?:the\s+)?district\s+courts?|district\s+(?:court\s+)?clerk)$/u,
    'district_court_clerk',
  ],
  [/^(?:county\s+)?chancery\s+clerk$/u, 'chancery_clerk'],
  [/^(?:county\s+)?clerk\s+of\s+(?:the\s+)?court\s+of\s+common\s+pleas$/u, 'common_pleas_clerk'],
  [
    /^(?:county\s+)?(?:prothonotary(?:\s+and\s+|\s*-\s*)clerk\s+of\s+(?:the\s+)?courts?|clerk\s+of\s+(?:the\s+)?courts?(?:\s+and\s+|\s*-\s*)prothonotary)$/u,
    'prothonotary_clerk_of_courts',
  ],
  [/^(?:county\s+)?prothonotary$/u, 'prothonotary'],
  [
    /^(?:(?:county|parish|city|municipal)\s+)?(?:clerk\s+of\s+(?:the\s+)?courts?|court\s+clerk)$/u,
    'court_clerk',
  ],

  // Register of Deeds / Recorder
  [
    /^(?:(?:county|parish|city)\s+)?(?:regist(?:er|rar)\s+of\s+deeds(?:\s+and\s+mortgages)?|recorder\s+of\s+(?:deeds|conveyances)|county\s+recorder|recorder)$/u,
    'register_of_deeds',
  ],

  // Probate judge / Orphans' court judge / Vermont county Assistant Judge
  [
    /^(?:(?:county\s+)?(?:probate\s+(?:court\s+)?judge|judge\s+of\s+(?:the\s+)?probate(?:\s+court)?|orphans?\s+court\s+judge|judge\s+of\s+(?:the\s+)?orphans?\s+court))$/u,
    'probate_judge',
  ],
  [/^(?:county\s+)?assistant\s+judges?$/u, 'assistant_judge'],

  // Surrogate / Register of Wills / Register of Probate
  [/^(?:county\s+)?surrogate$/u, 'surrogate'],
  [
    /^(?:county\s+)?register\s+of\s+wills(?:\s+and\s+clerk\s+of\s+(?:the\s+)?orphans?\s+court)?$/u,
    'register_of_wills',
  ],
  [/^(?:county\s+)?(?:register\s+of\s+probate|probate\s+register)$/u, 'register_of_probate'],

  // Assessor / Property Appraiser / PVA / Revenue Commissioner
  [
    /^(?:(?:county|parish|city|town)\s+)?(?:(?:tax\s+)?assessor(?:\s+of\s+property)?|property\s+appraiser|property\s+valuation\s+administrator|pva|supervisor\s+of\s+assessments|chief\s+county\s+assessment\s+officer|commissioner\s+of\s+(?:the\s+)?revenue|revenue\s+commissioner)$/u,
    'assessor',
  ],

  // Tax Collector / Tax Commissioner
  [
    /^(?:(?:county|parish|city|town|village)\s+)?(?:(?:tax\s+)?collector(?:\s+of\s+(?:taxes|revenue))?|tax\s+commissioner)$/u,
    'tax_collector',
  ],

  // Treasurer / County Trustee / Fiscal Officer / Collector-Treasurer
  [
    /^(?:(?:county|parish|city|town|village)\s+)?(?:treasurer(?:\s*-\s*tax\s+collector|\s+and\s+tax\s+collector)?|collector(?:\s*-\s*|\s+and\s+)treasurer|fiscal\s+officer)$/u,
    'treasurer',
  ],

  // Auditor / Comptroller / Controller
  [
    /^(?:(?:county|city|town(?:ship)?|chief\s+city)\s+)?(?:board\s+of\s+)?auditors?(?:\s*-\s*controller|\s+and\s+controller)?$/u,
    'auditor',
  ],
  [/^(?:(?:county|city|town)\s+)?(?:comptroller|controller)$/u, 'comptroller'],

  // County / City / Town / Township Clerk
  [
    /^(?:(?:county|city|town(?:ship)?|village)\s+clerk|clerk\s+of\s+(?:the\s+)?county\s+commission|clerk)$/u,
    'county_clerk',
  ],

  // Elections Supervisor / Registrar of Voters
  [
    /^(?:(?:county|city|town)\s+)?(?:supervisor\s+of\s+elections|elections\s+supervisor|registrar\s+of\s+voters)$/u,
    'elections_supervisor',
  ],

  // Other constitutional / statutory local row officers
  [/^(?:(?:county|parish)\s+)?(?:coroner|medical\s+examiner)$/u, 'coroner'],
  [/^(?:county\s+)?surveyor$/u, 'surveyor'],
  [/^(?:county\s+)?engineer$/u, 'engineer'],
  [/^(?:county\s+)?public\s+administrator$/u, 'public_administrator'],
  [/^(?:county\s+)?public\s+defender$/u, 'public_defender'],
  [/^(?:county\s+)?jailer$/u, 'jailer'],
  [/^(?:county\s+)?(?:drain|water\s+resources)\s+commissioner$/u, 'drain_commissioner'],
  [
    /^(?:(?:county|district)\s+)?(?:school\s+superintendent|superintendent\s+of\s+(?:schools|education))$/u,
    'school_superintendent',
  ],
  [/^(?:(?:county|parish|city|town|first)\s+)?constables?$/u, 'constable'],
  [/^justices?\s+of\s+the\s+peace$/u, 'justice_of_the_peace'],
  [/^(?:(?:city|1st\s+city|2nd\s+city)\s+court\s+judge|city\s+judge)$/u, 'city_judge'],
  [/^city\s+marshal$/u, 'city_marshal'],
  [/^clerk\s+of\s+city\s+courts?$/u, 'city_court_clerk'],
  [/^(?:(?:1st|2nd)\s+)?parish\s+court\s+judge$/u, 'parish_court_judge'],
  [/^juvenile\s+court\s+judge$/u, 'juvenile_court_judge'],
  [/^family\s+court\s+judge$/u, 'family_court_judge'],
  [/^municipal\s+and\s+traffic\s+court\s+judge$/u, 'municipal_traffic_judge'],
  [/^(?:(?:town(?:\s+meeting)?|city|ward)\s+)?moderator$/u, 'moderator'],
  [/^(?:(?:town|city)\s+)?(?:board\s+of\s+)?listers?(?:\s+member)?$/u, 'lister'],
  [
    /^(?:(?:town|city|ward)\s+)?(?:board\s+of\s+)?(?:supervisors?\s+of\s+(?:the\s+)?checklist|checklist\s+supervisors?)(?:\s+member)?$/u,
    'checklist_supervisor',
  ],
  [
    /^(?:(?:town|city)\s+)?(?:board\s+of\s+)?(?:(?:trustees?|commissioners?)\s+of\s+(?:the\s+)?(?:trust|public)\s+funds?|(?:trust|public)\s+funds?\s+(?:trustees?|commissioners?))(?:\s+member)?$/u,
    'trust_fund_trustee',
  ],
  [
    /^(?:(?:town|city|public)\s+)?(?:board\s+of\s+)?(?:(?:public\s+)?library\s+trustees?|trustees?\s+of\s+(?:the\s+)?(?:public\s+)?library)(?:\s+member)?$/u,
    'library_board',
  ],
  [/^(?:(?:town|city)\s+)?tree\s+warden$/u, 'tree_warden'],
  [
    /^(?:town(?:ship)?\s+)?(?:(?:highway|hwy|road)\s+(?:commissioners?|superintendent)|commissioners?\s+of\s+(?:roads|highways)|superintendent\s+of\s+highways)$/u,
    'highway_superintendent',
  ],
  [
    /^(?:township\s+)?trustee(?:\s+(?:(?:and|or)\s+)?(?:ex\s+officio\s+)?treasurer|\s*-\s*(?:ex\s+officio\s+)?treasurer)?$/u,
    'township_trustee',
  ],
  [/^(?:county\s+)?high\s+bailiff$/u, 'high_bailiff'],
  [/^(?:city\s+)?public\s+advocate$/u, 'public_advocate'],
  [
    /^(?:(?:city|town|village|municipal)\s+)?(?:chief\s+of\s+police|police\s+chief|marshal)$/u,
    'police_chief',
  ],
  [
    /^(?:(?:town|city)\s+)?board\s+of\s+assessment\s+appeals(?:\s+member)?$/u,
    'board_of_assessment_appeals',
  ],
  [
    /^(?:(?:central|county)\s+)?appraisal\s+district\s+(?:board\s+of\s+directors?|directors?)$/u,
    'appraisal_district_director',
  ],
  [/^(?:(?:town|city)\s+)?board\s+of\s+finance(?:\s+member)?$/u, 'board_of_finance'],
  [
    /^(?:(?:town|city|borough)\s+)?(?:(?:town\s+)?plan(?:ning)?\s+(?:and\s+)?zoning|planning|zoning)(?:\s+commission)?(?:\s+member)?$/u,
    'planning_and_zoning',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?zoning\s+board\s+of\s+appeals(?:\s+member)?$/u,
    'zoning_board_of_appeals',
  ],
  [
    /^(?:(?:town|city|borough|public)\s+)?(?:library\s+(?:board(?:\s+of\s+(?:directors|trustees))?|trustees?|directors?)|board\s+of\s+(?:public\s+)?library\s+(?:directors|trustees))(?:\s+member)?$/u,
    'library_board',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?(?:(?:board\s+of\s+)?(?:police|fire)(?:\s+(?:and|or)\s+(?:fire|police))?\s+commission(?:ers?)?|public\s+safety\s+commission)(?:\s+member)?$/u,
    'police_fire_commission',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?(?:water\s+pollution\s+control\s+authority|(?:water\s+and\s+)?sewer\s+(?:commission|authority)|sewer\s+(?:and|or)\s+water\s+(?:commission|authority)|water\s+commission)(?:\s+member)?$/u,
    'water_sewer_commission',
  ],

  // Justices of the peace and local trial court judges (strictly excluding Supreme Court, clerks,
  // and acting/associate qualifiers handled before cleaning)
  [
    /^(?:(?:county|precinct)\s+)?(?:justice\s+of\s+the\s+peace|justice\s+court\s+judge)$/u,
    'justice_of_the_peace',
  ],
  [/^town\s+(?:court\s+)?(?:justices?|judge)$/u, 'town_justice'],
  [/^village\s+(?:court\s+)?(?:justices?|judge)$/u, 'village_justice'],
  [/^justices?$/u, 'local_justice'],
  [/^(?:county\s+(?:court\s+)?judge|judge\s+of\s+(?:the\s+)?county\s+court)$/u, 'county_judge'],
  [/^(?:county\s+)?assistant\s+judges?$/u, 'assistant_judge'],
  [/^(?:city\s+(?:court\s+)?judge|judge\s+of\s+(?:the\s+)?city\s+court)$/u, 'city_judge'],
];

/** Classifies a raw or unit-stripped office title into a canonical row-officer family, or null. */
export function canonicalRowOfficerFamily(
  rawTitle: string,
  officeTypeId?: string,
): CanonicalRowOfficerFamily | null {
  if (hasNonPrincipalOfficerQualifier(rawTitle)) return null;
  const cleaned = cleanRolePhrase(rawTitle);
  if (cleaned === '') return null;
  // State-specific short titles that are unambiguous only when paired with their office type.
  if (officeTypeId === 'district-attorney' && cleaned === 'attorney') return 'prosecutor';
  if (
    officeTypeId === 'county-treasurer' &&
    (cleaned === 'trustee' || cleaned === 'county trustee')
  ) {
    return 'treasurer';
  }
  for (const [pattern, family] of CANONICAL_ROW_PATTERNS) {
    if (pattern.test(cleaned)) return family;
  }
  return null;
}

/**
 * Compatibility matrix between a row's canonical family and a unit office's canonical family.
 * Strict by default (exact same family); allows well-known combined-office pairings ONLY when
 * the office on the unit actually carries that combined title (e.g., `Clerk and Recorder` or
 * `Tax Assessor-Collector` or `Collector-Treasurer`).
 */
function compatibleRowFamily(
  rowFamily: CanonicalRowOfficerFamily,
  officeFamily: CanonicalRowOfficerFamily,
  officeTypeId: string,
): boolean {
  if (rowFamily === officeFamily) return true;
  // Combined Clerk-Recorder matches County Clerk or Register of Deeds / Recorder.
  if (
    officeFamily === 'clerk_recorder' &&
    (rowFamily === 'county_clerk' || rowFamily === 'register_of_deeds')
  ) {
    return true;
  }
  if (
    rowFamily === 'clerk_recorder' &&
    (officeFamily === 'county_clerk' || officeFamily === 'register_of_deeds')
  ) {
    return true;
  }
  // Combined Tax Assessor-Collector matches Assessor or Tax Collector ONLY if office is combined.
  if (
    officeFamily === 'tax_assessor_collector' &&
    (rowFamily === 'assessor' || rowFamily === 'tax_collector')
  ) {
    return true;
  }
  // Combined Clerk-Treasurer matches Clerk or Treasurer ONLY if office is combined.
  if (
    officeFamily === 'clerk_treasurer' &&
    (rowFamily === 'county_clerk' || rowFamily === 'treasurer')
  ) {
    return true;
  }
  // Combined Prothonotary and Clerk of Courts matches Prothonotary or Clerk of Courts ONLY if office is combined.
  if (
    officeFamily === 'prothonotary_clerk_of_courts' &&
    (rowFamily === 'prothonotary' || rowFamily === 'court_clerk')
  ) {
    return true;
  }
  // Generic `Clerk of Court` can match a county's unique `county-clerk` titled `Clerk of Court`,
  // or a county's sole court-clerk office when the county has only one court-clerk office.
  if (
    rowFamily === 'court_clerk' &&
    (officeFamily === 'circuit_court_clerk' ||
      officeFamily === 'superior_court_clerk' ||
      officeFamily === 'district_court_clerk' ||
      officeFamily === 'common_pleas_clerk')
  ) {
    return true;
  }
  // In states where `Clerk of Court` is the county's clerk (`county-clerk`), a `Circuit Court Clerk`
  // or `Superior Court Clerk` row matches `court_clerk` on `county-clerk`.
  if (
    officeFamily === 'court_clerk' &&
    officeTypeId === 'county-clerk' &&
    (rowFamily === 'circuit_court_clerk' ||
      rowFamily === 'superior_court_clerk' ||
      rowFamily === 'district_court_clerk')
  ) {
    return true;
  }
  // In states where county treasurer office is titled `Tax Collector` or `Tax Commissioner`, or vice versa:
  // never conflate separate Treasurer and Tax Collector; only allow `tax_collector` -> `treasurer`
  // if the office's own title is `collector-treasurer` (already matched above).
  // Bare `Justice` / `Justices` on a town or village roster matches ONLY that unit's own town or
  // village justice court office — never county judges, justices of the peace, or Supreme Court.
  if (
    rowFamily === 'local_justice' &&
    (officeFamily === 'town_justice' || officeFamily === 'village_justice')
  ) {
    return true;
  }
  return false;
}

function classifyRowOfficerTitle(
  rawTitle: string,
  unitName: string | undefined,
  officeTypeId?: string,
): CanonicalRowOfficerFamily | null {
  if (hasNonPrincipalOfficerQualifier(rawTitle)) return null;
  const stripped = stripJurisdictionFromOfficeTitle(rawTitle, unitName);
  const fullCleaned = cleanRolePhrase(rawTitle);
  if (stripped === 'justice' || stripped === 'justices') {
    if (/\btown\s+(?:court\s+)?justices?\b/u.test(fullCleaned)) return 'town_justice';
    if (/\bvillage\s+(?:court\s+)?justices?\b/u.test(fullCleaned)) return 'village_justice';
  }
  const direct = canonicalRowOfficerFamily(stripped, officeTypeId);
  if (direct !== null) return direct;
  if (
    (stripped === 'court judge' || stripped === 'judge') &&
    /\bcounty\s+(?:court\s+)?judge\b/u.test(fullCleaned)
  ) {
    return 'county_judge';
  }
  if (
    (stripped === 'court judge' || stripped === 'judge') &&
    /\bcity\s+(?:court\s+)?judge\b/u.test(fullCleaned)
  ) {
    return 'city_judge';
  }
  return null;
}

/**
 * Upper bound on sitting holders accepted from one official directory onto an unsized
 * (`seat_count_known === false` or `placeholder === true`) non-governing-body officer or local
 * court office, or `null` when the office must stay strictly single-seat (e.g. mayors, clerks).
 */
export function unsizedMultiSeatOfficerLimit(
  officeTypeId: string,
  officeTitle: string,
  unitName?: string,
): number | null {
  const family = classifyRowOfficerTitle(officeTitle, unitName, officeTypeId);
  if (family === 'constable' && ROW_OFFICER_OFFICE_TYPES.constable.has(officeTypeId)) {
    return 15;
  }
  if (
    family === 'justice_of_the_peace' &&
    ROW_OFFICER_OFFICE_TYPES.justice_of_the_peace.has(officeTypeId)
  ) {
    return 16;
  }
  if (
    (family === 'town_justice' || family === 'village_justice') &&
    ROW_OFFICER_OFFICE_TYPES[family].has(officeTypeId)
  ) {
    return 2;
  }
  return null;
}

function normalizeDirectionalSeat(seat: string): string {
  return seat
    .trim()
    .toLowerCase()
    .replace(/\b(north|south|east|west)ern\b/gu, '$1')
    .replace(/\b(?:district|division|registry)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function rowSeatMatchesOffice(rowSeat: string, office: BodyOffice, officeTitle: string): boolean {
  const normRow = normalizeDirectionalSeat(rowSeat);
  if (normRow === '') return false;
  if (office.label !== null && normalizeDirectionalSeat(office.label) === normRow) return true;
  const firstComma = officeTitle.indexOf(',');
  if (firstComma !== -1) {
    const rest = normalizeDirectionalSeat(officeTitle.slice(firstComma + 1));
    if (rest !== '' && rest === normRow) return true;
  }
  const commaIdx = officeTitle.lastIndexOf(',');
  if (commaIdx !== -1 && commaIdx !== firstComma) {
    const suffix = normalizeDirectionalSeat(officeTitle.slice(commaIdx + 1));
    if (suffix !== '' && suffix === normRow) return true;
  }
  return false;
}

export type CanonicalRowPlacement =
  | { readonly slug: string; readonly seat: string | null }
  | { readonly listed: 'seat_unknown' }
  | null;

export type CanonicalRowMatches =
  | { readonly matches: readonly { readonly slug: string; readonly seat: string | null }[] }
  | { readonly listed: 'seat_unknown' }
  | null;

function matchSingleFamilyOffices(input: {
  readonly rowFamily: CanonicalRowOfficerFamily;
  readonly seat: string | null;
  readonly unitName: string | undefined;
  readonly unitOffices: readonly BodyOffice[];
  readonly records: ReadonlyMap<string, DirectoryOfficeRecord>;
  readonly allowCompatible: boolean;
}): CanonicalRowPlacement {
  const allowedTypes = ROW_OFFICER_OFFICE_TYPES[input.rowFamily];
  const exactFamilyMatches: BodyOffice[] = [];
  const compatFamilyMatches: BodyOffice[] = [];

  const allowMultiSeat = MULTI_SEAT_ROW_FAMILIES.has(input.rowFamily);
  const allowPlaceholder = PLACEHOLDER_ROW_FAMILIES.has(input.rowFamily);
  for (const office of input.unitOffices) {
    if (office.seats !== 1 && !allowMultiSeat) continue;
    const record = input.records.get(office.slug);
    if (record === undefined || (record.placeholder && !allowPlaceholder)) continue;
    if (!allowedTypes.has(office.officeTypeId)) continue;
    const officeFamily = classifyRowOfficerTitle(record.title, input.unitName, office.officeTypeId);
    if (officeFamily === null || officeFamily === 'local_justice') continue;
    if (officeFamily === input.rowFamily) {
      exactFamilyMatches.push(office);
    } else if (
      input.allowCompatible &&
      compatibleRowFamily(input.rowFamily, officeFamily, office.officeTypeId)
    ) {
      compatFamilyMatches.push(office);
    }
  }

  const candidates = exactFamilyMatches.length > 0 ? exactFamilyMatches : compatFamilyMatches;
  if (candidates.length === 0) return null;

  if (input.seat !== null) {
    const bySeat = candidates.filter((office) => {
      const title = input.records.get(office.slug)?.title ?? '';
      return rowSeatMatchesOffice(input.seat ?? '', office, title);
    });
    if (bySeat.length === 1 && bySeat[0] !== undefined) {
      const matched = bySeat[0];
      const useOfficeLabel =
        matched.label !== null &&
        normalizeDirectionalSeat(matched.label) === normalizeDirectionalSeat(input.seat);
      return { slug: matched.slug, seat: useOfficeLabel ? matched.label : input.seat };
    }
    if (candidates.length > 1) return { listed: 'seat_unknown' };
  }

  if (candidates.length === 1 && candidates[0] !== undefined) {
    if (input.seat === null && candidates[0].label !== null) {
      return { listed: 'seat_unknown' };
    }
    const singleRecord = input.records.get(candidates[0].slug);
    return {
      slug: candidates[0].slug,
      seat:
        candidates[0].label ??
        (input.rowFamily === 'appraisal_district_director' ||
        singleRecord?.seat_count_known === false ||
        singleRecord?.placeholder === true
          ? input.seat
          : null),
    };
  }
  return { listed: 'seat_unknown' };
}

/**
 * Matches an elected row-officer directory row (`Sheriff`, `District Attorney`, `Register of Deeds`,
 * `County Recorder`, `Surrogate`, `Judge of Probate`, `Property Appraiser`, `Tax Collector`, etc.)
 * to a unique non-placeholder single-seat office in `unitOffices`.
 *
 * Returns `null` when the row title is not a recognized row officer or zero offices match
 * (allowing caller to record `office_not_body` / `no_office`), `{ listed: 'seat_unknown' }` when
 * multiple offices match ambiguously, or `{ slug, seat }` on a unique verified match.
 */
export function matchCanonicalRowOfficer(input: {
  readonly officeTitle: string | null;
  readonly seat: string | null;
  readonly unitName: string | undefined;
  readonly unitOffices: readonly BodyOffice[];
  readonly records: ReadonlyMap<string, DirectoryOfficeRecord> | undefined;
  readonly holderName?: string | null | undefined;
  readonly role?: string | null | undefined;
}): CanonicalRowPlacement {
  if (input.officeTitle === null || input.records === undefined) return null;
  if (hasNonPrincipalOfficerQualifier(input.officeTitle)) return null;
  if (
    input.role !== undefined &&
    input.role !== null &&
    /\b(?:acting|associate|interim|pro\s+tem)\b/iu.test(input.role)
  ) {
    return null;
  }
  if (
    input.holderName !== undefined &&
    input.holderName !== null &&
    NON_PRINCIPAL_HOLDER_MARK.test(input.holderName)
  ) {
    return null;
  }
  const rowFamily = classifyRowOfficerTitle(input.officeTitle, input.unitName);
  if (rowFamily === null) return null;
  if (
    rowFamily === 'city_judge' &&
    APPOINTED_MARK.test(`${input.officeTitle} ${input.role ?? ''} ${input.holderName ?? ''}`)
  ) {
    return null;
  }
  return matchSingleFamilyOffices({
    rowFamily,
    seat: input.seat,
    unitName: input.unitName,
    unitOffices: input.unitOffices,
    records: input.records,
    allowCompatible: true,
  });
}

/**
 * Recognizes multi-office joined row-officer titles that may split into constituent single offices
 * outside verified county ballot-title tables. Never splits `Sheriff-Coroner` without a verified
 * county table entry because fixed state rosters print that label even where no coroner is elected.
 */
const MULTI_STATE_SPLIT_PATTERNS: readonly (readonly [
  RegExp,
  readonly CanonicalRowOfficerFamily[],
])[] = [
  [
    /^(?:(?:county|city|town|village|municipal|township)\s+)?clerk(?:\s+and\s+|\s*-\s*)treasurer$/u,
    ['county_clerk', 'treasurer'],
  ],
  [
    /^(?:(?:county|city|town|village|municipal|township)\s+)?treasurer(?:\s+and\s+|\s*-\s*)clerk$/u,
    ['treasurer', 'county_clerk'],
  ],
  [
    /^(?:(?:county|city|town|village|municipal|township)\s+)?auditor(?:\s+and\s+|\s*-\s*)treasurer$/u,
    ['auditor', 'treasurer'],
  ],
  [
    /^(?:(?:county|city|town|village|municipal|township)\s+)?treasurer(?:\s+and\s+|\s*-\s*)auditor$/u,
    ['treasurer', 'auditor'],
  ],
  [
    /^(?:county\s+)?prothonotary(?:\s+and\s+|\s*-\s*)clerk\s+of\s+(?:the\s+)?courts?$/u,
    ['prothonotary', 'court_clerk'],
  ],
  [
    /^(?:county\s+)?clerk\s+of\s+(?:the\s+)?courts?(?:\s+and\s+|\s*-\s*)prothonotary$/u,
    ['court_clerk', 'prothonotary'],
  ],
  [/^(?:county\s+)?clerk(?:\s+and\s+|\s*-\s*)recorder$/u, ['county_clerk', 'register_of_deeds']],
  [/^(?:county\s+)?recorder(?:\s+and\s+|\s*-\s*)clerk$/u, ['register_of_deeds', 'county_clerk']],
  [
    /^(?:(?:county|city|town|village)\s+)?(?:clerk(?:\s+and\s+|\s*-\s*)auditor|auditor(?:\s+and\s+|\s*-\s*)clerk)$/u,
    ['county_clerk', 'auditor'],
  ],
  [
    /^(?:(?:county|city|town|village)\s+)?treasurer(?:\s+and\s+|\s*-\s*)tax\s+collector$/u,
    ['treasurer', 'tax_collector'],
  ],
  [
    /^(?:(?:county|city|town|village)\s+)?tax\s+collector(?:\s+and\s+|\s*-\s*)treasurer$/u,
    ['tax_collector', 'treasurer'],
  ],
  [
    /^(?:county\s+)?(?:register\s+of\s+wills(?:\s+and\s+|\s*-\s*)recorder\s+of\s+deeds|recorder\s+of\s+deeds(?:\s+and\s+|\s*-\s*)register\s+of\s+wills)$/u,
    ['register_of_wills', 'register_of_deeds'],
  ],
];

function splitMultiStateRowTitle(strippedRow: string): readonly CanonicalRowOfficerFamily[] | null {
  for (const [pattern, families] of MULTI_STATE_SPLIT_PATTERNS) {
    if (pattern.test(strippedRow)) return families;
  }
  return null;
}

/**
 * Parses a printed county row-officer title into constituent canonical families for verified
 * county ballot-title table resolution. Supports hyphen, slash, and `and` forms as well as
 * multi-part California roster labels (`Sheriff-Coroner`, `Treasurer/Tax Collector`,
 * `County Clerk-Recorder`, `Assessor-Recorder`, `Assessor-Clerk-Recorder`,
 * `Auditor-Controller-Treasurer-Tax Collector`, etc.).
 */
function parseCountyTablePrintedFamilies(
  strippedRow: string,
): readonly CountyCombinedOfficeFamily[] | null {
  if (strippedRow === '') return null;
  // Normalize known compound single-office phrases before splitting on hyphens/conjunctions.
  const tokenized = strippedRow
    .replace(/^county\s+/u, '')
    .replace(/\bauditor\s*-\s*controller\b/gu, 'auditor_controller')
    .replace(/\bauditor\s+and\s+controller\b/gu, 'auditor_controller')
    .replace(/\btax\s+collector\b/gu, 'tax_collector')
    .replace(/\bdistrict\s+attorney\b/gu, 'district_attorney')
    .replace(/\bpublic\s+administrator\b/gu, 'public_administrator')
    .replace(/\bpublic\s+admin\.?\b/gu, 'public_administrator')
    .replace(/\bregistrar\s+of\s+voters\b/gu, 'registrar_of_voters')
    .replace(/\bcounty\s+clerk\b/gu, 'county_clerk')
    .replace(/\bclerk\s+recorder\b/gu, 'county_clerk - recorder');

  const segments = tokenized
    .split(/\s*-\s*|\s+and\s+/u)
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '');
  if (segments.length === 0) return null;

  const families: CountyCombinedOfficeFamily[] = [];
  const seen = new Set<CountyCombinedOfficeFamily>();
  const add = (family: CountyCombinedOfficeFamily): void => {
    if (!seen.has(family)) {
      seen.add(family);
      families.push(family);
    }
  };

  for (const seg of segments) {
    switch (seg) {
      case 'sheriff':
        add('sheriff');
        break;
      case 'coroner':
      case 'medical examiner':
        add('coroner');
        break;
      case 'treasurer':
        add('treasurer');
        break;
      case 'tax_collector':
      case 'collector':
        add('tax_collector');
        break;
      case 'auditor_controller':
      case 'auditor':
      case 'controller':
      case 'comptroller':
        add('auditor');
        break;
      case 'assessor':
        add('assessor');
        break;
      case 'county_clerk':
      case 'clerk':
        add('county_clerk');
        break;
      case 'recorder':
      case 'county recorder':
      case 'register of deeds':
      case 'recorder of deeds':
        add('register_of_deeds');
        break;
      case 'public_administrator':
        add('public_administrator');
        break;
      case 'district_attorney':
        add('prosecutor');
        break;
      case 'surveyor':
        add('surveyor');
        break;
      case 'registrar_of_voters':
        add('elections_supervisor');
        break;
      case 'marshal':
        // Placer County prints `Sheriff-Coroner-Marshal`; marshal has no separate county office.
        break;
      default:
        return null;
    }
  }
  return families.length > 0 ? families : null;
}

function resolveVerifiedCountyBallotRow(input: {
  readonly printedFamilies: readonly CountyCombinedOfficeFamily[];
  readonly roleFamily: CountyCombinedOfficeFamily | null;
  readonly activeRows: readonly CountyCombinedOfficeRow[];
}): CountyCombinedOfficeRow | null {
  const rowContaining = (family: CountyCombinedOfficeFamily): CountyCombinedOfficeRow | null => {
    const hits = input.activeRows.filter((row) => row.offices.includes(family));
    return hits.length === 1 ? (hits[0] ?? null) : null;
  };

  // 1. Explicit role qualifier disambiguates split roster lines (e.g., `County Clerk-Recorder`
  // printing `Name A, County Clerk` and `Name B, Recorder` in counties where those offices differ).
  if (input.roleFamily !== null && input.printedFamilies.includes(input.roleFamily)) {
    return rowContaining(input.roleFamily);
  }

  // 2. Single printed family: must appear on an active ballot row of this county.
  if (input.printedFamilies.length === 1) {
    const only = input.printedFamilies[0];
    return only === undefined ? null : rowContaining(only);
  }

  // 3. Combined printed title: first check if one active ballot row names every printed family.
  const exactCombined = input.activeRows.filter((row) =>
    input.printedFamilies.every((family) => row.offices.includes(family)),
  );
  if (exactCombined.length === 1 && exactCombined[0] !== undefined) {
    return exactCombined[0];
  }

  // 4. Fixed-label roster forms where a state directory prints a combined header even in counties
  // that do not combine those offices on the ballot:
  const has = (family: CountyCombinedOfficeFamily): boolean =>
    input.printedFamilies.includes(family);

  // `Sheriff-Coroner` printed on every county: bind only to the verified `sheriff` ballot row
  // (never inventing a coroner seat where the county has none or elects coroner separately).
  if (input.printedFamilies.length === 2 && has('sheriff') && has('coroner')) {
    return rowContaining('sheriff');
  }

  // `Treasurer/Tax Collector`: take the row only when a ballot title of that county names the
  // treasurer (refusing counties where the treasurer is appointed).
  if (input.printedFamilies.length === 2 && has('treasurer') && has('tax_collector')) {
    return rowContaining('treasurer');
  }

  // `County Clerk-Recorder` when Clerk and Recorder are NOT combined in one ballot title:
  // allow only when the county elects a standalone County Clerk (and never leak onto an appointed
  // clerk or onto an Assessor-Recorder held by a different officer).
  if (input.printedFamilies.length === 2 && has('county_clerk') && has('register_of_deeds')) {
    const clerkRow = rowContaining('county_clerk');
    if (clerkRow !== null && clerkRow.offices.length === 1) {
      return clerkRow;
    }
    return null;
  }

  return null;
}

/**
 * Resolves a row-officer directory row to one or more verified non-placeholder offices on the same
 * unit:
 * - For counties covered by the verified dated ballot-title table (`data/county-combined-offices.csv`),
 *   enforces the county's active ballot titles on `asOf` so fixed roster labels (`Sheriff-Coroner`,
 *   `Treasurer/Tax Collector`, `County Clerk-Recorder`) fan out only to offices actually combined on
 *   that county's ballot and refuse appointed/uncombined offices.
 * - Elsewhere, matches the whole title first (preserving combined single-office templates), then
 *   splits recognized joined titles (`Clerk-Treasurer`, `Auditor-Treasurer`, `Prothonotary and Clerk
 *   of Courts`, etc.) only when every part resolves uniquely to one distinct office of the same unit.
 */
export function matchCanonicalRowOfficers(input: {
  readonly officeTitle: string | null;
  readonly role?: string | null | undefined;
  readonly holderName?: string | null | undefined;
  readonly seat: string | null;
  readonly unitName: string | undefined;
  readonly unitState?: string | undefined;
  readonly unitKind?: BJurisdiction['kind'] | undefined;
  readonly asOf?: string | undefined;
  readonly unitOffices: readonly BodyOffice[];
  readonly records: ReadonlyMap<string, DirectoryOfficeRecord> | undefined;
  readonly combinedOffices?: CountyCombinedOfficeIndex | undefined;
}): CanonicalRowMatches {
  if (input.officeTitle === null || input.records === undefined) return null;
  if (hasNonPrincipalOfficerQualifier(input.officeTitle)) return null;
  if (
    input.role !== undefined &&
    input.role !== null &&
    (hasNonPrincipalOfficerQualifier(input.role) ||
      /\b(?:acting|associate|interim|pro\s+tem)\b/iu.test(input.role))
  ) {
    return null;
  }
  if (
    input.holderName !== undefined &&
    input.holderName !== null &&
    NON_PRINCIPAL_HOLDER_MARK.test(input.holderName)
  ) {
    return null;
  }
  const strippedRow = stripJurisdictionFromOfficeTitle(input.officeTitle, input.unitName);

  // Path 1: County covered by the verified dated ballot-title table.
  if (
    input.combinedOffices !== undefined &&
    input.unitKind === 'county' &&
    input.unitState !== undefined &&
    input.unitName !== undefined &&
    hasCountyCombinedCoverage(input.combinedOffices, input.unitState, input.unitName)
  ) {
    const printedFamilies = parseCountyTablePrintedFamilies(strippedRow);
    if (
      printedFamilies !== null &&
      printedFamilies.every((family) => COUNTY_COMBINED_OFFICE_FAMILY_SET.has(family))
    ) {
      const effectiveDate = input.asOf ?? '9999-12-31';
      const activeRows = activeCountyCombinedRows(
        input.combinedOffices,
        input.unitState,
        input.unitName,
        effectiveDate,
      );
      const rawRoleFamily =
        input.role !== undefined && input.role !== null && input.role.trim() !== ''
          ? canonicalRowOfficerFamily(input.role)
          : null;
      const roleFamily =
        rawRoleFamily !== null && COUNTY_COMBINED_OFFICE_FAMILY_SET.has(rawRoleFamily)
          ? (rawRoleFamily as CountyCombinedOfficeFamily)
          : null;
      const ballotRow = resolveVerifiedCountyBallotRow({
        printedFamilies,
        roleFamily,
        activeRows,
      });
      if (ballotRow === null) return null;

      // Resolve every constituent office family named on the verified ballot row that exists
      // uniquely on this county unit.
      const resolved: { readonly slug: string; readonly seat: string | null }[] = [];
      const seenSlugs = new Set<string>();
      for (const family of ballotRow.offices) {
        const hit = matchSingleFamilyOffices({
          rowFamily: family,
          seat: input.seat,
          unitName: input.unitName,
          unitOffices: input.unitOffices,
          records: input.records,
          allowCompatible: true,
        });
        if (hit === null || 'listed' in hit) continue;
        if (seenSlugs.has(hit.slug)) continue;
        seenSlugs.add(hit.slug);
        resolved.push(hit);
      }
      return resolved.length > 0 ? { matches: resolved } : null;
    }
  }

  // Path 2: Non-table units — check whole title first (preserving combined single-office templates).
  const rowFamily = classifyRowOfficerTitle(input.officeTitle, input.unitName);
  if (
    rowFamily === 'city_judge' &&
    APPOINTED_MARK.test(`${input.officeTitle} ${input.role ?? ''} ${input.holderName ?? ''}`)
  ) {
    return null;
  }
  const splitFamilies = splitMultiStateRowTitle(strippedRow);

  // If an office on the unit carries the combined whole-title family itself (e.g. an Ohio village
  // `Clerk-Treasurer` or PA combined `Prothonotary and Clerk of Courts`), prefer that exact office.
  if (rowFamily !== null) {
    const exactWhole = matchSingleFamilyOffices({
      rowFamily,
      seat: input.seat,
      unitName: input.unitName,
      unitOffices: input.unitOffices,
      records: input.records,
      allowCompatible: false,
    });
    if (exactWhole !== null && !('listed' in exactWhole)) {
      // Only stop here if this is NOT a split-eligible title whose constituent offices BOTH exist
      // separately (e.g., `Treasurer-Tax Collector` where `canonicalRowOfficerFamily` maps to
      // `treasurer`, while both separate Treasurer and Tax Collector offices exist on the unit).
      const preferSplit =
        splitFamilies !== null &&
        splitFamilies.length >= 2 &&
        splitFamilies.every((family) => {
          const hit = matchSingleFamilyOffices({
            rowFamily: family,
            seat: input.seat,
            unitName: input.unitName,
            unitOffices: input.unitOffices,
            records: input.records ?? new Map(),
            allowCompatible: false,
          });
          return hit !== null && !('listed' in hit);
        });
      if (!preferSplit) {
        return { matches: [exactWhole] };
      }
    }
  }

  // Path 3: Split recognized joined title ONLY when every part finds exactly one distinct office.
  if (splitFamilies !== null && splitFamilies.length >= 2) {
    const splitResolved: { readonly slug: string; readonly seat: string | null }[] = [];
    const seenSlugs = new Set<string>();
    let allUnique = true;
    for (const family of splitFamilies) {
      const hit = matchSingleFamilyOffices({
        rowFamily: family,
        seat: input.seat,
        unitName: input.unitName,
        unitOffices: input.unitOffices,
        records: input.records,
        allowCompatible: false,
      });
      if (hit === null || 'listed' in hit || seenSlugs.has(hit.slug)) {
        allUnique = false;
        break;
      }
      seenSlugs.add(hit.slug);
      splitResolved.push(hit);
    }
    if (allUnique && splitResolved.length === splitFamilies.length) {
      return { matches: splitResolved };
    }
  }

  // Fallback to standard whole-title match (including compatible single-office pairings).
  const fallback = matchCanonicalRowOfficer({
    officeTitle: input.officeTitle,
    seat: input.seat,
    holderName: input.holderName,
    role: input.role,
    unitName: input.unitName,
    unitOffices: input.unitOffices,
    records: input.records,
  });
  if (fallback === null) return null;
  if ('listed' in fallback) return fallback;
  return { matches: [fallback] };
}

/**
 * Resolves a printed combined `Clerk-Treasurer` / `Clerk/Treasurer` row when a unit models
 * separate single-seat `Clerk` and `Treasurer` offices (as in North Dakota townships under
 * N.D.C.C. § 58-05-02 where electors combine the posts). Returns both office placements only when
 * the unit has no combined `clerk_treasurer` office and holds exactly one unlabeled `Clerk` office
 * and one unlabeled `Treasurer` office.
 */
export function matchCombinedClerkTreasurerOffices(input: {
  readonly officeTitle: string | null;
  readonly unitName: string | undefined;
  readonly unitOffices: readonly BodyOffice[];
  readonly records: ReadonlyMap<string, DirectoryOfficeRecord> | undefined;
}): readonly { readonly slug: string; readonly seat: string | null }[] {
  if (input.officeTitle === null || input.records === undefined) return [];
  if (NON_PRINCIPAL_OFFICER.test(input.officeTitle)) return [];
  const strippedRow = stripJurisdictionFromOfficeTitle(input.officeTitle, input.unitName);
  if (canonicalRowOfficerFamily(strippedRow) !== 'clerk_treasurer') return [];

  const clerks: BodyOffice[] = [];
  const treasurers: BodyOffice[] = [];
  for (const office of input.unitOffices) {
    if (office.seats !== 1 || office.label !== null) continue;
    const record = input.records.get(office.slug);
    if (record === undefined || record.placeholder) continue;
    const strippedOffice = stripJurisdictionFromOfficeTitle(record.title, input.unitName);
    const officeFamily = canonicalRowOfficerFamily(strippedOffice, office.officeTypeId);
    if (officeFamily === 'clerk_treasurer') {
      // Unit already models one combined office; single-office matching handles it directly.
      return [];
    }
    if (
      officeFamily === 'county_clerk' &&
      ROW_OFFICER_OFFICE_TYPES.county_clerk.has(office.officeTypeId)
    ) {
      clerks.push(office);
    } else if (
      officeFamily === 'treasurer' &&
      ROW_OFFICER_OFFICE_TYPES.treasurer.has(office.officeTypeId)
    ) {
      treasurers.push(office);
    }
  }

  if (clerks.length === 1 && treasurers.length === 1 && clerks[0] && treasurers[0]) {
    return [
      { slug: clerks[0].slug, seat: null },
      { slug: treasurers[0].slug, seat: null },
    ];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------
// 3b. Effective seat sanitization, county-labeled seats, and party-committee office matching

const GENERIC_ROLE_AS_SEAT =
  /^(?:(?:(?:city|town|village|borough|county|municipal|township|district|school|board|council|committee|parish)\s+){0,2}(?:council(?:member|man|woman|person|lor|or)?s?|alder(?:m[ae]n|wom[ae]n|persons?)|commissioners?|supervisors?|select(?:m[ae]n|wom[ae]n|persons?)|trustees?|directors?|members?|representatives?|legislators?|freeholders?|magistrates?|police\s+jur(?:y|ors?)|vice[-\s]?mayor|chair(?:man|woman|person)?|vice[-\s]?chair(?:man|woman|person)?|president|vice[-\s]?president|council|commission|board|committee|select\s?board|quorum\s+court|fiscal\s+court)|board\s+of\s+(?:(?:county|city|town|village|borough|municipal|parish|school)\s+)?(?:commissioners?|supervisors?|alder(?:m[ae]n|wom[ae]n|persons?)|trustees?|select(?:m[ae]n|wom[ae]n|persons?)|directors?|education|school\s+directors?))$/iu;

const SEAT_CUE_IN_TEXT =
  /\d|\bat[- ]large\b|\b(?:district|dist\.?|ward|wd\.?|position|pos\.?|seat|place|pl\.?|post|division|div\.?|zone|precinct|pct\.?|sub-?dist(?:rict)?\.?|area|region|group|north(?:ern)?|south(?:ern)?|east(?:ern)?|west(?:ern)?)\b|\b(?:county|parish|borough)$/iu;

const ROLE_IS_SEAT_LABEL =
  /^(?:(?:councilmanic|commissioner|supervisorial|supervisory|election|aldermanic|magisterial|director|trustee|single[- ]member|residency|school|commission|council|board)\s+)*(?:dist\.?|district|ward|wd\.?|position|pos\.?|seat|precinct|pct\.?|zone|area|sub-?dist(?:rict)?\.?|division|div\.?|post|place|pl\.?|region|group)\s*(?:no\.?\s*|number\s*|#\s*)?(?:[1-9]\d{0,2}[a-z]?|[a-z]|i{1,3}|iv|vi{0,3}|ix|x|xi{0,3})$|^at[- ]large$/iu;

/**
 * Computes the effective seat label for a directory row:
 * - Drops generic role/body titles mistakenly emitted as `seat` (`City Councilor`, `Supervisor`,
 *   `County Council`) when no seat number, subdivision, direction, or `At Large` cue is present.
 * - Falls back to `row.role` when `seat` is null and `role` itself carries a seat qualifier
 *   (such as `Councilmanic Dist. 1` or `At Large`).
 */
export function effectiveDirectorySeat(
  row: Pick<DirectoryHolder, 'seat' | 'role' | 'office_title' | 'body_name'>,
): string | null {
  let seat = row.seat?.trim() ?? null;
  if (seat === '') seat = null;
  if (seat !== null && !SEAT_CUE_IN_TEXT.test(seat)) {
    const cleanedSeat = cleanRolePhrase(seat);
    const cleanedTitle = cleanRolePhrase(row.office_title ?? '');
    const cleanedBody = cleanRolePhrase(row.body_name ?? '');
    if (
      GENERIC_ROLE_AS_SEAT.test(seat) ||
      (cleanedSeat !== '' && (cleanedSeat === cleanedTitle || cleanedSeat === cleanedBody))
    ) {
      seat = null;
    }
  }
  if (seat === null && row.role !== null) {
    const trimmedRole = row.role.trim();
    if (ROLE_IS_SEAT_LABEL.test(trimmedRole)) {
      return trimmedRole;
    }
  }
  return seat;
}

const COUNTY_SEAT_SUFFIX = /\b(?:county|parish|borough)$/iu;

/**
 * Matches a county/parish/borough-labeled seat (`Appling County`, `Catoosa County`, `Cobb County`)
 * onto a unique governing-body office whose title carries that trailing county qualifier (for
 * multi-county districts) or onto a single-county district's sole unlabeled office.
 */
export function matchCountySeatOffice(input: {
  readonly seat: string | null;
  readonly unitName: string | undefined;
  readonly bodyOffices: readonly BodyOffice[];
  readonly records: ReadonlyMap<string, DirectoryOfficeRecord> | undefined;
}): { readonly slug: string; readonly seat: string } | null {
  if (input.seat === null || input.records === undefined) return null;
  const trimmedSeat = input.seat.trim();
  if (!COUNTY_SEAT_SUFFIX.test(trimmedSeat)) return null;
  const targetCounty = directoryPlaceKey(trimmedSeat);
  if (targetCounty === '') return null;

  const byCommaSuffix = input.bodyOffices.filter((office) => {
    const title = input.records?.get(office.slug)?.title ?? '';
    const commaIdx = title.lastIndexOf(',');
    if (commaIdx === -1) return false;
    const suffix = title.slice(commaIdx + 1).trim();
    return COUNTY_SEAT_SUFFIX.test(suffix) && directoryPlaceKey(suffix) === targetCounty;
  });
  if (byCommaSuffix.length === 1 && byCommaSuffix[0] !== undefined) {
    return { slug: byCommaSuffix[0].slug, seat: trimmedSeat };
  }
  if (byCommaSuffix.length > 1) return null;

  // Single-county district with one unlabeled office whose name/title names that county.
  if (input.bodyOffices.length === 1 && input.bodyOffices[0] !== undefined) {
    const only = input.bodyOffices[0];
    if (only.label === null || only.jurisdictionDistrictLabel === true) {
      const bareCounty = cleanRolePhrase(trimmedSeat).replace(/\s+(?:county|parish|borough)$/u, '');
      const unitPhrase = cleanRolePhrase(input.unitName ?? '');
      const titlePhrase = cleanRolePhrase(input.records.get(only.slug)?.title ?? '');
      if (
        bareCounty !== '' &&
        (unitPhrase.startsWith(`${bareCounty} `) || titlePhrase.startsWith(`${bareCounty} `))
      ) {
        return { slug: only.slug, seat: trimmedSeat };
      }
    }
  }
  return null;
}

const PARTY_CHAIR_WORD = /\bchair(?:man|woman|person)?\b/iu;
const PARTY_CHAIR_DISQUALIFIERS =
  /\b(?:vice|co|deputy|associate|assistant|past|former|immediate|honorary|emeritus|interim|acting|ex[-\s]?officio|pro\s+tem|secretary|treasurer|finance|fundraising|membership|communications?|rules|political|campaign|platform|audit|budget|credentials|bylaws|events?|outreach|legislative|precinct|ward|district|town|township|city|municipal|state|subcommittee|1st|2nd|3rd|4th|first|second|third|fourth)\b|\b(?:vice|co)[-\s]?chair/iu;
const PARTY_CHAIR_ALLOWED_MODIFIERS: ReadonlySet<string> = new Set([
  'county',
  'parish',
  'borough',
  'party',
  'central',
  'executive',
  'committee',
  'democratic',
  'republican',
  'libertarian',
  'green',
  'the',
]);

/**
 * True only when a directory row title names the county/party chair itself (e.g. `Chair`,
 * `County Chair`, `County Party Chair`, `County Central Committee Chair`), rejecting deputy,
 * vice, co-chair, past/honorary, functional subcommittee, and other officer titles.
 */
export function isPartyChairTitle(rawTitle: string): boolean {
  const cleaned = rawTitle.trim().replace(/\s+/gu, ' ');
  if (cleaned === '') return false;
  if (!PARTY_CHAIR_WORD.test(cleaned)) return false;
  if (PARTY_CHAIR_DISQUALIFIERS.test(cleaned)) return false;

  // Separate an optional trailing committee/party qualifier (`Chair, County Central Committee` or
  // `Chair of the County Democratic Party`) and validate every qualifier word against the allowlist.
  const qualifierMatch = /^(.*?)(?:\s*,\s*|\s+of\s+(?:the\s+)?)(.+)$/iu.exec(cleaned);
  let head = cleaned;
  if (qualifierMatch?.[1] !== undefined && qualifierMatch[2] !== undefined) {
    const tailTokens = qualifierMatch[2].trim().toLowerCase().split(' ');
    const tailLast = tailTokens[tailTokens.length - 1];
    if (
      (tailLast !== 'committee' && tailLast !== 'party') ||
      tailTokens.some((tok) => !PARTY_CHAIR_ALLOWED_MODIFIERS.has(tok))
    ) {
      return false;
    }
    head = qualifierMatch[1].trim();
  }

  const tokens = head.toLowerCase().split(' ');
  const last = tokens.pop();
  if (last === undefined || !/^chair(?:man|woman|person)?$/u.test(last)) {
    return false;
  }
  if (tokens.some((tok) => !PARTY_CHAIR_ALLOWED_MODIFIERS.has(tok))) {
    return false;
  }
  // Reject bare `Committee Chair` without county/party/central/executive scope.
  if (tokens.length === 1 && tokens[0] === 'committee') {
    return false;
  }
  return true;
}

function isPartyChairOfficeTitle(officeTitle: string): boolean {
  return PARTY_CHAIR_WORD.test(officeTitle) && !/\bvice[-\s]?chair/iu.test(officeTitle);
}

const PARTY_STATE_COMMITTEE_TITLE = /\bstate\s+(?:central\s+|executive\s+)?committee/iu;
const PARTY_WARD_TOWNSHIP_TITLE =
  /^(?:(?:democratic|republican|libertarian|green)\s+)?(?:ward|township)\s+(?:or\s+(?:ward|township)\s+)?committee(?:man|woman|person|member|officer|chair(?:man|woman|person)?)\b/iu;
const PARTY_LOCAL_MUNICIPAL_COMMITTEE_TITLE =
  /\b(?:(?:city|town|ward|municipal|local)(?:\s*\/\s*(?:city|town|ward|municipal|local))*\s+committee\s+(?:(?:co-?)?chair(?:man|woman|person)?|member|officer)|municipal\s+(?:(?:co-?)?chair(?:man|woman|person)?|organization\s+leader))\b/iu;
const PARTY_PRECINCT_TITLE =
  /\b(?:precinct\s+(?:committee(?:\s*(?:man|woman|person|officer|member))?|delegate|chair(?:man|woman|person)?)|county\s+(?:central\s+)?committee\s+(?:member|person|man|woman)|member\s+of\s+(?:the\s+)?county\s+(?:central\s+)?committee|division\s+committee|(?:central\s+)?committee(?:man|woman|person))\b/iu;
const PARTY_COUNTY_COMMITTEE_TITLE =
  /\b(?:central\s+committee|county\s+(?:executive\s+|central\s+)?committee|county\s+(?:party\s+)?(?:(?:\d+(?:st|nd|rd|th)|first|second|third|fourth)\s+)?(?:vice[-\s]?chair(?:man|woman|person)?|chair(?:man|woman|person)?|secretary|treasurer|officer))\b|^(?:(?:\d+(?:st|nd|rd|th)|first|second|third|fourth|executive|recording|corresponding|assistant)\s+)?(?:vice[-\s]?chair(?:man|woman|person)?|chair(?:man|woman|person)?|secretary|treasurer|officer(?:-at-large)?)(?:\s*\/\s*[a-z\s]+)?$/iu;

const PRECINCT_ORDINALS: Readonly<Record<string, string>> = {
  '1st': '1',
  '2nd': '2',
  '3rd': '3',
  '4th': '4',
  '5th': '5',
  '6th': '6',
  '7th': '7',
  '8th': '8',
  '9th': '9',
  '10th': '10',
  '11th': '11',
  '12th': '12',
  '13th': '13',
  '14th': '14',
  '15th': '15',
  '16th': '16',
  '17th': '17',
  '18th': '18',
  '19th': '19',
  '20th': '20',
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
};

const PRECINCT_CARDINALS: Readonly<Record<string, string>> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
};

const COMPASS_ABBREV: Readonly<Record<string, string>> = {
  e: 'east',
  w: 'west',
  n: 'north',
  s: 'south',
  ne: 'northeast',
  nw: 'northwest',
  se: 'southeast',
  sw: 'southwest',
};

export type MunicipalPlaceClass = 'city' | 'township' | 'borough' | 'village' | 'town';

const MUNICIPAL_CLASS_TOKENS: ReadonlySet<string> = new Set<MunicipalPlaceClass>([
  'city',
  'township',
  'borough',
  'village',
  'town',
]);

const PRECINCT_SUBDIVISION_STOPWORDS: ReadonlySet<string> = new Set([
  'ward',
  'district',
  'division',
  'precinct',
  'north',
  'south',
  'east',
  'west',
  'northeast',
  'northwest',
  'southeast',
  'southwest',
  'upper',
  'lower',
  'middle',
  'central',
  'at',
  'large',
]);

function is2020VtdDistrict(districtKey: string | undefined): boolean {
  return districtKey !== undefined && districtKey.startsWith('tiger:vtd:');
}

function extractMunicipalClass(tier2: string): MunicipalPlaceClass | null {
  if (tier2 === '') return null;
  let found: MunicipalPlaceClass | null = null;
  for (const tok of tier2.split(' ')) {
    if (!MUNICIPAL_CLASS_TOKENS.has(tok)) continue;
    const cls = tok as MunicipalPlaceClass;
    if (found !== null && found !== cls) return null;
    found = cls;
  }
  return found;
}

/**
 * Extracts the base locality name for municipal-class ambiguity checks (e.g., `rochester borough 1`
 * -> `rochester`, `east rochester` -> `east rochester`, `bedminster district east` -> `bedminster`).
 */
export function municipalBasePlaceName(raw: string): string {
  const t2 = precinctLabelTier2(precinctLabelTier1(raw));
  if (t2 === '') return '';
  const tokens = t2.split(' ');
  const out: string[] = [];
  for (const tok of tokens) {
    if (tok === '') continue;
    if (MUNICIPAL_CLASS_TOKENS.has(tok)) break;
    if (/\d/u.test(tok)) break;
    if (out.length > 0 && (PRECINCT_SUBDIVISION_STOPWORDS.has(tok) || tok.length === 1)) break;
    out.push(tok);
  }
  return out.join(' ');
}

/**
 * Builds a map of normalized base place name -> distinct municipal place classes present among the
 * state's municipal and township jurisdictions, used to refuse unclear-class precinct matches when
 * both kinds exist (such as Rochester Borough and Rochester Township).
 */
export function buildMunicipalPlaceClasses(
  units: readonly Pick<DirectoryUnitRef, 'kind' | 'name'>[],
): ReadonlyMap<string, ReadonlySet<MunicipalPlaceClass>> {
  const byBase = new Map<string, Set<MunicipalPlaceClass>>();
  for (const unit of units) {
    if (unit.kind !== 'city' && unit.kind !== 'township') continue;
    const t2 = precinctLabelTier2(precinctLabelTier1(unit.name));
    const cls = extractMunicipalClass(t2);
    if (cls === null) continue;
    const base = municipalBasePlaceName(unit.name);
    if (base === '') continue;
    let set = byBase.get(base);
    if (set === undefined) {
      set = new Set<MunicipalPlaceClass>();
      byBase.set(base, set);
    }
    set.add(cls);
  }
  return byBase;
}

function isPerPrecinctPartyOffice(rec: DirectoryOfficeRecord): boolean {
  if (rec.district_key !== undefined) {
    return !rec.district_key.startsWith('county_approx:');
  }
  return /,\s*precinct\s+/iu.test(rec.title);
}

function extractVtdPrecinctLabel(officeTitle: string): string | null {
  const match = /,\s*precinct\s+(.+)$/iu.exec(officeTitle.trim());
  const label = match?.[1]?.trim() ?? '';
  return label === '' ? null : label;
}

function extractRowPrecinctLabel(rawTitle: string, seat: string | null): string | null {
  const trimmedSeat = seat?.trim() ?? '';
  if (trimmedSeat !== '') return trimmedSeat;
  const precinctMatch = /,\s*precinct\s+(.+)$/iu.exec(rawTitle);
  if (precinctMatch?.[1] !== undefined && precinctMatch[1].trim() !== '') {
    return precinctMatch[1].trim();
  }
  const commaIdx = rawTitle.indexOf(',');
  if (commaIdx !== -1) {
    const after = rawTitle.slice(commaIdx + 1).trim();
    if (after !== '') return after;
  }
  return null;
}

function partyGenderTag(text: string): 'male' | 'female' | 'neutral' {
  const combined =
    /\bcommitteeman\s+(?:or|and)\s+committeewoman\b/iu.test(text) ||
    /\bmale\s+(?:or|and)\s+female\b/iu.test(text);
  if (combined) return 'neutral';
  const hasMale = /\b(?:committeeman|male)\b/iu.test(text);
  const hasFemale = /\b(?:committeewoman|female)\b/iu.test(text);
  if (hasMale && !hasFemale) return 'male';
  if (hasFemale && !hasMale) return 'female';
  return 'neutral';
}

function partyGenderCompatible(rowText: string, officeTitle: string): boolean {
  const rowGender = partyGenderTag(rowText);
  const officeGender = partyGenderTag(officeTitle);
  if (rowGender === 'neutral' || officeGender === 'neutral') return true;
  return rowGender === officeGender;
}

const SINGLE_NUMBER_WORDS: Readonly<Record<string, string>> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
  thirteen: '13',
  fourteen: '14',
  fifteen: '15',
  sixteen: '16',
  seventeen: '17',
  eighteen: '18',
  nineteen: '19',
  twenty: '20',
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
  eleventh: '11',
  twelfth: '12',
  thirteenth: '13',
  fourteenth: '14',
  fifteenth: '15',
  sixteenth: '16',
  seventeenth: '17',
  eighteenth: '18',
  nineteenth: '19',
  twentieth: '20',
};

/**
 * Strips party markers from a precinct label before normalization without touching place words
 * such as Ohio's Green Township or single-letter precinct suffixes such as `Akron 1-D`.
 */
export function stripPrecinctPartyWords(raw: string): string {
  return raw
    .replace(
      /\s*\((?:dem(?:ocrat(?:ic)?)?|rep(?:ublican)?|lib(?:ertarian)?|grn|green\s+party|d|r)\)\s*/giu,
      ' ',
    )
    .replace(/\b(?:democratic|democrat|republican|libertarian)(?:\s+party)?\b/giu, ' ')
    .replace(/\bgreen\s+party\b/giu, ' ')
    .replace(/^(?:dem|rep)\.?(?:\s*[-–—:]\s*|\s+)(?=[a-z0-9#])/iu, '')
    .replace(/(?:\s*[-–—]\s*|\s+)(?:dem|rep)\.?$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function precinctLabelTier1(raw: string): string {
  let s = stripPrecinctPartyWords(raw)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[‘’`']/gu, '')
    .replace(/[–—]/gu, '-')
    .replace(/\s*&\s*/gu, ' and ')
    .replace(/\s*\((?:male|female)\)\s*$/gu, '')
    .replace(/\s*-\s*(?:male|female)\s*$/gu, '')
    .replace(/\s*\(mail[-\s]?out\)\s*$/gu, '')
    .replace(/\bst\.(?=\S)/gu, 'saint ')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bste\.(?=\S)/gu, 'sainte ')
    .replace(/\bste\.?\s+/gu, 'sainte ')
    .replace(/\bmt\.(?=\S)/gu, 'mount ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/\bft\.(?=\S)/gu, 'fort ')
    .replace(/\bft\.?\s+/gu, 'fort ')
    .replace(/\btwp\.?(?=\s|$|[,-])/gu, 'township')
    .replace(/\b(?:charter|civil)\s+township\b/gu, 'township')
    .replace(/\bboro\.?(?=\s|$|[,-])/gu, 'borough')
    .replace(/\b(?:vlg|vil)\.?(?=\s|$|[,-])/gu, 'village')
    .replace(/\bpct\.?(?=\s|$|[,-])/gu, 'precinct')
    .replace(/\bwd\.?(?=\s|$|[,-])/gu, 'ward')
    .replace(/\b(?:voting|election)\s+dist(?:rict)?\.?(?=\s|$|[,-])/gu, 'district')
    .replace(/\bdist\.?(?=\s|$|[,-])/gu, 'district')
    .replace(/\bdiv\.?(?=\s|$|[,-])/gu, 'division')
    .replace(SPACED_PROPER_PREFIX, '$1$2')
    .replace(SPACED_MC_PREFIX, 'mc$1')
    .trim();

  // Rewrite leading `city/township/borough/village/town of <place>` to `<place> <class>`,
  // without duplicating `<class>` when `<place>` already ends in it (e.g. `City of Bay City`).
  const leadClass = /^(city|township|borough|village|town)\s+of\s+(.+)$/u.exec(s);
  if (leadClass?.[1] !== undefined && leadClass[2] !== undefined) {
    const cls = leadClass[1];
    const rest = leadClass[2];
    const withClass = (place: string): string =>
      place.endsWith(` ${cls}`) || place === cls ? place : `${place} ${cls}`;
    const commaIdx = rest.indexOf(',');
    if (commaIdx !== -1) {
      const place = rest.slice(0, commaIdx).trim();
      s = `${withClass(place)} ${rest.slice(commaIdx + 1).trim()}`;
    } else {
      const subIdx = rest.search(/\b(?:ward|precinct|district|division)\b/u);
      s =
        subIdx > 0
          ? `${withClass(rest.slice(0, subIdx).trim())} ${rest.slice(subIdx).trim()}`
          : withClass(rest.trim());
    }
  }

  // Normalize ordinal ward/district/precinct/division (`8th ward` -> `ward 8`).
  s = s.replace(
    /\b(1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th|11th|12th|13th|14th|15th|16th|17th|18th|19th|20th|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+(ward|district|precinct|division)\b/gu,
    (_, ord: string, kind: string) => `${kind} ${PRECINCT_ORDINALS[ord] ?? ord}`,
  );

  // Normalize compact ward-district / ward-precinct / district-precinct
  // (`14-4` <-> `ward 14 district 4` / `ward 14 precinct 4` / `district 2, precinct 4`).
  s = s
    .replace(/\b(?:ward|district)\s+0*(\d+)\s*,?\s*precinct\s+0*(\d+[a-z]?)\b/gu, 'ward $1 $2')
    .replace(/\bward\s+0*(\d+)\s*,?\s*(?:district|division)\s+0*(\d+[a-z]?)\b/gu, 'ward $1 $2')
    .replace(/\bward\s+0*(\d+)\s*-\s*0*(\d+[a-z]?)\b/gu, 'ward $1 $2')
    .replace(/(?<=\s|^)0*(\d+)\s*-\s*0*(\d+[a-z]?)\b/gu, 'ward $1 $2');

  // Strip leading zeros on standalone numeric tokens (`014` -> `14`, `04` -> `4`) and normalize punctuation.
  s = s
    .replace(/[^a-z0-9]+/gu, ' ')
    .replace(/\b0+(\d+[a-z]?)\b/gu, '$1')
    .replace(/^precinct\s+(?=[a-z0-9])/u, '')
    .replace(/\s+/gu, ' ')
    .trim();

  // Fold a standalone cardinal or ordinal word (`First` -> `1`, `Five` -> `5`) only when it is the
  // entire precinct label so multi-word place names like `Five Points` stay untouched.
  const singleNum = SINGLE_NUMBER_WORDS[s];
  if (singleNum !== undefined) return singleNum;

  // Normalize a trailing spelled-out cardinal number (`Wheatfield West One` -> `wheatfield west 1`,
  // `Keener Five` -> `keener 5`) when preceded by a locality word.
  s = s.replace(
    /^(.*[a-z]{2,})\s+(one|two|three|four|five|six|seven|eight|nine|ten)$/u,
    (_, prefix: string, word: string) => `${prefix} ${PRECINCT_CARDINALS[word] ?? word}`,
  );

  return s;
}

function precinctLabelTier2(tier1: string): string {
  if (tier1 === '') return '';
  let s = tier1;
  // Strip a leading numeric precinct/municipality code only when followed by a locality word
  // (`14 birmingham 1` -> `birmingham 1`, `21 e bradford n 2` -> `e bradford n 2`).
  s = s.replace(/^\d+\s+(?=[a-z](?:\s+[a-z]{2,}|[a-z]+))/u, '');
  const tokens = s.split(' ');
  const expanded: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i] ?? '';
    if (tok === '') continue;
    const prev = tokens[i - 1] ?? '';
    const next = tokens[i + 1] ?? '';
    // Drop generic `precinct` / `district` / `division` words when preceded by a locality word.
    if (
      (tok === 'precinct' || tok === 'district' || tok === 'division') &&
      expanded.some((t) => /[a-z]{2,}/u.test(t))
    ) {
      continue;
    }
    const compass = COMPASS_ABBREV[tok];
    if (compass !== undefined && (prev !== '' || next !== '')) {
      // Avoid expanding single-letter precinct suffixes like `Concord Twp E` (last token after a locality)
      // unless paired with a number (`E Bradford N 2` -> `East Bradford North 2`) or preceding a locality word.
      const isLeadingOrBeforeLocalityOrNum =
        tok.length === 2 ||
        (next !== '' && (/^[a-z]{2,}$/u.test(next) || /^\d+[a-z]?$/u.test(next)));
      if (isLeadingOrBeforeLocalityOrNum) {
        expanded.push(compass);
        continue;
      }
    }
    expanded.push(tok);
  }
  return expanded.join(' ');
}

function precinctLabelStripClass(tier2: string): string {
  if (tier2 === '') return '';
  const tokens = tier2.split(' ').filter((t) => t !== '' && !MUNICIPAL_CLASS_TOKENS.has(t));
  if (tokens.length === 0) return '';
  return tokens.join(' ');
}

function precinctLabelSingleWard(label: string): string {
  if (label === '') return '';
  // Allow `ward <N> <letter>` <-> `<N> <letter>` (e.g. Vigo County `Eighth Ward A` <-> `08-A`).
  const wardLetter = /^ward\s+(\d+)\s+([a-z])$/u.exec(label);
  if (wardLetter?.[1] !== undefined && wardLetter[2] !== undefined) {
    return `${wardLetter[1]} ${wardLetter[2]}`;
  }
  // Allow `<place> [<class>] ward <N>` <-> `<place> [<class>] <N>` ONLY when a single numeric token
  // appears at the end (never touching two-number `ann arbor ward 2 16`).
  const nums = label.match(/\b\d+[a-z]?\b/gu) ?? [];
  if (nums.length !== 1) return label;
  return label.replace(/\bward\s+(\d+[a-z]?)$/u, '$1');
}

/**
 * Drops an intermediate `ward <W>` from `<place> ward <W> <P>` -> `<place> <P>` so cities whose
 * precinct numbers are unique across wards (Pontiac, Rochester Hills, Muskegon, Detroit, Warren)
 * match when one side omits the ward/district number. Never used to match two different explicit
 * wards, and never accepts ambiguous multi-ward precinct numbers (like Bay City Precinct 1).
 */
function precinctLabelDropWard(label: string): string | null {
  const match = /^(.+?)\s+ward\s+\d+\s+(\d+[a-z]?)$/u.exec(label);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  return `${match[1]} ${match[2]}`;
}

/** Extracts `<place> ward <W>` when the label names a ward without a trailing precinct number. */
function precinctLabelWardOnly(label: string): string | null {
  const match = /^(.+?\s+ward\s+\d+)$/u.exec(label);
  return match?.[1] ?? null;
}

/** Extracts `<place> ward <W>` prefix from `<place> ward <W> <P>`. */
function precinctLabelWardPrefix(label: string): string | null {
  const match = /^(.+?\s+ward\s+\d+)\s+\d+[a-z]?$/u.exec(label);
  return match?.[1] ?? null;
}

const ROMAN_MULTI_PRECINCT: Readonly<Record<string, string>> = {
  ii: '2',
  iii: '3',
  iv: '4',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  xi: '11',
  xii: '12',
};

/**
 * Replaces a trailing multi-letter Roman numeral (`II..XII`) with its Arabic digit (`2..12`), and
 * replaces trailing `I` with `1` only when `romanPrefixes` proves a sibling `II` exists for that
 * exact prefix (preventing alphabetical suffixes like `Aboite I` from collapsing onto `1`).
 */
function precinctLabelRomanToArabic(label: string, romanPrefixes: ReadonlySet<string>): string {
  const multi = /^(.+?)\s+(ii|iii|iv|vi|vii|viii|ix|xi|xii)$/u.exec(label);
  if (multi?.[1] !== undefined && multi[2] !== undefined) {
    const mapped = ROMAN_MULTI_PRECINCT[multi[2]];
    if (mapped !== undefined) return `${multi[1]} ${mapped}`;
  }
  const singleI = /^(.+?)\s+i$/u.exec(label);
  if (singleI?.[1] !== undefined && romanPrefixes.has(singleI[1])) {
    return `${singleI[1]} 1`;
  }
  return label;
}

function uniqueOneSidedWardMatch<T>(
  rowLabel: string,
  candidates: readonly T[],
  labelOf: (candidate: T) => string,
): T | 'ambiguous' | null {
  const rowHasWard = /\bward\b/u.test(rowLabel);
  const rowDropped = rowHasWard ? precinctLabelDropWard(rowLabel) : rowLabel;
  if (rowDropped === null) return null;
  const matches: T[] = [];
  for (const cand of candidates) {
    const candLabel = labelOf(cand);
    const candHasWard = /\bward\b/u.test(candLabel);
    if (rowHasWard === candHasWard) continue;
    const candDropped = candHasWard ? precinctLabelDropWard(candLabel) : candLabel;
    if (candDropped === rowDropped) {
      matches.push(cand);
    }
  }
  if (matches.length === 1 && matches[0] !== undefined) return matches[0];
  if (matches.length > 1) return 'ambiguous';
  return null;
}

function precinctDistrictCountyGeoid(districtKey: string | undefined): string | null {
  if (districtKey === undefined) return null;
  const parsed = parseStatePrecinctKey(districtKey);
  if (parsed !== null) return parsed.county;
  if (districtKey.startsWith('tiger:vtd:')) {
    const county = districtKey.slice('tiger:vtd:'.length, 'tiger:vtd:'.length + 5);
    return /^\d{5}$/u.test(county) ? county : null;
  }
  return null;
}

/**
 * Verified county-scoped precinct label alias tables for counties whose ballot labels use a
 * systematic abbreviation scheme distinct from their 2024 or 2020 precinct register names.
 * Each entry maps a normalized Tier-1 row label to its verified normalized target label(s)
 * (2024 map label first, then 2020 VTD label).
 */
const VERIFIED_PRECINCT_COUNTY_ALIASES: Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
> = {
  // Twin Falls County, ID (16083): all 44 verified precincts across county clerk/EV full names,
  // 2024 codes (`B1..B5`, `CA`, `DC`, `F1..F3`, `HA`, `HO`, `K1..K4`, `MA`, `MU`, `TF01..TF26`),
  // and 2020 VTD names (`Buhl 01..05`, ..., `TF 01..26`).
  '16083': {
    'buhl 1': ['b1', 'buhl 1'],
    'buhl 2': ['b2', 'buhl 2'],
    'buhl 3': ['b3', 'buhl 3'],
    'buhl 4': ['b4', 'buhl 4'],
    'buhl 5': ['b5', 'buhl 5'],
    castleford: ['ca', 'castleford'],
    'deep creek': ['dc', 'deep creek'],
    'filer 1': ['f1', 'filer 1'],
    'filer 2': ['f2', 'filer 2'],
    'filer 3': ['f3', 'filer 3'],
    hansen: ['ha', 'hansen'],
    hollister: ['ho', 'hollister'],
    'kimberly 1': ['k1', 'kimberly 1'],
    'kimberly 2': ['k2', 'kimberly 2'],
    'kimberly 3': ['k3', 'kimberly 3'],
    'kimberly 4': ['k4', 'kimberly 4'],
    maroa: ['ma', 'maroa'],
    murtaugh: ['mu', 'murtaugh'],
    'twin falls 1': ['tf01', 'tf 1'],
    'twin falls 2': ['tf02', 'tf 2'],
    'twin falls 3': ['tf03', 'tf 3'],
    'twin falls 4': ['tf04', 'tf 4'],
    'twin falls 5': ['tf05', 'tf 5'],
    'twin falls 6': ['tf06', 'tf 6'],
    'twin falls 7': ['tf07', 'tf 7'],
    'twin falls 8': ['tf08', 'tf 8'],
    'twin falls 9': ['tf09', 'tf 9'],
    'twin falls 10': ['tf10', 'tf 10'],
    'twin falls 11': ['tf11', 'tf 11'],
    'twin falls 12': ['tf12', 'tf 12'],
    'twin falls 13': ['tf13', 'tf 13'],
    'twin falls 14': ['tf14', 'tf 14'],
    'twin falls 15': ['tf15', 'tf 15'],
    'twin falls 16': ['tf16', 'tf 16'],
    'twin falls 17': ['tf17', 'tf 17'],
    'twin falls 18': ['tf18', 'tf 18'],
    'twin falls 19': ['tf19', 'tf 19'],
    'twin falls 20': ['tf20', 'tf 20'],
    'twin falls 21': ['tf21', 'tf 21'],
    'twin falls 22': ['tf22', 'tf 22'],
    'twin falls 23': ['tf23', 'tf 23'],
    'twin falls 24': ['tf24', 'tf 24'],
    'twin falls 25': ['tf25', 'tf 25'],
    'twin falls 26': ['tf26', 'tf 26'],
  },
  // Latah County, ID (16057): all 34 verified precincts mapping county ballot codes (`MOS01..18`,
  // `DEA19`, `FAR20`, `GEN21`, `MOS22`/`HAR22`, `JUL23`, ..., `ONA37`, `TRO39`) to 2024 names
  // (`01 MOSCOW`..`39 TROY`) and 2020 VTD numbers (`1`..`32`).
  '16057': {
    mos01: ['1 moscow', '1'],
    mos02: ['2 moscow', '2'],
    mos03: ['3 moscow', '3'],
    mos04: ['4 moscow', '4'],
    mos05: ['5 moscow', '5'],
    mos06: ['6 moscow', '6'],
    mos07: ['7 moscow', '7'],
    mos08: ['8 moscow', '8'],
    mos09: ['9 moscow', '9'],
    mos10: ['10 moscow', '10'],
    mos11: ['11 moscow', '11'],
    mos12: ['12 moscow', '12'],
    mos13: ['13 moscow', '13'],
    mos14: ['14 moscow', '14'],
    mos15: ['15 moscow', '15'],
    mos16: ['16 moscow', '16'],
    mos17: ['17 moscow', '17'],
    mos18: ['18 moscow', '18'],
    dea19: ['19 deary', '19'],
    far20: ['20 farmington', '20'],
    gen21: ['21 genesee', '21'],
    mos22: ['22 harvard', '22'],
    har22: ['22 harvard', '22'],
    jul23: ['23 jul', '23'],
    ken24: ['24 kendrick', '24'],
    lin25: ['25 linden', '25'],
    pal26: ['26 palouse', '26'],
    pot27: ['27 potlatch', '27'],
    pri28: ['28 princeton', '28'],
    tro29: ['29 troy', '29'],
    vio30: ['30 viola', '30'],
    cor31: ['31 cora', '31'],
    bov32: ['32 bovill', '32'],
    ona37: ['37 onaway'],
    tro39: ['39 troy'],
  },
};

function precinctNumbersOf(normalized: string): readonly string[] {
  const matches = normalized.match(/\d+/gu);
  if (matches === null) return [];
  return matches.map((tok) => tok.replace(/^0+(?=\d)/u, ''));
}

function precinctAlphaWords(normalized: string): string {
  const wordsOnly = normalized.split(' ').filter((tok) => tok !== '' && /^[a-z]+$/u.test(tok));
  return wordsOnly.join(' ');
}

/**
 * Extracts a leading explicit precinct code from a raw label when the county's 2024 map uses
 * purely numeric codes while ballot labels carry `<code_num> <place>` (e.g. `001 North Blaine
 * County`, `101 Burley 1`, `#21 6TH South`, `03 Heyburn 1`).
 */
function leadingNumericPrecinctCode(raw: string): string | null {
  const stripped = stripPrecinctPartyWords(raw)
    .trim()
    .replace(/^precinct\s+/iu, '')
    .trim();
  const lead = /^#?0*(\d+)[\s-]+(?=[a-z0-9])/iu.exec(stripped);
  if (lead?.[1] !== undefined) return lead[1];
  const hash = /#0*(\d+)\b/u.exec(stripped);
  if (hash?.[1] !== undefined) return hash[1];
  return null;
}

/**
 * Splits a precinct label into `(place, subcode)` for county-level abbreviation learning:
 * strips party words and generic `PRECINCT`/`VOTING DISTRICT`/`WARD`/`DISTRICT`, removes leading
 * zeros, separates glued letter-digit tokens (`YGN1` -> `YGN 1`), and groups leading multi-letter
 * alphabetic words as the place prefix and the remainder as the subcode.
 */
export function splitPrecinctAliasLabel(raw: string): readonly [string, string] {
  const cleaned = stripPrecinctPartyWords(raw)
    .toUpperCase()
    .replace(/\b(?:PRECINCT|VOTING DISTRICT|WARD|DISTRICT)\b/gu, ' ')
    .replace(/\b0+(\d)/gu, '$1')
    .replace(/([A-Z]{2,})0*(\d)/gu, '$1 $2');
  const tokens = cleaned.split(/[^A-Z0-9]+/u).filter((tok) => tok !== '');
  let idx = 0;
  while (idx < tokens.length && /^[A-Z]{2,}$/u.test(tokens[idx] ?? '')) {
    idx += 1;
  }
  return [tokens.slice(0, idx).join(' '), tokens.slice(idx).join('-')];
}

function isAliasSubsequence(shortForm: string, longForm: string): boolean {
  const a = shortForm.replace(/\s+/gu, '');
  const b = longForm.replace(/\s+/gu, '');
  if (a === '' || b === '' || a[0] !== b[0] || a.length > b.length) return false;
  let bi = 0;
  for (let ai = 0; ai < a.length; ai += 1) {
    const ch = a[ai];
    while (bi < b.length && b[bi] !== ch) {
      bi += 1;
    }
    if (bi >= b.length) return false;
    bi += 1;
  }
  return true;
}

function aliasPlaceClass(place: string): MunicipalPlaceClass | null {
  const norm = place
    .toLowerCase()
    .replace(/\btwp\b/gu, 'township')
    .replace(/\bboro\b/gu, 'borough')
    .replace(/\b(?:vlg|vil)\b/gu, 'village');
  return extractMunicipalClass(norm);
}

/**
 * Deterministically learns county-scoped precinct place abbreviations (`BRK` -> `BROOKVILLE`,
 * `DAY` -> `DAYTON`, `WAR` -> `WARREN`, `BTLTWP` -> `BUTLER TWP`) from a county's ballot labels
 * and its precinct register names. Pairs are kept ONLY when they share at least one subcode,
 * one side's letters appear in order inside the other starting with the same letter, explicit
 * municipal classes do not conflict, and the pair is the strict unique best match on BOTH sides.
 * Must be invoked strictly LAST, only on labels that deterministic exact/tier/name+number matchers miss.
 */
export function learnPrecinctAliases(
  rowLabels: readonly string[],
  officeNames: readonly string[],
): ReadonlyMap<string, string> {
  const byRowPlace = new Map<string, Set<string>>();
  for (const raw of rowLabels) {
    const [place, sub] = splitPrecinctAliasLabel(raw);
    if (place === '') continue;
    let set = byRowPlace.get(place);
    if (set === undefined) {
      set = new Set<string>();
      byRowPlace.set(place, set);
    }
    set.add(sub);
  }
  const byOfficePlace = new Map<string, Set<string>>();
  for (const raw of officeNames) {
    const [place, sub] = splitPrecinctAliasLabel(raw);
    if (place === '') continue;
    let set = byOfficePlace.get(place);
    if (set === undefined) {
      set = new Set<string>();
      byOfficePlace.set(place, set);
    }
    set.add(sub);
  }

  type AliasScore = {
    readonly p: string;
    readonly q: string;
    readonly exact: number;
    readonly jaccard: number;
    readonly overlap: number;
  };

  const scores: AliasScore[] = [];
  for (const [p, rowSubs] of byRowPlace) {
    const pClass = aliasPlaceClass(p);
    for (const [q, officeSubs] of byOfficePlace) {
      if (p !== q && !isAliasSubsequence(p, q) && !isAliasSubsequence(q, p)) continue;
      const qClass = aliasPlaceClass(q);
      if (pClass !== null && qClass !== null && pClass !== qClass) continue;
      let overlap = 0;
      for (const sub of rowSubs) {
        if (officeSubs.has(sub)) overlap += 1;
      }
      if (overlap === 0) continue;
      const union = rowSubs.size + officeSubs.size - overlap;
      scores.push({
        p,
        q,
        exact: p === q ? 1 : 0,
        jaccard: overlap / Math.max(union, 1),
        overlap,
      });
    }
  }

  const cmpScore = (a: AliasScore, b: AliasScore): number =>
    b.exact - a.exact ||
    b.jaccard - a.jaccard ||
    b.overlap - a.overlap ||
    (a.p < b.p ? -1 : a.p > b.p ? 1 : a.q < b.q ? -1 : a.q > b.q ? 1 : 0);

  const sameRank = (a: AliasScore, b: AliasScore): boolean =>
    a.exact === b.exact && a.jaccard === b.jaccard && a.overlap === b.overlap;

  scores.sort(cmpScore);

  const learned = new Map<string, string>();
  const usedTargets = new Set<string>();

  for (const entry of scores) {
    if (learned.has(entry.p) || usedTargets.has(entry.q)) continue;
    const tiedForP = scores.some(
      (other) =>
        other.p === entry.p &&
        other.q !== entry.q &&
        !usedTargets.has(other.q) &&
        sameRank(other, entry),
    );
    if (tiedForP) continue;
    const tiedForQ = scores.some(
      (other) =>
        other.q === entry.q &&
        other.p !== entry.p &&
        !learned.has(other.p) &&
        sameRank(other, entry),
    );
    if (tiedForQ) continue;
    learned.set(entry.p, entry.q);
    usedTargets.add(entry.q);
  }

  return learned;
}

function precinctVtdResult(
  office: BodyOffice,
  rec: DirectoryOfficeRecord | undefined,
  seat: string | null,
): PartyOfficePlacement {
  if (is2020VtdDistrict(rec?.district_key)) {
    return { listed: 'precinct_vtd_unverified', matchedSlug: office.slug };
  }
  return { slug: office.slug, seat: seat ?? office.label };
}

function matchPrecinctVtdOffice(input: {
  readonly rawTitle: string;
  readonly seat: string | null;
  readonly vtdOffices: readonly BodyOffice[];
  readonly records: ReadonlyMap<string, DirectoryOfficeRecord>;
  readonly placeClasses?: ReadonlyMap<string, ReadonlySet<MunicipalPlaceClass>> | undefined;
  readonly learnedAliases?: ReadonlyMap<string, string> | undefined;
}): PartyOfficePlacement {
  const rowLabel = extractRowPrecinctLabel(input.rawTitle, input.seat);
  if (rowLabel === null) return { listed: 'seat_unknown' };
  const rowGenderText = `${input.rawTitle} ${input.seat ?? ''}`;

  const rowT1 = precinctLabelTier1(rowLabel);
  if (rowT1 === '') return { listed: 'seat_unknown' };
  const rowT2 = precinctLabelTier2(rowT1);
  const rowClass = extractMunicipalClass(rowT2);
  const rowBase = municipalBasePlaceName(rowLabel);

  type VtdCandidate = {
    readonly office: BodyOffice;
    readonly rec: DirectoryOfficeRecord;
    readonly vtdLabel: string;
    readonly is2020Vtd: boolean;
    readonly countyGeoid: string | null;
    readonly t1: string;
    readonly t2: string;
    readonly placeClass: MunicipalPlaceClass | null;
    readonly base: string;
    readonly hasWard: boolean;
    readonly hasDistrict: boolean;
  };

  const allCandidates: VtdCandidate[] = [];
  const vtdClassesByBase = new Map<string, Set<MunicipalPlaceClass>>();
  const classlessStylesByBase = new Map<string, { ward: boolean; district: boolean }>();
  const romanPrefixes = new Set<string>();
  const arabicPrefixes1 = new Set<string>();
  const arabicPrefixes2 = new Set<string>();
  const letterSuffixPrefixes = new Set<string>();

  for (const office of input.vtdOffices) {
    const rec = input.records.get(office.slug);
    if (rec === undefined) continue;
    const vtdLabel = extractVtdPrecinctLabel(rec.title);
    if (vtdLabel === null) continue;
    const t1 = precinctLabelTier1(vtdLabel);
    if (t1 === '') continue;
    const t2 = precinctLabelTier2(t1);
    const romanPair = /^(.+?)\s+(?:ii|iii|iv)$/u.exec(t2);
    if (romanPair?.[1] !== undefined) {
      romanPrefixes.add(romanPair[1]);
      const strippedPrefix = precinctLabelStripClass(romanPair[1]);
      if (strippedPrefix !== '') romanPrefixes.add(strippedPrefix);
    }
    const numSuffix = /^(.+?)\s+([12])$/u.exec(t2);
    if (numSuffix?.[1] !== undefined) {
      const stripped = precinctLabelStripClass(numSuffix[1]);
      const targetSet = numSuffix[2] === '1' ? arabicPrefixes1 : arabicPrefixes2;
      targetSet.add(numSuffix[1]);
      if (stripped !== '') targetSet.add(stripped);
    }
    const alphaSuffix = /^(.+?)\s+[a-hj]$/u.exec(t2);
    if (alphaSuffix?.[1] !== undefined) {
      letterSuffixPrefixes.add(alphaSuffix[1]);
      const stripped = precinctLabelStripClass(alphaSuffix[1]);
      if (stripped !== '') letterSuffixPrefixes.add(stripped);
    }
    const placeClass = extractMunicipalClass(t2);
    const base = municipalBasePlaceName(vtdLabel);
    const hasWard = /\bward\b/u.test(t1);
    const hasDistrict = /\bdistrict\b/u.test(t1) && !hasWard;
    if (base !== '') {
      if (placeClass !== null) {
        let set = vtdClassesByBase.get(base);
        if (set === undefined) {
          set = new Set<MunicipalPlaceClass>();
          vtdClassesByBase.set(base, set);
        }
        set.add(placeClass);
      } else {
        const style = classlessStylesByBase.get(base) ?? { ward: false, district: false };
        if (hasWard) style.ward = true;
        if (hasDistrict) style.district = true;
        classlessStylesByBase.set(base, style);
      }
    }
    if (!partyGenderCompatible(rowGenderText, rec.title)) continue;
    // Two different known municipal classes (e.g. borough vs township) never match at any tier.
    if (rowClass !== null && placeClass !== null && rowClass !== placeClass) continue;
    allCandidates.push({
      office,
      rec,
      vtdLabel,
      is2020Vtd: is2020VtdDistrict(rec.district_key),
      countyGeoid: precinctDistrictCountyGeoid(rec.district_key),
      t1,
      t2,
      placeClass,
      base,
      hasWard,
      hasDistrict,
    });
  }
  if (allCandidates.length === 0) return { listed: 'seat_unknown' };

  for (const prefix of arabicPrefixes1) {
    if (arabicPrefixes2.has(prefix) && !letterSuffixPrefixes.has(prefix)) {
      romanPrefixes.add(prefix);
    }
  }

  const placeHasMultipleClasses = (base: string): boolean => {
    if (base === '') return false;
    const combined = new Set<MunicipalPlaceClass>();
    for (const c of vtdClassesByBase.get(base) ?? []) combined.add(c);
    for (const c of input.placeClasses?.get(base) ?? []) combined.add(c);
    if (combined.size > 1) return true;
    const style = classlessStylesByBase.get(base);
    if (style !== undefined && style.ward && style.district) return true;
    return false;
  };

  const ambiguousRowBase = placeHasMultipleClasses(rowBase);
  // If the row's municipal class is unclear and both kinds exist for that place, never guess.
  if (rowClass === null && ambiguousRowBase) {
    return { listed: 'seat_unknown' };
  }

  // Partition into current (2024/2026) precinct offices vs legacy 2020 Census VTDs so renumbered
  // counties (such as Ada County, Idaho) always resolve against 2024+ names BEFORE 2020 names.
  const currentCandidates = allCandidates.filter((c) => !c.is2020Vtd);
  const vtd2020Candidates = allCandidates.filter((c) => c.is2020Vtd);

  const matchFullLabelPool = (pool: readonly VtdCandidate[]): VtdCandidate | 'ambiguous' | null => {
    if (pool.length === 0) return null;
    // Keep the place class intact through Tier 1, Tier 2, and single-ward Tier 2b.
    const tier1Matches = pool.filter((c) => c.t1 === rowT1);
    if (tier1Matches.length === 1 && tier1Matches[0] !== undefined) return tier1Matches[0];
    if (tier1Matches.length > 1) return 'ambiguous';

    if (rowT2 !== '') {
      const tier2Matches = pool.filter((c) => c.t2 === rowT2);
      if (tier2Matches.length === 1 && tier2Matches[0] !== undefined) return tier2Matches[0];
      if (tier2Matches.length > 1) return 'ambiguous';

      const rowT2Ward = precinctLabelSingleWard(rowT2);
      if (rowT2Ward !== rowT2) {
        const tier2WardMatches = pool.filter((c) => precinctLabelSingleWard(c.t2) === rowT2Ward);
        if (tier2WardMatches.length === 1 && tier2WardMatches[0] !== undefined) {
          return tier2WardMatches[0];
        }
        if (tier2WardMatches.length > 1) return 'ambiguous';
      }

      const tier2Dropped = uniqueOneSidedWardMatch(rowT2, pool, (c) => c.t2);
      if (tier2Dropped === 'ambiguous') return 'ambiguous';
      if (tier2Dropped !== null) return tier2Dropped;

      const rowWardOnly = precinctLabelWardOnly(rowT2);
      if (rowWardOnly !== null) {
        const singlePctInWard = pool.filter((c) => precinctLabelWardPrefix(c.t2) === rowWardOnly);
        if (singlePctInWard.length === 1 && singlePctInWard[0] !== undefined) {
          return singlePctInWard[0];
        }
        if (singlePctInWard.length > 1) return 'ambiguous';
      }
    }

    // Class-optional fallback: ONLY when the base place does NOT have multiple municipal classes
    // (so e.g. Bedminster Township East can match classless BEDMINSTER DISTRICT EAST, while
    // Rochester Borough 1 and Rochester Township 1 never collapse onto ROCHESTER DISTRICT 01).
    if (ambiguousRowBase) return null;

    const rowT3 = precinctLabelStripClass(rowT2);
    if (rowT3 !== '') {
      const tier3Compatible = pool.filter(
        (c) =>
          (rowClass === null || c.placeClass === null || rowClass === c.placeClass) &&
          !placeHasMultipleClasses(c.base),
      );
      const tier3Matches = tier3Compatible.filter((c) => precinctLabelStripClass(c.t2) === rowT3);
      if (tier3Matches.length === 1 && tier3Matches[0] !== undefined) return tier3Matches[0];
      if (tier3Matches.length > 1) return 'ambiguous';

      const rowT3Ward = precinctLabelSingleWard(rowT3);
      if (rowT3Ward !== '') {
        const wardMatches = tier3Compatible.filter(
          (c) => precinctLabelSingleWard(precinctLabelStripClass(c.t2)) === rowT3Ward,
        );
        if (wardMatches.length === 1 && wardMatches[0] !== undefined) return wardMatches[0];
        if (wardMatches.length > 1) return 'ambiguous';
      }

      const tier3Dropped = uniqueOneSidedWardMatch(rowT3, tier3Compatible, (c) =>
        precinctLabelStripClass(c.t2),
      );
      if (tier3Dropped === 'ambiguous') return 'ambiguous';
      if (tier3Dropped !== null) return tier3Dropped;

      const rowT3WardOnly = precinctLabelWardOnly(rowT3);
      if (rowT3WardOnly !== null) {
        const singlePctInWard = tier3Compatible.filter(
          (c) => precinctLabelWardPrefix(precinctLabelStripClass(c.t2)) === rowT3WardOnly,
        );
        if (singlePctInWard.length === 1 && singlePctInWard[0] !== undefined) {
          return singlePctInWard[0];
        }
      }

      // Safe Roman numeral fallback (`Bloomfield 1..4` <-> `BLOOMFIELD I..IV`, `Round Valley I/II`
      // <-> `Round Valley 1/2`): multi-letter Roman numerals always convert; trailing `I` converts
      // only when a sibling `II` or numeric `1`/`2` pair exists.
      const rowRoman = precinctLabelRomanToArabic(rowT3, romanPrefixes);
      const romanMatches = tier3Compatible.filter(
        (c) =>
          precinctLabelRomanToArabic(precinctLabelStripClass(c.t2), romanPrefixes) === rowRoman,
      );
      if (romanMatches.length === 1 && romanMatches[0] !== undefined) return romanMatches[0];
      if (romanMatches.length > 1) return 'ambiguous';

      // Safe single-precinct `1` fallback (`Boone 1` <-> `BOONE`, `Adams` <-> `ADAMS 01`):
      // ONLY when the county has no sibling numbered precincts (`<stem> 2`, `<stem> 3`, etc.),
      // so multi-precinct townships like `Marion` (`MARION 01`/`02`) or `Pine` (`PINE 1`/`2`) never guess.
      const strippedCandidateLabels = tier3Compatible.map((c) => {
        const stripped = precinctLabelStripClass(c.t2);
        return {
          cand: c,
          stripped,
          norm: precinctLabelRomanToArabic(stripped, romanPrefixes),
        };
      });
      const rowTrailingOne = /^(.*[a-z]{2,})\s+1$/u.exec(rowRoman);
      if (rowTrailingOne?.[1] !== undefined) {
        const stem = rowTrailingOne[1];
        const hasOtherNumbered = strippedCandidateLabels.some(
          (x) =>
            x.norm.startsWith(`${stem} `) &&
            /^\d+[a-z]?$/u.test(x.norm.slice(stem.length + 1)) &&
            x.norm !== `${stem} 1`,
        );
        if (!hasOtherNumbered) {
          const bareMatches = strippedCandidateLabels.filter((x) => x.norm === stem);
          if (bareMatches.length === 1 && bareMatches[0] !== undefined) {
            return bareMatches[0].cand;
          }
        }
      } else if (!/\d/u.test(rowT1) && !/\d/u.test(rowRoman) && /[a-z]{2,}/u.test(rowRoman)) {
        const numberedForStem = strippedCandidateLabels.filter(
          (x) =>
            x.norm.startsWith(`${rowRoman} `) &&
            /^\d+[a-z]?$/u.test(x.norm.slice(rowRoman.length + 1)),
        );
        if (
          numberedForStem.length === 1 &&
          numberedForStem[0] !== undefined &&
          numberedForStem[0].norm === `${rowRoman} 1`
        ) {
          return numberedForStem[0].cand;
        }
      }

      // Safe space-collapsed fallback (`Deercreek I/V` <-> `DEER CREEK I/V`, `Millcreek` <->
      // `MILL CREEK`, `Liberty 13` <-> `LIBERTY13`): requires a unique match and non-empty stem.
      const rowRawCompact = rowT3.replace(/\s+/gu, '');
      const rowRomanCompact = rowRoman.replace(/\s+/gu, '');
      if (/[a-z]{3,}/u.test(rowRawCompact)) {
        const compactMatches = strippedCandidateLabels.filter(
          (x) =>
            x.stripped.replace(/\s+/gu, '') === rowRawCompact ||
            x.norm.replace(/\s+/gu, '') === rowRomanCompact,
        );
        if (compactMatches.length === 1 && compactMatches[0] !== undefined) {
          return compactMatches[0].cand;
        }
      }
    }

    return null;
  };

  // Step 1: Full label on current (2024+) precinct names FIRST.
  const currentFull = matchFullLabelPool(currentCandidates);
  if (currentFull === 'ambiguous') return { listed: 'seat_unknown' };
  if (currentFull !== null) {
    return precinctVtdResult(currentFull.office, currentFull.rec, input.seat);
  }

  // Step 2: Full label on 2020 Census VTD names SECOND.
  const vtd2020Full = matchFullLabelPool(vtd2020Candidates);
  if (vtd2020Full === 'ambiguous') return { listed: 'seat_unknown' };
  if (vtd2020Full !== null) {
    return precinctVtdResult(vtd2020Full.office, vtd2020Full.rec, input.seat);
  }

  // Step 3: Verified county-scoped precinct alias tables (e.g. Twin Falls ID, Latah ID),
  // matching 2024+ precinct names before 2020 VTD names.
  const countyGeoids = new Set(
    allCandidates.map((c) => c.countyGeoid).filter((g): g is string => g !== null),
  );
  if (countyGeoids.size === 1) {
    const [onlyCounty] = countyGeoids;
    const countyAliases =
      onlyCounty !== undefined ? VERIFIED_PRECINCT_COUNTY_ALIASES[onlyCounty] : undefined;
    const aliasTargets = countyAliases?.[rowT1] ?? countyAliases?.[rowT2];
    if (aliasTargets !== undefined && aliasTargets.length > 0) {
      for (const pool of [currentCandidates, vtd2020Candidates]) {
        if (pool.length === 0) continue;
        for (const target of aliasTargets) {
          const hits = pool.filter((c) => c.t1 === target || c.t2 === target);
          if (hits.length === 1 && hits[0] !== undefined) {
            return precinctVtdResult(hits[0].office, hits[0].rec, input.seat);
          }
          if (hits.length > 1) return { listed: 'seat_unknown' };
        }
      }
    }
  }

  // Step 4: Name-part match strictly requiring any numeric tokens on both sides to agree
  // (2024+ precinct names first, then 2020 VTD names). Also handles purely numeric 2024 county
  // precinct registers when the row carries an explicit leading or `#`-prefixed code.
  const matchNameWithNumbersPool = (
    pool: readonly VtdCandidate[],
  ): VtdCandidate | 'ambiguous' | null => {
    if (pool.length === 0) return null;
    const baseRow = ambiguousRowBase ? rowT2 : precinctLabelStripClass(rowT2);
    const rowAlpha = precinctAlphaWords(baseRow);
    const rowT1Nums = precinctNumbersOf(rowT1);
    const rowT2Nums = precinctNumbersOf(baseRow);
    if (rowAlpha !== '') {
      const compatible = ambiguousRowBase
        ? pool
        : pool.filter(
            (c) =>
              (rowClass === null || c.placeClass === null || rowClass === c.placeClass) &&
              !placeHasMultipleClasses(c.base),
          );
      const exactNumMatches: VtdCandidate[] = [];
      const oneSidedNumMatches: VtdCandidate[] = [];
      const sameAlphaCount = compatible.filter((c) => {
        const candBase = ambiguousRowBase ? c.t2 : precinctLabelStripClass(c.t2);
        return precinctAlphaWords(candBase) === rowAlpha;
      }).length;
      for (const c of compatible) {
        const candBase = ambiguousRowBase ? c.t2 : precinctLabelStripClass(c.t2);
        const candAlpha = precinctAlphaWords(candBase);
        if (candAlpha !== rowAlpha) continue;
        const candT1Nums = precinctNumbersOf(c.t1);
        const candT2Nums = precinctNumbersOf(candBase);
        if (rowT1Nums.length > 0 && candT1Nums.length > 0) {
          // Strict numeric agreement: numeric tokens must agree (either full T1 numbers or
          // post-leading-code T2 numbers when both sides retain a sub-precinct number).
          const t1Agree = rowT1Nums.join(',') === candT1Nums.join(',');
          const t2Agree =
            rowT2Nums.length > 0 &&
            candT2Nums.length > 0 &&
            rowT2Nums.join(',') === candT2Nums.join(',');
          if (t1Agree || t2Agree) {
            exactNumMatches.push(c);
          }
        } else if (rowT1Nums.length === 0 && candT1Nums.length === 0) {
          exactNumMatches.push(c);
        } else if (sameAlphaCount === 1) {
          // Allow number-less <-> numbered name match ONLY when one side genuinely carries zero
          // numeric tokens in T1 and the place name is unique in the entire county pool.
          oneSidedNumMatches.push(c);
        }
      }
      if (exactNumMatches.length === 1 && exactNumMatches[0] !== undefined) {
        return exactNumMatches[0];
      }
      if (exactNumMatches.length > 1) return 'ambiguous';
      if (
        exactNumMatches.length === 0 &&
        oneSidedNumMatches.length === 1 &&
        oneSidedNumMatches[0] !== undefined
      ) {
        return oneSidedNumMatches[0];
      }
    }

    // Purely numeric 2024 precinct register fallback (`001 North Blaine County` -> `001`,
    // `101 Burley 1` -> `101`, `Garden Valley #30` -> `30`, `#21 6TH South` -> `021`).
    if (pool.every((c) => /^\d+$/u.test(c.t1))) {
      const code = leadingNumericPrecinctCode(rowLabel);
      if (code !== null) {
        const codeHits = pool.filter((c) => c.t1 === code);
        if (codeHits.length === 1 && codeHits[0] !== undefined) return codeHits[0];
        if (codeHits.length > 1) return 'ambiguous';
      }
    }
    return null;
  };

  const currentByName = matchNameWithNumbersPool(currentCandidates);
  if (currentByName === 'ambiguous') return { listed: 'seat_unknown' };
  if (currentByName !== null) {
    return precinctVtdResult(currentByName.office, currentByName.rec, input.seat);
  }

  const vtd2020ByName = matchNameWithNumbersPool(vtd2020Candidates);
  if (vtd2020ByName === 'ambiguous') return { listed: 'seat_unknown' };
  if (vtd2020ByName !== null) {
    return precinctVtdResult(vtd2020ByName.office, vtd2020ByName.rec, input.seat);
  }

  // Step 5 (STRICTLY LAST): County-level learned abbreviation aliases, invoked ONLY after all
  // deterministic exact, tier, verified-alias, and name+number matchers miss.
  if (input.learnedAliases !== undefined && input.learnedAliases.size > 0) {
    const [rowAliasPlace, rowAliasSub] = splitPrecinctAliasLabel(rowLabel);
    const learnedTarget =
      rowAliasPlace !== '' ? input.learnedAliases.get(rowAliasPlace) : undefined;
    if (learnedTarget !== undefined) {
      for (const pool of [currentCandidates, vtd2020Candidates]) {
        if (pool.length === 0) continue;
        const aliasHits = pool.filter((c) => {
          if (rowClass !== null && c.placeClass !== null && rowClass !== c.placeClass) {
            return false;
          }
          const [candPlace, candSub] = splitPrecinctAliasLabel(c.vtdLabel);
          return candPlace === learnedTarget && candSub === rowAliasSub;
        });
        if (aliasHits.length === 1 && aliasHits[0] !== undefined) {
          return precinctVtdResult(aliasHits[0].office, aliasHits[0].rec, input.seat);
        }
        if (aliasHits.length > 1) return { listed: 'seat_unknown' };
      }
    }
  }

  return { listed: 'seat_unknown' };
}

export type PartyOfficePlacement =
  | { readonly slug: string; readonly seat: string | null }
  | {
      readonly listed: 'no_office' | 'seat_unknown' | 'precinct_vtd_unverified';
      readonly matchedSlug?: string;
    }
  | null;

/**
 * Matches a directory row on a `kind: 'party'` jurisdiction onto its exact party-committee or
 * party-precinct-committee office without ever guessing across precincts or crossing office scopes.
 */
export function matchPartyOffice(input: {
  readonly officeTitle: string | null;
  readonly seat: string | null;
  readonly unitName: string | undefined;
  readonly unitOffices: readonly BodyOffice[];
  readonly records: ReadonlyMap<string, DirectoryOfficeRecord> | undefined;
  readonly placeClasses?: ReadonlyMap<string, ReadonlySet<MunicipalPlaceClass>> | undefined;
  readonly learnedAliases?: ReadonlyMap<string, string> | undefined;
}): PartyOfficePlacement {
  if (input.officeTitle === null || input.records === undefined) return null;
  const rawTitle = input.officeTitle.trim();
  const isState = PARTY_STATE_COMMITTEE_TITLE.test(rawTitle);
  const isWardTownship = !isState && PARTY_WARD_TOWNSHIP_TITLE.test(rawTitle);
  const isLocalMunicipal =
    !isState && !isWardTownship && PARTY_LOCAL_MUNICIPAL_COMMITTEE_TITLE.test(rawTitle);
  const isPrecinct =
    !isState && !isWardTownship && !isLocalMunicipal && PARTY_PRECINCT_TITLE.test(rawTitle);
  const isCountyCommittee =
    !isState &&
    !isWardTownship &&
    !isLocalMunicipal &&
    !isPrecinct &&
    PARTY_COUNTY_COMMITTEE_TITLE.test(rawTitle);
  if (!isState && !isWardTownship && !isLocalMunicipal && !isPrecinct && !isCountyCommittee) {
    return null;
  }

  const partyOffices = input.unitOffices.filter(
    (o) => o.officeTypeId === 'party-precinct-committee' || o.officeTypeId === 'party-committee',
  );
  if (partyOffices.length === 0) return { listed: 'no_office' };

  const hasVtdPrecinctOffices =
    isPrecinct &&
    partyOffices.some((o) => {
      if (o.officeTypeId !== 'party-precinct-committee') return false;
      const rec = input.records?.get(o.slug);
      return rec !== undefined && isPerPrecinctPartyOffice(rec);
    });

  // 1. Exact/normalized title match against party offices (handles per-precinct expanded seats
  // including placeholder per-VTD offices whose seat count is party-rule variable, and non-placeholder
  // modeled county committees such as Carroll County Republican Central Committee).
  // Order more-specific seat-qualified targets first and never let a county_approx stand-in hijack
  // a precinct row when per-VTD offices exist on the unit.
  const candidateTargets: string[] = [];
  if (input.unitName !== undefined && input.unitName !== '') {
    if (input.seat !== null && input.seat.trim() !== '') {
      const seat = input.seat.trim();
      if (!rawTitle.toLowerCase().includes(seat.toLowerCase())) {
        candidateTargets.push(`${input.unitName} ${rawTitle}, Precinct ${seat}`);
        candidateTargets.push(`${input.unitName} ${rawTitle}, ${seat}`);
        candidateTargets.push(`${input.unitName} ${rawTitle} ${seat}`);
      }
    }
    candidateTargets.push(`${input.unitName} ${rawTitle}`);
  }
  candidateTargets.push(rawTitle);

  for (const target of candidateTargets) {
    const normTarget = normalizeExactTitle(target);
    const exactMatches = partyOffices.filter((o) => {
      const rec = input.records?.get(o.slug);
      if (rec === undefined) return false;
      if (rec.placeholder && o.officeTypeId !== 'party-precinct-committee') return false;
      if (
        o.officeTypeId === 'party-committee' &&
        isPartyChairOfficeTitle(rec.title) &&
        !isPartyChairTitle(rawTitle)
      ) {
        return false;
      }
      if (
        hasVtdPrecinctOffices &&
        o.officeTypeId === 'party-precinct-committee' &&
        !isPerPrecinctPartyOffice(rec)
      ) {
        return false;
      }
      return (
        rec.title === target ||
        (normTarget !== '' && normalizeExactTitle(rec.title) === normTarget) ||
        matchesCombinedPartyOfficeTitle(target, rec.title)
      );
    });
    const narrowedExact =
      exactMatches.length > 1
        ? exactMatches.filter((o) => !is2020VtdDistrict(input.records?.get(o.slug)?.district_key))
        : exactMatches;
    const chosenExact =
      narrowedExact.length === 1
        ? narrowedExact[0]
        : exactMatches.length === 1
          ? exactMatches[0]
          : undefined;
    if (chosenExact !== undefined) {
      const matched = chosenExact;
      const matchedRec = input.records.get(matched.slug);
      if (matchedRec?.placeholder === true && is2020VtdDistrict(matchedRec.district_key)) {
        return { listed: 'precinct_vtd_unverified', matchedSlug: matched.slug };
      }
      return {
        slug: matched.slug,
        seat:
          matched.officeTypeId === 'party-precinct-committee'
            ? (input.seat ?? matched.label)
            : (matched.label ?? input.seat),
      };
    }
  }

  // 2. Scope-matched fallback strictly within the matching party office type.
  if (isState) {
    const stateOffices = partyOffices.filter(
      (o) =>
        o.officeTypeId === 'party-committee' &&
        /\bstate\b/iu.test(input.records?.get(o.slug)?.title ?? ''),
    );
    if (stateOffices.length === 1 && stateOffices[0] !== undefined) {
      return { slug: stateOffices[0].slug, seat: input.seat };
    }
    return { listed: stateOffices.length === 0 ? 'no_office' : 'seat_unknown' };
  }

  if (isWardTownship) {
    const wardTownshipOffices = partyOffices.filter((o) => {
      const title = input.records?.get(o.slug)?.title ?? '';
      return /\b(?:ward|township)\b/iu.test(title);
    });
    if (wardTownshipOffices.length === 1 && wardTownshipOffices[0] !== undefined) {
      return { slug: wardTownshipOffices[0].slug, seat: input.seat };
    }
    return { listed: wardTownshipOffices.length === 0 ? 'no_office' : 'seat_unknown' };
  }

  if (isLocalMunicipal) {
    const localOffices = partyOffices.filter((o) => {
      const title = input.records?.get(o.slug)?.title ?? '';
      return /\b(?:city|ward|town|municipal|local)\b/iu.test(title);
    });
    const isChairRow = /\b(?:co-?)?chair(?:man|woman|person)?\b/iu.test(rawTitle);
    const isMemberRow = !isChairRow && /\bmember\b/iu.test(rawTitle);
    if (isChairRow) {
      const chairOffices = localOffices.filter(
        (o) =>
          o.officeTypeId === 'party-committee' &&
          /\bchair\b/iu.test(input.records?.get(o.slug)?.title ?? ''),
      );
      if (chairOffices.length === 1 && chairOffices[0] !== undefined) {
        const officeTitle = input.records.get(chairOffices[0].slug)?.title ?? '';
        const seatNamesWard = input.seat !== null && /\bward\s+[a-z0-9-]+\b/iu.test(input.seat);
        if (seatNamesWard && !/\bward\b/iu.test(officeTitle)) {
          return { listed: 'no_office' };
        }
        return { slug: chairOffices[0].slug, seat: input.seat };
      }
    }
    if (isMemberRow) {
      const memberOffices = localOffices.filter(
        (o) => o.officeTypeId === 'party-precinct-committee',
      );
      if (memberOffices.length === 1 && memberOffices[0] !== undefined) {
        return { slug: memberOffices[0].slug, seat: input.seat };
      }
    }
    if (localOffices.length === 1 && localOffices[0] !== undefined) {
      return { slug: localOffices[0].slug, seat: input.seat };
    }
    return { listed: localOffices.length === 0 ? 'no_office' : 'seat_unknown' };
  }

  if (isPrecinct) {
    const precinctOffices = partyOffices.filter(
      (o) => o.officeTypeId === 'party-precinct-committee',
    );
    if (precinctOffices.length > 0) {
      const vtdOffices = precinctOffices.filter((o) => {
        const rec = input.records?.get(o.slug);
        return rec !== undefined && isPerPrecinctPartyOffice(rec);
      });
      if (vtdOffices.length > 0) {
        return matchPrecinctVtdOffice({
          rawTitle,
          seat: input.seat,
          vtdOffices,
          records: input.records,
          placeClasses: input.placeClasses,
          learnedAliases: input.learnedAliases,
        });
      }
      if (precinctOffices.length === 1 && precinctOffices[0] !== undefined) {
        return { slug: precinctOffices[0].slug, seat: input.seat };
      }
      // Multiple non-VTD precinct offices exist without a unique match: never guess.
      return { listed: 'seat_unknown' };
    }
    if (
      !/\bcounty\s+(?:central\s+)?committee\b/iu.test(rawTitle) &&
      !/\bcentral\s+committee(?:man|woman|person)\b/iu.test(rawTitle)
    ) {
      return { listed: 'no_office' };
    }
  }

  const countyCommitteeOffices = partyOffices.filter((o) => {
    if (o.officeTypeId !== 'party-committee') return false;
    const title = input.records?.get(o.slug)?.title ?? '';
    return !/\b(?:state|ward\s+or\s+township)\b/iu.test(title);
  });
  if (countyCommitteeOffices.length === 0) return { listed: 'no_office' };
  if (countyCommitteeOffices.length === 1 && countyCommitteeOffices[0] !== undefined) {
    const only = countyCommitteeOffices[0];
    const onlyTitle = input.records.get(only.slug)?.title ?? '';
    if (isPartyChairOfficeTitle(onlyTitle) && !isPartyChairTitle(rawTitle)) {
      return { listed: 'no_office' };
    }
    return { slug: only.slug, seat: input.seat };
  }
  return { listed: 'seat_unknown' };
}

// ---------------------------------------------------------------------------------------------
// 4. Daily self-improving per-directory telemetry (strictly zero PII)

export type DirectoryDropReason =
  | 'unit_unmatched'
  | 'office_not_body'
  | 'no_office'
  | 'seat_unknown'
  | 'precinct_vtd_unverified'
  | 'not_current'
  | 'directory_out_of_scope'
  | 'manual_out_of_scope'
  | 'retained_expired';

export type DirectorySampleCount = {
  readonly value: string;
  readonly count: number;
};

export type DirectoryMatchTelemetry = {
  readonly directory: string;
  readonly rows: number;
  readonly holders: number;
  readonly placed: number;
  readonly canonicalRowPlaced: number;
  readonly unmatchedHolders: number;
  /** Fraction of holder rows placed (`0..1`), rounded to 4 decimals; `null` when `holders === 0`. */
  readonly matchRate: number | null;
  /** Holder rows arriving with a party label present. */
  readonly partyPrinted: number;
  /** Placed holdings that retained a party label. */
  readonly partyKept: number;
  readonly dropReasons: Readonly<Partial<Record<DirectoryDropReason, number>>>;
  /** Top unmatched office titles (sanitized, capped, strictly zero PII). */
  readonly topUnmatchedTitles: readonly DirectorySampleCount[];
  /** Top unmatched unit names (sanitized, capped, strictly zero PII). */
  readonly topUnmatchedUnits: readonly DirectorySampleCount[];
  /** Top unmatched seat labels (sanitized, capped, strictly zero PII). */
  readonly topUnmatchedSeats: readonly DirectorySampleCount[];
  /** Party precinct rows whose precinct label still failed to match (present only when > 0). */
  readonly unmatchedPrecinctLabels?: number;
  /** Distinct unmatched party precinct labels observed (present only when > 0). */
  readonly unmatchedPrecinctDistinctLabels?: number;
  /** Top unmatched party precinct labels (sanitized, capped, strictly zero PII; present only when non-empty). */
  readonly topUnmatchedPrecinctLabels?: readonly DirectorySampleCount[];
  /** Party precinct rows resolved by the last-resort county alias learner (present only when > 0). */
  readonly precinctAliasMatched?: number;
};

/** Zero-PII precinct-label match telemetry summary emitted to stage run reports. */
export type PrecinctMatchTelemetrySummary = {
  readonly totalUnmatchedRows: number;
  readonly totalDistinctLabels: number;
  readonly aliasMatchedRows: number;
  readonly directories: readonly {
    readonly directory: string;
    readonly unmatchedRows: number;
    readonly distinctLabels: number;
    readonly aliasMatchedRows: number;
    readonly topUnmatchedLabels: readonly DirectorySampleCount[];
  }[];
};

const MAX_TELEMETRY_SAMPLES = 5;
const MAX_SAMPLE_LENGTH = 80;

function sanitizeTelemetrySample(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const compact = raw.replace(/\s+/gu, ' ').trim();
  if (compact === '' || compact.length > MAX_SAMPLE_LENGTH) return null;
  if (looksPersonal(compact)) return null;
  return compact;
}

function topSamples(map: ReadonlyMap<string, number>): readonly DirectorySampleCount[] {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, MAX_TELEMETRY_SAMPLES)
    .map(([value, count]) => ({ value, count }));
}

type MutableDirectoryStats = {
  rows: number;
  holders: number;
  placed: number;
  canonicalRowPlaced: number;
  partyPrinted: number;
  partyKept: number;
  dropReasons: Partial<Record<DirectoryDropReason, number>>;
  unmatchedTitles: Map<string, number>;
  unmatchedUnits: Map<string, number>;
  unmatchedSeats: Map<string, number>;
  unmatchedPrecinctRows: number;
  unmatchedPrecinctLabels: Map<string, number>;
  precinctAliasMatched: number;
};

/** Accumulates privacy-safe per-directory placement telemetry during `placeDirectoryRows`. */
export class DirectoryTelemetryCollector {
  readonly #byDirectory = new Map<string, MutableDirectoryStats>();

  #entry(directory: string): MutableDirectoryStats {
    let entry = this.#byDirectory.get(directory);
    if (entry === undefined) {
      entry = {
        rows: 0,
        holders: 0,
        placed: 0,
        canonicalRowPlaced: 0,
        partyPrinted: 0,
        partyKept: 0,
        dropReasons: {},
        unmatchedTitles: new Map(),
        unmatchedUnits: new Map(),
        unmatchedSeats: new Map(),
        unmatchedPrecinctRows: 0,
        unmatchedPrecinctLabels: new Map(),
        precinctAliasMatched: 0,
      };
      this.#byDirectory.set(directory, entry);
    }
    return entry;
  }

  noteRow(directory: string): void {
    this.#entry(directory).rows += 1;
  }

  noteHolder(directory: string, hasParty = false): void {
    const entry = this.#entry(directory);
    entry.holders += 1;
    if (hasParty) entry.partyPrinted += 1;
  }

  notePlaced(directory: string, canonicalRow = false): void {
    const entry = this.#entry(directory);
    entry.placed += 1;
    if (canonicalRow) entry.canonicalRowPlaced += 1;
  }

  notePartyKept(directory: string): void {
    this.#entry(directory).partyKept += 1;
  }

  notePrecinctAliasMatched(directory: string): void {
    this.#entry(directory).precinctAliasMatched += 1;
  }

  noteUnmatchedPrecinctLabel(directory: string, rawLabel: string | null | undefined): void {
    const entry = this.#entry(directory);
    entry.unmatchedPrecinctRows += 1;
    const sample = sanitizeTelemetrySample(rawLabel);
    if (sample !== null) {
      entry.unmatchedPrecinctLabels.set(
        sample,
        (entry.unmatchedPrecinctLabels.get(sample) ?? 0) + 1,
      );
    }
  }

  noteDrop(
    directory: string,
    reason: DirectoryDropReason,
    row: Pick<DirectoryHolder, 'office_title' | 'unit_name' | 'seat' | 'name'>,
  ): void {
    const entry = this.#entry(directory);
    entry.dropReasons[reason] = (entry.dropReasons[reason] ?? 0) + 1;
    // Only sample structural labels (unit name, office title, seat) — never person names or quotes.
    if (reason === 'unit_unmatched') {
      const unitSample = sanitizeTelemetrySample(row.unit_name);
      if (unitSample !== null) {
        entry.unmatchedUnits.set(unitSample, (entry.unmatchedUnits.get(unitSample) ?? 0) + 1);
      }
    } else if (reason === 'office_not_body' || reason === 'no_office') {
      const titleSample = sanitizeTelemetrySample(row.office_title);
      if (titleSample !== null) {
        entry.unmatchedTitles.set(titleSample, (entry.unmatchedTitles.get(titleSample) ?? 0) + 1);
      }
    } else if (reason === 'seat_unknown') {
      const seatSample = sanitizeTelemetrySample(row.seat ?? row.office_title);
      if (seatSample !== null) {
        entry.unmatchedSeats.set(seatSample, (entry.unmatchedSeats.get(seatSample) ?? 0) + 1);
      }
    }
  }

  snapshot(): readonly DirectoryMatchTelemetry[] {
    return [...this.#byDirectory.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([directory, stats]) => {
        const unmatchedHolders = Math.max(0, stats.holders - stats.placed);
        const matchRate =
          stats.holders === 0 ? null : Math.round((stats.placed / stats.holders) * 10000) / 10000;
        const topUnmatchedPrecinct = topSamples(stats.unmatchedPrecinctLabels);
        return {
          directory,
          rows: stats.rows,
          holders: stats.holders,
          placed: stats.placed,
          canonicalRowPlaced: stats.canonicalRowPlaced,
          unmatchedHolders,
          matchRate,
          partyPrinted: stats.partyPrinted,
          partyKept: stats.partyKept,
          dropReasons: { ...stats.dropReasons },
          topUnmatchedTitles: topSamples(stats.unmatchedTitles),
          topUnmatchedUnits: topSamples(stats.unmatchedUnits),
          topUnmatchedSeats: topSamples(stats.unmatchedSeats),
          ...(stats.unmatchedPrecinctRows > 0
            ? {
                unmatchedPrecinctLabels: stats.unmatchedPrecinctRows,
                unmatchedPrecinctDistinctLabels: stats.unmatchedPrecinctLabels.size,
                topUnmatchedPrecinctLabels: topUnmatchedPrecinct,
              }
            : {}),
          ...(stats.precinctAliasMatched > 0
            ? { precinctAliasMatched: stats.precinctAliasMatched }
            : {}),
        };
      });
  }
}

/** Summarizes zero-PII unmatched precinct-label counts and alias-learner hits for run reports. */
export function precinctMatchTelemetrySummary(
  telemetry: readonly DirectoryMatchTelemetry[],
): PrecinctMatchTelemetrySummary {
  const directories = telemetry
    .filter(
      (entry) => (entry.unmatchedPrecinctLabels ?? 0) > 0 || (entry.precinctAliasMatched ?? 0) > 0,
    )
    .sort(
      (a, b) =>
        (b.unmatchedPrecinctLabels ?? 0) - (a.unmatchedPrecinctLabels ?? 0) ||
        (a.directory < b.directory ? -1 : a.directory > b.directory ? 1 : 0),
    )
    .map((entry) => ({
      directory: entry.directory,
      unmatchedRows: entry.unmatchedPrecinctLabels ?? 0,
      distinctLabels: entry.unmatchedPrecinctDistinctLabels ?? 0,
      aliasMatchedRows: entry.precinctAliasMatched ?? 0,
      topUnmatchedLabels: entry.topUnmatchedPrecinctLabels ?? [],
    }));
  let totalUnmatchedRows = 0;
  let totalDistinctLabels = 0;
  let aliasMatchedRows = 0;
  for (const dir of directories) {
    totalUnmatchedRows += dir.unmatchedRows;
    totalDistinctLabels += dir.distinctLabels;
    aliasMatchedRows += dir.aliasMatchedRows;
  }
  return { totalUnmatchedRows, totalDistinctLabels, aliasMatchedRows, directories };
}

/** Extracts precinct labels from per-precinct party offices for county alias learning (2024+ first). */
export function partyPrecinctOfficeLabels(
  unitOffices: readonly BodyOffice[],
  records: ReadonlyMap<string, DirectoryOfficeRecord>,
): readonly string[] {
  const current: string[] = [];
  const legacy2020: string[] = [];
  for (const office of unitOffices) {
    if (office.officeTypeId !== 'party-precinct-committee') continue;
    const rec = records.get(office.slug);
    if (rec === undefined || !isPerPrecinctPartyOffice(rec)) continue;
    const label = extractVtdPrecinctLabel(rec.title);
    if (label === null) continue;
    if (is2020VtdDistrict(rec.district_key)) {
      legacy2020.push(label);
    } else {
      current.push(label);
    }
  }
  return current.length > 0 ? current : legacy2020;
}

/** Filters telemetry to directories with actionable unmatched rows, ordered by unmatched volume descending. */
export function actionableDirectoryTelemetry(
  telemetry: readonly DirectoryMatchTelemetry[],
  limit = 20,
): readonly DirectoryMatchTelemetry[] {
  return telemetry
    .filter(
      (entry) =>
        entry.unmatchedHolders > 0 ||
        (entry.dropReasons.unit_unmatched ?? 0) > 0 ||
        (entry.dropReasons.office_not_body ?? 0) > 0 ||
        (entry.dropReasons.no_office ?? 0) > 0 ||
        (entry.dropReasons.seat_unknown ?? 0) > 0,
    )
    .sort(
      (a, b) =>
        b.unmatchedHolders - a.unmatchedHolders ||
        (a.directory < b.directory ? -1 : a.directory > b.directory ? 1 : 0),
    )
    .slice(0, limit);
}

export { buildWinnerSeatIndex, wardFromWinner } from './lost-office-remap.ts';
export type { WinnerSeatIndex, WinnerWardCandidateOffice } from './lost-office-remap.ts';
