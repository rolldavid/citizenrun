// Colorado's results contest map (08 section 8.4 rule 4): the contest names of the Secretary of
// State's Clarity detail exports (`co-sos-results`) placed on offices through the state's filing
// contest map. Each rule rewrites one family of Clarity contest names into the Office and District
// cells the candidate lists write, then the filing map places the row; a name no rule rewrites is
// left to the contest inventory (null here).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { isSubUnitDistrictKey } from '../../../lib/district-keys.ts';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/co-sos/contest-map.ts';
import { ordinal } from '../../../filings/adapters/ks-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { isTermEndBeyondReaderFloor } from '../../../stages/derive/local-term-hold.ts';
import type { ContestTally } from '../types.ts';
import { senateSeatOfYear } from './senate.ts';

/** Trailing party label Clarity appends to primary contests (` - Democratic Party`, ` - REP`). */
const CLARITY_PARTY_SUFFIX =
  /\s*-\s*(?:(?:democratic|republican|libertarian|green|american constitution|unity|approval voting)\s+party|dem|rep|lib|lbr|grn)$/u;

function stripCoParty(contestName: string): string {
  return normaliseOfficeText(contestName).replace(CLARITY_PARTY_SUFFIX, '').trim();
}

/** One family of contest names: its test over the normalised name and the cells it becomes. */
export type ResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly cells: (m: RegExpExecArray) => { office: string; district: string | null };
};

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function group(m: RegExpExecArray, name: string): string | null {
  return m.groups?.[name] ?? null;
}

/** `- Congressional District 5` or `- At Large` after a statewide board's name. */
const BOARD_SEAT = String.raw`(?: - (?:congressional district (?<number>\d{1,2})|(?<large>at large)))?`;

export const CO_RESULTS_CONTEST_RULES: readonly ResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx('united states senator'),
    cells: () => ({ office: 'US Senate', district: null }),
  },
  {
    id: 'us-house',
    test: rx(
      String.raw`(?:representative to the \d{2,3}(?:st|nd|rd|th) united states congress|united states representative) - district (?<number>\d{1,2})`,
    ),
    cells: (m) => ({ office: 'US House of Representatives', district: group(m, 'number') }),
  },
  {
    // The ticket is one contest; it is the governor's office.
    id: 'governor',
    test: rx('governor(?:/lieutenant governor)?'),
    cells: () => ({ office: 'Governor', district: null }),
  },
  {
    id: 'statewide',
    test: rx('(?<office>secretary of state|state treasurer|attorney general)'),
    cells: (m) => ({ office: group(m, 'office') ?? '', district: null }),
  },
  {
    id: 'state-board-of-education',
    test: rx(`state board of education member${BOARD_SEAT}`),
    cells: (m) => ({
      office: 'State Board of Education',
      district: group(m, 'large') ?? group(m, 'number'),
    }),
  },
  {
    id: 'university-regent',
    test: rx(`regent of the university of colorado${BOARD_SEAT}`),
    cells: (m) => ({
      office: 'University of Colorado Board of Regents',
      district: group(m, 'large') ?? group(m, 'number'),
    }),
  },
  {
    id: 'state-senate',
    test: rx(String.raw`state senator - district (?<number>\d{1,3})`),
    cells: (m) => ({ office: 'State Senate', district: group(m, 'number') }),
  },
  {
    id: 'state-house',
    test: rx(String.raw`state representative - district (?<number>\d{1,3})`),
    cells: (m) => ({ office: 'State House of Representatives', district: group(m, 'number') }),
  },
  {
    id: 'rtd-director',
    test: rx(String.raw`regional transportation district director - district (?<letter>[a-z])`),
    cells: (m) => ({ office: 'RTD Board of Directors', district: group(m, 'letter') }),
  },
];

/** The first rule whose test matches the contest name (with any primary party tail removed), with its match; null when none does. */
export function coResultsRuleOf(
  contestName: string,
): { rule: ResultsContestRule; match: RegExpExecArray } | null {
  const text = stripCoParty(contestName);
  for (const rule of CO_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) return { rule, match };
  }
  return null;
}

function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const real = offices.filter((office) => !office.placeholder);
  const [only] = real;
  if (real.length === 1 && only !== undefined) return only.slug;
  const dated = real.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

const CO_COUNTY_ROLES: Readonly<
  Record<string, { readonly officeTypeId: string; readonly suffix: string }>
> = {
  'clerk and recorder': { officeTypeId: 'county-clerk', suffix: 'clerk and recorder' },
  'clerk & recorder': { officeTypeId: 'county-clerk', suffix: 'clerk and recorder' },
  treasurer: { officeTypeId: 'county-treasurer', suffix: 'treasurer' },
  assessor: { officeTypeId: 'county-assessor', suffix: 'assessor' },
  sheriff: { officeTypeId: 'sheriff', suffix: 'sheriff' },
  coroner: { officeTypeId: 'county-row-other', suffix: 'coroner' },
  surveyor: { officeTypeId: 'county-row-other', suffix: 'surveyor' },
};

const CO_COUNTY_ROW =
  /^(?:(?<county>(?!county\b).+?) county |county )?(?<role>clerk (?:and|&) recorder|treasurer|assessor|sheriff|coroner|surveyor)$/u;

const CO_DISTRICT_ATTORNEY =
  /^district attorney(?:\s*-\s*|,?\s+)(?:(?<ord>\d{1,2})(?:st|nd|rd|th) judicial district|judicial district (?<num>\d{1,2}))$/u;

const CO_COUNTY_COMMISSIONER =
  /^(?:(?<county>(?!county\b).+?) )?(?:county )?(?:commissioner|board of county commissioners)(?:(?:\s*-\s*|,?\s+)(?:(?:district|dist\.?) 0*(?<dist>\d{1,2})|(?<atlarge>at[- ]large)))?$/u;

const CO_MUNICIPAL_MAYOR =
  /^(?:mayor(?:\s*-\s*|,?\s+)(?<kindA>city|town) of (?<placeA>.+?)|(?<kindB>city|town) of (?<placeB>.+?),?\s+mayor)$/u;

const CO_MUNICIPAL_OFFICER =
  /^(?<kind>city|town) of (?<place>.+?)\s+(?<role>clerk|treasurer|auditor)$/u;

const CO_MUNICIPAL_COUNCIL =
  /^(?<kind>city|town) of (?<place>.+?)\s+(?:(?<body>council(?: ?member)?|city council(?: ?member)?|town council(?: ?member)?|board of trustees|trustees?))(?:(?:\s*-\s*|,?\s+)(?:(?<unitType>district|ward) 0*(?<num>\d{1,2})|(?<roman>ward (?:i|ii|iii|iv|v|vi))|(?<atlarge>at[- ]large)))?$/u;

function coCountyJurisdiction(
  named: string | undefined,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const rawCounty = (named ?? row.jurisdiction_text ?? '').trim().replace(/\s+county$/iu, '');
  if (rawCounty === '') return null;
  const wanted = normaliseOfficeText(`${rawCounty} county`);
  const counties = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && normaliseOfficeText(unit.name) === wanted,
  );
  return counties.length === 1 ? (counties[0] ?? null) : null;
}

function coCityJurisdiction(
  place: string,
  kind: string,
  parse: ParseContext,
): ContestJurisdiction | null {
  const clean = normaliseOfficeText(place).replace(/\s+(?:city|town)$/u, '');
  if (clean === '') return null;
  const exact = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && normaliseOfficeText(unit.name) === `${clean} ${kind}`,
  );
  if (exact.length === 1) return exact[0] ?? null;
  const fallback = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'city' &&
      (normaliseOfficeText(unit.name) === `${clean} city` ||
        normaliseOfficeText(unit.name) === `${clean} town`),
  );
  return fallback.length === 1 ? (fallback[0] ?? null) : null;
}

function resolveCoDistrictAttorney(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const m = CO_DISTRICT_ATTORNEY.exec(text);
  if (m === null) return null;
  const raw = m.groups?.['ord'] ?? m.groups?.['num'] ?? '';
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1 || n > 23) return null;
  const expected = normaliseOfficeText(`District Attorney, ${ordinal(n)} Judicial District`);
  return pickOne(
    parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.officeTypeId === 'district-attorney' &&
        normaliseOfficeText(office.title) === expected,
    ),
    row,
    parse,
  );
}

function resolveCoDenverClerk(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  if (
    text !== 'denver clerk and recorder' &&
    text !== 'denver clerk & recorder' &&
    !(
      (text === 'clerk and recorder' || text === 'clerk & recorder') &&
      normaliseOfficeText(row.jurisdiction_text ?? '') === 'denver'
    )
  ) {
    return null;
  }
  return pickOne(
    parse.offices.filter(
      (o) =>
        !o.placeholder &&
        o.officeTypeId === 'county-clerk' &&
        normaliseOfficeText(o.title) === 'denver clerk and recorder',
    ),
    row,
    parse,
  );
}

function resolveCoCountyRow(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const m = CO_COUNTY_ROW.exec(text);
  if (m === null) return null;
  const role = CO_COUNTY_ROLES[m.groups?.['role'] ?? ''];
  const county = coCountyJurisdiction(m.groups?.['county'], row, parse);
  if (role === undefined || county === null) return null;
  const expectedTitle = `${normaliseOfficeText(county.name)} ${role.suffix}`;
  return pickOne(
    parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === county.key &&
        office.officeTypeId === role.officeTypeId &&
        normaliseOfficeText(office.title) === expectedTitle,
    ),
    row,
    parse,
  );
}

function resolveCoCountyCommissioner(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const m = CO_COUNTY_COMMISSIONER.exec(text);
  if (m === null) return null;
  const county = coCountyJurisdiction(m.groups?.['county'], row, parse);
  if (county === null) return null;
  const countyName = normaliseOfficeText(county.name);
  const dist = m.groups?.['dist'];
  if (dist !== undefined) {
    const num = String(Number(dist));
    const expected = `${countyName} commissioner, district ${num}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission' &&
          (normaliseOfficeText(office.title) === expected ||
            office.districtKey.endsWith(`:district-${num}`)),
      ),
      row,
      parse,
    );
  }
  const atLarge = m.groups?.['atlarge'] !== undefined;
  const expectedTitles = atLarge
    ? new Set([
        `${countyName} commissioner, at large`,
        `${countyName} board of county commissioners`,
      ])
    : new Set([`${countyName} board of county commissioners`]);
  return pickOne(
    parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === county.key &&
        office.officeTypeId === 'county-commission' &&
        expectedTitles.has(normaliseOfficeText(office.title)),
    ),
    row,
    parse,
  );
}

function resolveCoMunicipal(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const mayor = CO_MUNICIPAL_MAYOR.exec(text);
  if (mayor !== null) {
    const place = mayor.groups?.['placeA'] ?? mayor.groups?.['placeB'] ?? '';
    const kind = mayor.groups?.['kindA'] ?? mayor.groups?.['kindB'] ?? '';
    const unit = coCityJurisdiction(place, kind, parse);
    if (unit === null) return null;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'mayor',
      ),
      row,
      parse,
    );
  }
  const officer = CO_MUNICIPAL_OFFICER.exec(text);
  if (officer !== null) {
    const place = officer.groups?.['place'] ?? '';
    const kind = officer.groups?.['kind'] ?? '';
    const role = officer.groups?.['role'] ?? '';
    const unit = coCityJurisdiction(place, kind, parse);
    if (unit === null || role === '') return null;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'city-officer' &&
          normaliseOfficeText(office.title).endsWith(` ${role}`),
      ),
      row,
      parse,
    );
  }
  const council = CO_MUNICIPAL_COUNCIL.exec(text);
  if (council === null) return null;
  const place = council.groups?.['place'] ?? '';
  const kind = council.groups?.['kind'] ?? '';
  const body = council.groups?.['body'] ?? '';
  const unit = coCityJurisdiction(place, kind, parse);
  if (unit === null) return null;
  const unitName = normaliseOfficeText(unit.name);
  const unitType = council.groups?.['unitType'];
  const num = council.groups?.['num'];
  const roman = council.groups?.['roman'];
  const atLarge = council.groups?.['atlarge'] !== undefined;
  if (unitType !== undefined && num !== undefined) {
    const label = `${unitType} ${String(Number(num))}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'city-council' &&
          normaliseOfficeText(office.title).endsWith(`, ${label}`),
      ),
      row,
      parse,
    );
  }
  if (roman !== undefined) {
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'city-council' &&
          normaliseOfficeText(office.title).endsWith(`, ${roman}`),
      ),
      row,
      parse,
    );
  }
  if (atLarge) {
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'city-council' &&
          normaliseOfficeText(office.title) === `${unitName} council, at large`,
      ),
      row,
      parse,
    );
  }
  const expected = body.includes('trustee')
    ? `${unitName} board of trustees`
    : `${unitName} council`;
  return pickOne(
    parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === unit.key &&
        office.officeTypeId === 'city-council' &&
        normaliseOfficeText(office.title) === expected,
    ),
    row,
    parse,
  );
}

function foldDiacritics(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/gu, '');
}

/**
 * Canonical key for matching Colorado school district names across Clarity ballot spellings and
 * Census unit names: folds diacritics (`Cañon` -> `canon`), removes `No.` / `#`, collapses
 * alphanumeric designation hyphens/spaces (`RE-1J` / `RE 1J` / `RE1J`, `29-J` / `29J`,
 * `26-JT` / `26 JT` / `26JT`), and collapses whitespace.
 */
export function normalizeCoSchoolDistrictKey(raw: string): string {
  const base = normaliseOfficeText(foldDiacritics(raw))
    .replace(/\b(?:no\.?|number)\s+/gu, '')
    .replace(/#/gu, ' ')
    .replace(/\bschool district(?:\s*-\s*)/gu, 'school district ')
    .replace(/\s+/gu, ' ')
    .trim();
  return base
    .replace(/\b(re|r|rj|rd|c)\s*-\s*(\d+[a-z]*(?:-[a-z]+)?)\b/gu, '$1$2')
    .replace(/\b(re|r|rj|rd|c)\s+(\d+[a-z]*(?:-[a-z]+)?)\b/gu, '$1$2')
    .replace(/\b(\d+)\s*-\s*(j|jt|jtr|r)\b/gu, '$1$2')
    .replace(/\b(\d+)\s+(j|jt|jtr|r)\b/gu, '$1$2')
    .replace(/\b(jt)\s*-\s*(r|\d+)\b/gu, '$1$2')
    .replace(/\b(re|r|rj|rd|c)(\d+)\s*-\s*(j|jt|r)\b/gu, '$1$2$3')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Explicit alias table mapping differing Colorado Clarity ballot district names to the canonical
 * Census unit names in our inventory. Keys are normalized via `normalizeCoSchoolDistrictKey`.
 */
export const CO_SCHOOL_DISTRICT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'adams 12 five star school district': 'Adams 12 Five Star Schools',
  'adams 12 five star schools': 'Adams 12 Five Star Schools',
  'aguilar school district re6': 'Aguilar Reorganized School District 6',
  'arapahoe county school district 6 littleton public schools': 'Littleton School District 6',
  'arriba-flagler school district 20': 'Arriba-Flagler School District C-20',
  'brighton school district 27j': 'School District 27J',
  'center consolidated school district 26jt': 'Center School District 26-JT',
  'delta county school district': 'Delta County School District 50J',
  'denver public schools': 'Denver County School District 1',
  'dolores county school district re2j': 'Dolores County School District RE-2',
  'douglas county': 'Douglas County School District RE-1',
  'douglas county school district': 'Douglas County School District RE-1',
  'eagle county school district re50j': 'Eagle County School District RE 50',
  'el paso county school district 49': 'School District 49',
  'elizabeth school district c1': 'Elizabeth School District',
  'englewood school district': 'Englewood School District 1',
  'florence school district re2': 'Fremont School District RE-2',
  'fountain-fort carson school district 8': 'Fountain School District 8',
  'huerfano re1 school district': 'Huerfano School District RE-1',
  'miami-yoder school district jt60': 'Miami-Yoder School District 60-JT',
  'morgan county school district re3': 'Fort Morgan School District RE-3',
  'peetz plateau school district re5': 'Plateau School District RE-5',
  'platte canyon school district re1': 'Platte Canyon School District 1',
  'prairie school district re11j': 'Prairie School District RE-11',
  'primero school district re2': 'Primero Reorganized School District 2',
  'pueblo school district 60': 'Pueblo City School District 60',
  'pueblo school district 70': 'Pueblo County School District 70',
  're1 valley school district': 'Valley School District RE-1',
  'salida school district r32j': 'Salida School District R-32',
  'weld county school district 6': 'Greeley School District 6',
  'weld county school district re10j': 'Briggsdale School District RE-10',
  'weld county school district re4': 'Windsor School District RE-4',
  'weld county school district re5j': 'Johnstown-Milliken School District RE-5J',
  'weld re8 school district': 'Weld County School District RE-8',
  'westminster public schools': 'Westminster Public School District',
});

/** Parsed structure of one Colorado Clarity school-board contest title. */
export type ParsedCoSchoolBoardTitle = {
  readonly rawDistrict: string;
  readonly canonicalDistrict: string;
  readonly normalizedDistrictKey: string;
  readonly role: string | null;
  readonly seatLabel: string | null;
  readonly seatKey: string | null;
  readonly atLarge: boolean;
  readonly termYears: 2 | 4 | null;
};

const CO_SCHOOL_TERM_TAIL_RE =
  /(?:\s*-\s*|\s*\(\s*|\s+)(?<years>2|4|two|four)[-\s]+year\s+term\)?\s*$/iu;

const CO_SCHOOL_AT_LARGE_TAIL_RE = /(?:\s*-\s*|,?\s+)(?<atlarge>at[- ]large)\s*$/iu;

const CO_SCHOOL_SEAT_TAIL_RE =
  /(?:\s*-\s*|,?\s+)(?:director\s+)?district\s+(?<seat>[1-9]\d?|[a-z]|(?:ix|iv|v?i{1,3}|x)|north|south|east|west)\s*$/iu;

const CO_SCHOOL_ROLE_TAIL_RE =
  /\s+(?<role>board of education school directors?|board of education directors?|board of education|board of directors?|office of school directors?|school board directors?|school board members?|school directors?|board directors?|board members?|directors?)\s*$/iu;

function parseCoTermYearsWord(raw: string | undefined): 2 | 4 | null {
  if (raw === undefined) return null;
  const low = raw.toLowerCase();
  if (low === '2' || low === 'two') return 2;
  if (low === '4' || low === 'four') return 4;
  return null;
}

function formatCoSeatLabel(seat: string): { readonly label: string; readonly key: string } {
  const trimmed = seat.trim();
  if (/^\d+$/u.test(trimmed)) {
    const n = String(Number(trimmed));
    return { label: `District ${n}`, key: n };
  }
  if (/^(?:ix|iv|v?i{1,3}|x)$/iu.test(trimmed)) {
    return { label: `District ${trimmed.toUpperCase()}`, key: trimmed.toLowerCase() };
  }
  if (trimmed.length === 1) {
    return { label: `District ${trimmed.toUpperCase()}`, key: trimmed.toLowerCase() };
  }
  const titled = trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
  return { label: `District ${titled}`, key: trimmed.toLowerCase() };
}

/**
 * Parses a Colorado Clarity school-board contest title into its district name, canonical alias,
 * role phrase, director-district seat label, at-large flag, and explicit 2- or 4-year term length.
 * Returns null when the title does not name a school-board contest.
 */
export function parseCoSchoolBoardTitle(contestName: string): ParsedCoSchoolBoardTitle | null {
  let rest = stripCoParty(contestName).replace(/([a-z0-9])-\s+/gu, '$1 - ');
  if (rest === '') return null;

  let termYears: 2 | 4 | null = null;
  let atLarge = false;
  let seatLabel: string | null = null;
  let seatKey: string | null = null;

  // Peel trailing term, at-large, and director-district clauses in any order.
  for (let i = 0; i < 4; i += 1) {
    const termMatch = CO_SCHOOL_TERM_TAIL_RE.exec(rest);
    if (termMatch !== null) {
      termYears ??= parseCoTermYearsWord(termMatch.groups?.['years']);
      rest = rest.slice(0, termMatch.index).trim();
      continue;
    }
    const atLargeMatch = CO_SCHOOL_AT_LARGE_TAIL_RE.exec(rest);
    if (atLargeMatch !== null) {
      atLarge = true;
      rest = rest.slice(0, atLargeMatch.index).trim();
      continue;
    }
    const seatMatch = CO_SCHOOL_SEAT_TAIL_RE.exec(rest);
    if (seatMatch?.groups?.['seat'] !== undefined) {
      const formatted = formatCoSeatLabel(seatMatch.groups['seat']);
      seatLabel = formatted.label;
      seatKey = formatted.key;
      rest = rest.slice(0, seatMatch.index).trim();
      continue;
    }
    break;
  }

  let role: string | null = null;
  const roleMatch = CO_SCHOOL_ROLE_TAIL_RE.exec(rest);
  if (roleMatch?.groups?.['role'] !== undefined) {
    role = roleMatch.groups['role'].trim();
    rest = rest.slice(0, roleMatch.index).trim();
  }

  if (rest === '') return null;

  const normKey = normalizeCoSchoolDistrictKey(rest);
  const aliased = CO_SCHOOL_DISTRICT_ALIASES[normKey];
  const looksLikeSchoolDistrict =
    /\bschool district\b|\bpublic schools\b|\bfive star schools\b/u.test(normKey) ||
    aliased !== undefined;
  if (!looksLikeSchoolDistrict) return null;

  // Bare district names with no role phrase are accepted only when they match a known school
  // district pattern or alias and are not ballot measures (bonds, mill levies, questions).
  if (role === null) {
    if (/\b(?:bond|mill|levy|question|issue|measure|override|tax)\b/iu.test(contestName)) {
      return null;
    }
    if (aliased === undefined && !/\bschool district\b/u.test(normKey)) return null;
  }

  const canonicalDistrict = aliased ?? rest;
  const normalizedDistrictKey = normalizeCoSchoolDistrictKey(canonicalDistrict);
  return {
    rawDistrict: rest,
    canonicalDistrict,
    normalizedDistrictKey,
    role,
    seatLabel: seatLabel ?? (atLarge ? 'At Large' : null),
    seatKey,
    atLarge,
    termYears,
  };
}

/** Resolved Colorado school-board match preserving the director-district seat label on whole-board offices. */
export type ResolvedCoSchoolBoardMatch = {
  readonly officeSlug: string;
  readonly seatLabel: string | null;
  readonly termYears: 2 | 4 | null;
  readonly districtName: string;
};

function findCoSchoolJurisdiction(
  parsed: ParsedCoSchoolBoardTitle,
  parse: ParseContext,
): ContestJurisdiction | null {
  const exactNorm = normaliseOfficeText(foldDiacritics(parsed.canonicalDistrict));
  const exact = parse.jurisdictions.filter(
    (u) =>
      u.kind === 'school_district' && normaliseOfficeText(foldDiacritics(u.name)) === exactNorm,
  );
  if (exact.length === 1) return exact[0] ?? null;
  const byKey = parse.jurisdictions.filter(
    (u) =>
      u.kind === 'school_district' &&
      normalizeCoSchoolDistrictKey(u.name) === parsed.normalizedDistrictKey,
  );
  return byKey.length === 1 ? (byKey[0] ?? null) : null;
}

/**
 * Resolves a Colorado Clarity school-board contest title onto its office slug, with whole-board
 * fallback when the inventory models the board as one multi-seat office instead of separate
 * per-director-district offices (preserving the director district as `seatLabel`).
 */
export function resolveCoSchoolBoardMatch(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedCoSchoolBoardMatch | null {
  const parsed = parseCoSchoolBoardTitle(text);
  if (parsed === null) return null;
  const unit = findCoSchoolJurisdiction(parsed, parse);
  if (unit === null) return null;

  const boardOffices = parse.offices.filter(
    (o) => !o.placeholder && o.jurisdictionKey === unit.key && o.officeTypeId === 'school-board',
  );
  if (boardOffices.length === 0) return null;

  if (parsed.seatKey !== null) {
    const seatKey = parsed.seatKey;
    const exactSeat = pickOne(
      boardOffices.filter(
        (o) =>
          o.districtKey.endsWith(`:district-${seatKey}`) ||
          normaliseOfficeText(o.title).endsWith(`, district ${seatKey}`),
      ),
      row,
      parse,
    );
    if (exactSeat !== null) {
      return {
        officeSlug: exactSeat,
        seatLabel: parsed.seatLabel,
        termYears: parsed.termYears,
        districtName: unit.name,
      };
    }
    // Whole-board fallback: when our inventory has one whole-board office (rather than separate
    // per-director-district offices), place the winner on the board and keep the director district
    // as the seat label.
    const subUnitOffices = boardOffices.filter((o) => isSubUnitDistrictKey(o.districtKey));
    if (subUnitOffices.length === 0) {
      const whole = pickOne(boardOffices, row, parse);
      if (whole !== null) {
        return {
          officeSlug: whole,
          seatLabel: parsed.seatLabel,
          termYears: parsed.termYears,
          districtName: unit.name,
        };
      }
    }
    return null;
  }

  if (parsed.atLarge) {
    const atLargeExact = pickOne(
      boardOffices.filter((o) => normaliseOfficeText(o.title).endsWith(', at large')),
      row,
      parse,
    );
    if (atLargeExact !== null) {
      return {
        officeSlug: atLargeExact,
        seatLabel: 'At Large',
        termYears: parsed.termYears,
        districtName: unit.name,
      };
    }
  }

  const whole = pickOne(
    boardOffices.filter((o) => !isSubUnitDistrictKey(o.districtKey)),
    row,
    parse,
  );
  if (whole === null) return null;
  return {
    officeSlug: whole,
    seatLabel: parsed.seatLabel,
    termYears: parsed.termYears,
    districtName: unit.name,
  };
}

function resolveCoSchoolBoard(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  return resolveCoSchoolBoardMatch(text, row, parse)?.officeSlug ?? null;
}

/** Explicit aliases for November-voting Colorado special districts in statewide Clarity exports. */
export const CO_SPECIAL_DISTRICT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'confluence early childhood development service district':
    'Confluence Early Childhood Development Service District',
  'confluence early childhood development special district':
    'Confluence Early Childhood Development Service District',
  'glade park fire protection district': 'Glade Park Fire Protection District',
});

const CO_SPECIAL_DISTRICT_ROLE_TAIL_RE =
  /\s+(?:board of directors?|directors?|board members?|trustees?)\s*$/iu;

const CO_SPECIAL_DISTRICT_SEAT_OR_TERM_TAIL_RE =
  /(?:\s*-\s*|\s*\(\s*|\s+)(?:(?:2|4|two|four)[-\s]+year\s+term\)?|at[- ]large|(?:director\s+)?district\s+(?:[1-9]\d?|[a-z]))\s*$/iu;

function normalizeCoSpecialDistrictKey(raw: string): string {
  return normaliseOfficeText(foldDiacritics(raw))
    .replace(/\b(?:no\.?|number)\s+/gu, '')
    .replace(/#/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Parses a Colorado Clarity special-district board contest title (such as Confluence Early
 * Childhood Development Service District or Glade Park Fire Protection District).
 */
export function parseCoSpecialDistrictTitle(contestName: string): {
  readonly canonicalName: string;
  readonly normalizedKey: string;
  readonly termYears: 2 | 4 | null;
} | null {
  let rest = stripCoParty(contestName).replace(/([a-z0-9])-\s+/gu, '$1 - ');
  if (rest === '') return null;
  if (/\b(?:bond|mill|levy|question|issue|measure|override|tax|ballot)\b/iu.test(rest)) {
    return null;
  }
  let termYears: 2 | 4 | null = null;
  for (let i = 0; i < 4; i += 1) {
    const termMatch = CO_SCHOOL_TERM_TAIL_RE.exec(rest);
    if (termMatch !== null) {
      termYears ??= parseCoTermYearsWord(termMatch.groups?.['years']);
      rest = rest.slice(0, termMatch.index).trim();
      continue;
    }
    const tailMatch = CO_SPECIAL_DISTRICT_SEAT_OR_TERM_TAIL_RE.exec(rest);
    if (tailMatch !== null) {
      rest = rest.slice(0, tailMatch.index).trim();
      continue;
    }
    break;
  }
  rest = rest.replace(CO_SPECIAL_DISTRICT_ROLE_TAIL_RE, '').trim();
  if (rest === '') return null;
  const key = normalizeCoSpecialDistrictKey(rest);
  const aliased = CO_SPECIAL_DISTRICT_ALIASES[key];
  if (aliased !== undefined) {
    return {
      canonicalName: aliased,
      normalizedKey: normalizeCoSpecialDistrictKey(aliased),
      termYears,
    };
  }
  if (
    !/\b(?:service|special|fire protection|metropolitan|water|sanitation|recreation|hospital|health service|library)\s+district\b/u.test(
      key,
    )
  ) {
    return null;
  }
  return { canonicalName: rest, normalizedKey: key, termYears };
}

function resolveCoSpecialDistrict(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const parsed = parseCoSpecialDistrictTitle(text);
  if (parsed === null) return null;
  const matchingUnits = parse.jurisdictions.filter((u) => {
    if (u.kind !== 'special_district') return false;
    const unitKey = normalizeCoSpecialDistrictKey(u.name);
    const unitCanonical = CO_SPECIAL_DISTRICT_ALIASES[unitKey];
    return (
      unitKey === parsed.normalizedKey ||
      (unitCanonical !== undefined &&
        normalizeCoSpecialDistrictKey(unitCanonical) === parsed.normalizedKey)
    );
  });
  const [unit] = matchingUnits;
  if (matchingUnits.length !== 1 || unit === undefined) return null;
  return pickOne(
    parse.offices.filter(
      (o) =>
        !o.placeholder && o.jurisdictionKey === unit.key && !isSubUnitDistrictKey(o.districtKey),
    ),
    row,
    parse,
  );
}

/**
 * Canonical grouping key for summing multi-county Colorado Clarity county-child contests before
 * winner ranking: unifies differing district spellings across county files for school boards and
 * multi-county special districts (such as Confluence Early Childhood Development Service District).
 */
export function coMultiCountyContestKey(tally: Pick<ContestTally, 'contestName'>): string | null {
  const school = parseCoSchoolBoardTitle(tally.contestName);
  if (school !== null) {
    const seatPart =
      school.seatKey !== null
        ? `district-${school.seatKey}`
        : school.atLarge
          ? 'at-large'
          : 'board';
    const termPart = school.termYears !== null ? `${String(school.termYears)}yr` : 'default';
    return `co-school|${school.normalizedDistrictKey}|${seatPart}|${termPart}`;
  }
  const special = parseCoSpecialDistrictTitle(tally.contestName);
  if (special !== null) {
    const termPart = special.termYears !== null ? `${String(special.termYears)}yr` : 'default';
    return `co-special|${special.normalizedKey}|${termPart}`;
  }
  return null;
}

/**
 * Statutory Colorado school-board term end year:
 * - 4-year term (or default when unspecified): `electionYear + 4` (2023 -> 2027, 2025 -> 2029)
 * - 2-year term: `electionYear + 2` (2023 -> 2025, 2025 -> 2027)
 */
export function coSchoolBoardTermEndYear(electionYear: number, termYears: 2 | 4 | null): number {
  return electionYear + (termYears === 2 ? 2 : 4);
}

/** Statutory Colorado school-board term end ISO date (`YYYY-11-30`). */
export function coSchoolBoardTermEndDate(electionYear: number, termYears: 2 | 4 | null): string {
  return `${String(coSchoolBoardTermEndYear(electionYear, termYears))}-11-30`;
}

export type CoSchoolBoardWinnerInput = {
  readonly name: string;
  readonly electionYear: number;
  readonly termYears: 2 | 4 | null;
  readonly seatLabel?: string | null;
};

export type CoSchoolBoardWinnerOutcome = CoSchoolBoardWinnerInput & {
  readonly termEnd: string;
  readonly termEndYear: number;
};

/**
 * Selects active Colorado school-board winners from 2023 and 2025 cohorts:
 * - Computes 2027 / 2029 term ends (and 2025 for 2-year 2023 terms).
 * - Drops expired terms strictly beyond the one-year reader floor (`isTermEndBeyondReaderFloor`),
 *   removing expired 2-year 2023 winners.
 * - Deduplicates re-elected members, keeping the newer 2025 term.
 * - Over-seat guard: when active 2025 + 2023 winners exceed `boardSize`, keeps the 2025 winners as
 *   `seated` and moves the 2023 cohort to `held` until the board's own page confirms who departed.
 */
export function selectActiveCoSchoolBoardWinners(
  winners: readonly CoSchoolBoardWinnerInput[],
  boardSize: number,
  readOn: string,
): {
  readonly seated: readonly CoSchoolBoardWinnerOutcome[];
  readonly held: readonly CoSchoolBoardWinnerOutcome[];
  readonly droppedExpired: readonly CoSchoolBoardWinnerOutcome[];
} {
  const droppedExpired: CoSchoolBoardWinnerOutcome[] = [];
  const byName = new Map<string, CoSchoolBoardWinnerOutcome>();

  const ordered = [...winners].sort((a, b) => b.electionYear - a.electionYear);
  for (const winner of ordered) {
    const termEndYear = coSchoolBoardTermEndYear(winner.electionYear, winner.termYears);
    const termEnd = coSchoolBoardTermEndDate(winner.electionYear, winner.termYears);
    const record: CoSchoolBoardWinnerOutcome = { ...winner, termEnd, termEndYear };
    if (
      !isTermEndBeyondReaderFloor(termEnd, readOn, {
        state: 'CO',
        unitKind: 'school_district',
      })
    ) {
      droppedExpired.push(record);
      continue;
    }
    const key = normaliseOfficeText(winner.name);
    if (!byName.has(key)) {
      byName.set(key, record);
    }
  }

  const active = [...byName.values()];
  if (boardSize > 0 && active.length > boardSize) {
    const newestYear = Math.max(...active.map((w) => w.electionYear));
    const seated = active.filter((w) => w.electionYear === newestYear);
    const held = active.filter((w) => w.electionYear < newestYear);
    return { seated, held, droppedExpired };
  }
  return { seated: active, held: [], droppedExpired };
}

/** The office slug of a results contest row; null when no rule rewrites its name or the filing map places none. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = stripCoParty(row.office_text);
  const found = coResultsRuleOf(text);
  if (found === null) {
    return (
      resolveCoDistrictAttorney(text, row, parse) ??
      resolveCoDenverClerk(text, row, parse) ??
      resolveCoCountyRow(text, row, parse) ??
      resolveCoCountyCommissioner(text, row, parse) ??
      resolveCoMunicipal(text, row, parse) ??
      resolveCoSchoolBoard(text, row, parse) ??
      resolveCoSpecialDistrict(text, row, parse)
    );
  }
  const cells = found.rule.cells(found.match);
  if (cells.office === '') return null;
  const placed = resolveFilingOffice(
    { ...row, office_text: cells.office, district_text: cells.district },
    parse,
  );
  if (placed !== null || found.rule.id !== 'us-senate') return placed;
  return senateSeatOfYear(row, parse);
}
