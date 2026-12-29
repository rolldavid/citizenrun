// The contest map of South Carolina's statewide results (`sc-results`, PIPE-results-state rule 1,
// 8.4 rule 3). The State Election Commission's results name a contest as its candidate list names
// the office (`State House of Representatives, District 23`, `U.S. House of Representatives,
// District 1`, `Solicitor, Circuit 5`, `Governor and Lieutenant Governor`), so the South Carolina
// filing contest map places it on the same offices. A county's contest names its county before or
// after the office (`Greenville County School Board District 18`, `Board of Education District 5
// Anderson County`): the office is read without it, in that county; a contest whose votes all lie
// in one county is read in that county. A U.S. Senate contest on a date with no Senate election in
// the stage outputs (an archived general) is the seat of the class whose regular election falls in
// the date's year. The presidential ticket, a straight-party line and a ballot question name no
// office of the state and place nothing.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { isSubUnitDistrictKey, matchesSubDistrictKey } from '../../../lib/district-keys.ts';
import {
  resolveOffice as resolveListOffice,
  scCountyKey,
} from '../../../filings/adapters/sc-ec/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import {
  isAbolishedScSchoolOffice,
  parseScSchoolOfficeLabel,
} from '../../state-local-rosters/sc-school-labels.ts';
import {
  parseScSpdOffice,
  parseScWatershedOffice,
} from '../../state-local-rosters/sc-water-districts.ts';
import { senateSeatOfYear } from './senate.ts';

/** `<County> County <office>`. */
const COUNTY_BEFORE = /^(?<county>[A-Z][A-Za-z.' ]*?) County (?<office>\S.*)$/u;
/** `<office> <County> County`. */
const COUNTY_AFTER = /^(?<office>\S.*?),? (?<county>[A-Z][A-Za-z.' ]*?) County$/u;

const US_SENATE = /^u\.?s\.? senate$/u;

const SC_SOIL_WATER = /^soil (?:and|&) water(?: conservation)? district commission(?:er)?s?$/u;

const SC_MAYOR =
  /^(?:mayor(?:,?\s+(?:(?:city|town) of )?|\s+-\s+(?:(?:city|town) of )?)(?<placeA>[a-z][a-z .'-]+?)|(?:city|town) of (?<placeB>[a-z][a-z .'-]+?),?\s+mayor|(?<placeC>[a-z][a-z .'-]+?)\s+mayor)$/u;

const SC_COUNCIL =
  /^(?:(?<kindA>city|town|municipal) council(?:,?\s+(?:(?<atlargeA>at[- ]large)|(?:district|dist\.?|ward|seat)\s+0*(?<distA>\d{1,2})))?(?:,?\s+(?:(?:city|town) of )?|\s+-\s+(?:(?:city|town) of )?)(?<placeA>[a-z][a-z .'-]+?)|(?:(?<kindB>city|town) of )?(?<placeB>[a-z][a-z .'-]+?),?\s+(?:city|town|municipal) council(?:,?\s+(?:(?<atlargeB>at[- ]large)|(?:district|dist\.?|ward|seat)\s+0*(?<distB>\d{1,2})))?)$/u;

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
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

/** Normalises Clarity SC heading variants into forms `sc-ec/contest-map` reads. */
function canonicalScOffice(officeText: string): string {
  const text = normaliseOfficeText(officeText);
  if (text === 'treasurer') return 'County Treasurer';
  if (text === 'county council chairman') return 'County Council Chair';
  if (text === 'county council at-large') return 'County Council At Large';
  if (text === 'school board at-large' || text === 'board of education at-large') {
    return 'School Board At Large';
  }
  const countyRole =
    /^county (sheriff|auditor|coroner|clerk of court|register of deeds|probate judge)$/u.exec(text);
  if (countyRole?.[1] !== undefined) return countyRole[1];
  const leg =
    /^(u\.?s\.? house of representatives|state senate|state house of representatives)\s+district\s+0*(\d{1,3})$/u.exec(
      text,
    );
  if (leg?.[1] !== undefined && leg[2] !== undefined) {
    return `${leg[1]}, District ${String(Number(leg[2]))}`;
  }
  const councilSeat =
    /^county council(?: member)?,?\s+(?:seat|dist\.?|district)\s+0*(\d{1,2})$/u.exec(text);
  if (councilSeat?.[1] !== undefined) {
    return `County Council, District ${String(Number(councilSeat[1]))}`;
  }
  const schoolSeat =
    /^(?:school board(?: of trustees)?|board of education|board of trustees|school trustee)(?: member)?,?\s+(?:seat|dist\.?|district)\s+0*(\d{1,2})$/u.exec(
      text,
    );
  if (schoolSeat?.[1] !== undefined) {
    return `School Board, District ${String(Number(schoolSeat[1]))}`;
  }
  return officeText;
}

/** Places Soil and Water Conservation District Commission contests by their reporting or named county. */
function resolveScConservation(listed: AllowedFilingRow, parse: ParseContext): string | null {
  const norm = normaliseOfficeText(listed.office_text);
  // Watershed conservation districts are distinct units under S.C. Code § 48-11-100 and must
  // never land on the county Soil & Water Conservation District board.
  if (/\bwatershed\b/u.test(norm) || !SC_SOIL_WATER.test(norm)) return null;
  const county = listed.jurisdiction_text;
  if (county === null || scCountyKey(county, parse) === null) return null;
  const names = new Set(
    ['soil and water', 'soil and', 'soil'].map((soil) =>
      plain(`${county} ${soil} conservation district`),
    ),
  );
  const units = parse.jurisdictions.filter(
    (unit) => unit.kind === 'special_district' && names.has(plain(unit.name)),
  );
  const [unit] = units;
  if (units.length !== 1 || unit === undefined) return null;
  return pickOne(
    parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === unit.key &&
        office.officeTypeId === 'soil-water-conservation-board',
    ),
    listed,
    parse,
  );
}

/** Places SC Watershed Conservation District and elected SPD commissioner contests. */
function resolveScWatershedOrSpd(listed: AllowedFilingRow, parse: ParseContext): string | null {
  const counties = listed.jurisdiction_text ?? '';
  const watershed = parseScWatershedOffice(listed.office_text, counties);
  if (watershed !== null) {
    const wanted = plain(watershed.unitName);
    const units = parse.jurisdictions.filter(
      (unit) => unit.kind === 'special_district' && plain(unit.name) === wanted,
    );
    const [unit] = units;
    if (units.length !== 1 || unit === undefined) return null;
    return pickOne(
      parse.offices.filter((office) => !office.placeholder && office.jurisdictionKey === unit.key),
      listed,
      parse,
    );
  }
  const spd = parseScSpdOffice(listed.office_text, counties);
  if (spd !== null) {
    const wantedNames = new Set([plain(spd.unitName), ...spd.aliases.map((a) => plain(a))]);
    const units = parse.jurisdictions.filter(
      (unit) => unit.kind === 'special_district' && wantedNames.has(plain(unit.name)),
    );
    const [unit] = units;
    if (units.length !== 1 || unit === undefined) return null;
    const offices = parse.offices.filter(
      (office) => !office.placeholder && office.jurisdictionKey === unit.key,
    );
    if (!spd.isAtLarge) {
      const seatSlug = spd.seat.toLowerCase().replace(/\s+/gu, '-');
      const bySeat = offices.filter(
        (office) =>
          matchesSubDistrictKey(office.districtKey, unit.key, seatSlug) ||
          plain(office.title).endsWith(plain(spd.seat)),
      );
      if (bySeat.length > 0) return pickOne(bySeat, listed, parse);
    }
    return pickOne(offices, listed, parse);
  }
  return null;
}

/**
 * Places South Carolina school trustee contests using the canonical office-text mapping table
 * (handling two-digit district+area codes in Dorchester, Richland, Spartanburg, and Florence;
 * Greenwood 50 vs 52; Anderson County Board of Education vs Districts 1–5; Greenville Areas
 * 17–28; York named districts; Laurens 55/56; Lexington 1–5; and Saluda 1).
 */
function resolveScSchool(listed: AllowedFilingRow, parse: ParseContext): string | null {
  if (isAbolishedScSchoolOffice(listed.office_text)) return null;
  const parsed = parseScSchoolOfficeLabel(listed.office_text, listed.jurisdiction_text ?? '');
  if (parsed === null) return null;

  const aliasSet = new Set([plain(parsed.districtName), ...parsed.aliases.map((a) => plain(a))]);
  const units = parse.jurisdictions.filter(
    (unit) => unit.kind === parsed.unitKind && aliasSet.has(plain(unit.name)),
  );
  const [unit] = units;
  if (units.length !== 1 || unit === undefined) return null;

  const offices = parse.offices.filter(
    (office) =>
      !office.placeholder &&
      office.jurisdictionKey === unit.key &&
      office.officeTypeId === 'school-board',
  );
  if (offices.length === 0) return null;

  if (parsed.isAtLarge) {
    const atLarge = offices.filter(
      (office) =>
        !isSubUnitDistrictKey(office.districtKey) || /\bat[- ]large\b/iu.test(office.title),
    );
    return pickOne(atLarge, listed, parse);
  }

  const numMatch = /(\d{1,2})$/u.exec(parsed.seat);
  if (numMatch?.[1] !== undefined) {
    const n = String(Number(numMatch[1]));
    const labels = [`district-${n}`, `seat-${n}`, `area-${n}`];
    const matched = offices.filter(
      (office) =>
        labels.some((label) => matchesSubDistrictKey(office.districtKey, unit.key, label)) ||
        plain(office.title).endsWith(plain(parsed.seat)) ||
        plain(office.title).endsWith(`district ${n}`) ||
        plain(office.title).endsWith(`seat ${n}`) ||
        plain(office.title).endsWith(`area ${n}`),
    );
    if (matched.length > 0) return pickOne(matched, listed, parse);
  }

  if (parsed.seat === 'Chair') {
    const chairs = offices.filter((office) => /\bchair(?:man|person)?\b/iu.test(office.title));
    if (chairs.length > 0) return pickOne(chairs, listed, parse);
  }

  return null;
}

function scMunicipality(
  place: string,
  kindHint: string | undefined,
  parse: ParseContext,
): ContestJurisdiction | null {
  const clean = normaliseOfficeText(place)
    .replace(/^(?:city|town) of /u, '')
    .replace(/\s+(?:city|town)$/u, '')
    .trim();
  if (clean === '' || /\bcounty\b/u.test(clean)) return null;
  if (kindHint === 'city' || kindHint === 'town') {
    const exact = parse.jurisdictions.filter(
      (unit) => unit.kind === 'city' && normaliseOfficeText(unit.name) === `${clean} ${kindHint}`,
    );
    if (exact.length === 1) return exact[0] ?? null;
  }
  const found = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'city' &&
      (normaliseOfficeText(unit.name) === `${clean} city` ||
        normaliseOfficeText(unit.name) === `${clean} town`),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

/** Places South Carolina municipal Mayor and City/Town Council contests from Clarity titles. */
function resolveScMunicipal(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = normaliseOfficeText(row.office_text);
  const mayor = SC_MAYOR.exec(text);
  if (mayor !== null) {
    const place = mayor.groups?.['placeA'] ?? mayor.groups?.['placeB'] ?? mayor.groups?.['placeC'];
    if (place === undefined) return null;
    const unit = scMunicipality(place, undefined, parse);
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
  const council = SC_COUNCIL.exec(text);
  if (council === null) return null;
  const place = council.groups?.['placeA'] ?? council.groups?.['placeB'];
  if (place === undefined) return null;
  const kind = council.groups?.['kindA'] ?? council.groups?.['kindB'];
  const unit = scMunicipality(place, kind, parse);
  if (unit === null) return null;
  const dist = council.groups?.['distA'] ?? council.groups?.['distB'];
  const atLarge =
    council.groups?.['atlargeA'] !== undefined || council.groups?.['atlargeB'] !== undefined;
  const offices = parse.offices.filter(
    (office) =>
      !office.placeholder &&
      office.jurisdictionKey === unit.key &&
      office.officeTypeId === 'city-council',
  );
  if (dist !== undefined) {
    const n = String(Number(dist));
    return pickOne(
      offices.filter(
        (office) =>
          office.districtKey.endsWith(`:district-${n}`) ||
          office.districtKey.endsWith(`:ward-${n}`) ||
          normaliseOfficeText(office.title).endsWith(`, district ${n}`) ||
          normaliseOfficeText(office.title).endsWith(`, ward ${n}`),
      ),
      row,
      parse,
    );
  }
  if (atLarge) {
    return pickOne(
      offices.filter((office) => /at[- ]large$/u.test(normaliseOfficeText(office.title))),
      row,
      parse,
    );
  }
  return pickOne(
    offices.filter((office) => !isSubUnitDistrictKey(office.districtKey)),
    row,
    parse,
  );
}

const PRIMARY_PARTY_TAIL = /\s+-\s+(?:DEM|REP|LIB|GRN|CON|WF|ALL|UCP)$/iu;

/**
 * The candidate list's row of a contest: the office without the county it names, and that county
 * (`Greenville County`) as the row's county, else the county that holds every vote of the contest.
 */
export function scListRow(row: AllowedFilingRow): AllowedFilingRow {
  const text = row.office_text.replace(/\s+/gu, ' ').trim().replace(PRIMARY_PARTY_TAIL, '').trim();
  const named = COUNTY_BEFORE.exec(text) ?? COUNTY_AFTER.exec(text);
  const office = named?.groups?.['office'];
  const county = named?.groups?.['county'];
  if (office !== undefined && county !== undefined) {
    return { ...row, office_text: office, jurisdiction_text: `${county} County` };
  }
  const one = row.jurisdiction_text?.trim() ?? '';
  return {
    ...row,
    office_text: text,
    jurisdiction_text: one === '' ? null : `${one.replace(/ County$/u, '')} County`,
  };
}

/** The slug of the one office a contest places; null when it places none or several fit. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const listed = scListRow(row);
  if (isAbolishedScSchoolOffice(listed.office_text)) return null;
  // Resolve multi-district and two-digit SC school codes BEFORE the generic list map so
  // Dorchester 21 / Richland 11 / Spartanburg 52 / Greenwood 52 never mis-resolve.
  const school = resolveScSchool(listed, parse);
  if (school !== null) return school;
  const normalized: AllowedFilingRow = {
    ...listed,
    office_text: canonicalScOffice(listed.office_text),
  };
  const placed = resolveListOffice(normalized, parse);
  if (placed !== null) return placed;
  if (US_SENATE.test(normaliseOfficeText(normalized.office_text))) {
    return senateSeatOfYear(row, parse);
  }
  return (
    resolveScWatershedOrSpd(listed, parse) ??
    resolveScConservation(listed, parse) ??
    resolveScMunicipal(row, parse)
  );
}
