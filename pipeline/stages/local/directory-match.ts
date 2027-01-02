// Local directory unit normalization, canonical row-officer title matching, governing-body role
// classification, party precinct title normalization, and zero-PII per-directory match telemetry.
// Pure functions only: no I/O, no clock, no guessing on ambiguity.
import { looksPersonal, nameKey } from '@citizenrun/shared';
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
  /^(.+?)\s+(democratic|republican|libertarian|green|conservative|working\s+families)\s+(?:party(?:\s+(?:state\s+)?(?:central|executive)\s+committee)?|(?:state\s+(?:central|executive)|senatorial(?:\s+(?:district|executive))?|central|executive|county|town|ward|city|municipal|state)\s+committee|committee)$/iu;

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

const INVERTED_PLACE_OF_QUALIFIER =
  /^(.+?),\s*(?:the\s+)?(city\s+and\s+(?:county|borough)|city|town|village|borough|township|charter\s+township|civil\s+township|county|parish|municipality)\s+of$/iu;

/**
 * Place key with Mount/Mt, Saint/St, Sainte/Ste, Fort/Ft (including dot-without-space forms),
 * inverted `<Name>, City/Town/Village of` forms, parenthetical locality qualifiers, and
 * charter/civil township, parish, plantation, and consolidated city-county folding for directory
 * unit matching.
 */
export function directoryPlaceKey(name: string): string {
  const trimmed = name.trim();
  const inverted = INVERTED_PLACE_OF_QUALIFIER.exec(trimmed);
  const reordered =
    inverted?.[1] !== undefined && inverted[2] !== undefined
      ? `${inverted[2]} of ${inverted[1].trim()}`
      : trimmed;
  let normalized = reordered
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
  'housing',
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
  const locality = match[1]
    .trim()
    .replace(/(?:\s*\(\s*city(?:\s+committee)?\s*\)|\s+city\s+committee)$/iu, '')
    .trim();
  const party = match[2].toLowerCase().replace(/\s+/gu, ' ');
  const exactLocality = normalizePartyLocality(locality);
  if (exactLocality === '') return null;
  return { locality, party, exactKey: `${exactLocality}|${party}` };
}

function extractWardLabelFromSeat(seat: string | null | undefined): string | null {
  if (seat === null || seat === undefined) return null;
  const numeric = /\bward\s+0*(\d+)\b/iu.exec(seat);
  if (numeric?.[1] !== undefined) return numeric[1];
  const lettered = /\bward\s+([a-z])(?=$|[\s,);—–-])/iu.exec(seat);
  return lettered?.[1] !== undefined ? lettered[1].toUpperCase() : null;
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

function extractSenateDistrictNumber(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  const m = /\b(?:senate\s+|senatorial\s+)?district\s+(?:no\.?\s*)?0*(\d{1,2})\b/iu.exec(text);
  return m?.[1] ?? null;
}

function matchPartyUnit(
  rowName: string,
  units: readonly DirectoryUnitRef[],
  seat?: string | null,
  officeTitle?: string | null,
): string | null {
  const target = parsePartyUnitName(rowName);
  if (target === null) return null;
  const partyUnits = units.filter((unit) => unit.kind === 'party');
  if (partyUnits.length === 0) return null;

  // Standalone State Senate district party committee routing (e.g. RI Senatorial District
  // Committee or WV Senatorial Executive Committee rows whose unit names the state party).
  if (
    officeTitle !== null &&
    officeTitle !== undefined &&
    /\bsenatorial\s+(?:district\s+)?(?:executive\s+)?committee\b/iu.test(officeTitle)
  ) {
    const distNum =
      extractSenateDistrictNumber(officeTitle) ?? extractSenateDistrictNumber(seat ?? null);
    if (distNum !== null) {
      const slduMatches = partyUnits.filter((unit) => {
        if (!/^party:[A-Z]{2}:sldu:/u.test(unit.source_key)) return false;
        const parsed = parsePartyUnitName(unit.name);
        if (parsed === null || parsed.party !== target.party) return false;
        return new RegExp(`\\bstate\\s+senate\\s+district\\s+${distNum}$`, 'iu').test(
          parsed.locality,
        );
      });
      if (slduMatches.length === 1 && slduMatches[0] !== undefined) {
        return slduMatches[0].source_key;
      }
    }
  }

  // County-scoped municipal party chair routing (e.g. Hunterdon County Democratic Party rows with
  // officeTitle "Municipal Chair, Flemington" -> dedicated municipal party committee unit when present).
  const isCountyParty = EXPLICIT_COUNTY_CUE.test(target.locality);
  if (isCountyParty && officeTitle !== null && officeTitle !== undefined) {
    const muniChairMatch =
      /^municipal\s+(?:vice\s+|co-?)?chair(?:man|woman|person)?\s*,\s*(.+)$/iu.exec(
        officeTitle.trim(),
      );
    const muniName = muniChairMatch?.[1]?.trim();
    if (muniName !== undefined && muniName !== '') {
      const muniUnits = partyUnits.filter((unit) =>
        /^party:[A-Z]{2}:(?:muni|town):/u.test(unit.source_key),
      );
      if (muniUnits.length > 0) {
        const muniExact = `${normalizePartyLocality(muniName)}|${target.party}`;
        const muniHit = matchPartyLocalityKey(muniExact, muniName, target.party, muniUnits);
        if (muniHit !== null) return muniHit;
      }
    }
  }

  // When a municipal committee row names a specific ward in its seat field (e.g. unit "Boston
  // Democratic Committee", seat "Boston — Ward 1", or "Lawrence — Ward A"), resolve strictly to
  // that ward's dedicated party committee unit. When no dedicated ward unit exists (e.g. a
  // non-warded city or out-of-range ward), leave the ward row unplaced rather than routing it onto
  // the city committee.
  const seatWard = extractWardLabelFromSeat(seat);
  const localityHasWard = /\bward\s+(?:\d+|[a-z])(?=$|[\s|])/iu.test(target.exactKey);
  const seatHasWard = seatWard !== null || /\bward\s+[a-z0-9-]+\b/iu.test(seat ?? '');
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

const SCHOOL_MUNICIPAL_SUFFIXES: ReadonlySet<string> = new Set([
  'borough',
  'township',
  'town',
  'city',
  'village',
]);

const SCHOOL_LEADING_MUNICIPAL_OF = /^(?:the\s+)?(borough|township|town|city|village)\s+of\s+/iu;

/**
 * Strips only trailing municipal-type suffixes (`borough`, `township`, `town`, `city`, `village`)
 * after a school district's geographic name (or an explicit leading `<municipal-type> of `),
 * never stripping `county` or `parish` and never stripping a leading place word. Returns both the
 * stripped key and the stripped municipal suffixes so distinct municipal types never cross-match.
 */
export function schoolDistrictMunicipalSuffixKey(name: string): {
  readonly key: string;
  readonly suffixes: ReadonlySet<string>;
} {
  const suffixes = new Set<string>();
  let working = name.trim();
  const leading = SCHOOL_LEADING_MUNICIPAL_OF.exec(working);
  if (leading?.[1] !== undefined) {
    suffixes.add(leading[1].toLowerCase());
    working = working.slice(leading[0].length).trim();
  }
  const base = schoolDistrictFallbackKey(working);
  if (base === '') return { key: '', suffixes: new Set() };
  const tokens = base.split(' ').filter((token) => token !== '');
  if (tokens.includes('county') || tokens.includes('parish')) {
    return { key: '', suffixes: new Set() };
  }
  const kept = [...tokens];
  while (kept.length > 1) {
    const last = kept[kept.length - 1];
    if (last === undefined || !SCHOOL_MUNICIPAL_SUFFIXES.has(last)) break;
    suffixes.add(last);
    kept.pop();
  }
  return { key: kept.join(' '), suffixes };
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
  readonly unit_key?: string | null | undefined;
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
  const albemarleSwcd =
    /^Albemarle\s*[-–—]\s+(.+\bSoil\s+(?:and|&)\s+Water\s+Conservation\s+District)$/iu.exec(
      name.trim(),
    );
  if (albemarleSwcd?.[1] !== undefined) {
    out.push(albemarleSwcd[1].trim());
  }
  const invertedSwcd =
    /^([A-Za-z][A-Za-z.' -]+?),\s*(East|West|North|South)\s+Soil\s+(?:and|&)\s+Water\s+Conservation\s+District$/iu.exec(
      name.trim(),
    );
  if (invertedSwcd?.[1] !== undefined && invertedSwcd[2] !== undefined) {
    out.push(
      `${invertedSwcd[2]} ${invertedSwcd[1]} Soil and Water Conservation District`,
      `${invertedSwcd[2]} ${invertedSwcd[1]} Soil & Conservation District`,
    );
  }
  const doubledSwcd =
    /^(.+?)\s+Conservation\s+District\s+Soil\s+(?:and|&)\s+Water\s+Conservation\s+District$/iu.exec(
      name.trim(),
    );
  if (doubledSwcd?.[1] !== undefined) {
    out.push(
      `${doubledSwcd[1].trim()} County Soil and Water Conservation District`,
      `${doubledSwcd[1].trim()} Soil and Water Conservation District`,
    );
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
    // A district number present in only one of two names (e.g. `Fiddlers Creek 2` vs
    // `Fiddlers Creek`) is a distinct district and must not match.
    const extractDistrictNums = (raw: string): string => {
      const romanMap: Readonly<Record<string, string>> = {
        ii: '2',
        iii: '3',
        iv: '4',
        v: '5',
        vi: '6',
        vii: '7',
        viii: '8',
        ix: '9',
        x: '10',
      };
      const cleaned = raw.replace(/\([^)]*\)/gu, ' ').toLowerCase();
      const nums: string[] = [];
      for (const m of cleaned.matchAll(/\b(?:no\.?\s*|#\s*)?(\d+)\b/gu)) {
        if (m[1]) nums.push(String(Number(m[1])));
      }
      for (const m of cleaned.matchAll(/\b(ii|iii|iv|v|vi|vii|viii|ix|x)\b/gu)) {
        const mapped = m[1] ? romanMap[m[1]] : undefined;
        if (mapped) nums.push(mapped);
      }
      return nums.join(',');
    };
    const printedNums = extractDistrictNums(printed);
    const unitNums = extractDistrictNums(unit.name);
    if ((printedNums !== '' || unitNums !== '') && printedNums !== unitNums) {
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
  const explicitKey = row.unit_key?.trim() ?? '';
  if (explicitKey !== '') {
    const exactByKey = units.find((unit) => unit.source_key === explicitKey);
    if (exactByKey !== undefined) return exactByKey.source_key;
  }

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
    return matchPartyUnit(row.unit_name, units, row.seat, row.office_title);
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

    // Same-county municipal-type suffix folding (`Belleville Town` <-> `Belleville`,
    // `Allendale Borough` <-> `Allendale`, `Cherry Hill Township` <-> `Cherry Hill`,
    // `Ridgewood Village` <-> `Ridgewood`, `Orange City Township` <-> `Orange`), strictly
    // requiring both sides to name the same county, never stripping `county`/`parish`, and never
    // cross-matching distinct municipal types or municipal vs regional districts.
    if (rawCounty !== '') {
      const rowCountyKey = directoryPlaceKey(rawCounty);
      const matchingCountyKeys = new Set(
        units
          .filter((unit) => unit.kind === 'county' && directoryPlaceKey(unit.name) === rowCountyKey)
          .map((unit) => unit.source_key),
      );
      const rowMuni = schoolDistrictMunicipalSuffixKey(row.unit_name);
      const rowIsRegional = /\bregional\b/u.test(key);
      if (rowCountyKey !== '' && rowMuni.key !== '') {
        const byMuni = narrowSchoolDistrictByGradeLevel(
          key,
          scopedUnits.filter((unit) => {
            if (!kinds.includes(unit.kind)) return false;
            if (!unitBelongsToCounty(unit, rowCountyKey, matchingCountyKeys)) return false;
            const unitKey = schoolDistrictKey(unit.name);
            if (/\bregional\b/u.test(unitKey) !== rowIsRegional) return false;
            const unitMuni = schoolDistrictMunicipalSuffixKey(unit.name);
            if (unitMuni.key !== rowMuni.key) return false;
            if (schoolDistrictsConflictInClass(key, unitKey)) return false;
            if (
              rowMuni.suffixes.size > 0 &&
              unitMuni.suffixes.size > 0 &&
              ![...rowMuni.suffixes].some((suffix) => unitMuni.suffixes.has(suffix))
            ) {
              return false;
            }
            return rowMuni.suffixes.size > 0 || unitMuni.suffixes.size > 0;
          }),
        );
        if (byMuni.length === 1) return byMuni[0]?.source_key ?? null;
        if (byMuni.length > 1) return null;
      }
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

    // Kansas Unified School Districts (K.S.A. 72-1071) carry unique statewide 3-digit USD numbers
    // while state profiles and Census differ in spelling or town-vs-county naming for ~30 districts
    // (e.g., Rawlins/Rawlings 105, Erie-Galesburg/Erie-St Paul 101, Trego County/Wakeeney 208).
    // Fall back to the unique 3-digit USD number within Kansas school districts only after all
    // name rules miss.
    const ksState = scopedUnits.find((unit) => unit.state !== undefined)?.state;
    if (ksState === 'KS') {
      const ksUsdNumber = (text: string): string | null => {
        const normalized = schoolDistrictKey(text);
        const match =
          /\b(?:unified\s+school\s+district|school\s+district)\s+(\d{3})\b/u.exec(normalized) ??
          /\b(\d{3})\s+unified\s+school\s+district\b/u.exec(normalized);
        return match?.[1] ?? null;
      };
      const rowUsd = ksUsdNumber(row.unit_name);
      if (rowUsd !== null) {
        const byUsd = scopedUnits.filter(
          (unit) => kinds.includes(unit.kind) && ksUsdNumber(unit.name) === rowUsd,
        );
        if (byUsd.length === 1) return byUsd[0]?.source_key ?? null;
      }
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
  /\b(?:council(?:member|man|woman|person|lor|or)?s?|supervisors?|super\.\s*\/\s*treas\.?|commissioners?|county\s+commission|city\s+commission|town\s+commission|village\s+commission|borough\s+commission|municipal\s+commission|commissioners'?\s+court|alder(?:m[ae]n|wom[ae]n|persons?)|select(?:m[ae]n|wom[ae]n|persons?)|select\s?board|representative\s+town\s+meeting|board\s+of\s+representatives|burgess(?:es)?|assembly(?:member|man|woman|person)?s?|borough\s+assembly|municipal\s+assembly|police\s+jur(?:y|ors?)|quorum\s+court|fiscal\s+court|trustees?|legislature|legislators?|board\s+of\s+education|school\s+board|school\s+committee|school\s+directors?|board\s+of\s+school\s+directors|board\s+of\s+directors|board\s+of\s+governors|board\s+of\s+regents|(?:soil\s+(?:and|&)\s+water\s+)?conservation\s+district\s+(?:directors?|supervisors?|commissioners?)|governing\s+board|freeholders?|township\s+committee|town\s+board|village\s+board|county\s+board|prudential\s+committee|city\s+representatives?)\b/iu;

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

const TOWN_SUPERVISOR_TITLE = /\bsupervisor\b|\bsuper\.\s*\/\s*treas\.?/iu;
const NON_TOWN_SUPERVISOR_QUALIFIER =
  /\b(?:deputy|assistant|asst\.?|acting|interim|vice|highway|highways|elections?|assessments?|checklist|conservation|water|sewer|drain|council(?:member|man|woman|person|lor|or)?|trustee|board\s+member)\b/iu;

/** True when a town/township directory title specifically names the town supervisor office. */
export function isTownSupervisorTitle(officeTitle: string | null | undefined): boolean {
  const trimmed = officeTitle?.trim() ?? '';
  if (trimmed === '') return false;
  return TOWN_SUPERVISOR_TITLE.test(trimmed) && !NON_TOWN_SUPERVISOR_QUALIFIER.test(trimmed);
}

const TOWN_SELECTMAN_TITLE = /\b(?:first\s+)?select(?:m[ae]n|wom[ae]n|person|board)\b/iu;

/** True when a town/township directory title specifically names a selectman or select board office. */
export function isTownSelectmanTitle(officeTitle: string | null | undefined): boolean {
  const trimmed = officeTitle?.trim() ?? '';
  if (trimmed === '') return false;
  return TOWN_SELECTMAN_TITLE.test(trimmed);
}

/**
 * Selects the governing-body office type(s) for a township unit. New York towns model their
 * single-seat Supervisor as `township-board` and their multi-seat Town Council / Town Board as
 * `city-council`, and Connecticut towns that elect both a Town Council and Selectmen model the
 * council as `city-council` and Selectmen / First Selectman as `township-board`. When a township
 * carries a `city-council` office, Supervisor and Selectman rows route to `township-board` while
 * council, town-board, and trustee rows route to `city-council`.
 */
export function townshipBodyOfficeTypes(
  offices: readonly Pick<BodyOffice, 'officeTypeId'>[],
  officeTitle?: string | null,
): readonly string[] {
  if (offices.some((o) => o.officeTypeId === 'city-council')) {
    if (
      (isTownSupervisorTitle(officeTitle) || isTownSelectmanTitle(officeTitle)) &&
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

const FEDERAL_OFFICE_TITLE =
  /\b(?:u\.?\s?s\.?\s+(?:senat(?:or|e)|rep(?:resentative)?|house(?:\s+of\s+representatives)?|congress(?:man|woman|person)?|president|vice\s+president)|united\s+states\s+(?:senat(?:or|e)|rep(?:resentative)?|house(?:\s+of\s+representatives)?|congress(?:man|woman|person)?|president|vice\s+president)|congress(?:man|woman|person)|member\s+of\s+congress|president\s+of\s+(?:the\s+)?united\s+states|vice\s+president\s+of\s+(?:the\s+)?united\s+states)\b/iu;

const EXPLICIT_CITY_CLERK_OR_TREASURER_TITLE =
  /\bcity\s+(?:clerk(?:\s*(?:[-/&]|and)\s*treasurer)?|treasurer)\b/iu;

const MUNICIPAL_CLERK_OR_TREASURER_TITLE =
  /^\s*(?:(?:city|town|village|borough|township|municipal)\s+)?(?:clerk(?:\s*(?:[-/&]|and)\s*treasurer)?|treasurer(?:\s*(?:[-/&]|and)\s*collector)?|clerk\s*[-/]\s*(?:tax\s+)?collector)\s*$/iu;

const COUNTY_BOARD_CHAIR_TITLE =
  /^(?:county\s+board\s+chair(?:man|woman|person)?|chair(?:man|woman|person)?\s+of\s+the\s+(?:county\s+board|board\s+of\s+(?:county\s+)?(?:commissioners|supervisors)))$/iu;

const COUNTY_MAGISTRATE_TITLE = /^\s*(?:county\s+)?magistrate\s*$/iu;

/**
 * True when a row's title or body names a federal office (U.S. Senator, U.S. Representative,
 * Congressman/Congresswoman, U.S. President/Vice President) so it never fills a county or local seat.
 */
export function isFederalOfficeTitle(title: string | null | undefined): boolean {
  const trimmed = title?.trim() ?? '';
  return trimmed !== '' && FEDERAL_OFFICE_TITLE.test(trimmed);
}

/**
 * True when a non-district row names a municipal City Clerk or City Treasurer (which may only match
 * an office whose own title contains Clerk or Treasurer, never a city council seat). Special-district
 * and school-district board treasurers stay eligible as board members.
 */
export function isCityClerkOrTreasurerTitle(
  title: string | null | undefined,
  unitKind?: BJurisdiction['kind'],
): boolean {
  if (unitKind === 'special_district' || unitKind === 'school_district') return false;
  const trimmed = title?.trim() ?? '';
  if (trimmed === '') return false;
  if (EXPLICIT_CITY_CLERK_OR_TREASURER_TITLE.test(trimmed)) return true;
  return unitKind === 'city' && MUNICIPAL_CLERK_OR_TREASURER_TITLE.test(trimmed);
}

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
  if (EXPLICIT_US_PRESIDENT_TITLE.test(title) || isFederalOfficeTitle(title)) return true;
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
  if (isNationalPresidentRow(row) || isFederalOfficeTitle(title) || isFederalOfficeTitle(body)) {
    return null;
  }
  // Municipal Clerk and Treasurer rows (outside special/school districts, where a board treasurer
  // is a governing-body member) must never classify as governing-body members even when body_name
  // names a council or town board.
  if (
    unitKind !== 'special_district' &&
    unitKind !== 'school_district' &&
    (EXPLICIT_CITY_CLERK_OR_TREASURER_TITLE.test(title) ||
      MUNICIPAL_CLERK_OR_TREASURER_TITLE.test(title))
  ) {
    return null;
  }
  // County board supervisors never fill a city council seat.
  if (unitKind === 'city' && /\bcounty\s+(?:board\s+)?supervisors?\b/iu.test(title)) {
    return null;
  }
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
    unitKind === 'special_district' &&
    /\bhousing\s+authority\b/iu.test(named) &&
    !/\b(?:director|executive\s+director|manager|staff|employee|counsel|attorney)\b/iu.test(title)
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
  | 'board_of_health'
  | 'planning_and_zoning'
  | 'planning_board_associate'
  | 'zoning_board_of_appeals'
  | 'library_board'
  | 'police_commission'
  | 'fire_commission'
  | 'parks_and_recreation'
  | 'cemetery_commission'
  | 'police_fire_commission'
  | 'water_commission'
  | 'sewer_commission'
  | 'water_sewer_commission'
  | 'municipal_light_board'
  | 'public_works_board'
  | 'trust_funds_commission'
  | 'town_meeting_member'
  | 'town_justice'
  | 'village_justice'
  | 'local_justice'
  | 'county_judge';

const NON_PRINCIPAL_OFFICER =
  /\b(?:deputy|assistant|asst\.?|associate|under-?sheriff|undersheriff|chief\s+deputy|acting|interim|former|retired|candidate|elect|vacant|vacancy|pro\s+tem)\b/iu;

const PLANNING_BOARD_ASSOCIATE_TITLE =
  /\bplanning\s+board\s+(?:associate|alternate)(?:\s+member)?\b/iu;

/**
 * True when an office title or role carries a non-principal qualifier (`Deputy`, `Assistant`,
 * `Acting`, `Former`, etc.). Strips the constitutional elected office `Assistant Judge`
 * (Vt. Const. ch. II, § 50) and Massachusetts elected Planning Board Associate members before
 * testing so `Acting Assistant Judge` or `Assistant Clerk` remain rejected.
 */
function hasNonPrincipalOfficerQualifier(raw: string): boolean {
  const withoutAssistantJudge = raw.replace(/\bassistant\s+judges?\b/giu, '');
  if (!NON_PRINCIPAL_OFFICER.test(withoutAssistantJudge)) return false;
  if (
    PLANNING_BOARD_ASSOCIATE_TITLE.test(withoutAssistantJudge) &&
    !/\b(?:deputy|assistant|asst\.?|acting|interim|former|retired|candidate|elect|vacant|vacancy|pro\s+tem)\b/iu.test(
      withoutAssistantJudge,
    )
  ) {
    return false;
  }
  return true;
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
    'special-district-other',
  ]),
  treasurer: new Set([
    'county-treasurer',
    'city-officer',
    'township-officer',
    'special-district-other',
  ]),
  auditor: new Set(['county-clerk', 'county-row-other', 'city-officer', 'township-officer']),
  comptroller: new Set(['county-row-other', 'city-officer']),
  register_of_deeds: new Set(['county-row-other', 'county-clerk', 'city-officer']),
  clerk_recorder: new Set(['county-clerk', 'county-row-other']),
  clerk_treasurer: new Set([
    'county-clerk',
    'county-treasurer',
    'city-officer',
    'township-officer',
    'special-district-other',
  ]),
  county_clerk: new Set([
    'county-clerk',
    'city-officer',
    'township-officer',
    'special-district-other',
  ]),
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
  moderator: new Set(['township-officer', 'city-officer', 'special-district-other']),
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
  board_of_health: new Set(['township-officer', 'city-officer']),
  planning_and_zoning: new Set(['township-officer', 'city-officer']),
  planning_board_associate: new Set(['township-officer', 'city-officer']),
  zoning_board_of_appeals: new Set(['township-officer', 'city-officer']),
  library_board: new Set(['township-officer', 'city-officer']),
  police_commission: new Set(['township-officer', 'city-officer']),
  fire_commission: new Set(['township-officer', 'city-officer']),
  parks_and_recreation: new Set(['township-officer', 'city-officer']),
  cemetery_commission: new Set(['township-officer', 'city-officer']),
  police_fire_commission: new Set(['township-officer', 'city-officer']),
  water_commission: new Set(['township-officer', 'city-officer']),
  sewer_commission: new Set(['township-officer', 'city-officer']),
  water_sewer_commission: new Set(['township-officer', 'city-officer']),
  municipal_light_board: new Set(['township-officer', 'city-officer']),
  public_works_board: new Set(['township-officer', 'city-officer']),
  trust_funds_commission: new Set(['township-officer', 'city-officer']),
  town_meeting_member: new Set(['township-officer']),
  town_justice: new Set(['trial-judge', 'justice-of-the-peace']),
  village_justice: new Set(['trial-judge', 'justice-of-the-peace']),
  local_justice: new Set(['trial-judge', 'justice-of-the-peace']),
  county_judge: new Set(['trial-judge']),
};

/** Canonical elected officer families that legitimately sit on multi-seat boards or offices. */
const MULTI_SEAT_ROW_FAMILIES: ReadonlySet<CanonicalRowOfficerFamily> = new Set([
  'appraisal_district_director',
  'assessor',
  'assistant_judge',
  'auditor',
  'board_of_assessment_appeals',
  'board_of_finance',
  'board_of_health',
  'cemetery_commission',
  'checklist_supervisor',
  'city_judge',
  'constable',
  'county_judge',
  'elections_supervisor',
  'highway_superintendent',
  'justice_of_the_peace',
  'library_board',
  'lister',
  'local_justice',
  'municipal_light_board',
  'parks_and_recreation',
  'planning_and_zoning',
  'police_commission',
  'fire_commission',
  'police_fire_commission',
  'public_works_board',
  'sewer_commission',
  'town_justice',
  'trust_fund_trustee',
  'trust_funds_commission',
  'town_meeting_member',
  'village_justice',
  'water_commission',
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
    /^(?:(?:county|city|town(?:ship)?|village|municipal|plantation)\s+)?(?:clerk(?:\s+or\s+clerk)?|recorder)(?:\s+and\s+|\s*[-/]\s*|\s+)treasurer$/u,
    'clerk_treasurer',
  ],
  [
    /^(?:(?:county|city|town(?:ship)?|village|plantation)\s+)?(?:treasurer\s+or\s+clerk-treasurer|clerk\s+or\s+clerk-treasurer)$/u,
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

  // Assessor / Board of Assessors / Property Appraiser / PVA / Revenue Commissioner
  [
    /^(?:(?:county|parish|city|town(?:ship)?)\s+)?(?:(?:board\s+of\s+)?(?:tax\s+)?assessors?(?:\s+member)?|assessor\s+of\s+property|property\s+appraiser|property\s+valuation\s+administrator|pva|supervisor\s+of\s+assessments|chief\s+county\s+assessment\s+officer|commissioner\s+of\s+(?:the\s+)?revenue|revenue\s+commissioner)$/u,
    'assessor',
  ],

  // Tax Collector / Tax Commissioner
  [
    /^(?:(?:county|parish|city|town(?:ship)?|village(?:\s+district)?|plantation|district|borough|precinct)\s+)?(?:(?:tax\s+)?collector(?:\s+of\s+(?:taxes|revenue))?|tax\s+commissioner)$/u,
    'tax_collector',
  ],

  // Treasurer / County Trustee / Fiscal Officer / Collector-Treasurer
  [
    /^(?:(?:county|parish|city|town(?:ship)?|village(?:\s+district)?|plantation|district|borough|precinct)\s+)?(?:treasurer(?:\s*-\s*tax\s+collector|\s+and\s+tax\s+collector)?|collector(?:\s*-\s*|\s+and\s+)treasurer|fiscal\s+officer)$/u,
    'treasurer',
  ],

  // Auditor / Comptroller / Controller
  [
    /^(?:(?:county|city|town(?:ship)?|chief\s+city)\s+)?(?:board\s+of\s+)?auditors?(?:\s*-\s*controller|\s+and\s+controller)?$/u,
    'auditor',
  ],
  [/^(?:(?:county|city|town)\s+)?(?:comptroller|controller)$/u, 'comptroller'],

  // County / City / Town / Township / Plantation / Borough / District Clerk
  [
    /^(?:(?:county|city|town(?:ship)?|village(?:\s+district)?|plantation|borough|district|precinct)\s+clerk|clerk\s+of\s+(?:the\s+)?county\s+commission|clerk)$/u,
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
  [
    /^(?:(?:county|parish|city|town(?:ship)?)\s+)?(?:first\s+)?constables?(?:\s+member)?$/u,
    'constable',
  ],
  [/^(?:town\s+)?justices?\s+of\s+the\s+peace$/u, 'justice_of_the_peace'],
  [/^(?:(?:city|1st\s+city|2nd\s+city)\s+court\s+judge|city\s+judge)$/u, 'city_judge'],
  [/^city\s+marshal$/u, 'city_marshal'],
  [/^clerk\s+of\s+city\s+courts?$/u, 'city_court_clerk'],
  [/^(?:(?:1st|2nd)\s+)?parish\s+court\s+judge$/u, 'parish_court_judge'],
  [/^juvenile\s+court\s+judge$/u, 'juvenile_court_judge'],
  [/^family\s+court\s+judge$/u, 'family_court_judge'],
  [/^municipal\s+and\s+traffic\s+court\s+judge$/u, 'municipal_traffic_judge'],
  [
    /^(?:(?:town(?:\s+meeting)?|city|ward|village(?:\s+district)?|plantation|district|precinct)\s+)?moderator$/u,
    'moderator',
  ],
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
    /^(?:town(?:ship)?\s+)?(?:(?:highway|hwy|road)\s+(?:commissioners?|superintendent|surveyor)|commissioners?\s+of\s+(?:roads|highways)|superintendent\s+of\s+(?:highways|streets))$/u,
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
    /^(?:(?:town|city|borough)\s+)?(?:board\s+of\s+health|health\s+board)(?:\s+member)?$/u,
    'board_of_health',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?planning\s+board\s+(?:associate|alternate)(?:\s+member)?$/u,
    'planning_board_associate',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?(?:(?:town\s+)?plan(?:ning)?\s+(?:and\s+)?zoning|planning|zoning)(?:\s+(?:commission|board))?(?:\s+member)?$/u,
    'planning_and_zoning',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?zoning\s+board\s+of\s+appeals(?:\s+member)?$/u,
    'zoning_board_of_appeals',
  ],
  [
    /^(?:(?:town|city|borough|public|free\s+public|[a-z]+(?:\s+[a-z]+){0,3})\s+)?(?:library\s+(?:board(?:\s+of\s+(?:directors|trustees))?|trustees?(?:\s+member)?|directors?)|board\s+of\s+(?:public\s+)?library\s+(?:directors|trustees))(?:\s+member)?$/u,
    'library_board',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?(?:(?:parks?(?:\s+and\s+(?:recreation|playground))?|recreation(?:\s+and\s+parks?)?|playground(?:\s+and\s+recreation)?)\s+(?:commission(?:ers?)?|board|committee)(?:\s+(?:elected\s+)?member)?|(?:parks?(?:\s+and\s+recreation)?|recreation(?:\s+and\s+parks?)?)\s+commissioners?)$/u,
    'parks_and_recreation',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?cemetery\s+(?:commission(?:ers?)?|board|trustees?)(?:\s+member)?$/u,
    'cemetery_commission',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?(?:(?:board\s+of\s+)?(?:police\s+(?:and|or)\s+fire|fire\s+(?:and|or)\s+police)\s+commission(?:ers?)?|public\s+safety\s+commission)(?:\s+member)?$/u,
    'police_fire_commission',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?(?:board\s+of\s+)?police\s+commission(?:ers?)?(?:\s+member)?$/u,
    'police_commission',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?(?:board\s+of\s+)?fire\s+commission(?:ers?)?(?:\s+member)?$/u,
    'fire_commission',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?(?:board\s+of\s+)?(?:water\s+pollution\s+control\s+authority|(?:water(?:\s+and\s+|\s*-\s*|\s+)(?:sewer|wastewater)|sewer(?:\s+(?:and|or)\s+|\s*-\s*)water)\s+(?:commission(?:ers?)?|authority|advisory\s+board))(?:\s+(?:elected\s+)?member)?$/u,
    'water_sewer_commission',
  ],
  [
    /^(?:(?:town|city|borough|municipal)\s+)?(?:board\s+of\s+)?water\s+(?:commission(?:ers?)?|board|authority)(?:\s+member)?$/u,
    'water_commission',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?(?:board\s+of\s+)?(?:sewer|wastewater(?:\s+treatment)?)\s+(?:commission(?:ers?)?|board|authority)(?:\s+member)?$/u,
    'sewer_commission',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?(?:(?:board\s+of\s+)?(?:(?:municipal|electric)(?:\s+gas\s+and)?\s+)?light(?:\s+plant)?\s+(?:board|commission(?:ers?)?)(?:\s+(?:member|commissioner))?|(?:municipal|electric)\s+light\s+commissioners?(?:\s+member)?)$/u,
    'municipal_light_board',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?(?:(?:board|department)\s+of\s+public\s+works(?:\s+(?:board|commission))?|public\s+works\s+(?:board|commission(?:ers?)?))(?:\s+(?:member|commissioner))?$/u,
    'public_works_board',
  ],
  [
    /^(?:(?:town|city|borough)\s+)?(?:commissioners?\s+of\s+trust\s+funds?|trust\s+funds?\s+(?:commission(?:ers?)?|trustees?)|trustees?\s+of\s+trust\s+funds?)(?:\s+member)?$/u,
    'trust_funds_commission',
  ],
  [
    /^(?:(?:town\s+)?representative\s+)?town\s+meeting(?:\s+(?:members?|representatives?))?$/u,
    'town_meeting_member',
  ],

  // Justices of the peace and local trial court judges (strictly excluding Supreme Court, clerks,
  // and acting/associate qualifiers handled before cleaning)
  [
    /^(?:(?:county|precinct|town)\s+)?(?:justices?\s+of\s+the\s+peace|justice\s+court\s+judge)$/u,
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
  if (isFederalOfficeTitle(rawTitle) || hasNonPrincipalOfficerQualifier(rawTitle)) return null;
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
  if (
    officeFamily === 'police_fire_commission' &&
    (rowFamily === 'police_commission' || rowFamily === 'fire_commission')
  ) {
    return true;
  }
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
  if (stripped === 'marshal' && /\bcity\s+marshal\b/u.test(fullCleaned)) {
    return 'city_marshal';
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
    /^(?:(?:county|city|town(?:ship)?|village)\s+)?(?:clerk(?:\s+and\s+|\s*-\s*)auditor|auditor(?:\s+and\s+|\s*-\s*)clerk)$/u,
    ['county_clerk', 'auditor'],
  ],
  [
    /^(?:(?:county|city|town(?:ship)?|village|plantation)\s+)?treasurer(?:\s+and\s+|\s*-\s*)tax\s+collector$/u,
    ['treasurer', 'tax_collector'],
  ],
  [
    /^(?:(?:county|city|town(?:ship)?|village|plantation)\s+)?tax\s+collector(?:\s+and\s+|\s*-\s*)treasurer$/u,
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

const PARTY_STATE_COMMITTEE_TITLE =
  /\b(?:state\s+(?:central\s+|executive\s+|democratic\s+executive\s+|republican\s+executive\s+)?committee(?:man|woman|person|member)?|party\s+state\s+committee)\b/iu;
const PARTY_LEGISLATIVE_DISTRICT_COMMITTEE_TITLE =
  /\b(?:(?:senatorial|representative|delegate|congressional)\s+(?:district\s+)?(?:executive\s+)?committee|assembly\s+district\s+delegate|executive\s+board\s+member)\b/iu;
const PARTY_CONVENTION_DELEGATE_TITLE = /\b(?:state\s+)?convention\s+delegate\b/iu;
const PARTY_NATIONAL_COMMITTEE_TITLE =
  /\b(?:dnc|rnc|democratic\s+national\s+committee|republican\s+national\s+committee|national\s+committee(?:man|woman|person|member))\b/iu;
const PARTY_WARD_TOWNSHIP_TITLE =
  /^(?:(?:democratic|republican|libertarian|green)\s+)?(?:ward|township)\s+(?:or\s+(?:ward|township)\s+)?committee(?:man|woman|person|member|officer|chair(?:man|woman|person)?)\b/iu;
const PARTY_LOCAL_MUNICIPAL_COMMITTEE_TITLE =
  /\b(?:(?:city|town|ward|municipal|local)(?:\s*\/\s*(?:city|town|ward|municipal|local))*\s+committee\s+(?:(?:co-?)?chair(?:man|woman|person)?|member|officer)|municipal\s+(?:(?:vice\s+|co-?)?chair(?:man|woman|person)?|organization\s+leader))\b/iu;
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

type ParsedVtdRecordMeta = {
  readonly title: string;
  readonly districtKey: string | undefined;
  readonly vtdLabel: string;
  readonly t1: string;
  readonly t2: string;
  readonly t3: string;
  readonly placeClass: MunicipalPlaceClass | null;
  readonly base: string;
  readonly hasWard: boolean;
  readonly hasDistrict: boolean;
  readonly gender: 'male' | 'female' | 'neutral';
  readonly isLegacy2020: boolean;
  readonly romanPrefix: string | null;
  readonly strippedRomanPrefix: string | null;
};

const PARSED_VTD_RECORD_CACHE = new WeakMap<DirectoryOfficeRecord, ParsedVtdRecordMeta | null>();

function getParsedVtdRecordMeta(rec: DirectoryOfficeRecord): ParsedVtdRecordMeta | null {
  const cached = PARSED_VTD_RECORD_CACHE.get(rec);
  if (
    cached !== undefined &&
    (cached === null || (cached.title === rec.title && cached.districtKey === rec.district_key))
  ) {
    return cached;
  }
  const vtdLabel = extractVtdPrecinctLabel(rec.title);
  if (vtdLabel === null) {
    PARSED_VTD_RECORD_CACHE.set(rec, null);
    return null;
  }
  const t1 = precinctLabelTier1(vtdLabel);
  if (t1 === '') {
    PARSED_VTD_RECORD_CACHE.set(rec, null);
    return null;
  }
  const t2 = precinctLabelTier2(t1);
  const t3 = precinctLabelStripClass(t2);
  const romanPair = /^(.+?)\s+ii$/u.exec(t2);
  const romanPrefix = romanPair?.[1] ?? null;
  const strippedRomanPrefix =
    romanPrefix !== null ? precinctLabelStripClass(romanPrefix) || null : null;
  const hasWard = /\bward\b/u.test(t1);
  const meta: ParsedVtdRecordMeta = {
    title: rec.title,
    districtKey: rec.district_key,
    vtdLabel,
    t1,
    t2,
    t3,
    placeClass: extractMunicipalClass(t2),
    base: municipalBasePlaceName(vtdLabel),
    hasWard,
    hasDistrict: /\bdistrict\b/u.test(t1) && !hasWard,
    gender: partyGenderTag(rec.title),
    isLegacy2020: is2020VtdDistrict(rec.district_key),
    romanPrefix,
    strippedRomanPrefix,
  };
  PARSED_VTD_RECORD_CACHE.set(rec, meta);
  return meta;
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
  const rowGender = partyGenderTag(`${input.rawTitle} ${input.seat ?? ''}`);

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
    readonly t3: string;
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
    const meta = getParsedVtdRecordMeta(rec);
    if (meta === null) continue;
    if (meta.romanPrefix !== null) {
      romanPrefixes.add(meta.romanPrefix);
      if (meta.strippedRomanPrefix !== null) romanPrefixes.add(meta.strippedRomanPrefix);
    }
    if (meta.base !== '') {
      if (meta.placeClass !== null) {
        let set = vtdClassesByBase.get(meta.base);
        if (set === undefined) {
          set = new Set<MunicipalPlaceClass>();
          vtdClassesByBase.set(meta.base, set);
        }
        set.add(meta.placeClass);
      } else {
        const style = classlessStylesByBase.get(meta.base) ?? { ward: false, district: false };
        if (meta.hasWard) style.ward = true;
        if (meta.hasDistrict) style.district = true;
        classlessStylesByBase.set(meta.base, style);
      }
    }
    if (rowGender !== 'neutral' && meta.gender !== 'neutral' && rowGender !== meta.gender) continue;
    // Two different known municipal classes (e.g. borough vs township) never match at any tier.
    if (rowClass !== null && meta.placeClass !== null && rowClass !== meta.placeClass) continue;
    allCandidates.push({
      office,
      rec,
      vtdLabel: meta.vtdLabel,
      t1: meta.t1,
      t2: meta.t2,
      t3: meta.t3,
      placeClass: meta.placeClass,
      base: meta.base,
      hasWard: meta.hasWard,
      hasDistrict: meta.hasDistrict,
      isLegacy2020: meta.isLegacy2020,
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
      const tier3Matches = tier3Compatible.filter((c) => c.t3 === rowT3);
      if (tier3Matches.length === 1 && tier3Matches[0] !== undefined) {
        return precinctVtdResult(tier3Matches[0].office, tier3Matches[0].rec, input.seat);
      }
      if (tier3Matches.length > 1) return 'ambiguous';

      const rowT3Ward = precinctLabelSingleWard(rowT3);
      if (rowT3Ward !== '') {
        const wardMatches = tier3Compatible.filter(
          (c) => precinctLabelSingleWard(c.t3) === rowT3Ward,
        );
        if (wardMatches.length === 1 && wardMatches[0] !== undefined) {
          return precinctVtdResult(wardMatches[0].office, wardMatches[0].rec, input.seat);
        }
        if (wardMatches.length > 1) return 'ambiguous';
      }

      const tier3Dropped = uniqueOneSidedWardMatch(rowT3, tier3Compatible, (c) => c.t3);
      if (tier3Dropped === 'ambiguous') return 'ambiguous';
      if (tier3Dropped !== null) {
        return precinctVtdResult(tier3Dropped.office, tier3Dropped.rec, input.seat);
      }

      const rowT3WardOnly = precinctLabelWardOnly(rowT3);
      if (rowT3WardOnly !== null) {
        const singlePctInWard = tier3Compatible.filter(
          (c) => precinctLabelWardPrefix(c.t3) === rowT3WardOnly,
        );
        if (singlePctInWard.length === 1 && singlePctInWard[0] !== undefined) {
          return precinctVtdResult(singlePctInWard[0].office, singlePctInWard[0].rec, input.seat);
        }
      }

      // Safe Roman numeral fallback (`Bloomfield 1..4` <-> `BLOOMFIELD I..IV`, `Salem 3` <-> `SALEM III`):
      // multi-letter Roman numerals always convert; trailing `I` converts only when a sibling `II` exists.
      const rowRoman = precinctLabelRomanToArabic(rowT3, romanPrefixes);
      const romanMatches = tier3Compatible.filter(
        (c) => precinctLabelRomanToArabic(c.t3, romanPrefixes) === rowRoman,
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
            if (precinctNumbers(c.t3) !== '') return false;
            const cWords = precinctWordPart(c.t3);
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
          const cNums = precinctNumbers(c.t3);
          const cWords = precinctWordPart(c.t3);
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

const LEGISLATIVE_ORDINAL_TO_WORD: Readonly<Record<string, string>> = {
  '1st': 'first',
  '2nd': 'second',
  '3rd': 'third',
  '4th': 'fourth',
  '5th': 'fifth',
  '6th': 'sixth',
  '7th': 'seventh',
  '8th': 'eighth',
  '9th': 'ninth',
  '10th': 'tenth',
};

function normalizeLegislativeSeatLabel(raw: string): string {
  const withoutParens = raw
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\s*[—–-]\s*[^—–-]+\bcounty\s*$/iu, ' ');
  const cleaned = withoutParens
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/gu, ' and ')
    .replace(/[^a-z0-9\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\s+(?:female|male)$/u, '');
  if (cleaned === '') return '';
  const numMatch =
    /^(?:state\s+)?(?:senate|senatorial|house|representative|delegate|assembly)?\s*district\s+(?:no\s+)?0*(\d+[a-z]?)$/u.exec(
      cleaned,
    );
  if (numMatch?.[1] !== undefined) {
    return `district ${numMatch[1]}`;
  }
  const ordinalMatch =
    /^0*(\d+)(?:st|nd|rd|th)\s+(?:(?:state\s+)?(?:senate|senatorial|house|representative|delegate|assembly)\s+)?district$/u.exec(
      cleaned,
    );
  if (ordinalMatch?.[1] !== undefined) {
    return `district ${ordinalMatch[1]}`;
  }
  const tokens = cleaned
    .replace(/^(?:state\s+)?(?:senate|senatorial|house|assembly)\s+district\s+/u, '')
    .replace(/\s+district$/u, '')
    .split(' ')
    .filter((tok) => tok !== '' && tok !== 'the')
    .map((tok) => LEGISLATIVE_ORDINAL_TO_WORD[tok] ?? tok);
  return tokens.join(' ');
}

function officeTitleLegislativeSuffix(officeTitle: string): string | null {
  const commaIdx = officeTitle.indexOf(',');
  if (commaIdx === -1) return null;
  const suffix = officeTitle.slice(commaIdx + 1).trim();
  return suffix === '' ? null : suffix;
}

function isStatePartyChairRow(rawTitle: string): boolean {
  const cleaned = rawTitle.trim().replace(/\s+/gu, ' ');
  if (
    /\b(?:vice|deputy|assistant|associate|past|former|honorary|interim|acting)\b/iu.test(cleaned)
  ) {
    return false;
  }
  return /^(?:(?:state\s+)?(?:party\s+)?(?:co-?)?chair(?:man|woman|person)?)$/iu.test(cleaned);
}

type PartyTitleIndex = {
  readonly byExact: ReadonlyMap<string, readonly BodyOffice[]>;
  readonly byNormExact: ReadonlyMap<string, readonly BodyOffice[]>;
  readonly byWardCompact: ReadonlyMap<string, readonly BodyOffice[]>;
  readonly byCollapsed: ReadonlyMap<string, readonly BodyOffice[]>;
};

const PARTY_TITLE_INDEX_CACHE = new WeakMap<
  ReadonlyMap<string, DirectoryOfficeRecord>,
  WeakMap<readonly BodyOffice[], PartyTitleIndex>
>();

const COMBINED_COMMITTEE_RE = /\bcommitteeman\s+(?:or|and)\s+committeewoman\b/gu;
const WARD_PRECINCT_COMPACT_RE = /\bward\s+(\d+)\s+precinct\s+(\d+)\b/gu;
const COMMITTEE_GENDER_COLLAPSE_RE = /\bcommittee(?:man|woman|person)\b/gu;

function pushIndex(map: Map<string, BodyOffice[]>, key: string, office: BodyOffice): void {
  if (key === '') return;
  let list = map.get(key);
  if (list === undefined) {
    list = [];
    map.set(key, list);
  }
  list.push(office);
}

function getPartyTitleIndex(
  unitOffices: readonly BodyOffice[],
  partyOffices: readonly BodyOffice[],
  records: ReadonlyMap<string, DirectoryOfficeRecord>,
): PartyTitleIndex {
  let byUnit = PARTY_TITLE_INDEX_CACHE.get(records);
  if (byUnit === undefined) {
    byUnit = new WeakMap();
    PARTY_TITLE_INDEX_CACHE.set(records, byUnit);
  }
  const cached = byUnit.get(unitOffices);
  if (cached !== undefined) return cached;

  const byExact = new Map<string, BodyOffice[]>();
  const byNormExact = new Map<string, BodyOffice[]>();
  const byWardCompact = new Map<string, BodyOffice[]>();
  const byCollapsed = new Map<string, BodyOffice[]>();

  for (const o of partyOffices) {
    const rec = records.get(o.slug);
    if (rec === undefined) continue;
    if (rec.placeholder && o.officeTypeId !== 'party-precinct-committee') continue;
    pushIndex(byExact, rec.title, o);
    pushIndex(byNormExact, normalizeExactTitle(rec.title), o);
    const wardCompact = normalizePartyTitle(rec.title).replace(WARD_PRECINCT_COMPACT_RE, '$1-$2');
    pushIndex(byWardCompact, wardCompact, o);
    if (COMBINED_COMMITTEE_RE.test(wardCompact)) {
      COMBINED_COMMITTEE_RE.lastIndex = 0;
      pushIndex(byCollapsed, wardCompact.replace(COMBINED_COMMITTEE_RE, 'committeeperson'), o);
    }
    COMBINED_COMMITTEE_RE.lastIndex = 0;
  }

  const index: PartyTitleIndex = { byExact, byNormExact, byWardCompact, byCollapsed };
  byUnit.set(unitOffices, index);
  return index;
}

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
  const isStateUnit = input.unitOffices.some((o) =>
    /^party:[A-Z]{2}:state:/u.test(o.jurisdictionKey),
  );
  const isSlduUnit = input.unitOffices.some((o) =>
    /^party:[A-Z]{2}:sldu:/u.test(o.jurisdictionKey),
  );
  const isSldlUnit = input.unitOffices.some((o) =>
    /^party:[A-Z]{2}:sldl:/u.test(o.jurisdictionKey),
  );

  const isConventionDelegate = PARTY_CONVENTION_DELEGATE_TITLE.test(rawTitle);
  const isLegislativeDistrict =
    !isConventionDelegate && PARTY_LEGISLATIVE_DISTRICT_COMMITTEE_TITLE.test(rawTitle);
  const isNationalCommittee =
    !isConventionDelegate &&
    !isLegislativeDistrict &&
    PARTY_NATIONAL_COMMITTEE_TITLE.test(rawTitle);
  const isState =
    !isConventionDelegate &&
    !isLegislativeDistrict &&
    !isNationalCommittee &&
    PARTY_STATE_COMMITTEE_TITLE.test(rawTitle);
  const isWardTownship =
    !isConventionDelegate &&
    !isLegislativeDistrict &&
    !isNationalCommittee &&
    !isState &&
    PARTY_WARD_TOWNSHIP_TITLE.test(rawTitle);
  const isLocalMunicipal =
    !isConventionDelegate &&
    !isLegislativeDistrict &&
    !isNationalCommittee &&
    !isState &&
    !isWardTownship &&
    PARTY_LOCAL_MUNICIPAL_COMMITTEE_TITLE.test(rawTitle);
  const isPrecinct =
    !isConventionDelegate &&
    !isLegislativeDistrict &&
    !isNationalCommittee &&
    !isState &&
    !isWardTownship &&
    !isLocalMunicipal &&
    PARTY_PRECINCT_TITLE.test(rawTitle);
  const isCountyCommittee =
    !isConventionDelegate &&
    !isLegislativeDistrict &&
    !isNationalCommittee &&
    !isState &&
    !isWardTownship &&
    !isLocalMunicipal &&
    !isPrecinct &&
    PARTY_COUNTY_COMMITTEE_TITLE.test(rawTitle);
  const isStateOfficerRow =
    isStateUnit &&
    !isConventionDelegate &&
    !isLegislativeDistrict &&
    !isNationalCommittee &&
    !isState &&
    !isWardTownship &&
    !isLocalMunicipal &&
    !isPrecinct &&
    (isCountyCommittee ||
      /\b(?:chair(?:man|woman|person)?|vice\s+chair|secretary|treasurer|parliamentarian|officer|director|counsel|delegate|member|leader|president|alternate|caucus)\b/iu.test(
        rawTitle,
      ));
  if (
    !isConventionDelegate &&
    !isLegislativeDistrict &&
    !isNationalCommittee &&
    !isState &&
    !isWardTownship &&
    !isLocalMunicipal &&
    !isPrecinct &&
    !isCountyCommittee &&
    !isStateOfficerRow
  ) {
    return null;
  }

  const partyOffices = input.unitOffices.filter(
    (o) => o.officeTypeId === 'party-precinct-committee' || o.officeTypeId === 'party-committee',
  );
  if (partyOffices.length === 0) return { listed: 'no_office' };

  // Convention delegates on NH state representative district party units (`party:NH:sldl:...`).
  if (isConventionDelegate || isSldlUnit) {
    const delegateOffices = partyOffices.filter(
      (o) =>
        o.officeTypeId === 'party-committee' &&
        /\bstate\s+convention\s+delegate\b/iu.test(input.records?.get(o.slug)?.title ?? ''),
    );
    if (delegateOffices.length === 1 && delegateOffices[0] !== undefined) {
      return { slug: delegateOffices[0].slug, seat: input.seat };
    }
    if (isConventionDelegate) {
      return { listed: delegateOffices.length === 0 ? 'no_office' : 'seat_unknown' };
    }
  }

  // Standalone State Senate district party committee units (`party:<ST>:sldu:...`).
  if (isSlduUnit) {
    const isChairRow = isStatePartyChairRow(rawTitle) || /\b(?:co-?)?chair\b/iu.test(rawTitle);
    const matching = partyOffices.filter((o) => {
      if (o.officeTypeId !== 'party-committee') return false;
      const title = input.records?.get(o.slug)?.title ?? '';
      return isChairRow ? isPartyChairOfficeTitle(title) : !isPartyChairOfficeTitle(title);
    });
    if (matching.length === 1 && matching[0] !== undefined) {
      return { slug: matching[0].slug, seat: input.seat };
    }
    return { listed: matching.length === 0 ? 'no_office' : 'seat_unknown' };
  }

  // State party units (`party:<ST>:state:<party>`) with State Party Chair, statewide state
  // committee body, and optional per-SLDU / per-SLDL legislative district seat groups.
  if (isStateUnit) {
    const committeeOffices = partyOffices.filter((o) => o.officeTypeId === 'party-committee');
    const chairOffices = committeeOffices.filter((o) =>
      isPartyChairOfficeTitle(input.records?.get(o.slug)?.title ?? ''),
    );
    const slduSeatGroups = committeeOffices.filter((o) =>
      (input.records?.get(o.slug)?.district_key ?? '').includes(':sldu:'),
    );
    const sldlSeatGroups = committeeOffices.filter((o) =>
      (input.records?.get(o.slug)?.district_key ?? '').includes(':sldl:'),
    );
    const congressionalOffices = committeeOffices.filter((o) =>
      /\bcongressional\s+executive\s+committee\b/iu.test(input.records?.get(o.slug)?.title ?? ''),
    );
    const statewideBodyOffices = committeeOffices.filter((o) => {
      const rec = input.records?.get(o.slug);
      if (rec === undefined) return false;
      if (isPartyChairOfficeTitle(rec.title)) return false;
      const dk = rec.district_key ?? '';
      if (dk.includes(':sldu:') || dk.includes(':sldl:')) return false;
      if (/\bcongressional\s+executive\s+committee\b/iu.test(rec.title)) return false;
      return true;
    });

    if (
      isStatePartyChairRow(rawTitle) &&
      (input.seat === null || input.seat.trim() === '' || /^chair/iu.test(input.seat.trim()))
    ) {
      if (chairOffices.length === 1 && chairOffices[0] !== undefined) {
        return { slug: chairOffices[0].slug, seat: input.seat };
      }
    }

    if (/\bcongressional\s+executive\s+committee\b/iu.test(rawTitle)) {
      if (congressionalOffices.length === 1 && congressionalOffices[0] !== undefined) {
        return { slug: congressionalOffices[0].slug, seat: input.seat };
      }
      return { listed: congressionalOffices.length === 0 ? 'no_office' : 'seat_unknown' };
    }

    // Per-SLDL seat groups (RI Representative District Committee, WV Delegate Executive Committee,
    // AL Democratic State Executive Committee by House district, and CA ADEM Assembly District
    // Delegates & Executive Board).
    const wantsSldl =
      /\b(?:representative\s+district\s+committee|delegate\s+executive\s+committee|assembly\s+district\s+delegate|executive\s+board\s+member)\b/iu.test(
        rawTitle,
      ) ||
      (sldlSeatGroups.length > 0 &&
        (/\b(?:house|representative|delegate|assembly)\s+district\b/iu.test(rawTitle) ||
          /\b(?:house|representative|delegate|assembly)\s+district\b/iu.test(input.seat ?? '')));
    if (wantsSldl && sldlSeatGroups.length > 0) {
      const seatSource = input.seat ?? officeTitleLegislativeSuffix(rawTitle) ?? '';
      const normSeat = normalizeLegislativeSeatLabel(seatSource);
      const wantsExecBoard = /\bexecutive\s+board\b/iu.test(rawTitle);
      const wantsDelegate = /\bdelegate\b/iu.test(rawTitle) && !wantsExecBoard;
      if (normSeat !== '') {
        const sldlMatches = sldlSeatGroups.filter((o) => {
          const title = input.records?.get(o.slug)?.title ?? '';
          if (wantsExecBoard && !/\bexecutive\s+board\b/iu.test(title)) return false;
          if (wantsDelegate && /\bexecutive\s+board\b/iu.test(title)) return false;
          const suffix = officeTitleLegislativeSuffix(title);
          return suffix !== null && normalizeLegislativeSeatLabel(suffix) === normSeat;
        });
        if (sldlMatches.length === 1 && sldlMatches[0] !== undefined) {
          return { slug: sldlMatches[0].slug, seat: input.seat };
        }
      }
      return { listed: 'seat_unknown' };
    }

    // Per-SLDU seat groups (TX, MA, WV, TN, AL, CT state committees organized by State Senate district).
    const seatCandidate = input.seat ?? officeTitleLegislativeSuffix(rawTitle) ?? '';
    const isCongressionalOrCaucusSeat =
      /\b(?:congressional|caucus|dnc|rnc|national\s+committee|at-?large|cd\s*\d+|democrats|women|veterans|association|disabilities|county)\b/iu.test(
        seatCandidate,
      ) &&
      !/\b(?:senate|senatorial)\b/iu.test(seatCandidate) &&
      !/\bdistrict\s+\d+\s*\([^)]*county\)/iu.test(seatCandidate);
    if (
      slduSeatGroups.length > 0 &&
      seatCandidate.trim() !== '' &&
      !isNationalCommittee &&
      !isCongressionalOrCaucusSeat
    ) {
      const normSeat = normalizeLegislativeSeatLabel(seatCandidate);
      if (normSeat !== '') {
        const slduMatches = slduSeatGroups.filter((o) => {
          const title = input.records?.get(o.slug)?.title ?? '';
          const suffix = officeTitleLegislativeSuffix(title);
          return suffix !== null && normalizeLegislativeSeatLabel(suffix) === normSeat;
        });
        if (slduMatches.length === 1 && slduMatches[0] !== undefined) {
          return { slug: slduMatches[0].slug, seat: input.seat };
        }
      }
    }

    // Statewide state-committee / state-officer / DNC / caucus / CD rows fall onto the statewide
    // state-committee body office on `party:<ST>:state:<party>`.
    if (statewideBodyOffices.length === 1 && statewideBodyOffices[0] !== undefined) {
      return { slug: statewideBodyOffices[0].slug, seat: input.seat };
    }
    return { listed: statewideBodyOffices.length === 0 ? 'no_office' : 'seat_unknown' };
  }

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

  const titleIndex = getPartyTitleIndex(input.unitOffices, partyOffices, input.records);
  const rawTitleIsChair = isPartyChairTitle(rawTitle);

  for (const target of candidateTargets) {
    const normTarget = normalizeExactTitle(target);
    const wardCompactTarget = normalizePartyTitle(target).replace(
      WARD_PRECINCT_COMPACT_RE,
      '$1-$2',
    );
    const collapsedTarget = wardCompactTarget.replace(
      COMMITTEE_GENDER_COLLAPSE_RE,
      'committeeperson',
    );
    const matchedSet = new Set<BodyOffice>();
    const addEligible = (bucket: readonly BodyOffice[] | undefined): void => {
      if (bucket === undefined) return;
      for (const o of bucket) {
        if (matchedSet.has(o)) continue;
        const rec = input.records?.get(o.slug);
        if (rec === undefined) continue;
        if (
          o.officeTypeId === 'party-committee' &&
          isPartyChairOfficeTitle(rec.title) &&
          !rawTitleIsChair
        ) {
          continue;
        }
        if (
          hasVtdPrecinctOffices &&
          o.officeTypeId === 'party-precinct-committee' &&
          !isPerPrecinctPartyOffice(rec)
        ) {
          continue;
        }
        matchedSet.add(o);
      }
    };
    addEligible(titleIndex.byExact.get(target));
    if (normTarget !== '') addEligible(titleIndex.byNormExact.get(normTarget));
    addEligible(titleIndex.byWardCompact.get(wardCompactTarget));
    addEligible(titleIndex.byCollapsed.get(collapsedTarget));

    if (matchedSet.size === 1) {
      const matched = matchedSet.values().next().value;
      if (matched !== undefined) {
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
    const isViceChairRow = /\bvice[-\s]?chair(?:man|woman|person)?\b/iu.test(rawTitle);
    const isChairRow =
      !isViceChairRow && /\b(?:co-?)?chair(?:man|woman|person)?\b/iu.test(rawTitle);
    const isMemberRow = !isChairRow && (isViceChairRow || /\bmember\b/iu.test(rawTitle));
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
  | 'retained_expired'
  | 'non_person_name';

export type DirectorySampleCount = {
  readonly value: string;
  readonly count: number;
};

export type DirectoryReasonTitleLoss = {
  readonly reason: DirectoryDropReason;
  readonly title: string;
  readonly count: number;
};

export type DirectoryMatchTelemetry = {
  readonly directory: string;
  readonly rows: number;
  readonly holders: number;
  readonly placed: number;
  readonly held: number;
  readonly waitingForFirstDay: number;
  readonly canonicalRowPlaced: number;
  readonly unmatchedHolders: number;
  /** Fraction of holder rows placed (`0..1`), rounded to 4 decimals; `null` when `holders === 0`. */
  readonly matchRate: number | null;
  /** Holder rows arriving with a party label present. */
  readonly partyPrinted: number;
  /** Placed holdings that retained a party label. */
  readonly partyKept: number;
  readonly dropReasons: Readonly<Partial<Record<DirectoryDropReason, number>>>;
  /** Full per-reason and per-title loss breakdown (including rows without a matched unit; zero PII). */
  readonly lossesByReasonAndTitle: readonly DirectoryReasonTitleLoss[];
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
  held: number;
  waitingForFirstDay: number;
  canonicalRowPlaced: number;
  partyPrinted: number;
  partyKept: number;
  failedPrecinctLabels: number;
  dropReasons: Partial<Record<DirectoryDropReason, number>>;
  lossesByReasonAndTitle: Map<
    string,
    { readonly reason: DirectoryDropReason; readonly title: string; count: number }
  >;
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
        held: 0,
        waitingForFirstDay: 0,
        canonicalRowPlaced: 0,
        partyPrinted: 0,
        partyKept: 0,
        failedPrecinctLabels: 0,
        dropReasons: {},
        lossesByReasonAndTitle: new Map(),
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

  noteHeld(directory: string, by = 1): void {
    if (by <= 0) return;
    this.#entry(directory).held += by;
  }

  noteWaitingForFirstDay(directory: string, by = 1): void {
    if (by <= 0) return;
    this.#entry(directory).waitingForFirstDay += by;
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
    // Count EVERY dropped row by (reason, title) — including rows without a matched unit —
    // using sanitized office title labels only (never person names or quotes).
    const lossTitle = sanitizeTelemetrySample(row.office_title) ?? '(untitled)';
    const lossKey = `${reason}|${lossTitle.toLowerCase()}`;
    const existingLoss = entry.lossesByReasonAndTitle.get(lossKey);
    if (existingLoss === undefined) {
      entry.lossesByReasonAndTitle.set(lossKey, { reason, title: lossTitle, count: 1 });
    } else {
      existingLoss.count += 1;
    }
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
        const lossesByReasonAndTitle: DirectoryReasonTitleLoss[] = [
          ...stats.lossesByReasonAndTitle.values(),
        ].sort(
          (a, b) =>
            b.count - a.count ||
            (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0) ||
            (a.title < b.title ? -1 : a.title > b.title ? 1 : 0),
        );
        return {
          directory,
          rows: stats.rows,
          holders: stats.holders,
          placed: stats.placed,
          held: stats.held,
          waitingForFirstDay: stats.waitingForFirstDay,
          canonicalRowPlaced: stats.canonicalRowPlaced,
          unmatchedHolders,
          matchRate,
          partyPrinted: stats.partyPrinted,
          partyKept: stats.partyKept,
          ...(stats.failedPrecinctLabels > 0
            ? { failedPrecinctLabels: stats.failedPrecinctLabels }
            : {}),
          dropReasons: { ...stats.dropReasons },
          lossesByReasonAndTitle,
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

// ---------------------------------------------------------------------------------------------
// 5. Connecticut single-seat municipal office order-of-trust hold rule

/** Source precedence for Connecticut single-seat municipal offices (highest to lowest). */
export type CtOneSeatSourceKind =
  'special_election' | 'ct_opm_ceos' | 'certified_result' | 'ct_sots_register';

export const CT_ONE_SEAT_SOURCE_RANK: Readonly<Record<CtOneSeatSourceKind, number>> = {
  special_election: 4,
  ct_opm_ceos: 3,
  certified_result: 2,
  ct_sots_register: 1,
};

/** Returns the numeric trust rank for a Connecticut single-seat municipal office source. */
export function ctOneSeatTrustRank(kind: CtOneSeatSourceKind): number {
  return CT_ONE_SEAT_SOURCE_RANK[kind];
}

export type CtOneSeatHoldInput = {
  /** Candidate/holder from the incoming CT Register (or lower-trust) row. */
  readonly candidate: { readonly first: string | null; readonly last: string | null };
  /** Source kind of the incoming row (typically `ct_sots_register`). */
  readonly candidateSource: CtOneSeatSourceKind;
  /** Authoritative holder from a certified result, OPM CEO list, or later special election. */
  readonly authoritative?: {
    readonly first: string | null;
    readonly last: string | null;
    readonly source: CtOneSeatSourceKind;
    readonly asOf: string | null;
  } | null;
  /** Known prior-cycle winners (e.g. 2023 winners) who lost in the 2025 election for this seat. */
  readonly defeatedPriorWinners?: readonly {
    readonly first: string | null;
    readonly last: string | null;
  }[];
};

export type CtOneSeatHoldDecision =
  | { readonly hold: false }
  | {
      readonly hold: true;
      readonly reason:
        | 'defeated_prior_winner'
        | 'superseded_by_official_result'
        | 'superseded_by_higher_trust_source';
    };

/**
 * Evaluates whether a Connecticut single-seat municipal office row from an older or lower-trust
 * source (such as the State Register) must be held so it never overwrites a certified November 4,
 * 2025 winner, a newer OPM CEO listing, or a later special election winner, and never reinstates
 * a 2023 winner who lost in 2025.
 */
export function shouldHoldCtRegisterOneSeatRow(input: CtOneSeatHoldInput): CtOneSeatHoldDecision {
  const candidateKey = nameKey(input.candidate.first, input.candidate.last);

  if (candidateKey !== null && input.defeatedPriorWinners !== undefined) {
    const isDefeatedPriorWinner = input.defeatedPriorWinners.some(
      (prior) => nameKey(prior.first, prior.last) === candidateKey,
    );
    if (isDefeatedPriorWinner && input.candidateSource === 'ct_sots_register') {
      return { hold: true, reason: 'defeated_prior_winner' };
    }
  }

  const auth = input.authoritative;
  if (auth === undefined || auth === null) return { hold: false };

  const authKey = nameKey(auth.first, auth.last);
  if (candidateKey !== null && authKey !== null && candidateKey === authKey) {
    return { hold: false };
  }

  if (ctOneSeatTrustRank(auth.source) > ctOneSeatTrustRank(input.candidateSource)) {
    return {
      hold: true,
      reason:
        auth.source === 'certified_result'
          ? 'superseded_by_official_result'
          : 'superseded_by_higher_trust_source',
    };
  }

  return { hold: false };
}

export { buildWinnerSeatIndex, wardFromWinner } from './lost-office-remap.ts';
export type { WinnerSeatIndex, WinnerWardCandidateOffice } from './lost-office-remap.ts';
