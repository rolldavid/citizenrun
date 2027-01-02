// New Mexico's results contest map (PIPE-results-state): federal, statewide, judicial, county and
// Local Election Act (municipal, school, community college, special district) contests of the
// Secretary of State's ElectionStats downloads (`nm-sos-results`). Legislative contests stay in
// `southern-contest.ts`. Congressional, Public Education Commission and county commission district
// seats require post-2021 dates (`>= 2022-01-01`).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { isSubUnitDistrictKey } from '../../../lib/district-keys.ts';
import { ordinal } from '../../../filings/adapters/ks-sos/contest-map.ts';
import {
  resolveOffice as resolveFilingOffice,
  resolveOfficeWithSeat as resolveFilingOfficeWithSeat,
} from '../../../filings/adapters/nm-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import type { UnitIndexEntry } from '../../../stages/contests/resolve.ts';
import { senateSeatOfYear } from './senate.ts';
import type { ResolvedOfficeWithSeat } from './sole-board.ts';

const STATE_KEY = 'state:NM';

const STATEWIDE: ReadonlySet<string> = new Set([
  'united states senator',
  'governor',
  'governor and lieutenant governor',
  'lieutenant governor',
  'secretary of state',
  'attorney general',
  'state auditor',
  'state treasurer',
  'commissioner of public lands',
]);

const COUNTY_ROW: ReadonlySet<string> = new Set([
  'county sheriff',
  'sheriff',
  'county assessor',
  'county clerk',
  'county treasurer',
  'probate judge',
  'county probate judge',
]);

function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const live = offices.filter((office) => !office.placeholder);
  const [only] = live;
  if (live.length === 1 && only !== undefined) return only.slug;
  const dated = live.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** Splits Civera's `<Place> - <seatOrCode>` (and `<Place> - <codePrefix>-<seat>`, `<Place> Ward <n>`) into its place name and optional trailing number. */
function splitPlaceDistrict(raw: string): { place: string; number: number | null } {
  const trimmed = raw.trim();
  const compound = /^(?<place>.+?)\s*-\s*\d{2,4}-0*(?<n>[1-9]\d?)$/u.exec(trimmed);
  if (compound?.groups?.['place'] !== undefined && compound.groups['n'] !== undefined) {
    return { place: compound.groups['place'].trim(), number: Number(compound.groups['n']) };
  }
  const match =
    /^(?<place>.+?)\s*-\s*(?:district\s+|position\s+|ward\s+|seat\s+)?0*(?<n>[1-9]\d{0,3})$/iu.exec(
      trimmed,
    );
  if (match?.groups?.['place'] !== undefined && match.groups['n'] !== undefined) {
    return { place: match.groups['place'].trim(), number: Number(match.groups['n']) };
  }
  const ward = /^(?<place>.+?)\s+(?:ward|district)\s+0*(?<n>[1-9]\d?)$/iu.exec(trimmed);
  if (ward?.groups?.['place'] !== undefined && ward.groups['n'] !== undefined) {
    return { place: ward.groups['place'].trim(), number: Number(ward.groups['n']) };
  }
  return { place: trimmed, number: null };
}

function stripSuffixes(name: string, suffixes: readonly string[]): string {
  let out = plain(name);
  for (const suffix of suffixes) {
    if (suffix === 'city' && out === 'silver city') continue;
    if (out.length > suffix.length + 1 && out.endsWith(` ${suffix}`)) {
      out = out.slice(0, -(suffix.length + 1)).trim();
      break;
    }
  }
  return out;
}

function matchUnitKey(
  parse: ParseContext,
  kind: string,
  rawName: string,
  suffixes: readonly string[],
): string | null {
  const wanted = stripSuffixes(rawName, suffixes);
  if (wanted === '') return null;
  const exact = parse.jurisdictions.filter(
    (j) => j.kind === kind && stripSuffixes(j.name, suffixes) === wanted,
  );
  return exact.length === 1 ? (exact[0]?.key ?? null) : null;
}

function resolveLocalSeat(
  parse: ParseContext,
  row: AllowedFilingRow,
  unitKey: string,
  officeTypeId: string,
  seatNumber: number | null,
  atLargeHint: boolean,
  titleMatch?: RegExp,
  allowAtLargeWhenUndivided = false,
): string | null {
  const inUnit = parse.offices.filter(
    (o) =>
      !o.placeholder &&
      o.jurisdictionKey === unitKey &&
      o.officeTypeId === officeTypeId &&
      (titleMatch === undefined || titleMatch.test(o.title)),
  );
  if (inUnit.length === 0) return null;
  const hasDistrictOffices = inUnit.some((o) => isSubUnitDistrictKey(o.districtKey));
  // Civera encodes whole-municipality local districts with 3-digit internal codes (e.g. `Chama - 215`,
  // `Angel Fire - 600`). Numbers 1..99 can denote a by-district seat when the unit has district seats.
  if (!atLargeHint && seatNumber !== null && seatNumber < 100) {
    const suffix = `:district-${String(seatNumber)}`;
    const byDistrict = inUnit.filter((o) => o.districtKey.endsWith(suffix));
    if (byDistrict.length > 0) return pickOne(byDistrict, row, parse);
    if (!hasDistrictOffices && allowAtLargeWhenUndivided) {
      return pickOne(inUnit, row, parse);
    }
    // Do not collapse a numbered district seat onto an at-large body when no district office matches.
    return null;
  }
  const atLarge = inUnit.filter((o) => !isSubUnitDistrictKey(o.districtKey));
  return pickOne(atLarge, row, parse);
}

const CITY_SUFFIXES = ['city', 'town', 'village', 'municipality', 'municipal'] as const;
const SCHOOL_SUFFIXES = [
  'municipal school district board',
  'independent school district board',
  'consolidated school district board',
  'public school district board',
  'school district board',
  'municipal school board district',
  'independent school board district',
  'consolidated school board district',
  'public school board district',
  'school board district',
  'municipal school district',
  'independent school district',
  'consolidated school district',
  'public school district',
  'municipal school board',
  'independent school board',
  'consolidated school board',
  'public school board',
  'municipal schools',
  'independent schools',
  'consolidated schools',
  'public schools',
  'public school',
  'schools district',
  'school district',
  'school board dist',
  'school board',
  'sch board',
  'sch bd',
  'schools',
  'school',
  'municipal',
  'independent',
  'consolidated',
  'public',
  'district',
  'board',
  'dist',
  'sb',
] as const;
const COLLEGE_SUFFIXES = [
  'community college district',
  'community college board',
  'community college',
  'branch community college',
  'branch community',
  'college district',
  'college board',
  'junior college',
  'comm coll',
  'community',
  'college',
] as const;
const SWCD_SUFFIXES = [
  'soil and water conservation district board member',
  'soil and water conservation district board',
  'soil and water conservation districts',
  'soil and water conservation district',
  'soil and water conservation board member',
  'soil and water conservation board',
  'soil and water conservation',
  'soil water conservation district board member',
  'soil water conservation district board',
  'soil water conservation districts',
  'soil water conservation district',
  'soil water conservation board member',
  'soil water conservation board',
  'soil water conservation',
  'natural resource conservation district',
  'soil conservation district',
  'conservation district',
  'conservation board member',
  'conservation board',
  'swcd',
] as const;
const SPECIAL_SUFFIXES = [
  'special hospital district artesia general hospital',
  'water and sanitation district board member',
  'water and sanitation district',
  'water and sanitation board member',
  'water and sanitation board',
  'water sanitation district',
  'water sanitation board member',
  'water sanitation board',
  'sanitation district',
  'wsd',
  'public water works authority',
  'special hospital district',
  'hospital board member',
  'hospital district',
  'hospital',
  'flood control authority',
  'arroyo flood control authority',
  'flood control district board member',
  'flood control district board',
  'flood control district',
  'arroyo flood district board member',
  'arroyo flood district',
  'conservancy district',
  'special',
  'district',
  'board member',
  'board',
] as const;

const COUNCIL_AT_LARGE =
  /^(?:(?:city|town|village) )?(?:councilor|council member|commissioner|commissisioner|trustee) at large(?: [246][- ]year term)?$/u;
const COUNCIL_ANY =
  /^(?:(?:city|town|village) (?:councilor|council member|commissioner|commissisioner|trustee)|council ?member|councilor|commissioner|commissisioner|trustee|commission)(?: districted)?(?: (?:position|district|ward) (?<seat>[1-9]\d?)(?: and (?:position|district|ward) [1-9]\d?)?)?(?: [246][- ]year term)?$/u;
const LEADING_DISTRICT_COUNCIL =
  /^district (?<seat>[1-9]\d?) (?:councilor|council member|commissioner|commissisioner|trustee)(?: [246][- ]year term)?$/u;
const SCHOOL_BOARD =
  /^(?:(?:member(?: of the)? )?(?:school board|board of education)(?: member)?(?: (?<atLarge>at large)| districted| (?:position|district) (?<pos>[1-9]\d?))?|district (?<leadPos>[1-9]\d?) board member|(?:.+?) (?:public |municipal |independent |consolidated )?schools? board member)(?: [246][- ]year term)?$/u;
const COLLEGE_BOARD =
  /^(?:(?:(?:branch )?community )?college (?:board|trustee)(?: of trustees)?(?: member)?(?: (?<atLarge>at large)| districted| (?:position|district) (?<pos>[1-9]\d?))?|district (?<leadPos>[1-9]\d?) college board|board of trustees member(?: district (?<trusteePos>[1-9]\d?))?)(?: [246][- ]year term)?$/u;
const SOIL_SUPERVISOR =
  /^(?:(?:[a-z ]+ )?soil[- ]?(?:and|&)?[- ]?water (?:conservation (?:district )?)?(?:supervisor|board(?: member)?)(?: (?:at[- ]?large|\(?landowner\)?|position [1-9]\d?(?: and position [1-9]\d?)?|[1-9]\d?))*(?: \(?landowner\)?)?)$/u;
const WATER_DIRECTOR =
  /^(?:(?:water[- ]?(?:and|&)?[- ]?sanitation (?:district )?(?:board member|director)|public water works authority director)(?: (?:at[- ]?large|position [1-9]\d?))?)$/u;
const HOSPITAL_BOARD =
  /^(?:(?:special )?hospital (?:district )?(?:board of directors|board of trustees|board member|trustee)(?: (?:at[- ]?large|position [1-9]\d?|[1-9]\d?))?)$/u;
const FLOOD_DIRECTOR =
  /^(?:(?:(?:arroyo )?flood control (?:authority|district)(?: (?:board of directors|director))?|flood control director)(?: (?:at[- ]?large|position [1-9]\d?))?)$/u;

/** School boards whose official file prints a non-division district code behind the name. */
const NM_SCHOOL_NON_DIVISION_BASES: ReadonlySet<string> = new Set([
  'dora',
  'floyd',
  'socorro',
  'penasco',
  'mesa vista',
  'las vegas city',
  'west las vegas',
  'animas',
  'jemez mountains',
  'jemez mountain',
  'mora',
  'lordsburg',
]);

/** Canonical school-district name aliases between official CSV labels and Census unit names. */
const NM_SCHOOL_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  't or c': 'truth or consequences',
  hondo: 'hondo valley',
  'jemez mountains': 'jemez mountain',
  'moriarty edgewood': 'moriarty',
  silver: 'silver city',
  'gallup mckinley': 'gallup mckinley county',
  'grants cibola': 'grants cibola county',
  pojoaque: 'pojoaque valley',
  aztec: 'aztec',
  bloom: 'bloomfield',
  farm: 'farmington',
  'central cons': 'central consolidated',
});

/** Official three-digit municipal codes and shorthand labels that do not spell out the city name. */
const NM_CITY_CODE_TABLE: Readonly<Record<string, string>> = Object.freeze({
  '031': 'mosquero',
  '109': 'roy',
  '113': 'deming',
  '212': 'columbus',
});

/** Canonical SWCD name aliases between official CSV labels and Census unit names. */
const NM_SWCD_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'de baca': 'debaca county',
  ute: 'ute creek',
});

/** Canonical water-district name aliases between official CSV labels and Census unit names. */
const NM_WATER_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'el dorado area': 'el dorado',
  yahtahey: 'yah ta hey',
});

/** Canonical flood-control abbreviations in official CSV labels. */
const NM_FLOOD_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  amafca: 'albuquerque metropolitan arroyo flood control authority',
  sscafca: 'southern sandoval county arroyo flood control authority',
});

function matchUnitKeyWithAliases(
  parse: ParseContext,
  kind: string,
  rawName: string,
  suffixes: readonly string[],
  aliases?: Readonly<Record<string, string>>,
): string | null {
  const direct = matchUnitKey(parse, kind, rawName, suffixes);
  if (direct !== null) return direct;
  const stripped = stripSuffixes(rawName, suffixes);
  if (stripped === '') return null;
  const alias = aliases?.[stripped];
  if (alias !== undefined) {
    const viaAlias = matchUnitKey(parse, kind, alias, suffixes);
    if (viaAlias !== null) return viaAlias;
  }
  return null;
}

/**
 * Parses an official Secretary of State or ElectionStats school-board `AreaNum` label into its
 * district name and optional single-member division number. Handles `ED DIST 6nn`, `<name> <cc>-<n>`,
 * `<name> SCHOOL BOARD <n>`, and non-division district codes (`Dora 60-1`, `Floyd 59-1`, `Socorro 1-74`,
 * `Penasco 4`, `Mesa Vista 6`, `Las Vegas City 2`, `West Las Vegas 1`, `Animas 30`, `Mora 44`, `Lordsburg 29`).
 */
export function parseNmSchoolArea(raw: string): {
  readonly place: string;
  readonly seat: number | null;
  readonly nonDivision: boolean;
} {
  const cleaned = plain(raw)
    .replace(/\bboard member$/u, '')
    .trim();
  // San Juan County `ED DIST 6nn` / `CONS ED 67n`: last digit is the division (1..5).
  const edDist = /^(?<prefix>.+?)\s+(?:ed(?:\s+dist)?)\s+6\d(?<div>[1-9])$/u.exec(cleaned);
  if (edDist?.groups?.['prefix'] !== undefined && edDist.groups['div'] !== undefined) {
    const prefix = edDist.groups['prefix'].trim();
    return {
      place: NM_SCHOOL_ALIASES[prefix] ?? prefix,
      seat: Number(edDist.groups['div']),
      nonDivision: false,
    };
  }
  // `SCHOOL DISTRICT NO 8` / `NO 45` / `NO 21` is the district's official number, never a division.
  const noMatch = /\bno\s+\d+\b/u.test(cleaned);
  const withoutNo = cleaned.replace(/\bno\s+\d+\b/gu, '').trim();
  if (noMatch) {
    const baseNo = stripSuffixes(withoutNo, SCHOOL_SUFFIXES);
    return {
      place: NM_SCHOOL_ALIASES[baseNo] ?? baseNo,
      seat: null,
      nonDivision: true,
    };
  }
  // Strip `<code2>-<n>` / trailing numbers for known non-division at-large school boards.
  const nonDivCandidate = stripSuffixes(
    withoutNo
      .replace(/\b\d{1,3}\s+\d{1,3}$/u, '')
      .replace(/\s+\d{1,3}$/u, '')
      .replace(/\b\d{2}\s+(?=school board\b)/u, '')
      .trim(),
    SCHOOL_SUFFIXES,
  );
  if (NM_SCHOOL_NON_DIVISION_BASES.has(nonDivCandidate)) {
    return {
      place: NM_SCHOOL_ALIASES[nonDivCandidate] ?? nonDivCandidate,
      seat: null,
      nonDivision: true,
    };
  }
  // Compound `<place> <2-digit code>-<division>` (e.g. `BELEN CONSOLIDATED SCHOOL DISTRICT 87-5`).
  const compound = /^(?<place>.+?)\s+\d{2,4}\s+(?<div>[1-9]\d?)$/u.exec(cleaned);
  if (compound?.groups?.['place'] !== undefined && compound.groups['div'] !== undefined) {
    const base = stripSuffixes(compound.groups['place'], SCHOOL_SUFFIXES);
    if (NM_SCHOOL_NON_DIVISION_BASES.has(base)) {
      return { place: NM_SCHOOL_ALIASES[base] ?? base, seat: null, nonDivision: true };
    }
    return {
      place: NM_SCHOOL_ALIASES[base] ?? base,
      seat: Number(compound.groups['div']),
      nonDivision: false,
    };
  }
  // `<place> (district|position|school board|board|sb) <n>` or `<place> <n>`.
  const trailed =
    /^(?<place>.+?)(?:\s+(?:school board|sch board|sch bd|district|dist|position|pos|board|sb))*\s+0*(?<div>[1-9]\d?)$/u.exec(
      cleaned,
    );
  if (trailed?.groups?.['place'] !== undefined && trailed.groups['div'] !== undefined) {
    const base = stripSuffixes(trailed.groups['place'], SCHOOL_SUFFIXES);
    if (NM_SCHOOL_NON_DIVISION_BASES.has(base)) {
      return { place: NM_SCHOOL_ALIASES[base] ?? base, seat: null, nonDivision: true };
    }
    return {
      place: NM_SCHOOL_ALIASES[base] ?? base,
      seat: Number(trailed.groups['div']),
      nonDivision: false,
    };
  }
  const base = stripSuffixes(cleaned, SCHOOL_SUFFIXES);
  return {
    place: NM_SCHOOL_ALIASES[base] ?? base,
    seat: null,
    nonDivision: NM_SCHOOL_NON_DIVISION_BASES.has(base),
  };
}

/**
 * Parses an official Secretary of State or ElectionStats city `AreaNum` label into its city name
 * and optional council seat number.
 */
export function parseNmCityArea(
  raw: string,
  countyText: string | null = null,
): { readonly place: string; readonly seat: number | null; readonly atLarge: boolean } {
  const trimmed = raw.trim();
  const folded = plain(trimmed);
  // Explicit official shortcuts: ALAMO CITY -> Alamogordo; MUNICIPAL DISTRICT 031/109/113/212.
  if (folded.startsWith('alamo city')) {
    return { place: 'alamogordo', seat: null, atLarge: true };
  }
  const codeOnly = /^municipal district 0*(\d{3})$/u.exec(folded);
  if (codeOnly?.[1] !== undefined) {
    const padded = codeOnly[1].padStart(3, '0');
    const mapped = NM_CITY_CODE_TABLE[padded];
    if (mapped !== undefined) {
      return { place: mapped, seat: null, atLarge: true };
    }
  }
  const commDist = /^city comm(?:ission)? dist(?:rict)? 0*([1-9]\d?)$/u.exec(folded);
  if (commDist?.[1] !== undefined) {
    const county = plain(countyText ?? '').replace(/\s+county$/u, '');
    if (county === 'quay') {
      return { place: 'tucumcari', seat: Number(commDist[1]), atLarge: false };
    }
    if (county === 'curry') {
      return { place: 'clovis', seat: Number(commDist[1]), atLarge: false };
    }
    return { place: 'tucumcari', seat: Number(commDist[1]), atLarge: false };
  }
  // `MUNICIPAL DISTRICT 1-CARLSBAD` / `MUNICIPAL DISTRICT 2-ARTESIA`.
  const muniNumCity = /^municipal district \d+\s+([a-z][a-z ]+)$/u.exec(folded);
  if (muniNumCity?.[1] !== undefined) {
    return { place: muniNumCity[1].trim(), seat: null, atLarge: true };
  }

  // Strip leading `CITY OF` / `TOWN OF` / `VILLAGE OF`, optional 3-digit code prefix, and trailing `(CITY)` / `COUNCILOR`.
  let work = trimmed
    .replace(/\s*\((?:city|town|village)\)\s*$/iu, '')
    .replace(/^(?:city|town|village)\s+of\s+/iu, '')
    .replace(/^\d{3}\s+(?=[a-z])/iu, '')
    .replace(/\s+councilor$/iu, '')
    .trim();

  // Check for explicit `AT LARGE`.
  const isAtLarge = /\bat[- ]large\b/iu.test(work);
  work = work.replace(/\s*\bat[- ]large\b/giu, '').trim();

  // Check `<place> ... <code>-<seat>` (e.g. `ESPAÑOLA CITY COUNCIL DISTRICT 118-4`).
  const codeDashSeat =
    /^(?<place>.+?)(?:\s+(?:city|town|village))?(?:\s+(?:council|ward|district))*\s+\d{3}-0*(?<seat>[1-9]\d?)$/iu.exec(
      work,
    );
  if (codeDashSeat?.groups?.['place'] !== undefined && codeDashSeat.groups['seat'] !== undefined) {
    const place = codeDashSeat.groups['place']
      .replace(/\s+(?:city|town|village|municipal(?:ity)?|council|district|ward)$/iu, '')
      .trim();
    return { place, seat: Number(codeDashSeat.groups['seat']), atLarge: isAtLarge };
  }

  // Strip trailing 3-digit municipal code, `MUNICIPAL DISTRICT <ddd>`, `MUNICIPAL DISTRICT`,
  // `MUNICIPALITY`, `MUNICIPAL`, `VILLAGE`, `CITY`, `TOWN` — preserving `Silver City` as a name.
  const keepSilverCity = (value: string): string => {
    const stripped = value
      .replace(/\s+\d{3}$/u, '')
      .replace(/\s+(?:municipal\s+district(?:\s+\d{3})?|municipality|municipal)$/iu, '')
      .replace(/\s+\d{3}$/u, '')
      .trim();
    if (/^silver\s+city$/iu.test(stripped)) return 'Silver City';
    return stripped
      .replace(/\s+(?:village|city|town)$/iu, '')
      .replace(/\s+\d{3}$/u, '')
      .trim();
  };

  // Check `<place> (CITY)? (COUNCIL|WARD|DISTRICT) (DISTRICT|WARD)? <n|A-F>` (and `<place>-DISTRICT <n>`).
  const seatMatch =
    /^(?<place>.+?)(?:\s*-\s*|\s+)(?:(?:city|town|village)\s+)?(?:(?:council|ward|district)\s+)+(?:(?:district|ward)\s+)?0*(?<seat>[1-9]\d?|[A-F])$/iu.exec(
      work,
    );
  if (seatMatch?.groups?.['place'] !== undefined && seatMatch.groups['seat'] !== undefined) {
    const rawSeat = seatMatch.groups['seat'];
    const numSeat = /^\d+$/u.test(rawSeat) ? Number(rawSeat) : null;
    const cleanedPlace = keepSilverCity(seatMatch.groups['place']);
    return { place: cleanedPlace, seat: numSeat, atLarge: isAtLarge || numSeat === null };
  }

  // Strip trailing 3-digit municipal code, `MUNICIPAL DISTRICT`, `MUNICIPALITY`, `MUNICIPAL`, `VILLAGE`, `CITY`, `TOWN`.
  const split = splitPlaceDistrict(work);
  let basePlace = keepSilverCity(split.place);
  const baseSeat = split.number !== null && split.number < 100 ? split.number : null;
  if (basePlace === '') basePlace = work;
  return { place: basePlace, seat: baseSeat, atLarge: isAtLarge || baseSeat === null };
}

function parseNmCollegeArea(raw: string): { readonly place: string; readonly seat: number | null } {
  const cleaned = plain(raw)
    .replace(/\bcollege board$/u, '')
    .trim();
  const match = /^(?<place>.+?)(?:\s+dist(?:rict)?)?\s+0*(?<seat>[1-9]\d?)$/u.exec(cleaned);
  if (match?.groups?.['place'] !== undefined && match.groups['seat'] !== undefined) {
    return { place: match.groups['place'].trim(), seat: Number(match.groups['seat']) };
  }
  return { place: cleaned, seat: null };
}

const NM_TERM_TAIL =
  /(?:\s*[-,(]\s*|\s+)(?:(?:unexpired\s+|partial\s+|short\s+)?[246][- ]year(?:\s+unexpired)?\s+term|(?:unexpired|partial|short)[- ]term|to\s+fill\s+(?:a\s+|the\s+)?vacancy)\)?$/u;
const JUDICIAL_ORDINALS = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
  'eleventh',
  'twelfth',
  'thirteenth',
] as const;

function stripTermLength(text: string): string {
  return text.replace(NM_TERM_TAIL, '').trim();
}

function sameCountyText(a: string, b: string): boolean {
  const norm = (v: string) =>
    plain(v)
      .replace(/\s+county$/u, '')
      .trim();
  const x = norm(a);
  return x !== '' && x === norm(b);
}

function parseCountyCommissionDistrictNumber(
  text: string,
  districtText: string | null,
  jurisdictionText: string | null,
): string | null {
  const countyCommMatch =
    /^county commissioner(?:(?:\s*[-,:]\s*|\s+)(?:by commissioner district|(?:commissioner\s+)?dist(?:rict)?\.?\s+0*(?<inline>[1-9]\d?)))?$/u.exec(
      text,
    );
  if (countyCommMatch === null || jurisdictionText === null) {
    return null;
  }
  const inlineNumber = countyCommMatch.groups?.['inline'];
  if (inlineNumber !== undefined) {
    return String(Number(inlineNumber));
  }
  if (districtText === null) return null;
  const trimmed = districtText.trim();
  const withCounty = /^(?<county>.+?)\s*-\s*(?:district\s+)?0*(?<number>[1-9]\d?)$/iu.exec(trimmed);
  if (withCounty?.groups?.['number'] !== undefined) {
    const county = withCounty.groups['county'];
    if (county !== undefined && !sameCountyText(county, jurisdictionText)) {
      return null;
    }
    return String(Number(withCounty.groups['number']));
  }
  const countyDistNoDash =
    /^(?<county>.+?)\s+county\s+commission(?:er)?\s+dist(?:rict)?\.?\s+0*(?<number>[1-9]\d?)$/iu.exec(
      trimmed,
    );
  if (countyDistNoDash?.groups?.['number'] !== undefined) {
    const county = countyDistNoDash.groups['county'];
    if (county !== undefined && !sameCountyText(county, jurisdictionText)) {
      return null;
    }
    return String(Number(countyDistNoDash.groups['number']));
  }
  const bareDist =
    /^(?:(?:county\s+)?commission(?:er)?\s+)?(?:dist(?:rict)?\.?\s+)?0*(?<number>[1-9]\d?)$/iu.exec(
      trimmed,
    );
  return bareDist?.groups?.['number'] === undefined
    ? null
    : String(Number(bareDist.groups['number']));
}

/** The slug (and optional seat label) of the one New Mexico office a results contest places; null otherwise. */
export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  if (parse.state !== 'NM') {
    return null;
  }
  const rawText = normaliseOfficeText(row.office_text);
  const text = stripTermLength(rawText);
  const countyCommNumber = parseCountyCommissionDistrictNumber(
    text,
    row.district_text,
    row.jurisdiction_text,
  );
  if (countyCommNumber !== null) {
    if (row.election_date < '2022-01-01') {
      return null;
    }
    return resolveFilingOfficeWithSeat(
      {
        ...row,
        office_text: `County Commissioner District ${countyCommNumber}`,
        district_text: `District ${countyCommNumber}`,
      },
      parse,
    );
  }
  const slug = resolveOfficePlain(row, parse, text);
  return slug === null ? null : { officeSlug: slug, seatLabel: null };
}

/** The slug of the one New Mexico office a results contest places; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  return resolveOfficeWithSeat(row, parse)?.officeSlug ?? null;
}

function resolveOfficePlain(
  row: AllowedFilingRow,
  parse: ParseContext,
  text: string,
): string | null {
  const usHouse =
    /^united states representative(?:(?:\s*-\s*|\s+)(?:congressional\s+)?dist(?:rict)?\.?\s+0*(?<inline>[1-3]))?$/u.exec(
      text,
    );
  if (usHouse !== null) {
    if (row.election_date < '2022-01-01') {
      return null;
    }
    const distNum =
      usHouse.groups?.['inline'] ??
      (row.district_text === null
        ? null
        : (/^(?:(?:congressional\s+)?dist(?:rict)?\.?\s+)?0*([1-3])$/iu.exec(
            row.district_text.trim(),
          )?.[1] ?? null));
    if (distNum === null) {
      return null;
    }
    return resolveFilingOffice(
      {
        ...row,
        office_text: 'United States Representative',
        district_text: `District ${distNum}`,
        jurisdiction_text: null,
      },
      parse,
    );
  }

  const pec =
    /^(?:member (?:of (?:the )?)?)?public education commission(?:er)?(?:(?:\s*-\s*|\s+)dist(?:rict)?\.?\s+0*(?<inline>10|[1-9]))?$/u.exec(
      text,
    );
  if (pec !== null) {
    if (row.election_date < '2022-01-01') {
      return null;
    }
    const distNum =
      pec.groups?.['inline'] ??
      (row.district_text === null
        ? null
        : (/^(?:(?:public\s+education\s+commission(?:er)?|pec)\s+)?(?:dist(?:rict)?\.?\s+)?0*(10|[1-9])$/iu.exec(
            row.district_text.trim(),
          )?.[1] ?? null));
    if (distNum === null) {
      return null;
    }
    return resolveFilingOffice(
      {
        ...row,
        office_text: 'Public Education Commissioner',
        district_text: `District ${distNum}`,
        jurisdiction_text: null,
      },
      parse,
    );
  }

  if (text === 'district attorney' && row.district_text !== null) {
    const trimmed = row.district_text.trim();
    const div =
      /^(?:11(?:th)?(?:\s+judicial\s+district)?\s*[-,]?\s*div(?:ision)?\.?\s*)([12])$/iu.exec(
        trimmed,
      );
    if (div?.[1] !== undefined) {
      const wanted = `district attorney, 11th judicial district, division ${div[1]}`;
      return pickOne(
        parse.offices.filter(
          (o) =>
            o.jurisdictionKey === STATE_KEY &&
            o.officeTypeId === 'district-attorney' &&
            normaliseOfficeText(o.title) === wanted,
        ),
        row,
        parse,
      );
    }
    const jd = /^(?:0*([1-9]|1[0-3])(?:st|nd|rd|th)?(?:\s+judicial\s+district)?)$/iu.exec(trimmed);
    if (jd?.[1] !== undefined) {
      const num = Number(jd[1]);
      if (num === 11) return null;
      const wanted = `district attorney, ${ordinal(num)} judicial district`;
      return pickOne(
        parse.offices.filter(
          (o) =>
            o.jurisdictionKey === STATE_KEY &&
            o.officeTypeId === 'district-attorney' &&
            normaliseOfficeText(o.title) === wanted,
        ),
        row,
        parse,
      );
    }
    return null;
  }

  if (text === 'county commissioner at large' || text === 'county councilor') {
    if (row.jurisdiction_text === null) return null;
    return resolveFilingOffice(
      { ...row, office_text: 'County Commissioner At Large', district_text: null },
      parse,
    );
  }

  // Magistrate Judge: 30 countywide + 2 multi-division counties in data/templates/nm/courts.yaml.
  const magistrate =
    /^(?:(?<county>.+?)(?:\s+county)?\s+)?magistrate(?:\s+court)?\s+judge(?:(?:\s*-\s*|\s+)(?:division|div)\s+0*(?<div>[1-9]\d?))?$/u.exec(
      text,
    );
  if (magistrate !== null) {
    const titleCounty = magistrate.groups?.['county']?.trim() ?? null;
    let division = magistrate.groups?.['div'] ?? null;
    let districtCounty: string | null = null;
    if (row.district_text !== null) {
      const distTrim = row.district_text.trim();
      const divMatch =
        /^(?:(?<county>.+?)\s*[-,:]\s*)?(?:magistrate(?:\s+court)?\s+)?(?:division|div\.?)\s+0*([1-9]\d?)$/iu.exec(
          distTrim,
        );
      const countyNum = /^(?<county>.+?)\s*-\s*0*([1-9]\d?)$/u.exec(distTrim);
      if (divMatch?.[2] !== undefined) {
        division = division ?? divMatch[2];
        districtCounty = divMatch.groups?.['county']?.trim() ?? null;
      } else if (countyNum?.groups?.['county'] !== undefined && countyNum[2] !== undefined) {
        division = division ?? countyNum[2];
        districtCounty = countyNum.groups['county'].trim();
      } else if (!/^magistrate(?:\s+court)?$/iu.test(distTrim)) {
        districtCounty = distTrim;
      }
    }
    const county = row.jurisdiction_text ?? titleCounty ?? districtCounty;
    if (county === null) {
      return null;
    }
    if (
      (titleCounty !== null && !sameCountyText(titleCounty, county)) ||
      (districtCounty !== null && !sameCountyText(districtCounty, county))
    ) {
      return null;
    }
    return resolveFilingOffice(
      {
        ...row,
        office_text: 'Magistrate Judge',
        district_text: division === null ? null : `Division ${String(Number(division))}`,
        jurisdiction_text: county,
      },
      parse,
    );
  }

  // Bernalillo County Metropolitan Court Judge (non-retention).
  if (
    /^metropolitan court judge(?: division [1-9]\d?)?$/u.test(text) ||
    /^judge of the metropolitan court(?: division [1-9]\d?)?$/u.test(text)
  ) {
    return resolveFilingOffice(
      { ...row, office_text: 'Judge of the Metropolitan Court', district_text: null },
      parse,
    );
  }

  // Judicial District Court Judge (non-retention).
  if (
    /^district court judge(?:\s+(?:division|div\.?)\s+[a-z0-9]+)?$/u.test(text) ||
    /^judge of the district court(?:\s+(?:division|div\.?)\s+[a-z0-9]+)?$/u.test(text)
  ) {
    const src = `${row.district_text ?? ''} ${row.office_text}`;
    const numMatch = /\b0*([1-9]|1[0-3])(?:st|nd|rd|th)?(?:\s+judicial\s+district)?\b/iu.exec(src);
    const wordMatch = new RegExp(
      `\\b(${JUDICIAL_ORDINALS.join('|')})\\s+judicial\\s+district\\b`,
      'iu',
    ).exec(src);
    const ordWord =
      wordMatch?.[1]?.toLowerCase() ??
      (numMatch?.[1] !== undefined ? JUDICIAL_ORDINALS[Number(numMatch[1]) - 1] : undefined);
    if (ordWord !== undefined) {
      return resolveFilingOffice(
        {
          ...row,
          office_text: 'District Court Judge',
          district_text: `${ordWord} judicial district`,
        },
        parse,
      );
    }
  }

  // Statewide appellate courts (non-retention).
  if (
    /^(?:justice of the )?(?:new mexico )?supreme court(?: justice)?(?: position [1-9])?$/u.test(
      text,
    )
  ) {
    return pickOne(
      parse.offices.filter(
        (o) =>
          o.jurisdictionKey === STATE_KEY &&
          o.officeTypeId === 'state-appellate-judge' &&
          /\bsupreme court\b/iu.test(o.title),
      ),
      row,
      parse,
    );
  }
  if (
    /^(?:judge of the )?(?:new mexico )?court of appeals(?: judge)?(?: position [1-9]\d?)?$/u.test(
      text,
    )
  ) {
    return resolveFilingOffice(
      { ...row, office_text: 'Judge of the Court of Appeals', district_text: null },
      parse,
    );
  }

  const countyRowText =
    row.jurisdiction_text !== null &&
    !COUNTY_ROW.has(text) &&
    text.startsWith(
      `${plain(row.jurisdiction_text)
        .replace(/\s+county$/u, '')
        .trim()} county `,
    )
      ? text.slice(
          `${plain(row.jurisdiction_text)
            .replace(/\s+county$/u, '')
            .trim()} `.length,
        )
      : text;

  if (COUNTY_ROW.has(countyRowText)) {
    if (row.jurisdiction_text === null) {
      return null;
    }
    // Civera populates `district_name` with the county name for `district_type === 'County'`.
    if (row.district_text !== null && !sameCountyText(row.district_text, row.jurisdiction_text)) {
      return null;
    }
    const canonical =
      countyRowText === 'sheriff'
        ? 'County Sheriff'
        : countyRowText === 'county probate judge'
          ? 'Probate Judge'
          : countyRowText;
    return resolveFilingOffice({ ...row, office_text: canonical, district_text: null }, parse);
  }

  // Local Election Act municipal, judicial, school, college and special-district contests.
  if (row.district_text !== null) {
    const rawDistrict = row.district_text.trim();
    const foldedDistrict = plain(rawDistrict);
    const { number } = splitPlaceDistrict(rawDistrict);

    const inlineMayor = /^(?:(?:city|town|village) of )?(?<city>.+?) mayor$/u.exec(text);
    if (
      text === 'mayor' ||
      text === 'city mayor' ||
      text === 'town mayor' ||
      text === 'village mayor' ||
      inlineMayor !== null
    ) {
      const parsedCity = parseNmCityArea(rawDistrict, row.jurisdiction_text);
      const cityKey =
        matchUnitKey(parse, 'city', parsedCity.place, CITY_SUFFIXES) ??
        (inlineMayor?.groups?.['city'] !== undefined
          ? matchUnitKey(parse, 'city', inlineMayor.groups['city'], CITY_SUFFIXES)
          : null);
      return cityKey === null ? null : resolveLocalSeat(parse, row, cityKey, 'mayor', null, true);
    }

    if (
      /^(?:(?:full[- ]?time |part[- ]?time )?municipal judge(?: division [1-9]\d?)?)$/u.test(text)
    ) {
      const parsedCity = parseNmCityArea(rawDistrict, row.jurisdiction_text);
      const cityKey = matchUnitKey(parse, 'city', parsedCity.place, CITY_SUFFIXES);
      return cityKey === null
        ? null
        : resolveLocalSeat(parse, row, cityKey, 'trial-judge', null, true, /\bmunicipal judge\b/iu);
    }

    const collegeMatch = COLLEGE_BOARD.exec(text);
    const looksLikeCollegeDistrict =
      /\b(?:community college|junior college|san juan college)\b/u.test(foldedDistrict);
    if (collegeMatch !== null && (looksLikeCollegeDistrict || !/^board of trustees/u.test(text))) {
      const parsedCollege = parseNmCollegeArea(rawDistrict);
      // Guard against matching `Los Lunas` when `Luna Community College` is searched.
      const collegeKey = matchUnitKey(
        parse,
        'school_district',
        parsedCollege.place,
        COLLEGE_SUFFIXES,
      );
      if (collegeKey !== null) {
        const modSeat =
          collegeMatch.groups?.['pos'] ??
          collegeMatch.groups?.['leadPos'] ??
          collegeMatch.groups?.['trusteePos'];
        const seat = parsedCollege.seat ?? (modSeat === undefined ? null : Number(modSeat));
        const atLarge =
          collegeMatch.groups?.['atLarge'] !== undefined || seat === null || seat >= 100;
        return resolveLocalSeat(parse, row, collegeKey, 'community-college-board', seat, atLarge);
      }
    }

    const schoolMatch = SCHOOL_BOARD.exec(text);
    if (schoolMatch !== null) {
      const parsedSchool = parseNmSchoolArea(rawDistrict);
      const schoolKey = matchUnitKeyWithAliases(
        parse,
        'school_district',
        parsedSchool.place,
        SCHOOL_SUFFIXES,
        NM_SCHOOL_ALIASES,
      );
      if (schoolKey === null) return null;
      const modPos = schoolMatch.groups?.['pos'] ?? schoolMatch.groups?.['leadPos'];
      const pos = modPos === undefined ? null : Number(modPos);
      const seat = parsedSchool.nonDivision ? null : (parsedSchool.seat ?? pos);
      const atLarge =
        parsedSchool.nonDivision ||
        schoolMatch.groups?.['atLarge'] !== undefined ||
        seat === null ||
        seat >= 100;
      return resolveLocalSeat(
        parse,
        row,
        schoolKey,
        'school-board',
        seat,
        atLarge,
        undefined,
        true,
      );
    }

    const isSoilDistrict =
      /\bsoil\b/u.test(foldedDistrict) && /\bconservation\b/u.test(foldedDistrict);
    if (
      SOIL_SUPERVISOR.test(text) ||
      (isSoilDistrict &&
        /^(?:(?:soil[- ]?(?:and|&)?[- ]?water )?supervisor\b|board member$)/u.test(text))
    ) {
      const cleanedSwcd = foldedDistrict.replace(/\s+position\s+\d+$/u, '').trim();
      const swcdKey = matchUnitKeyWithAliases(
        parse,
        'special_district',
        cleanedSwcd,
        SWCD_SUFFIXES,
        NM_SWCD_ALIASES,
      );
      return swcdKey === null
        ? null
        : resolveLocalSeat(parse, row, swcdKey, 'soil-water-conservation-board', null, true);
    }

    if (WATER_DIRECTOR.test(text)) {
      const isPublicWaterWorks = /^public water works authority director$/u.test(text);
      const cleanedWater = foldedDistrict.replace(/\s+\d+$/u, '').trim();
      const key = matchUnitKeyWithAliases(
        parse,
        'special_district',
        cleanedWater,
        SPECIAL_SUFFIXES,
        NM_WATER_ALIASES,
      );
      if (key === null) return null;
      return isPublicWaterWorks
        ? resolveLocalSeat(parse, row, key, 'special-district-other', null, true)
        : resolveLocalSeat(parse, row, key, 'water-district-board', null, true);
    }

    if (HOSPITAL_BOARD.test(text)) {
      const cleanedHospital = foldedDistrict
        .replace(/\s+district\s+\d+$/u, '')
        .replace(/\s+\d+$/u, '')
        .trim();
      const key = matchUnitKeyWithAliases(
        parse,
        'special_district',
        cleanedHospital,
        SPECIAL_SUFFIXES,
      );
      return key === null
        ? null
        : resolveLocalSeat(parse, row, key, 'hospital-district-board', null, true);
    }

    const floodLead = /^(?:district (?<leadPos>[1-9]\d?) )?director$/u.exec(text);
    const isFloodDistrict = /\b(?:flood|amafca|sscafca|escafca)\b/u.test(foldedDistrict);
    if (FLOOD_DIRECTOR.test(text) || (floodLead !== null && isFloodDistrict)) {
      const cleanedFlood = foldedDistrict
        .replace(/\s+director\s+district\s+\d+$/u, '')
        .replace(/\s+district\s+\d+$/u, '')
        .replace(/\s+\d+$/u, '')
        .trim();
      const floodSeat =
        floodLead?.groups?.['leadPos'] !== undefined
          ? Number(floodLead.groups['leadPos'])
          : /\bdistrict\s+0*([1-9]\d?)$/u.exec(foldedDistrict)?.[1] !== undefined
            ? Number(/\bdistrict\s+0*([1-9]\d?)$/u.exec(foldedDistrict)?.[1])
            : number;
      const key = matchUnitKeyWithAliases(
        parse,
        'special_district',
        cleanedFlood,
        SPECIAL_SUFFIXES,
        NM_FLOOD_ALIASES,
      );
      if (key === null) return null;
      const atLarge = text.endsWith('at large') || floodSeat === null || floodSeat >= 100;
      return resolveLocalSeat(
        parse,
        row,
        key,
        'special-district-other',
        floodSeat,
        atLarge,
        undefined,
        true,
      );
    }

    const councilMatch = COUNCIL_ANY.exec(text) ?? LEADING_DISTRICT_COUNCIL.exec(text);
    if (COUNCIL_AT_LARGE.test(text) || councilMatch !== null) {
      const parsedCity = parseNmCityArea(rawDistrict, row.jurisdiction_text);
      const cityKey = matchUnitKey(parse, 'city', parsedCity.place, CITY_SUFFIXES);
      if (cityKey === null) return null;
      const modSeat =
        councilMatch?.groups?.['seat'] === undefined ? null : Number(councilMatch.groups['seat']);
      const seat = parsedCity.seat ?? modSeat;
      const atLarge = COUNCIL_AT_LARGE.test(text) || seat === null || seat >= 100;
      return resolveLocalSeat(parse, row, cityKey, 'city-council', seat, atLarge, undefined, true);
    }
  }

  if (!STATEWIDE.has(text) || row.district_text !== null) {
    return null;
  }
  const placed = resolveFilingOffice(row, parse);
  if (placed !== null || text !== 'united states senator') {
    return placed;
  }
  return senateSeatOfYear(row, parse);
}

/** Local contest placement produced by New Mexico's state contest map for Stage 3b inventory fallback. */
export type NmInventoryPlacement = {
  readonly unitKey: string;
  readonly officeTypeId: string;
  readonly label: string | null;
  readonly title: string;
};

function matchInventoryUnit(
  units: readonly UnitIndexEntry[],
  kind: UnitIndexEntry['kind'],
  rawName: string,
  suffixes: readonly string[],
  aliases?: Readonly<Record<string, string>>,
): string | null {
  const wanted = stripSuffixes(rawName, suffixes);
  if (wanted === '') return null;
  const direct = units.filter(
    (u) => u.active && u.kind === kind && stripSuffixes(u.name, suffixes) === wanted,
  );
  if (direct.length === 1) return direct[0]?.key ?? null;
  if (direct.length > 1) return null;
  const alias = aliases?.[wanted];
  if (alias !== undefined) {
    const aliasWanted = stripSuffixes(alias, suffixes);
    const viaAlias = units.filter(
      (u) => u.active && u.kind === kind && stripSuffixes(u.name, suffixes) === aliasWanted,
    );
    if (viaAlias.length === 1) return viaAlias[0]?.key ?? null;
  }
  return null;
}

function matchInventoryCounty(
  units: readonly UnitIndexEntry[],
  rawCounty: string | null,
): string | null {
  if (rawCounty === null || rawCounty.trim() === '') return null;
  const wanted = plain(rawCounty)
    .replace(/\s+county$/u, '')
    .trim();
  if (wanted === '') return null;
  const found = units.filter(
    (u) =>
      u.active &&
      u.kind === 'county' &&
      plain(u.name)
        .replace(/\s+county$/u, '')
        .trim() === wanted,
  );
  return found.length === 1 ? (found[0]?.key ?? null) : null;
}

const NM_INVENTORY_COUNTY_ROW: Readonly<
  Record<string, { readonly officeTypeId: string; readonly title: string }>
> = {
  'county sheriff': { officeTypeId: 'sheriff', title: 'Sheriff' },
  sheriff: { officeTypeId: 'sheriff', title: 'Sheriff' },
  'county assessor': { officeTypeId: 'county-assessor', title: 'Assessor' },
  'county clerk': { officeTypeId: 'county-clerk', title: 'Clerk' },
  'county treasurer': { officeTypeId: 'county-treasurer', title: 'Treasurer' },
  'probate judge': { officeTypeId: 'trial-judge', title: 'Probate Judge' },
  'county probate judge': { officeTypeId: 'trial-judge', title: 'Probate Judge' },
};

/**
 * Resolves a New Mexico `nm-sos-results` local or county contest for Stage 3b's contest inventory
 * using the same state contest-map rules that Stage 7 uses on official Secretary of State canvass
 * files (e.g. `Councilor At Large | WAGON MOUND`, bare `Mayor`, school district area codes, SWCD
 * and special-district headings, and county commissioners). Never places statewide, federal, or
 * state-legislative contests.
 */
export function placeNmContestForInventory(
  group: {
    readonly source: string;
    readonly officeText: string;
    readonly districtText: string | null;
    readonly jurisdictionText: string | null;
  },
  units: readonly UnitIndexEntry[],
): NmInventoryPlacement | null {
  if (group.source !== 'nm-sos-results') {
    return null;
  }
  const text = stripTermLength(normaliseOfficeText(group.officeText));
  if (text === '') return null;

  // County Commissioner (by district or at-large).
  const countyCommNumber = parseCountyCommissionDistrictNumber(
    text,
    group.districtText,
    group.jurisdictionText,
  );
  if (countyCommNumber !== null) {
    const countyKey = matchInventoryCounty(units, group.jurisdictionText);
    return countyKey === null
      ? null
      : {
          unitKey: countyKey,
          officeTypeId: 'county-commission',
          label: `DISTRICT ${countyCommNumber}`,
          title: 'Board of County Commissioners',
        };
  }
  if (text === 'county commissioner at large' || text === 'county councilor') {
    const countyKey = matchInventoryCounty(units, group.jurisdictionText);
    return countyKey === null
      ? null
      : {
          unitKey: countyKey,
          officeTypeId: 'county-commission',
          label: null,
          title: 'Board of County Commissioners',
        };
  }

  // County row offices (`County Sheriff`, `County Assessor`, `County Clerk`, `County Treasurer`, `Probate Judge`).
  const countyRowText =
    group.jurisdictionText !== null &&
    !(text in NM_INVENTORY_COUNTY_ROW) &&
    text.startsWith(
      `${plain(group.jurisdictionText)
        .replace(/\s+county$/u, '')
        .trim()} county `,
    )
      ? text.slice(
          `${plain(group.jurisdictionText)
            .replace(/\s+county$/u, '')
            .trim()} `.length,
        )
      : text;
  const countyRow = NM_INVENTORY_COUNTY_ROW[countyRowText];
  if (countyRow !== undefined) {
    if (group.jurisdictionText === null) return null;
    if (
      group.districtText !== null &&
      !sameCountyText(group.districtText, group.jurisdictionText)
    ) {
      return null;
    }
    const countyKey = matchInventoryCounty(units, group.jurisdictionText);
    return countyKey === null
      ? null
      : {
          unitKey: countyKey,
          officeTypeId: countyRow.officeTypeId,
          label: null,
          title: countyRow.title,
        };
  }

  if (group.districtText === null) {
    return null;
  }
  const rawDistrict = group.districtText.trim();
  const foldedDistrict = plain(rawDistrict);
  if (foldedDistrict === '') return null;

  // Municipal Mayor.
  const inlineMayor = /^(?:(?:city|town|village) of )?(?<city>.+?) mayor$/u.exec(text);
  if (
    text === 'mayor' ||
    text === 'city mayor' ||
    text === 'town mayor' ||
    text === 'village mayor' ||
    inlineMayor !== null
  ) {
    const parsedCity = parseNmCityArea(rawDistrict, group.jurisdictionText);
    const cityKey =
      matchInventoryUnit(units, 'city', parsedCity.place, CITY_SUFFIXES) ??
      (inlineMayor?.groups?.['city'] !== undefined
        ? matchInventoryUnit(units, 'city', inlineMayor.groups['city'], CITY_SUFFIXES)
        : null);
    return cityKey === null
      ? null
      : { unitKey: cityKey, officeTypeId: 'mayor', label: null, title: 'Mayor' };
  }

  // Municipal Judge.
  if (
    /^(?:(?:full[- ]?time |part[- ]?time )?municipal judge(?: division [1-9]\d?)?)$/u.test(text)
  ) {
    const parsedCity = parseNmCityArea(rawDistrict, group.jurisdictionText);
    const cityKey = matchInventoryUnit(units, 'city', parsedCity.place, CITY_SUFFIXES);
    return cityKey === null
      ? null
      : { unitKey: cityKey, officeTypeId: 'trial-judge', label: null, title: 'Municipal Judge' };
  }

  // Community College Board.
  const collegeMatch = COLLEGE_BOARD.exec(text);
  const looksLikeCollegeDistrict =
    /\b(?:community college|junior college|san juan college)\b/u.test(foldedDistrict);
  if (collegeMatch !== null && (looksLikeCollegeDistrict || !/^board of trustees/u.test(text))) {
    const parsedCollege = parseNmCollegeArea(rawDistrict);
    const collegeKey = matchInventoryUnit(
      units,
      'school_district',
      parsedCollege.place,
      COLLEGE_SUFFIXES,
    );
    if (collegeKey !== null) {
      return {
        unitKey: collegeKey,
        officeTypeId: 'community-college-board',
        label: null,
        title: 'Board',
      };
    }
  }

  // School Board.
  if (SCHOOL_BOARD.test(text)) {
    const parsedSchool = parseNmSchoolArea(rawDistrict);
    const schoolKey = matchInventoryUnit(
      units,
      'school_district',
      parsedSchool.place,
      SCHOOL_SUFFIXES,
      NM_SCHOOL_ALIASES,
    );
    return schoolKey === null
      ? null
      : {
          unitKey: schoolKey,
          officeTypeId: 'school-board',
          label: null,
          title: 'Board of Education',
        };
  }

  // Soil and Water Conservation District.
  const isSoilDistrict =
    /\bsoil\b/u.test(foldedDistrict) && /\bconservation\b/u.test(foldedDistrict);
  if (
    SOIL_SUPERVISOR.test(text) ||
    (isSoilDistrict &&
      /^(?:(?:soil[- ]?(?:and|&)?[- ]?water )?supervisor\b|board member$)/u.test(text))
  ) {
    const cleanedSwcd = foldedDistrict.replace(/\s+position\s+\d+$/u, '').trim();
    const swcdKey = matchInventoryUnit(
      units,
      'special_district',
      cleanedSwcd,
      SWCD_SUFFIXES,
      NM_SWCD_ALIASES,
    );
    return swcdKey === null
      ? null
      : {
          unitKey: swcdKey,
          officeTypeId: 'soil-water-conservation-board',
          label: null,
          title: 'Board of Supervisors',
        };
  }

  // Water and Sanitation / Public Water Works Authority.
  if (WATER_DIRECTOR.test(text)) {
    const isPublicWaterWorks = /^public water works authority director$/u.test(text);
    const cleanedWater = foldedDistrict.replace(/\s+\d+$/u, '').trim();
    const key = matchInventoryUnit(
      units,
      'special_district',
      cleanedWater,
      SPECIAL_SUFFIXES,
      NM_WATER_ALIASES,
    );
    return key === null
      ? null
      : {
          unitKey: key,
          officeTypeId: isPublicWaterWorks ? 'special-district-other' : 'water-district-board',
          label: null,
          title: 'Board of Directors',
        };
  }

  // Special Hospital District.
  if (HOSPITAL_BOARD.test(text)) {
    const cleanedHospital = foldedDistrict
      .replace(/\s+district\s+\d+$/u, '')
      .replace(/\s+\d+$/u, '')
      .trim();
    const key = matchInventoryUnit(units, 'special_district', cleanedHospital, SPECIAL_SUFFIXES);
    return key === null
      ? null
      : {
          unitKey: key,
          officeTypeId: 'hospital-district-board',
          label: null,
          title: 'Board of Trustees',
        };
  }

  // Flood Control Authority / District.
  const floodLead = /^(?:district (?<leadPos>[1-9]\d?) )?director$/u.exec(text);
  const isFloodDistrict = /\b(?:flood|amafca|sscafca|escafca)\b/u.test(foldedDistrict);
  if (FLOOD_DIRECTOR.test(text) || (floodLead !== null && isFloodDistrict)) {
    const cleanedFlood = foldedDistrict
      .replace(/\s+director\s+district\s+\d+$/u, '')
      .replace(/\s+district\s+\d+$/u, '')
      .replace(/\s+\d+$/u, '')
      .trim();
    const key = matchInventoryUnit(
      units,
      'special_district',
      cleanedFlood,
      SPECIAL_SUFFIXES,
      NM_FLOOD_ALIASES,
    );
    return key === null
      ? null
      : {
          unitKey: key,
          officeTypeId: 'special-district-other',
          label: null,
          title: 'Board of Directors',
        };
  }

  // Municipal Council / Councilor / Commissioner / Trustee.
  if (
    COUNCIL_AT_LARGE.test(text) ||
    COUNCIL_ANY.test(text) ||
    LEADING_DISTRICT_COUNCIL.test(text)
  ) {
    const parsedCity = parseNmCityArea(rawDistrict, group.jurisdictionText);
    const cityKey = matchInventoryUnit(units, 'city', parsedCity.place, CITY_SUFFIXES);
    return cityKey === null
      ? null
      : { unitKey: cityKey, officeTypeId: 'city-council', label: null, title: 'Council' };
  }

  return null;
}
