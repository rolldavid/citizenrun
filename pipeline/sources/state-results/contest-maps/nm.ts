// New Mexico's results contest map (PIPE-results-state): federal, statewide, judicial, county and
// Local Election Act (municipal, school, community college, special district) contests of the
// Secretary of State's ElectionStats downloads (`nm-sos-results`). Legislative contests stay in
// `southern-contest.ts`. Congressional, Public Education Commission and county commission district
// seats require post-2021 dates (`>= 2022-01-01`).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { isSubUnitDistrictKey } from '../../../lib/district-keys.ts';
import { ordinal } from '../../../filings/adapters/ks-sos/contest-map.ts';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/nm-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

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
): string | null {
  const inUnit = parse.offices.filter(
    (o) =>
      !o.placeholder &&
      o.jurisdictionKey === unitKey &&
      o.officeTypeId === officeTypeId &&
      (titleMatch === undefined || titleMatch.test(o.title)),
  );
  if (inUnit.length === 0) return null;
  // Civera encodes whole-municipality local districts with 3-digit internal codes (e.g. `Chama - 215`,
  // `Angel Fire - 600`). Numbers 1..99 can denote a by-district seat when the unit has district seats.
  if (!atLargeHint && seatNumber !== null && seatNumber < 100) {
    const suffix = `:district-${String(seatNumber)}`;
    const byDistrict = inUnit.filter((o) => o.districtKey.endsWith(suffix));
    if (byDistrict.length > 0) return pickOne(byDistrict, row, parse);
    // Do not collapse a numbered district seat onto an at-large body when no district office matches.
    return null;
  }
  const atLarge = inUnit.filter((o) => !isSubUnitDistrictKey(o.districtKey));
  return pickOne(atLarge, row, parse);
}

const CITY_SUFFIXES = ['city', 'town', 'village', 'municipality'] as const;
const SCHOOL_SUFFIXES = [
  'municipal school district',
  'independent school district',
  'consolidated school district',
  'public school district',
  'municipal schools',
  'independent schools',
  'consolidated schools',
  'public schools',
  'school district',
  'schools',
  'municipal',
  'independent',
  'consolidated',
  'public',
] as const;
const COLLEGE_SUFFIXES = [
  'community college district',
  'community college',
  'branch community college',
  'branch community',
  'college district',
  'community',
  'college',
] as const;
const SWCD_SUFFIXES = [
  'soil and water conservation district',
  'soil water conservation district',
  'conservation district',
  'swcd',
] as const;
const SPECIAL_SUFFIXES = [
  'water and sanitation district',
  'sanitation district',
  'special hospital district',
  'hospital district',
  'flood control authority',
  'conservancy district',
  'special',
  'district',
] as const;

const COUNCIL_AT_LARGE =
  /^(?:city|town|village) (?:councilor|council member|commissioner|trustee) at large(?: [246][- ]year term)?$/u;
const COUNCIL_ANY =
  /^(?:(?:city|town|village) (?:councilor|council member|commissioner|trustee)|council ?member)(?: (?:position|district|ward) (?<seat>[1-9]\d?))?(?: [246][- ]year term)?$/u;
const SCHOOL_BOARD =
  /^(?:member(?: of the)? )?(?:school board|board of education)(?: member)?(?: (?<atLarge>at large)| (?:position|district) (?<pos>[1-9]\d?))?(?: [246][- ]year term)?$/u;
const COLLEGE_BOARD =
  /^(?:(?:branch )?community )?college (?:board|trustee)(?: of trustees)?(?: member)?(?: (?<atLarge>at large)| (?:position|district) (?<pos>[1-9]\d?))?(?: [246][- ]year term)?$/u;

const NM_TERM_TAIL = /\s+[246][- ]year term$/u;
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

/** The slug of the one New Mexico office a results contest places; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'NM') {
    return null;
  }
  const rawText = normaliseOfficeText(row.office_text);
  const text = stripTermLength(rawText);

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

  if (text === 'county commissioner') {
    if (
      row.election_date < '2022-01-01' ||
      row.district_text === null ||
      row.jurisdiction_text === null
    ) {
      return null;
    }
    const trimmed = row.district_text.trim();
    const withCounty = /^(?<county>.+?)\s*-\s*(?:district\s+)?(?<number>[1-9]\d?)$/iu.exec(trimmed);
    const bareDist = /^district\s+(?<number>[1-9]\d?)$/iu.exec(trimmed);
    const number = withCounty?.groups?.['number'] ?? bareDist?.groups?.['number'];
    if (number === undefined) {
      return null;
    }
    const county = withCounty?.groups?.['county'];
    if (county !== undefined && !sameCountyText(county, row.jurisdiction_text)) {
      return null;
    }
    return resolveFilingOffice(
      {
        ...row,
        office_text: `County Commissioner District ${number}`,
        district_text: `District ${number}`,
      },
      parse,
    );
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
    const { place, number } = splitPlaceDistrict(row.district_text);

    if (
      text === 'mayor' ||
      text === 'city mayor' ||
      text === 'town mayor' ||
      text === 'village mayor'
    ) {
      const cityKey = matchUnitKey(parse, 'city', place, CITY_SUFFIXES);
      return cityKey === null ? null : resolveLocalSeat(parse, row, cityKey, 'mayor', null, true);
    }

    if (text === 'municipal judge' || /^municipal judge division [1-9]\d?$/u.test(text)) {
      const cityKey = matchUnitKey(parse, 'city', place, CITY_SUFFIXES);
      return cityKey === null
        ? null
        : resolveLocalSeat(parse, row, cityKey, 'trial-judge', null, true, /\bmunicipal judge\b/iu);
    }

    const councilMatch = COUNCIL_ANY.exec(text);
    if (COUNCIL_AT_LARGE.test(text) || councilMatch !== null) {
      const cityKey = matchUnitKey(parse, 'city', place, CITY_SUFFIXES);
      if (cityKey === null) return null;
      const modSeat =
        councilMatch?.groups?.['seat'] === undefined ? null : Number(councilMatch.groups['seat']);
      const seat = number ?? modSeat;
      const atLarge = COUNCIL_AT_LARGE.test(text) || seat === null || seat >= 100;
      return resolveLocalSeat(parse, row, cityKey, 'city-council', seat, atLarge);
    }

    const schoolMatch = SCHOOL_BOARD.exec(text);
    if (schoolMatch) {
      const schoolKey = matchUnitKey(parse, 'school_district', place, SCHOOL_SUFFIXES);
      if (schoolKey === null) return null;
      const pos =
        schoolMatch.groups?.['pos'] === undefined ? null : Number(schoolMatch.groups['pos']);
      const seat = number ?? pos;
      const atLarge = schoolMatch.groups?.['atLarge'] !== undefined || seat === null || seat >= 100;
      return resolveLocalSeat(parse, row, schoolKey, 'school-board', seat, atLarge);
    }

    const collegeMatch = COLLEGE_BOARD.exec(text);
    if (collegeMatch) {
      const collegeKey = matchUnitKey(parse, 'school_district', place, COLLEGE_SUFFIXES);
      if (collegeKey === null) return null;
      const pos =
        collegeMatch.groups?.['pos'] === undefined ? null : Number(collegeMatch.groups['pos']);
      const seat = number ?? pos;
      const atLarge =
        collegeMatch.groups?.['atLarge'] !== undefined || seat === null || seat >= 100;
      return resolveLocalSeat(parse, row, collegeKey, 'community-college-board', seat, atLarge);
    }

    if (
      text === 'soil-water supervisor' ||
      text === 'soil-water supervisor at large' ||
      text === 'soil water supervisor' ||
      text === 'soil water supervisor at large' ||
      text === 'soil and water conservation district supervisor'
    ) {
      const swcdKey = matchUnitKey(parse, 'special_district', place, SWCD_SUFFIXES);
      return swcdKey === null
        ? null
        : resolveLocalSeat(parse, row, swcdKey, 'soil-water-conservation-board', null, true);
    }

    if (
      /^(?:water[- ]sanitation director|water and sanitation district (?:board member|director))(?: (?:at large|position [1-9]\d?))?$/u.test(
        text,
      )
    ) {
      const key = matchUnitKey(parse, 'special_district', place, SPECIAL_SUFFIXES);
      return key === null
        ? null
        : resolveLocalSeat(parse, row, key, 'water-district-board', null, true);
    }

    if (
      /^(?:special )?hospital district (?:board of directors|board member|trustee)(?: (?:at large|position [1-9]\d?))?$/u.test(
        text,
      )
    ) {
      const key = matchUnitKey(parse, 'special_district', place, SPECIAL_SUFFIXES);
      return key === null
        ? null
        : resolveLocalSeat(parse, row, key, 'hospital-district-board', null, true);
    }

    if (
      /^(?:(?:arroyo )?flood control authority(?: (?:board of directors|director))?)(?: (?:at large|position [1-9]\d?))?$/u.test(
        text,
      )
    ) {
      const key = matchUnitKey(parse, 'special_district', place, SPECIAL_SUFFIXES);
      if (key === null) return null;
      const atLarge = text.endsWith('at large') || number === null || number >= 100;
      return resolveLocalSeat(parse, row, key, 'special-district-other', number, atLarge);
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
