// Local directory unit normalization, canonical row-officer title matching, governing-body role
// classification, party precinct title normalization, and zero-PII per-directory match telemetry.
// Pure functions only: no I/O, no clock, no guessing on ambiguity.
import { looksPersonal } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { placeKey } from '../../sources/corpus-charters.ts';
import { districtFallbackKey, districtNameKey } from '../../sources/sd-rosters.ts';
import type { BodyOffice } from './bodies.ts';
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

// State-scoped consolidated city-county and city-parish place keys where Census lists one merged
// municipal/county unit under a compound name while statewide directories cite the constituent
// county, parish, or city name. Matched only after zero direct matches and only on a unique unit.
const CONSOLIDATED_STATE_ALIASES: Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
> = {
  GA: {
    bibb: ['maconbibb'],
    chattahoochee: ['cussetachattahoochee'],
    clarke: ['athensclarke'],
    columbusmuscogee: ['columbus'],
    muscogee: ['columbus'],
    quitman: ['georgetownquitman'],
    richmond: ['augustarichmond'],
  },
  IN: {
    marion: ['indianapolis'],
  },
  KS: {
    wyandotte: ['kansas', 'kansascity'],
  },
  KY: {
    fayette: ['lexingtonfayette'],
    jefferson: ['louisvillejefferson'],
  },
  LA: {
    eastbatonrouge: ['batonrouge'],
    lafayette: ['lafayette'],
    terrebonne: ['houma', 'terrebonne'],
  },
  MT: {
    deerlodge: ['anacondadeerlodge'],
    silverbow: ['buttesilverbow'],
  },
  TN: {
    davidson: ['nashvilledavidson'],
    hartsville: ['hartsvilletrousdale'],
    lynchburg: ['lynchburgmoore'],
    moore: ['lynchburgmoore'],
    nashville: ['nashvilledavidson'],
    trousdale: ['hartsvilletrousdale'],
  },
};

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

/** Normalized school-district comparison key handling abbreviations, `No.`, leading zeros, and codes. */
export function schoolDistrictKey(name: string): string {
  const prepared = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/gu, '')
    .replace(/&/gu, ' and ')
    .replace(/#/gu, ' ')
    .replace(SPACED_PROPER_PREFIX, '$1$2')
    .replace(SPACED_MC_PREFIX, 'mc$1')
    .replace(/(\d+)\s*\(\s*([a-z])\s*\)/gu, '$1$2')
    .replace(/\b0*(\d+)\s*-\s*([a-z])\b/gu, '$1$2')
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

function parsePartyUnitName(name: string): {
  readonly locality: string;
  readonly party: string;
  readonly exactKey: string;
} | null {
  const match = PARTY_UNIT_CUE.exec(name.trim());
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const locality = match[1].trim();
  const party = match[2].toLowerCase().replace(/\s+/gu, ' ');
  const exactLocality = locality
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
    .replace(/\s+/gu, ' ')
    .trim();
  if (exactLocality === '') return null;
  return { locality, party, exactKey: `${exactLocality}|${party}` };
}

function matchPartyUnit(rowName: string, units: readonly DirectoryUnitRef[]): string | null {
  const target = parsePartyUnitName(rowName);
  if (target === null) return null;
  const partyUnits = units.filter((unit) => unit.kind === 'party');
  if (partyUnits.length === 0) return null;

  const exact = partyUnits.filter(
    (unit) => parsePartyUnitName(unit.name)?.exactKey === target.exactKey,
  );
  if (exact.length === 1) return exact[0]?.source_key ?? null;
  if (exact.length > 1) return null;

  const targetPlace = directoryPlaceKey(target.locality);
  if (targetPlace === '') return null;
  const byPlace = partyUnits.filter((unit) => {
    const parsed = parsePartyUnitName(unit.name);
    return (
      parsed !== null &&
      parsed.party === target.party &&
      directoryPlaceKey(parsed.locality) === targetPlace
    );
  });
  if (byPlace.length === 1) return byPlace[0]?.source_key ?? null;
  if (byPlace.length > 1) {
    const hasCounty = EXPLICIT_COUNTY_CUE.test(target.locality);
    const hasCity = EXPLICIT_CITY_CUE.test(target.locality) && !hasCounty;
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

/**
 * Second look in the whole state for a row whose county holds no unit of its name: a conservation
 * district, or a place or school district without a county when the listing has neither the row's
 * county nor a unit in it (a parish merged with its city is no unit of its own). A unit with another
 * known county stays refused.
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
  if (directoryPlaceKey(rawCounty) === '' || filterUnitsByCounty(units, rawCounty).length > 0) {
    return null;
  }
  const key = matchUnitByName({ ...row, unit_county: null, county: null }, units);
  const unit = units.find((candidate) => candidate.source_key === key);
  if (unit === undefined || unit.kind === 'county') return null;
  const hasCounty = (unit.county ?? '').trim() !== '' || (unit.parent_key ?? null) !== null;
  return hasCounty ? null : unit.source_key;
}

/**
 * Resolves a directory row's unit name and kind to the unique matching jurisdiction key,
 * returning null whenever zero or multiple candidates match. When the row supplies a county
 * and candidate units carry county metadata, matching is restricted to that county, with one
 * guarded second look in the whole state when the county holds no such unit.
 */
export function matchDirectoryUnit(
  row: DirectoryUnitRow,
  units: readonly DirectoryUnitRef[],
): string | null {
  const found = matchUnitByName(row, units);
  const rawCounty = (row.unit_county ?? row.county)?.trim() ?? '';
  return found !== null || rawCounty === '' ? found : matchUnitOutsideCounty(row, rawCounty, units);
}

/** The unique unit of the row's name and kind, inside the row's county when it prints one. */
function matchUnitByName(row: DirectoryUnitRow, units: readonly DirectoryUnitRef[]): string | null {
  if (row.unit_kind === null && PARTY_UNIT_CUE.test(row.unit_name.trim())) {
    return matchPartyUnit(row.unit_name, units);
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
  /\b(?:elections?|canvass|zoning|planning|appeals|assessment|equalization|review|ethics|personnel|civil\s+service|drain\s+commissioner|license\s+commissioner|revenue\s+commissioner|tax\s+commissioner|highway\s+commissioner)\b/iu;

const GENERAL_UNIT_OTHER_BODY_WORDS = /\b(?:library|health)\b/iu;

const VICE_MAYOR = /\b(?:vice|deputy)[-\s]+mayor\b|\bmayor\s+pro[-\s]?tem/iu;

const MAYOR_AND_BODY =
  /\bmayor\s*(?:&|and)\s*(?:(?:city|town|village|borough|municipal)\s+)?(?:council|alder(?:m[ae]n|wom[ae]n|persons?)|commission(?:ers?)?|board|trustees?|burgesses?)\b/iu;

const COUNTY_EXECUTIVE_TITLE =
  /\b(?:county\s+(?:executive|mayor|board\s+president|chief\s+executive)|parish\s+president|borough\s+(?:president|mayor)|president\s+of\s+the\s+county\s+board)\b|^\s*county\s+judge(?:\s*[-–—/]?\s*executive)?\s*$/iu;

const MUNICIPAL_CHIEF_EXECUTIVE_TITLE =
  /^(?:(?:village|town|borough|city)\s+president|president|mayor[-\s]president|chief\s+elected\s+official|town\s+chairman|village\s+chair(?:man|woman|person)?)$/iu;

const COUNTY_BOARD_CHAIR_TITLE =
  /^(?:county\s+board\s+chair(?:man|woman|person)?|chair(?:man|woman|person)?\s+of\s+the\s+(?:county\s+board|board\s+of\s+(?:county\s+)?(?:commissioners|supervisors)))$/iu;

const COUNTY_MAGISTRATE_TITLE = /^\s*(?:county\s+)?magistrate\s*$/iu;

/** Classifies a directory row's office title/body into mayor, county executive, governing-body member, or null. */
export function classifyDirectoryRole(
  row: Pick<DirectoryHolder, 'office_title' | 'body_name' | 'role'>,
  unitKind?: BJurisdiction['kind'],
): 'mayor' | 'executive' | 'member' | null {
  const title = row.office_title ?? '';
  const body = row.body_name ?? '';
  if (COUNTY_EXECUTIVE_TITLE.test(title)) return 'executive';
  if (/\bmayor\b/iu.test(title) && !VICE_MAYOR.test(title) && !MAYOR_AND_BODY.test(title)) {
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
  if (ALWAYS_OTHER_BODY_WORDS.test(named)) return null;
  if (unitKind !== 'special_district' && GENERAL_UNIT_OTHER_BODY_WORDS.test(named)) return null;
  // County Trustee in Tennessee is the county treasurer, not a board trustee.
  if (unitKind === 'county' && /^\s*(?:county\s+)?trustee\s*$/iu.test(title) && body === '') {
    return null;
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
  | 'prothonotary'
  | 'court_clerk'
  | 'probate_judge'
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
  | 'moderator'
  | 'highway_superintendent'
  | 'high_bailiff'
  | 'public_advocate'
  | 'police_chief'
  | 'board_of_assessment_appeals'
  | 'board_of_finance';

const NON_PRINCIPAL_OFFICER =
  /\b(?:deputy|assistant|asst\.?|associate|under-?sheriff|undersheriff|chief\s+deputy|acting|interim|former|retired|candidate|elect|vacant|vacancy|pro\s+tem)\b/iu;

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
  prothonotary: new Set(['county-row-other']),
  court_clerk: new Set(['county-row-other', 'county-clerk', 'city-officer']),
  probate_judge: new Set(['trial-judge', 'county-row-other']),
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
  moderator: new Set(['township-officer', 'city-officer']),
  highway_superintendent: new Set(['township-officer']),
  high_bailiff: new Set(['county-row-other']),
  public_advocate: new Set(['city-officer']),
  police_chief: new Set(['city-officer', 'township-officer']),
  board_of_assessment_appeals: new Set(['township-officer', 'city-officer']),
  board_of_finance: new Set(['township-officer', 'city-officer']),
};

/** Canonical elected officer families that legitimately sit on multi-seat boards or offices. */
const MULTI_SEAT_ROW_FAMILIES: ReadonlySet<CanonicalRowOfficerFamily> = new Set([
  'board_of_assessment_appeals',
  'board_of_finance',
  'constable',
  'elections_supervisor',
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
    .replace(/\s*\/\s*/gu, ' ')
    .replace(/[^a-z0-9\s-]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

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
      /^(?:north(?:ern)?|south(?:ern)?|east(?:ern)?|west(?:ern)?|district|division|place|post|seat|ward|precinct|area|zone)\b/u.test(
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
    const candidates = [cleanUnit, bareUnit]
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
    /^(?:(?:county|city|town|village|municipal)\s+)?(?:clerk(?:\s+or\s+clerk)?|recorder)(?:\s+and\s+|\s*-\s*)treasurer$/u,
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
  [/^(?:county\s+)?prothonotary(?:\s+and\s+clerk\s+of\s+courts?)?$/u, 'prothonotary'],
  [
    /^(?:(?:county|parish|city|municipal)\s+)?(?:clerk\s+of\s+(?:the\s+)?courts?|court\s+clerk)$/u,
    'court_clerk',
  ],

  // Register of Deeds / Recorder
  [
    /^(?:(?:county|parish|city)\s+)?(?:regist(?:er|rar)\s+of\s+deeds(?:\s+and\s+mortgages)?|recorder\s+of\s+(?:deeds|conveyances)|county\s+recorder|recorder)$/u,
    'register_of_deeds',
  ],

  // Probate judge / Orphans' court judge
  [
    /^(?:(?:county\s+)?(?:probate\s+(?:court\s+)?judge|judge\s+of\s+(?:the\s+)?probate(?:\s+court)?|orphans?\s+court\s+judge|judge\s+of\s+(?:the\s+)?orphans?\s+court))$/u,
    'probate_judge',
  ],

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
    /^(?:(?:county|city|town|chief\s+city)\s+)?auditor(?:\s*-\s*controller|\s+and\s+controller)?$/u,
    'auditor',
  ],
  [/^(?:(?:county|city|town)\s+)?(?:comptroller|controller)$/u, 'comptroller'],

  // County / City / Town Clerk
  [
    /^(?:(?:county|city|town|village)\s+clerk|clerk\s+of\s+(?:the\s+)?county\s+commission|clerk)$/u,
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
  [/^(?:(?:county|city|town|first)\s+)?constable$/u, 'constable'],
  [/^(?:town\s+)?moderator$/u, 'moderator'],
  [
    /^(?:town(?:ship)?\s+)?(?:highway\s+(?:commissioner|superintendent)|superintendent\s+of\s+highways)$/u,
    'highway_superintendent',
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
  [/^(?:(?:town|city)\s+)?board\s+of\s+finance(?:\s+member)?$/u, 'board_of_finance'],
];

/** Classifies a raw or unit-stripped office title into a canonical row-officer family, or null. */
export function canonicalRowOfficerFamily(
  rawTitle: string,
  officeTypeId?: string,
): CanonicalRowOfficerFamily | null {
  if (NON_PRINCIPAL_OFFICER.test(rawTitle)) return null;
  const cleaned = cleanRolePhrase(rawTitle);
  if (cleaned === '') return null;
  for (const [pattern, family] of CANONICAL_ROW_PATTERNS) {
    if (pattern.test(cleaned)) return family;
  }
  // State-specific short titles that are unambiguous only when paired with their office type.
  if (officeTypeId === 'district-attorney' && cleaned === 'attorney') return 'prosecutor';
  if (
    officeTypeId === 'county-treasurer' &&
    (cleaned === 'trustee' || cleaned === 'county trustee')
  ) {
    return 'treasurer';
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
  return false;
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
  const commaIdx = officeTitle.lastIndexOf(',');
  if (commaIdx !== -1) {
    const suffix = normalizeDirectionalSeat(officeTitle.slice(commaIdx + 1));
    if (suffix !== '' && suffix === normRow) return true;
  }
  return false;
}

export type CanonicalRowPlacement =
  | { readonly slug: string; readonly seat: string | null }
  | { readonly listed: 'seat_unknown' }
  | null;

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
}): CanonicalRowPlacement {
  if (input.officeTitle === null || input.records === undefined) return null;
  if (NON_PRINCIPAL_OFFICER.test(input.officeTitle)) return null;
  const strippedRow = stripJurisdictionFromOfficeTitle(input.officeTitle, input.unitName);
  const rowFamily = canonicalRowOfficerFamily(strippedRow);
  if (rowFamily === null) return null;

  const allowedTypes = ROW_OFFICER_OFFICE_TYPES[rowFamily];
  const exactFamilyMatches: BodyOffice[] = [];
  const compatFamilyMatches: BodyOffice[] = [];

  const allowMultiSeat = MULTI_SEAT_ROW_FAMILIES.has(rowFamily);
  for (const office of input.unitOffices) {
    if (office.seats !== 1 && !allowMultiSeat) continue;
    const record = input.records.get(office.slug);
    if (record === undefined || record.placeholder) continue;
    if (!allowedTypes.has(office.officeTypeId)) continue;
    const strippedOffice = stripJurisdictionFromOfficeTitle(record.title, input.unitName);
    const officeFamily = canonicalRowOfficerFamily(strippedOffice, office.officeTypeId);
    if (officeFamily === null) continue;
    if (officeFamily === rowFamily) {
      exactFamilyMatches.push(office);
    } else if (compatibleRowFamily(rowFamily, officeFamily, office.officeTypeId)) {
      compatFamilyMatches.push(office);
    }
  }

  const candidates = exactFamilyMatches.length > 0 ? exactFamilyMatches : compatFamilyMatches;
  if (candidates.length === 0) return null;

  if (input.seat !== null) {
    const bySeat = candidates.filter((office) => {
      const title = input.records?.get(office.slug)?.title ?? '';
      return rowSeatMatchesOffice(input.seat ?? '', office, title);
    });
    if (bySeat.length === 1 && bySeat[0] !== undefined) {
      return { slug: bySeat[0].slug, seat: bySeat[0].label ?? input.seat };
    }
    // If the row specifies a seat (e.g. Aroostook Register of Deeds North/South) and multiple
    // seats exist without a unique seat match, refuse to guess.
    if (candidates.length > 1) return { listed: 'seat_unknown' };
  }

  if (candidates.length === 1 && candidates[0] !== undefined) {
    // Do not place a seatless row onto a seat-labeled split office (e.g. Northern/Southern District)
    // unless it is the only office and unlabeled.
    if (input.seat === null && candidates[0].label !== null) {
      return { listed: 'seat_unknown' };
    }
    const singleRecord = input.records.get(candidates[0].slug);
    return {
      slug: candidates[0].slug,
      seat: candidates[0].label ?? (singleRecord?.seat_count_known === false ? input.seat : null),
    };
  }
  return { listed: 'seat_unknown' };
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

const PARTY_STATE_COMMITTEE_TITLE = /\bstate\s+(?:central\s+|executive\s+)?committee/iu;
const PARTY_WARD_TOWNSHIP_TITLE =
  /^(?:(?:democratic|republican|libertarian|green)\s+)?(?:ward|township)\s+(?:or\s+(?:ward|township)\s+)?committee(?:man|woman|person|member|officer|chair(?:man|woman|person)?)\b/iu;
const PARTY_LOCAL_MUNICIPAL_COMMITTEE_TITLE =
  /\b(?:(?:city|town|ward|municipal|local)(?:\s*\/\s*(?:city|town|ward|municipal|local))*\s+committee\s+(?:chair(?:man|woman|person)?|member|officer)|municipal\s+(?:chair(?:man|woman|person)?|organization\s+leader))\b/iu;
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

const PRECINCT_PARTY_BOILERPLATE =
  /\b(?:member\s+of\s+(?:the\s+)?county\s+central\s+committee|county\s+central\s+committee|precinct\s+central\s+committee|central\s+committee|precinct\s+committee(?:man|woman|person|officer|member)?|republican|democratic|democrat|libertarian|constitution)\b/giu;

const PRECINCT_WORD_NUMBERS: Readonly<Record<string, string>> = {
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

/** Twin Falls County, ID (16083) full place name -> 2024 short precinct code prefix. */
const TWIN_FALLS_PLACE_CODES: Readonly<Record<string, string>> = {
  buhl: 'b',
  castleford: 'ca',
  'deep creek': 'dc',
  filer: 'f',
  hansen: 'ha',
  hollister: 'ho',
  kimberly: 'k',
  maroa: 'ma',
  murtaugh: 'mu',
  'twin falls': 'tf',
  tf: 'tf',
};

/** Latah County, ID (16057) three-letter ballot prefix -> 2024 precinct place name. */
const LATAH_PREFIX_PLACES: Readonly<Record<string, string>> = {
  bov: 'bovill',
  cor: 'cora',
  dea: 'deary',
  far: 'farmington',
  gen: 'genesee',
  har: 'harvard',
  jul: 'jul',
  ken: 'kendrick',
  lin: 'linden',
  mos: 'moscow',
  ona: 'onaway',
  pal: 'palouse',
  pot: 'potlatch',
  pri: 'princeton',
  tro: 'troy',
  vio: 'viola',
};

function stripPrecinctBoilerplate(raw: string): string {
  return raw
    .replace(/^\s*\(write-in\)\s*/iu, '')
    .replace(/\s*\((?:male|female)\)\s*$/iu, '')
    .replace(/\s*-\s*(?:male|female)\s*$/iu, '')
    .replace(/\s*\([a-z][a-z\s/-]{1,24}\)\s*$/iu, '')
    .replace(PRECINCT_PARTY_BOILERPLATE, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function precinctLabelTier1(raw: string): string {
  let s = stripPrecinctBoilerplate(raw)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[‘’`']/gu, '')
    .replace(/[–—]/gu, '-')
    .replace(/\s*&\s*/gu, ' and ')
    .replace(/\bst\.(?=\S)/gu, 'saint ')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bste\.(?=\S)/gu, 'sainte ')
    .replace(/\bste\.?\s+/gu, 'sainte ')
    .replace(/\bmt\.(?=\S)/gu, 'mount ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/\bft\.(?=\S)/gu, 'fort ')
    .replace(/\bft\.?\s+/gu, 'fort ')
    .replace(/\b(?:hts|hgts)\.?(?=\s|$|[,-])/gu, 'heights')
    .replace(/\btwp\.?(?=\s|$|[,-])/gu, 'township')
    .replace(/\b(?:charter|civil)\s+township\b/gu, 'township')
    .replace(/\bboro\.?(?=\s|$|[,-])/gu, 'borough')
    .replace(/\b(?:vlg|vill|vil)\.?(?=\s|$|[,-])/gu, 'village')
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

  return s;
}

/** Fast Tier-1 normalized precinct label key (used for O(1) Pass-2 pre-filtering). */
export function precinctLabelKey(raw: string): string {
  return precinctLabelTier1(raw);
}

function precinctLabelTier2(tier1: string): string {
  if (tier1 === '') return '';
  let s = tier1;
  // Drop placeholder `ward 0` (e.g. Johnson County KS `Aubry Township 0-06` -> `aubry township ward 0 6`
  // <-> `Aubry Township Precinct 06`, and NJ `Ward 00` labels).
  s = s.replace(/\bward\s+0\s+(\d+[a-z]?)\b/gu, '$1');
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

function precinctNumbers(label: string): string {
  return (label.match(/\d+/gu) ?? []).map((n) => String(Number(n))).join('-');
}

function precinctWordPart(label: string): string {
  return label
    .split(' ')
    .filter((t) => t !== '' && !/^\d+$/u.test(t))
    .join(' ');
}

function countyGeoidOfDistrict(districtKey: string | undefined): string | null {
  if (districtKey === undefined) return null;
  if (districtKey.startsWith('tiger:vtd:')) {
    const county = districtKey.slice('tiger:vtd:'.length, 'tiger:vtd:'.length + 5);
    return /^\d{5}$/u.test(county) ? county : null;
  }
  const match = /^precinct:[A-Z]{2}:(\d{5}):/u.exec(districtKey);
  return match?.[1] ?? null;
}

function twinFallsCanonicalCode(t1: string): string | null {
  const compact = /^([a-z]{1,2})0*(\d+)$/u.exec(t1);
  if (compact?.[1] !== undefined && compact[2] !== undefined) {
    const abbr = compact[1];
    if (Object.values(TWIN_FALLS_PLACE_CODES).includes(abbr)) {
      return `${abbr} ${String(Number(compact[2]))}`;
    }
  }
  if (Object.values(TWIN_FALLS_PLACE_CODES).includes(t1)) {
    return t1;
  }
  const named = /^([a-z]+(?:\s+[a-z]+)*)(?:\s+0*(\d+))?$/u.exec(t1);
  if (named?.[1] === undefined) return null;
  const abbr = TWIN_FALLS_PLACE_CODES[named[1]];
  if (abbr === undefined) return null;
  return named[2] !== undefined ? `${abbr} ${String(Number(named[2]))}` : abbr;
}

function latahCanonicalCode(t1: string): string | null {
  const compact = /^([a-z]{3})0*(\d+)$/u.exec(t1);
  if (compact?.[1] !== undefined && compact[2] !== undefined) {
    const place = LATAH_PREFIX_PLACES[compact[1]];
    if (place !== undefined) return `${String(Number(compact[2]))} ${place}`;
  }
  const spaced = /^0*(\d+)\s+([a-z]+)$/u.exec(t1);
  if (spaced?.[1] !== undefined && spaced[2] !== undefined) {
    return `${String(Number(spaced[1]))} ${spaced[2]}`;
  }
  return null;
}

/**
 * Wyandotte County, KS (20209) compact code (`BS01-01`, `ED02-01`, `DW01-01`, `LQ01-01`, `KC14-16`)
 * <-> full Ward/Precinct name (`Bonner Springs Ward 1 Precinct 01`, `Edwardsville Precinct 2`,
 * `Delaware Township 1`, `Lake Quivira City 1`, `Kansas City Ward 14 Precinct 16`).
 */
function wyandotteCanonicalCode(t1: string): string | null {
  const clean = t1
    .replace(/\b(?:voting\s+)?district\b/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  const compact = /^(bs|kc|ed|dw|lq)0*(\d+)\s+0*(\d+)$/u.exec(clean);
  if (compact?.[1] !== undefined && compact[2] !== undefined && compact[3] !== undefined) {
    const prefix = compact[1];
    const w = String(Number(compact[2]));
    const p = String(Number(compact[3]));
    if (prefix === 'kc') return `kansas city ${w} ${p}`;
    if (prefix === 'bs') return `bonner springs ${w} ${p}`;
    if (prefix === 'ed') return p === '1' ? `edwardsville ${w}` : `edwardsville ${w} ${p}`;
    if (prefix === 'dw') return `delaware ${w}`;
    if (prefix === 'lq') return `lake quivira ${w}`;
  }
  const kcFull = /^kansas city ward 0*(\d+)(?:\s+precinct)?\s+0*(\d+)$/u.exec(clean);
  if (kcFull?.[1] !== undefined && kcFull[2] !== undefined) {
    return `kansas city ${String(Number(kcFull[1]))} ${String(Number(kcFull[2]))}`;
  }
  const bsFull = /^bonner springs ward 0*(\d+)(?:\s+precinct)?\s+0*(\d+)$/u.exec(clean);
  if (bsFull?.[1] !== undefined && bsFull[2] !== undefined) {
    return `bonner springs ${String(Number(bsFull[1]))} ${String(Number(bsFull[2]))}`;
  }
  const edFull = /^edwardsville(?:\s+ward\s+0*(\d+))?(?:\s+precinct)?\s+0*(\d+)$/u.exec(clean);
  if (edFull?.[2] !== undefined) {
    if (edFull[1] !== undefined) {
      const w = String(Number(edFull[1]));
      const p = String(Number(edFull[2]));
      return p === '1' ? `edwardsville ${w}` : `edwardsville ${w} ${p}`;
    }
    return `edwardsville ${String(Number(edFull[2]))}`;
  }
  const dwFull = /^delaware(?:\s+township)?\s+0*(\d+)$/u.exec(clean);
  if (dwFull?.[1] !== undefined) return `delaware ${String(Number(dwFull[1]))}`;
  const lqFull = /^lake quivira(?:\s+city)?\s+0*(\d+)$/u.exec(clean);
  if (lqFull?.[1] !== undefined) return `lake quivira ${String(Number(lqFull[1]))}`;
  return null;
}

/**
 * Sedgwick County, KS (20173) ELVIS/2024 code (`KS173000DB346`, `KS173000439`) <-> Sedgwick
 * Electionware/ArcGIS precinct code (`DB346`, `439`, `AT01`).
 */
function sedgwickCanonicalCode(t1: string): string | null {
  const stripped = t1
    .replace(/^ks1730+/u, '')
    .replace(/\bprecinct\b/gu, '')
    .trim();
  if (/^[a-z]{0,2}\d{1,4}[a-z]?$/u.test(stripped)) {
    return stripped.replace(/^([a-z]+)0+(\d)/u, '$1$2');
  }
  return null;
}

const ALIAS_LEARNER_NOISE =
  /\b(?:PRECINCT|VOTING DISTRICT|WARD|DISTRICT|TWP|TOWNSHIP|CITY|VILLAGE|VLG|VILL|VIL)\b/gu;

/**
 * Splits a precinct label into leading alphabetic place words and a trailing sub-code for the
 * county abbreviation learner. Strips party words, generic class/subdivision tokens, and leading
 * zeros on digits so `BAZ B` and `BAZETTA TWP B` share sub-code `B`.
 */
export function aliasLearnerSplit(raw: string): {
  readonly place: string;
  readonly code: string;
} {
  const s = stripPrecinctBoilerplate(raw)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(ALIAS_LEARNER_NOISE, ' ')
    .replace(/\b0+(\d)/gu, '$1')
    .replace(/([A-Z]{2,})0*(\d)/gu, '$1 $2');
  const tokens = s.split(/[^A-Z0-9]+/u).filter((t) => t !== '');
  let i = 0;
  while (i < tokens.length && /^[A-Z]{2,}$/u.test(tokens[i] ?? '')) {
    i += 1;
  }
  return { place: tokens.slice(0, i).join(' '), code: tokens.slice(i).join('-') };
}

function isOrderedSubsequence(shortForm: string, longForm: string): boolean {
  const a = shortForm.replace(/\s+/gu, '');
  const b = longForm.replace(/\s+/gu, '');
  if (a.length < 2 || b.length === 0 || a[0] !== b[0]) return false;
  let bi = 0;
  for (let ai = 0; ai < a.length; ai += 1) {
    const ch = a[ai];
    let found = false;
    while (bi < b.length) {
      if (b[bi] === ch) {
        found = true;
        bi += 1;
        break;
      }
      bi += 1;
    }
    if (!found) return false;
  }
  return true;
}

/**
 * Learns a county's unique 1-to-1 place-word abbreviations from ONLY the row labels missed by the
 * primary matcher and the county's official precinct labels. Pairs a short form with a full place
 * name only when (1) its letters appear in order starting with the same initial letter, (2) its
 * sub-codes overlap with no rival tie, and (3) both sides map 1-to-1. Must run strictly last.
 */
export function learnPrecinctPlaceAliases(
  missedLabels: readonly string[],
  officeLabels: readonly string[],
): ReadonlyMap<string, string> {
  const rowCodes = new Map<string, Set<string>>();
  for (const label of missedLabels) {
    const { place, code } = aliasLearnerSplit(label);
    if (place === '' || place.length < 2) continue;
    let set = rowCodes.get(place);
    if (set === undefined) {
      set = new Set<string>();
      rowCodes.set(place, set);
    }
    set.add(code);
  }
  const officeCodes = new Map<string, Set<string>>();
  for (const label of officeLabels) {
    const { place, code } = aliasLearnerSplit(label);
    if (place === '') continue;
    let set = officeCodes.get(place);
    if (set === undefined) {
      set = new Set<string>();
      officeCodes.set(place, set);
    }
    set.add(code);
  }

  type ScoreEntry = {
    readonly p: string;
    readonly q: string;
    readonly exact: number;
    readonly jaccard: number;
    readonly overlap: number;
  };
  const scored: ScoreEntry[] = [];
  for (const [p, pCodes] of rowCodes) {
    for (const [q, qCodes] of officeCodes) {
      if (p !== q && !isOrderedSubsequence(p, q)) continue;
      let overlap = 0;
      for (const c of pCodes) {
        if (qCodes.has(c)) overlap += 1;
      }
      const singleUnnumbered =
        overlap === 0 && pCodes.size === 1 && qCodes.size === 1 && pCodes.has('') && qCodes.has('');
      if (overlap === 0 && !singleUnnumbered) continue;
      const unionSize = pCodes.size + qCodes.size - overlap;
      scored.push({
        p,
        q,
        exact: p === q ? 1 : 0,
        jaccard: overlap / Math.max(unionSize, 1),
        overlap,
      });
    }
  }

  const compareScore = (a: ScoreEntry, b: ScoreEntry): number =>
    b.exact - a.exact ||
    b.jaccard - a.jaccard ||
    b.overlap - a.overlap ||
    (a.p < b.p ? -1 : a.p > b.p ? 1 : a.q < b.q ? -1 : a.q > b.q ? 1 : 0);
  const sameRank = (a: ScoreEntry, b: ScoreEntry): boolean =>
    a.exact === b.exact && a.jaccard === b.jaccard && a.overlap === b.overlap;

  scored.sort(compareScore);
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const entry of scored) {
    if (out.has(entry.p) || used.has(entry.q)) continue;
    const tiedRival = scored.some(
      (other) =>
        other.p === entry.p && other.q !== entry.q && !used.has(other.q) && sameRank(other, entry),
    );
    if (tiedRival) continue;
    out.set(entry.p, entry.q);
    used.add(entry.q);
  }
  return out;
}

/**
 * Returns true when at least 90% of non-empty precinct labels in a county party batch carry an
 * explicit digit or ordinal/cardinal precinct number, confirming that numbers are county-wide
 * precinct IDs rather than local subdivision numbers inside one town.
 */
export function isNumberedPrecinctBatch(labels: readonly string[]): boolean {
  let total = 0;
  let numbered = 0;
  for (const raw of labels) {
    const t1 = precinctLabelTier1(raw);
    if (t1 === '') continue;
    total += 1;
    if (/\d/u.test(t1) || PRECINCT_WORD_NUMBERS[t1] !== undefined) {
      numbered += 1;
    }
  }
  return total > 0 && numbered * 10 >= total * 9;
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
  readonly allowTrailingNumericMatch?: boolean | undefined;
  readonly learnedPlaceAliases?: ReadonlyMap<string, string> | undefined;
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
    readonly t1: string;
    readonly t2: string;
    readonly placeClass: MunicipalPlaceClass | null;
    readonly base: string;
    readonly hasWard: boolean;
    readonly hasDistrict: boolean;
    readonly isLegacy2020: boolean;
  };

  const allCandidates: VtdCandidate[] = [];
  const vtdClassesByBase = new Map<string, Set<MunicipalPlaceClass>>();
  const classlessStylesByBase = new Map<string, { ward: boolean; district: boolean }>();
  const romanPrefixes = new Set<string>();

  for (const office of input.vtdOffices) {
    const rec = input.records.get(office.slug);
    if (rec === undefined) continue;
    const vtdLabel = extractVtdPrecinctLabel(rec.title);
    if (vtdLabel === null) continue;
    const t1 = precinctLabelTier1(vtdLabel);
    if (t1 === '') continue;
    const t2 = precinctLabelTier2(t1);
    const romanPair = /^(.+?)\s+ii$/u.exec(t2);
    if (romanPair?.[1] !== undefined) {
      romanPrefixes.add(romanPair[1]);
      const strippedPrefix = precinctLabelStripClass(romanPair[1]);
      if (strippedPrefix !== '') romanPrefixes.add(strippedPrefix);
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
      t1,
      t2,
      placeClass,
      base,
      hasWard,
      hasDistrict,
      isLegacy2020: is2020VtdDistrict(rec.district_key),
    });
  }
  if (allCandidates.length === 0) return { listed: 'seat_unknown' };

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

  const matchInSet = (
    candidates: readonly VtdCandidate[],
  ): PartyOfficePlacement | 'ambiguous' | null => {
    if (candidates.length === 0) return null;

    // Keep the place class intact through Tier 1, Tier 2, and single-ward Tier 2b.
    const tier1Matches = candidates.filter((c) => c.t1 === rowT1);
    if (tier1Matches.length === 1 && tier1Matches[0] !== undefined) {
      return precinctVtdResult(tier1Matches[0].office, tier1Matches[0].rec, input.seat);
    }
    if (tier1Matches.length > 1) return 'ambiguous';

    if (rowT2 !== '') {
      const tier2Matches = candidates.filter((c) => c.t2 === rowT2);
      if (tier2Matches.length === 1 && tier2Matches[0] !== undefined) {
        return precinctVtdResult(tier2Matches[0].office, tier2Matches[0].rec, input.seat);
      }
      if (tier2Matches.length > 1) return 'ambiguous';

      const rowT2Ward = precinctLabelSingleWard(rowT2);
      if (rowT2Ward !== rowT2) {
        const tier2WardMatches = candidates.filter(
          (c) => precinctLabelSingleWard(c.t2) === rowT2Ward,
        );
        if (tier2WardMatches.length === 1 && tier2WardMatches[0] !== undefined) {
          return precinctVtdResult(tier2WardMatches[0].office, tier2WardMatches[0].rec, input.seat);
        }
        if (tier2WardMatches.length > 1) return 'ambiguous';
      }

      const tier2Dropped = uniqueOneSidedWardMatch(rowT2, candidates, (c) => c.t2);
      if (tier2Dropped === 'ambiguous') return 'ambiguous';
      if (tier2Dropped !== null) {
        return precinctVtdResult(tier2Dropped.office, tier2Dropped.rec, input.seat);
      }

      const rowWardOnly = precinctLabelWardOnly(rowT2);
      if (rowWardOnly !== null) {
        const singlePctInWard = candidates.filter(
          (c) => precinctLabelWardPrefix(c.t2) === rowWardOnly,
        );
        if (singlePctInWard.length === 1 && singlePctInWard[0] !== undefined) {
          return precinctVtdResult(singlePctInWard[0].office, singlePctInWard[0].rec, input.seat);
        }
        if (singlePctInWard.length > 1) return 'ambiguous';
      }
    }

    // Explicit Idaho county alias tables (Twin Falls 16083 and Latah 16057).
    const firstCounty = countyGeoidOfDistrict(candidates[0]?.rec.district_key);
    if (firstCounty === '16083') {
      const rowCode = twinFallsCanonicalCode(rowT1);
      if (rowCode !== null) {
        const tfMatches = candidates.filter((c) => twinFallsCanonicalCode(c.t1) === rowCode);
        if (tfMatches.length === 1 && tfMatches[0] !== undefined) {
          return precinctVtdResult(tfMatches[0].office, tfMatches[0].rec, input.seat);
        }
        if (tfMatches.length > 1) return 'ambiguous';
      }
    } else if (firstCounty === '16057') {
      const rowCode = latahCanonicalCode(rowT1);
      if (rowCode !== null) {
        const latahMatches = candidates.filter((c) => latahCanonicalCode(c.t1) === rowCode);
        if (latahMatches.length === 1 && latahMatches[0] !== undefined) {
          return precinctVtdResult(latahMatches[0].office, latahMatches[0].rec, input.seat);
        }
        if (latahMatches.length > 1) return 'ambiguous';
      }
    } else if (firstCounty === '20209') {
      const rowCode = wyandotteCanonicalCode(rowT1);
      if (rowCode !== null) {
        const wyMatches = candidates.filter((c) => wyandotteCanonicalCode(c.t1) === rowCode);
        if (wyMatches.length === 1 && wyMatches[0] !== undefined) {
          return precinctVtdResult(wyMatches[0].office, wyMatches[0].rec, input.seat);
        }
        if (wyMatches.length > 1) return 'ambiguous';
      }
    } else if (firstCounty === '20173') {
      const rowCode = sedgwickCanonicalCode(rowT1);
      if (rowCode !== null) {
        const sgMatches = candidates.filter((c) => sedgwickCanonicalCode(c.t1) === rowCode);
        if (sgMatches.length === 1 && sgMatches[0] !== undefined) {
          return precinctVtdResult(sgMatches[0].office, sgMatches[0].rec, input.seat);
        }
        if (sgMatches.length > 1) return 'ambiguous';
      }
    }

    // Class-optional fallback: ONLY when the base place does NOT have multiple municipal classes
    // (so e.g. Bedminster Township East can match classless BEDMINSTER DISTRICT EAST, while
    // Rochester Borough 1 and Rochester Township 1 never collapse onto ROCHESTER DISTRICT 01).
    if (ambiguousRowBase) {
      return null;
    }

    const rowT3 = precinctLabelStripClass(rowT2);
    if (rowT3 !== '') {
      const tier3Compatible = candidates.filter(
        (c) =>
          (rowClass === null || c.placeClass === null || rowClass === c.placeClass) &&
          !placeHasMultipleClasses(c.base),
      );
      const tier3Matches = tier3Compatible.filter((c) => precinctLabelStripClass(c.t2) === rowT3);
      if (tier3Matches.length === 1 && tier3Matches[0] !== undefined) {
        return precinctVtdResult(tier3Matches[0].office, tier3Matches[0].rec, input.seat);
      }
      if (tier3Matches.length > 1) return 'ambiguous';

      const rowT3Ward = precinctLabelSingleWard(rowT3);
      if (rowT3Ward !== '') {
        const wardMatches = tier3Compatible.filter(
          (c) => precinctLabelSingleWard(precinctLabelStripClass(c.t2)) === rowT3Ward,
        );
        if (wardMatches.length === 1 && wardMatches[0] !== undefined) {
          return precinctVtdResult(wardMatches[0].office, wardMatches[0].rec, input.seat);
        }
        if (wardMatches.length > 1) return 'ambiguous';
      }

      const tier3Dropped = uniqueOneSidedWardMatch(rowT3, tier3Compatible, (c) =>
        precinctLabelStripClass(c.t2),
      );
      if (tier3Dropped === 'ambiguous') return 'ambiguous';
      if (tier3Dropped !== null) {
        return precinctVtdResult(tier3Dropped.office, tier3Dropped.rec, input.seat);
      }

      const rowT3WardOnly = precinctLabelWardOnly(rowT3);
      if (rowT3WardOnly !== null) {
        const singlePctInWard = tier3Compatible.filter(
          (c) => precinctLabelWardPrefix(precinctLabelStripClass(c.t2)) === rowT3WardOnly,
        );
        if (singlePctInWard.length === 1 && singlePctInWard[0] !== undefined) {
          return precinctVtdResult(singlePctInWard[0].office, singlePctInWard[0].rec, input.seat);
        }
      }

      // Safe Roman numeral fallback (`Bloomfield 1..4` <-> `BLOOMFIELD I..IV`, `Salem 3` <-> `SALEM III`):
      // multi-letter Roman numerals always convert; trailing `I` converts only when a sibling `II` exists.
      const rowRoman = precinctLabelRomanToArabic(rowT3, romanPrefixes);
      const romanMatches = tier3Compatible.filter(
        (c) =>
          precinctLabelRomanToArabic(precinctLabelStripClass(c.t2), romanPrefixes) === rowRoman,
      );
      if (romanMatches.length === 1 && romanMatches[0] !== undefined) {
        return precinctVtdResult(romanMatches[0].office, romanMatches[0].rec, input.seat);
      }

      // Pure-numeric precinct counties (e.g. Idaho rural counties whose 2024 map uses numeric codes
      // `001`, `002`, ..., `101`): match ordinal/cardinal words (`First` -> `1`, `One` -> `1`),
      // leading precinct numbers (`001 North Blaine`, `101 Burley 1`, `#1 Plano`), and (only when
      // the county batch is verified county-wide numbered) trailing single numbers (`Culdesac 31`).
      if (tier3Compatible.length > 0 && tier3Compatible.every((c) => /^\d+$/u.test(c.t1))) {
        const wordNum = PRECINCT_WORD_NUMBERS[rowT1];
        if (wordNum !== undefined) {
          const wordMatches = tier3Compatible.filter((c) => c.t1 === wordNum);
          if (wordMatches.length === 1 && wordMatches[0] !== undefined) {
            return precinctVtdResult(wordMatches[0].office, wordMatches[0].rec, input.seat);
          }
        }
        const leadingNum = /^(\d+)\s+[a-z]/u.exec(rowT1)?.[1];
        if (leadingNum !== undefined) {
          const leadMatches = tier3Compatible.filter((c) => c.t1 === leadingNum);
          if (leadMatches.length === 1 && leadMatches[0] !== undefined) {
            return precinctVtdResult(leadMatches[0].office, leadMatches[0].rec, input.seat);
          }
        }
        if (input.allowTrailingNumericMatch === true) {
          const nums = rowT1.match(/\b\d+\b/gu) ?? [];
          if (nums.length === 1) {
            const numMatches = tier3Compatible.filter((c) => c.t1 === nums[0]);
            if (numMatches.length === 1 && numMatches[0] !== undefined) {
              return precinctVtdResult(numMatches[0].office, numMatches[0].rec, input.seat);
            }
          }
        }
      }

      // Leading-number + name counties (e.g. Gem ID `03-Butteview` vs `03 BUTTERVIEW`, `06-Emerson`
      // vs `06 EMMERSON`, `12-Sweet` vs `12 SWEET/MOUNTOUR`): exact number agreement plus shared
      // leading two-character place stem.
      if (tier3Compatible.length > 0 && tier3Compatible.every((c) => /^\d+\s+[a-z]/u.test(c.t1))) {
        const rowLead = /^(\d+)\s+([a-z]{2,})/u.exec(rowT1);
        if (rowLead?.[1] !== undefined && rowLead[2] !== undefined) {
          const num = rowLead[1];
          const stem = rowLead[2].slice(0, 2);
          const leadPrefixMatches = tier3Compatible.filter((c) => {
            const cLead = /^(\d+)\s+([a-z]{2,})/u.exec(c.t1);
            return cLead?.[1] === num && cLead[2]?.startsWith(stem) === true;
          });
          if (leadPrefixMatches.length === 1 && leadPrefixMatches[0] !== undefined) {
            return precinctVtdResult(
              leadPrefixMatches[0].office,
              leadPrefixMatches[0].rec,
              input.seat,
            );
          }
        }
      }

      // Name-part matching with ANY number required to agree:
      // (a) Unnumbered place prefix (`Clagstone` <-> `CLAG`, `West Priest River Valley` <-> `WEST PRIEST RIVER`).
      // (b) Exact name-part match where any numbers on both sides must agree identically (never
      //     matching across disagreeing numbers like `Rigby 5` vs `Rigby 1` or `Buhl 1` vs `Buhl 2`).
      const rowNums = precinctNumbers(rowT3);
      const rowWords = precinctWordPart(rowT3);
      if (rowWords !== '') {
        if (rowNums === '') {
          const prefixMatches = tier3Compatible.filter((c) => {
            const c3 = precinctLabelStripClass(c.t2);
            if (precinctNumbers(c3) !== '') return false;
            const cWords = precinctWordPart(c3);
            return (
              cWords.length >= 4 &&
              rowWords.length >= 4 &&
              (rowWords.startsWith(cWords) || cWords.startsWith(rowWords))
            );
          });
          if (prefixMatches.length === 1 && prefixMatches[0] !== undefined) {
            return precinctVtdResult(prefixMatches[0].office, prefixMatches[0].rec, input.seat);
          }
        }

        const namePartMatches = tier3Compatible.filter((c) => {
          const c3 = precinctLabelStripClass(c.t2);
          const cNums = precinctNumbers(c3);
          const cWords = precinctWordPart(c3);
          if (cWords === '') return false;
          if (rowNums !== '' && cNums !== '' && rowNums !== cNums) return false;
          if (rowNums !== '' && cNums === '') return false;
          if (rowWords === cWords) return true;
          if (
            rowNums !== '' &&
            rowNums === cNums &&
            (cWords.startsWith(`${rowWords} `) || rowWords.startsWith(`${cWords} `))
          ) {
            return true;
          }
          return false;
        });
        if (namePartMatches.length === 1 && namePartMatches[0] !== undefined) {
          return precinctVtdResult(namePartMatches[0].office, namePartMatches[0].rec, input.seat);
        }
      }

      // Strictly last: learned county abbreviation aliases (built ONLY from primary-missed labels).
      // Requires exact sub-code agreement and a unique match across all compatible candidates
      // (so multi-class cities/townships with disjoint sub-codes like Hubbard City `2C` vs Hubbard
      // Twp `A` resolve uniquely, while shared sub-codes like Novi City `1` vs Novi Twp `1` stay refused).
      if (input.learnedPlaceAliases !== undefined && input.learnedPlaceAliases.size > 0) {
        const rowSplit = aliasLearnerSplit(rowLabel);
        const mappedPlace = input.learnedPlaceAliases.get(rowSplit.place);
        if (mappedPlace !== undefined) {
          const aliasMatches = candidates.filter((c) => {
            const cSplit = aliasLearnerSplit(c.vtdLabel);
            return cSplit.place === mappedPlace && cSplit.code === rowSplit.code;
          });
          if (aliasMatches.length === 1 && aliasMatches[0] !== undefined) {
            return precinctVtdResult(aliasMatches[0].office, aliasMatches[0].rec, input.seat);
          }
          if (aliasMatches.length > 1) return 'ambiguous';
        }
      }
    }

    return null;
  };

  // Match current (2024/2026) precinct names FIRST, then legacy 2020 VTD names only if zero
  // current precincts matched (prevents renumbered counties such as Ada ID from hitting old 2020 codes).
  const currentCandidates = allCandidates.filter((c) => !c.isLegacy2020);
  const legacyCandidates = allCandidates.filter((c) => c.isLegacy2020);
  if (currentCandidates.length > 0) {
    const currentHit = matchInSet(currentCandidates);
    if (currentHit === 'ambiguous') return { listed: 'seat_unknown' };
    if (currentHit !== null) return currentHit;
  }
  if (legacyCandidates.length > 0) {
    const legacyHit = matchInSet(legacyCandidates);
    if (legacyHit !== null && legacyHit !== 'ambiguous') return legacyHit;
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
  readonly allowTrailingNumericMatch?: boolean | undefined;
  readonly learnedPlaceAliases?: ReadonlyMap<string, string> | undefined;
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
    if (exactMatches.length === 1 && exactMatches[0] !== undefined) {
      const matched = exactMatches[0];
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
      return /\b(?:ward|town|municipal|local)\b/iu.test(title);
    });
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
          allowTrailingNumericMatch: input.allowTrailingNumericMatch,
          learnedPlaceAliases: input.learnedPlaceAliases,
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
    return { slug: countyCommitteeOffices[0].slug, seat: input.seat };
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
  /** Count of party-precinct holder rows whose precinct label still failed after all tiers. */
  readonly failedPrecinctLabels?: number;
  /** Top unmatched office titles (sanitized, capped, strictly zero PII). */
  readonly topUnmatchedTitles: readonly DirectorySampleCount[];
  /** Top unmatched unit names (sanitized, capped, strictly zero PII). */
  readonly topUnmatchedUnits: readonly DirectorySampleCount[];
  /** Top unmatched seat labels (sanitized, capped, strictly zero PII). */
  readonly topUnmatchedSeats: readonly DirectorySampleCount[];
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
  failedPrecinctLabels: number;
  dropReasons: Partial<Record<DirectoryDropReason, number>>;
  unmatchedTitles: Map<string, number>;
  unmatchedUnits: Map<string, number>;
  unmatchedSeats: Map<string, number>;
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
        failedPrecinctLabels: 0,
        dropReasons: {},
        unmatchedTitles: new Map(),
        unmatchedUnits: new Map(),
        unmatchedSeats: new Map(),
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

  noteFailedPrecinctLabel(directory: string): void {
    this.#entry(directory).failedPrecinctLabels += 1;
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
          ...(stats.failedPrecinctLabels > 0
            ? { failedPrecinctLabels: stats.failedPrecinctLabels }
            : {}),
          dropReasons: { ...stats.dropReasons },
          topUnmatchedTitles: topSamples(stats.unmatchedTitles),
          topUnmatchedUnits: topSamples(stats.unmatchedUnits),
          topUnmatchedSeats: topSamples(stats.unmatchedSeats),
        };
      });
  }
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
