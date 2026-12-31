// The contest map of Kansas's Official Vote Totals (PIPE-results-state rule 1, 8.4 rule 3). A race
// is its office and its numbers (`Kansas House of Representatives 12`, `District Court Judge 8-2`,
// and in the 2018 files zero-padded, `District Magistrate Judge 012-04`, `Court of Appeals Judge
// -05`). The race is written back as the candidate list's office text (`Kansas House of
// Representatives, District 12`) and placed by the Kansas filing contest map, which reads the
// same offices. A district attorney, whom the lists have not shown, is placed here by the title of
// its judicial district's office. A constitutional amendment and the presidential ticket name no
// office of the state and place nothing.
import type { AllowedFilingRow } from '@citizenrun/shared';
import {
  ordinal,
  resolveOffice as resolveListOffice,
} from '../../../filings/adapters/ks-sos/contest-map.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat, SeatLabelSpec, SubDistrictKind } from './sole-board.ts';

/** A race: its office, then a number or `<district>-<seat>`, either zero-padded, the first one after a hyphen in 2018. */
const RACE = /^(.*?)(?:,?\s+(?:District\s+)?)?-?0*(\d{1,3})(?:-0*(\d{1,3}))?$/u;
/** Explicit comma-separated court label (`District Court Judge, District 18, Division 8`). */
const COURT_NAMED =
  /^(District (?:Court|Magistrate) Judge),?\s+District\s+0*(\d{1,3}),?\s+(Division|Position)\s+0*(\d{1,3})$/iu;
/** Ordinal judicial district court label (`District Judge, 10th Judicial District, Division 8`). */
const COURT_ORDINAL =
  /^District\s+(?:(Court|Magistrate)\s+)?Judge,?\s+0*(\d{1,2})(?:st|nd|rd|th)\s+Judicial District(?:,?\s+(Division|Position)\s+0*(\d{1,3}))?$/iu;
/** Ordinal judicial district attorney heading (`District Attorney, 10th Judicial District`). */
const DA_ORDINAL = /^District Attorney,?\s+0*(\d{1,2})(?:st|nd|rd|th)\s+Judicial District$/iu;

/** The offices whose one number is a position, not a district. */
const POSITION_OFFICES: ReadonlySet<string> = new Set([
  'supreme court justice',
  'court of appeals judge',
]);
/** The offices whose second number is a division; every other office's is a position. */
const DIVISION_OFFICES: ReadonlySet<string> = new Set(['district court judge']);

const DISTRICT_ATTORNEY = 'district attorney';
const US_SENATE = 'united states senate';

const KS_MUNICIPAL_MAYOR_RE =
  /^(?:(?:(?<city1>[a-z0-9 .'-]+?)\s*(?:-|\u2013|\u2014|,)?\s+)mayor|mayor\s*(?:-|\u2013|\u2014|,|\bof\b)?\s*(?<city2>[a-z0-9 .'-]+))(?:\s*\([^)]*\))?$/iu;
const KS_COUNCIL_SEAT_TAIL_RE =
  /\s*(?:-|\u2013|\u2014|,)?\s*(?<seat>(?:(?:ward|district|precinct|sub-?district)\s+0*(?:\d{1,2}|[a-z])\s*,?\s*(?:position|pos\.?|seat)\s*#?\s*0*\d{1,2}[a-z]?|(?:north[- ]?east|north[- ]?west|south[- ]?east|south[- ]?west|north|south|east|west|central)\s+district|(?:ward|district|precinct|position|pos\.?|seat)\s*#?\s*0*(?:\d{1,2}[a-z]?|[a-z])))$/iu;
const KS_MUNICIPAL_COUNCIL_RE =
  /^(?:(?<city1>[a-z0-9 .'-]+?)\s*(?:-|\u2013|\u2014|,)?\s+)?(?:city\s+council(?:\s+member)?|council\s*member|city\s+commission(?:er)?|governing\s+body)(?:\s*(?:-|\u2013|\u2014|,|\bof\b)?\s*(?<city2>[a-z0-9 .'-]+?))?(?:\s*\([^)]*\))?$/iu;

/** Canonical Office cell names for common Kansas export phrasing variants. */
const OFFICE_ALIASES: Readonly<Record<string, string>> = {
  'united states senator': 'United States Senate',
  'u.s. senator': 'United States Senate',
  'u.s. senate': 'United States Senate',
  'us senator': 'United States Senate',
  'us senate': 'United States Senate',
  'u.s. house of representatives': 'United States House of Representatives',
  'u.s. representative': 'United States House of Representatives',
  'united states representative': 'United States House of Representatives',
  'us house of representatives': 'United States House of Representatives',
  'us representative': 'United States House of Representatives',
  'governor / lieutenant governor': 'Governor / Lt. Governor',
  'governor and lt. governor': 'Governor / Lt. Governor',
  'governor and lieutenant governor': 'Governor / Lt. Governor',
  'governor & lt. governor': 'Governor / Lt. Governor',
  'state senate': 'Kansas Senate',
  'state senator': 'Kansas Senate',
  'kansas state senate': 'Kansas Senate',
  'kansas state senator': 'Kansas Senate',
  'state house': 'Kansas House of Representatives',
  'state house of representatives': 'Kansas House of Representatives',
  'state representative': 'Kansas House of Representatives',
  'kansas state representative': 'Kansas House of Representatives',
  'state board of education': 'Member, State Board of Education',
};

/** A race read: the office as written and its district, position and division (null where it has none). */
export type KsRace = {
  readonly office: string;
  readonly district: number | null;
  readonly position: number | null;
  readonly division: number | null;
};

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
}

function canonicalOffice(office: string): string {
  return OFFICE_ALIASES[plain(office)] ?? office;
}

/** The office and numbers of a race's name. */
export function ksRace(contestName: string): KsRace {
  const text = contestName.replace(/\s+/gu, ' ').trim();
  const courtNamed = COURT_NAMED.exec(text);
  if (courtNamed !== null) {
    const office = courtNamed[1] ?? text;
    const district = Number(courtNamed[2]);
    const kind = (courtNamed[3] ?? '').toLowerCase();
    const second = Number(courtNamed[4]);
    return kind === 'division'
      ? { office, district, position: null, division: second }
      : { office, district, position: second, division: null };
  }
  const courtOrdinal = COURT_ORDINAL.exec(text);
  if (courtOrdinal !== null) {
    const isMagistrate = (courtOrdinal[1] ?? '').toLowerCase() === 'magistrate';
    const office = isMagistrate ? 'District Magistrate Judge' : 'District Court Judge';
    const district = Number(courtOrdinal[2]);
    const kind = courtOrdinal[3]?.toLowerCase() ?? null;
    const second = courtOrdinal[4] === undefined ? null : Number(courtOrdinal[4]);
    return kind === 'division' || (!isMagistrate && second !== null && kind === null)
      ? { office, district, position: null, division: second }
      : { office, district, position: second, division: null };
  }
  const daOrdinal = DA_ORDINAL.exec(text);
  if (daOrdinal !== null) {
    return {
      office: 'District Attorney',
      district: Number(daOrdinal[1]),
      position: null,
      division: null,
    };
  }
  const match = /^(.*?) -?0*(\d{1,3})(?:-0*(\d{1,3}))?$/u.exec(text) ?? RACE.exec(text);
  if (match === null || (match[1] ?? '').trim() === '') {
    return { office: text, district: null, position: null, division: null };
  }
  const office = (match[1] ?? text).trim();
  const first = Number(match[2]);
  const second = match[3] === undefined ? null : Number(match[3]);
  if (POSITION_OFFICES.has(plain(office))) {
    return { office, district: null, position: first, division: null };
  }
  return DIVISION_OFFICES.has(plain(office))
    ? { office, district: first, position: null, division: second }
    : { office, district: first, position: second, division: null };
}

/** The race as the candidate list writes its office: the Office cell, then `District N`, `Position N` and `Division N`. */
export function ksListOfficeText(race: KsRace): string {
  return [
    canonicalOffice(race.office),
    race.district === null ? '' : `District ${String(race.district)}`,
    race.position === null ? '' : `Position ${String(race.position)}`,
    race.division === null ? '' : `Division ${String(race.division)}`,
  ]
    .filter((part) => part !== '')
    .join(', ');
}

/** The one office alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  if (offices.length === 1) return offices[0]?.slug ?? null;
  const dated = offices.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  return dated.length === 1 ? (dated[0]?.slug ?? null) : null;
}

/** Normalizes a Kansas city name while keeping literal `"City"` intact (`Park` != `Park City`). */
function ksCityKey(raw: string): string {
  return plain(raw)
    .replace(/^(?:the\s+)?city\s+of\s+/u, '')
    .replace(/\./gu, '')
    .trim();
}

/** Strips only the Census trailing lowercase `" city"` suffix from a jurisdiction name (`Park City city` -> `park city`). */
function ksUnitCityKey(unitName: string): string {
  return plain(unitName)
    .replace(/ city$/u, '')
    .replace(/\./gu, '')
    .trim();
}

function findKsCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const wanted = ksCityKey(named !== '' ? named : (row.jurisdiction_text ?? ''));
  if (wanted === '') return null;
  const matches = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && ksUnitCityKey(unit.name) === wanted,
  );
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

const KS_COUNTY_BRACKET_RE =
  /^(?<name>.+?)\s*(?:\((?<parenCounty>[^()]+?)\)|\[(?<squareCounty>[^[\]]+?)\])$/u;

const KS_SPECIAL_DISTRICT_RE =
  /^(?:(?<unit1>.+?)\s*(?:-|\u2013|\u2014)\s*(?:special\s+district\s+board|improvement\s+district\s+board|water\s+district\s+board|board\s+of\s+(?:directors|trustees)|board(?:\s+member)?)|(?<unit2>.+?\s+improvement\s+district)(?:\s*(?:-|\u2013|\u2014|,)?\s*(?:board(?:\s+of\s+(?:directors|trustees))?|directors?|trustees?|members?))?)(?:\s*\(\s*unexpired\s*\))?$/iu;

/**
 * Strips a trailing county-in-brackets qualifier from a Kansas special/improvement district name
 * (e.g. `Crestview Country Club Improvement District (Sedgwick County)` or
 * `Meadowlark Improvement District [Butler]`), returning the clean district name and the
 * normalized county base name (if any) for disambiguation.
 */
export function stripKsCountyBracket(raw: string): {
  readonly name: string;
  readonly county: string | null;
} {
  const trimmed = raw.replace(/\s+/gu, ' ').trim();
  const match = KS_COUNTY_BRACKET_RE.exec(trimmed);
  if (match?.groups?.['name'] === undefined) {
    return { name: trimmed, county: null };
  }
  const bracket = (match.groups['parenCounty'] ?? match.groups['squareCounty'] ?? '').trim();
  // Do not treat vote-for or term qualifiers as county brackets.
  if (bracket === '' || /\b(?:vote\s+for|elect|unexpired|term|year|short|full)\b/iu.test(bracket)) {
    return { name: trimmed, county: null };
  }
  const county = plain(bracket)
    .replace(/\s+county$/u, '')
    .trim();
  return {
    name: match.groups['name'].trim(),
    county: county === '' ? null : county,
  };
}

function findKsSpecialDistrict(
  rawUnit: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const { name, county: bracketCounty } = stripKsCountyBracket(rawUnit);
  const wanted = plain(name).replace(/\./gu, '').trim();
  if (wanted === '') return null;
  const matches = parse.jurisdictions.filter(
    (unit) => unit.kind === 'special_district' && plain(unit.name).replace(/\./gu, '') === wanted,
  );
  if (matches.length === 1) return matches[0] ?? null;
  if (matches.length === 0) return null;

  const countyName =
    bracketCounty ??
    plain(row.jurisdiction_text ?? '')
      .replace(/\s+county$/u, '')
      .trim();
  if (countyName === '') return null;
  const countyUnits = parse.jurisdictions.filter(
    (u) =>
      u.kind === 'county' &&
      plain(u.name)
        .replace(/\s+county$/u, '')
        .trim() === countyName,
  );
  if (countyUnits.length !== 1 || countyUnits[0] === undefined) return null;
  const countyKey = countyUnits[0].key;
  const inCounty = matches.filter((u) => u.parentKey === countyKey);
  return inCounty.length === 1 ? (inCounty[0] ?? null) : null;
}

function parseKsSeatSpec(seatNorm: string): SeatLabelSpec {
  const compound =
    /^(ward|district|precinct|sub-?district)\s+([a-z0-9]+)\s+(position|seat)\s+([a-z0-9]+)$/u.exec(
      seatNorm,
    );
  if (compound !== null) {
    const rawKind =
      compound[1] === 'sub-district' || compound[1] === 'subdistrict' ? 'district' : compound[1];
    return {
      kind: rawKind as SubDistrictKind,
      value: compound[2] ?? '',
      subKind: compound[3] as 'position' | 'seat',
      subValue: compound[4] ?? '',
    };
  }
  const simple = /^(ward|district|precinct|position|seat)\s+([a-z0-9]+)$/u.exec(seatNorm);
  if (simple !== null) {
    return { kind: simple[1] as SubDistrictKind, value: simple[2] ?? '' };
  }
  const dir =
    /^(northeast|northwest|southeast|southwest|north|south|east|west|central)\s+district$/u.exec(
      seatNorm,
    );
  if (dir !== null) {
    return { kind: 'district', value: dir[1] ?? '' };
  }
  return { kind: 'seat', value: seatNorm };
}

function resolveKsMunicipal(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  const cleaned = row.office_text
    .replace(/\(\s*(?:vote\s+for|elect)\b[^)]*\)/giu, '')
    .replace(/\b(?:unexpired(?:\s+term)?|at[- ]large)\b/giu, '')
    .replace(/\s+/gu, ' ')
    .trim();

  const mayorMatch = KS_MUNICIPAL_MAYOR_RE.exec(cleaned);
  if (mayorMatch !== null) {
    const city =
      (mayorMatch.groups?.['city1'] ? findKsCity(mayorMatch.groups['city1'], row, parse) : null) ??
      (mayorMatch.groups?.['city2'] ? findKsCity(mayorMatch.groups['city2'], row, parse) : null) ??
      findKsCity('', row, parse);
    if (city !== null) {
      const slug = pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'mayor',
        ),
        row,
        parse,
      );
      if (slug !== null) return { officeSlug: slug, seatLabel: null };
    }
  }

  const seatTailMatch = KS_COUNCIL_SEAT_TAIL_RE.exec(cleaned);
  const councilBase =
    seatTailMatch !== null ? cleaned.slice(0, seatTailMatch.index).trim() : cleaned;
  const councilMatch = KS_MUNICIPAL_COUNCIL_RE.exec(councilBase);
  if (councilMatch !== null) {
    const city =
      (councilMatch.groups?.['city1']
        ? findKsCity(councilMatch.groups['city1'], row, parse)
        : null) ??
      (councilMatch.groups?.['city2']
        ? findKsCity(councilMatch.groups['city2'], row, parse)
        : null) ??
      findKsCity('', row, parse);
    if (city !== null) {
      const offices = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      const seatRaw =
        seatTailMatch?.groups?.['seat'] ??
        (row.district_text !== null && row.district_text.trim() !== ''
          ? row.district_text.trim()
          : undefined);
      if (seatRaw !== undefined) {
        const seatNorm = plain(seatRaw)
          .replace(/\bpos(?:\.|\b)\s*/gu, 'position ')
          .replace(/#/gu, '')
          .replace(/\b0+(\d+[a-z]?)\b/gu, '$1')
          .replace(/,/gu, ' ')
          .replace(/\s+/gu, ' ')
          .trim();
        const seatKebab = seatNorm.replace(/\s+/gu, '-');
        const bySeat = offices.filter(
          (office) =>
            plain(office.title).endsWith(`, ${seatNorm}`) ||
            office.districtKey.endsWith(`:${seatKebab}`),
        );
        return resolveBoardSeat({
          offices,
          matched: bySeat,
          seat: parseKsSeatSpec(seatNorm),
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      const atLargeOnly = offices.filter(
        (office) =>
          office.districtKey === city.key ||
          office.districtKey.startsWith('tiger:place:') ||
          plain(office.title).endsWith(', at-large'),
      );
      const slug = pickOne(atLargeOnly.length > 0 ? atLargeOnly : offices, row, parse);
      return slug === null ? null : { officeSlug: slug, seatLabel: null };
    }
  }

  // Improvement districts and special district boards (stripping trailing county in brackets).
  const specialMatch = KS_SPECIAL_DISTRICT_RE.exec(cleaned);
  const rawSpecialUnit = specialMatch?.groups?.['unit1'] ?? specialMatch?.groups?.['unit2'];
  if (rawSpecialUnit !== undefined) {
    const unit = findKsSpecialDistrict(rawSpecialUnit, row, parse);
    if (unit !== null) {
      const specialOffices = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          (office.officeTypeId === 'special-district-other' ||
            office.officeTypeId === 'water-district-board' ||
            office.officeTypeId === 'fire-district-board'),
      );
      const slug = pickOne(specialOffices, row, parse);
      if (slug !== null) return { officeSlug: slug, seatLabel: null };
    }
  }

  return null;
}

/** The office slug and optional seat label a race places; null when none or several fit. */
export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  const municipal = resolveKsMunicipal(row, parse);
  if (municipal !== null) return municipal;

  const race = ksRace(row.office_text);
  if (plain(race.office) === DISTRICT_ATTORNEY) {
    if (race.district === null) return null;
    const title = plain(`District Attorney, ${ordinal(race.district)} Judicial District`);
    const slug = pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.officeTypeId === 'district-attorney' &&
          plain(office.title) === title,
      ),
      row,
      parse,
    );
    return slug === null ? null : { officeSlug: slug, seatLabel: null };
  }
  const officeText = ksListOfficeText(race);
  const placed = resolveListOffice({ ...row, office_text: officeText }, parse);
  if (placed !== null) return { officeSlug: placed, seatLabel: null };
  if (plain(canonicalOffice(race.office)) !== US_SENATE) return null;
  const senate = senateSeatOfYear(row, parse);
  return senate === null ? null : { officeSlug: senate, seatLabel: null };
}

/** The slug of the one office a race places; null when it places none or several fit. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  return resolveOfficeWithSeat(row, parse)?.officeSlug ?? null;
}
