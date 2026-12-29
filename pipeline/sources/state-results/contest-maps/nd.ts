// North Dakota results contest map: deterministic rules from a contest name to one non-placeholder
// office in the parse context. Statewide offices sit on state:ND; legislative seats on their TIGER
// district (including lettered House sub-districts); judicial district seats on their numbered
// judgeship; county offices in the named county; county commissioners by district or at large;
// city mayors and councils in the named city; township officers in the named township; and
// school, park, soil conservation, Southwest Water Authority, and Garrison Diversion Conservancy
// District seats in their districts.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { isSubUnitDistrictKey, matchesSubDistrictKey } from '../../../lib/district-keys.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { numberedGeoid } from '../../openstates-districts/numbered.ts';
import { senateSeatOfYear } from './senate.ts';

/** North Dakota's state FIPS code, the prefix of its TIGER district keys. */
const ND_FIPS = '38';
const ND_STATE_KEY = 'state:ND';

type Place =
  | 'state'
  | 'sldu'
  | 'sldl'
  | 'judicial_district'
  | 'county'
  | 'county_seat'
  | 'city'
  | 'township'
  | 'school_district'
  | 'special_district'
  | 'southwest_water'
  | 'garrison_diversion';

export type NdOfficeRule = {
  readonly id: string;
  /** Over the contest name, normalised, less unexpired or term-length words. */
  readonly test: RegExp;
  /** The office type; null when the title alone tells the office (a county's row offices). */
  readonly officeTypeId: string | null;
  /** Over the office's title; null when the type and place alone decide. */
  readonly title: RegExp | null;
  readonly place: Place;
};

/** Separator between combined county office roles (`/`, `-`, `&`, `and`). */
const SEP = String.raw`(?:\s*[\/&-]\s*|\s+and\s+)`;

/** The first match wins: a combined county office before its parts, statewide before county. */
export const ND_RESULTS_RULES: readonly NdOfficeRule[] = [
  {
    id: 'us-senate',
    test: /^(?:united states|u\.? ?s\.?) (?:senator|senate)$/u,
    officeTypeId: 'us-senate',
    title: null,
    place: 'state',
  },
  {
    id: 'us-house',
    test: /^(?:representative in congress|(?:united states|u\.? ?s\.?) representative)$/u,
    officeTypeId: 'us-house',
    title: null,
    place: 'state',
  },
  {
    // The Governor and the Lieutenant Governor run as one ticket, a contest of the Governor's office.
    id: 'governor',
    test: /^governor(?: (?:\band\b|\/) (?:lt\.?|lieutenant) governor)?$/u,
    officeTypeId: 'governor',
    title: null,
    place: 'state',
  },
  {
    id: 'lieutenant-governor',
    test: /^(?:lt\.?|lieutenant) governor$/u,
    officeTypeId: 'statewide-executive-other',
    title: /\blieutenant governor\b/iu,
    place: 'state',
  },
  {
    id: 'secretary-of-state',
    test: /^secretary of state$/u,
    officeTypeId: 'secretary-of-state',
    title: null,
    place: 'state',
  },
  {
    id: 'attorney-general',
    test: /^attorney general$/u,
    officeTypeId: 'attorney-general',
    title: null,
    place: 'state',
  },
  {
    id: 'state-auditor',
    test: /^state auditor$/u,
    officeTypeId: 'statewide-executive-other',
    title: /\bstate auditor\b/iu,
    place: 'state',
  },
  {
    id: 'state-treasurer',
    test: /^state treasurer$/u,
    officeTypeId: 'state-treasurer',
    title: null,
    place: 'state',
  },
  {
    id: 'insurance-commissioner',
    test: /^(?:insurance commissioner|commissioner of insurance)$/u,
    officeTypeId: 'insurance-commissioner',
    title: null,
    place: 'state',
  },
  {
    id: 'superintendent-of-public-instruction',
    test: /^superintendent of public instruction$/u,
    officeTypeId: 'state-education-board',
    title: /\bsuperintendent of public instruction\b/iu,
    place: 'state',
  },
  {
    id: 'agriculture-commissioner',
    test: /^(?:agriculture commissioner|commissioner of agriculture)$/u,
    officeTypeId: 'statewide-executive-other',
    title: /\bagricultur/iu,
    place: 'state',
  },
  {
    id: 'tax-commissioner',
    test: /^(?:state )?tax commissioner$/u,
    officeTypeId: 'statewide-executive-other',
    title: /\btax commissioner\b/iu,
    place: 'state',
  },
  {
    id: 'public-service-commissioner',
    test: /^public service commission(?:er)?$/u,
    officeTypeId: 'utility-commission',
    title: null,
    place: 'state',
  },
  {
    id: 'supreme-court-justice',
    test: /^(?:(?:chief )?justice of the (?:north dakota )?supreme court|supreme court justice)$/u,
    officeTypeId: 'state-appellate-judge',
    title: /\bsupreme court\b/iu,
    place: 'state',
  },
  {
    id: 'district-court-judge',
    test: /^(?:judge of the district court(?:(?:,? | - )?judgeship)?|district(?: court)? judge(?:(?:,? | - )?judgeship)?)(?:,? | - )?(?:no\.?|#) ?[1-9]\d?$/u,
    officeTypeId: 'trial-judge',
    title: null,
    place: 'judicial_district',
  },
  {
    id: 'state-senate',
    test: /^state senat(?:or|e)$/u,
    officeTypeId: 'state-senate',
    title: null,
    place: 'sldu',
  },
  {
    id: 'state-house',
    test: /^state (?:representative|house)$/u,
    officeTypeId: 'state-house',
    title: null,
    place: 'sldl',
  },
  {
    id: 'county-sheriff',
    test: /^(?:county )?sheriff$/u,
    officeTypeId: 'sheriff',
    title: null,
    place: 'county',
  },
  {
    id: 'county-states-attorney',
    test: /^(?:county )?state'?s attorney$/u,
    officeTypeId: 'district-attorney',
    title: null,
    place: 'county',
  },
  {
    id: 'county-auditor-treasurer',
    test: new RegExp(`^(?:county )?(?:auditor${SEP}treasurer|treasurer${SEP}auditor)$`, 'u'),
    officeTypeId: null,
    title: /(?:\bauditor\b.*\btreasurer\b|\btreasurer\b.*\bauditor\b)/iu,
    place: 'county',
  },
  {
    id: 'county-treasurer-recorder-clerk',
    test: new RegExp(
      `^(?:county )?treasurer${SEP}recorder${SEP}clerk of (?:the )?(?:district )?court$`,
      'u',
    ),
    officeTypeId: null,
    title: /\btreasurer\b.*\brecorder\b.*\bclerk\b/iu,
    place: 'county',
  },
  {
    id: 'county-treasurer-recorder',
    test: new RegExp(`^(?:county )?(?:treasurer${SEP}recorder|recorder${SEP}treasurer)$`, 'u'),
    officeTypeId: null,
    title: /(?:\btreasurer\b.*\brecorder\b|\brecorder\b.*\btreasurer\b)/iu,
    place: 'county',
  },
  {
    id: 'county-recorder-clerk',
    test: new RegExp(
      `^(?:county )?(?:recorder${SEP}clerk of (?:the )?(?:district )?court|clerk of (?:the )?(?:district )?court${SEP}recorder)$`,
      'u',
    ),
    officeTypeId: null,
    title: /(?:\brecorder\b.*\bclerk\b|\bclerk\b.*\brecorder\b)/iu,
    place: 'county',
  },
  {
    id: 'county-auditor',
    test: /^(?:county )?auditor$/u,
    officeTypeId: null,
    title: /\bauditor\b/iu,
    place: 'county',
  },
  {
    id: 'county-treasurer',
    test: /^(?:county )?treasurer$/u,
    officeTypeId: null,
    title: /\btreasurer\b/iu,
    place: 'county',
  },
  {
    id: 'county-recorder',
    test: /^(?:county )?(?:recorder|register of deeds)$/u,
    officeTypeId: null,
    title: /\brecorder\b/iu,
    place: 'county',
  },
  {
    id: 'county-clerk-of-district-court',
    test: /^(?:county )?clerk of (?:the )?(?:district )?court$/u,
    officeTypeId: null,
    title: /\bclerk of (?:the )?district court\b/iu,
    place: 'county',
  },
  {
    id: 'county-commissioner',
    test: /^(?:board of )?county commissioners?(?: (?:- )?at[- ]large)?(?: (?:- )?by district)?(?: (?:- )?at[- ]large)?(?:(?:,? | - )?district 0*\d{1,2})?$/u,
    officeTypeId: 'county-commission',
    title: null,
    place: 'county_seat',
  },
  {
    id: 'city-mayor',
    test: /^(?:mayor|commission president|president(?:,? | of (?:the )?)?(?:board of )?city commissions?(?:ers)?|city commission president)$/u,
    officeTypeId: 'mayor',
    title: null,
    place: 'city',
  },
  {
    id: 'city-council',
    test: /^(?:(?:member(?:,?\s*|\s*-\s*))?(?:city )?(?:council ?members?|council|board of city commissioners|city commissioners?|city commission)|commissioners?|(?:city )?alderm[ae]n|(?:city )?alderpersons?|city council alderm[ae]n)(?:(?:,? | - | )?(?:at[- ]large|(?:ward|district) 0*\d{1,2}))?$/u,
    officeTypeId: 'city-council',
    title: null,
    place: 'city',
  },
  {
    id: 'township-supervisor',
    test: /^(?:township supervisors?|board of (?:township )?supervisors)$/u,
    officeTypeId: 'township-board',
    title: null,
    place: 'township',
  },
  {
    id: 'township-clerk',
    test: /^township clerk$/u,
    officeTypeId: 'township-officer',
    title: /\bclerk\b/iu,
    place: 'township',
  },
  {
    id: 'township-treasurer',
    test: /^township treasurer$/u,
    officeTypeId: 'township-officer',
    title: /\btreasurer\b/iu,
    place: 'township',
  },
  {
    id: 'township-assessor',
    test: /^township assessor$/u,
    officeTypeId: 'township-officer',
    title: /\bassessor\b/iu,
    place: 'township',
  },
  {
    id: 'soil-conservation-supervisor',
    test: /^(?:supervisor(?:,?\s*|\s*-\s*)soil (?:(?:and|&) water )?conservation(?: district)?|soil (?:(?:and|&) water )?conservation(?: district)? supervisor)$/u,
    officeTypeId: 'soil-water-conservation-board',
    title: null,
    place: 'special_district',
  },
  {
    id: 'park-commissioner',
    test: /^(?:(?:board of )?park (?:district |board )?(?:commissioners?|board(?: members?)?|members?)|(?:commissioners?|members?)(?:,?\s*|\s*-\s*)park (?:district|board))$/u,
    officeTypeId: 'special-district-other',
    title: /\b(?:commissioner|park)\b/iu,
    place: 'special_district',
  },
  {
    id: 'school-board',
    test: /^(?!.*\b(?:measure|minutes|publication|publishing|levy|bond|tax|question|referendum)\b)(?:(?:member(?:,?\s*|\s*-\s*))?(?:(?:rural|city|at[- ]large)\s+)?(?:public )?school (?:board|district board)(?: members?| directors?)?|school (?:board )?directors?|board of education(?: members?)?)(?:(?:,? | - |-| )(?:(?:district )?at[- ]large|rural(?:[- ](?:at[- ]large|area|seat|position|west of [a-z0-9 ]+))?|city(?:[- ](?:at[- ]large|position))?|area #?\d+|areas \d+ & \d+|zone \d+(?: & \d+)? [a-z0-9 -]+|district \d+|representative from the [a-z0-9 -]+ area|[a-z0-9 -]+ (?:area|seat|position|city)))?$/u,
    officeTypeId: 'school-board',
    title: null,
    place: 'school_district',
  },
  {
    id: 'southwest-water-authority',
    test: /^(?:director(?:,?\s*|\s*-\s*)southwest water authority|southwest water authority director)$/u,
    officeTypeId: 'water-district-board',
    title: /\bsouthwest water authority\b/iu,
    place: 'southwest_water',
  },
  {
    id: 'garrison-diversion-conservancy',
    test: /^(?:director(?:,?\s*|\s*-\s*)garrison diversion conservancy(?: district)?|garrison diversion conservancy(?: district)? director)$/u,
    officeTypeId: null,
    title: /\bgarrison diversion conservancy\b/iu,
    place: 'garrison_diversion',
  },
];

/** The contest name a rule reads: normalised, less unexpired, term-length, and nonpartisan tails. */
const ND_TRAILING_MODIFIER =
  /(?:\s*[-,]\s*|\s+)(?:nonpartisan|\(nonpartisan\)|full term|\(full term\)|unexpired \d+[- ]year(?: term)?|\d+[- ]year unexpired(?: term)?|unexpired(?: term)?|\(unexpired(?: \d+[- ]year)?(?: term)?\)|\d+[- ]year(?: full)? term|\(\d+[- ]year(?: full)? term\)|short term|\(short term\))$/u;

export function ndContestText(officeText: string): string {
  let text = normaliseOfficeText(officeText);
  for (let i = 0; i < 3; i += 1) {
    const next = text.replace(ND_TRAILING_MODIFIER, '').trim();
    if (next === text) break;
    text = next;
  }
  return text;
}

/** The district a district text names (`District 9A` as `9A`); null when it names none. */
function districtOf(text: string | null): string | null {
  const match = /^district 0*(\d{1,3}[a-z]?)$/iu.exec((text ?? '').trim());
  return match?.[1]?.toUpperCase() ?? null;
}

/** A trailing district number inside a contest title (`County Commissioner District 1` -> `1`). */
function titleDistrictOf(officeText: string): string | null {
  const match = /\bdistrict 0*(\d{1,2})$/iu.exec(ndContestText(officeText));
  return match?.[1] ?? null;
}

/** A trailing ward or district label from a city contest title or area (`Ward 2` -> `ward 2`). */
function citySeatOf(officeText: string, jurisdictionText: string | null): string | null {
  for (const source of [ndContestText(officeText), normaliseOfficeText(jurisdictionText ?? '')]) {
    const match = /\b(ward|district) 0*(\d{1,2})$/iu.exec(source);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      return `${match[1].toLowerCase()} ${String(Number(match[2]))}`;
    }
  }
  return null;
}

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
}

function foldPunct(text: string): string {
  return plain(text)
    .replace(/[^a-z0-9 ]+/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** The key of the one jurisdiction of `kind` named `name`; null when none or several. */
function jurisdictionKey(parse: ParseContext, kind: string, name: string): string | null {
  const wanted = plain(name);
  const found = parse.jurisdictions.filter((j) => j.kind === kind && plain(j.name) === wanted);
  return found.length === 1 ? (found[0]?.key ?? null) : null;
}

/** The one office alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const real = offices.filter((office) => !office.placeholder);
  if (real.length === 1) return real[0]?.slug ?? null;
  const dated = real.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  return dated.length === 1 ? (dated[0]?.slug ?? null) : null;
}

function placeOn(
  rule: NdOfficeRule,
  ofType: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const district = districtOf(row.district_text);
  switch (rule.place) {
    case 'state':
      return pickOne(
        ofType.filter((office) => office.jurisdictionKey === ND_STATE_KEY),
        row,
        parse,
      );
    case 'sldu':
    case 'sldl': {
      const geoid = district === null ? null : numberedGeoid(ND_FIPS, district);
      return geoid === null
        ? null
        : pickOne(
            ofType.filter((office) => office.districtKey === `tiger:${rule.place}:${geoid}`),
            row,
            parse,
          );
    }
    case 'judicial_district': {
      const area =
        row.jurisdiction_text === null
          ? ''
          : plain(row.jurisdiction_text).replace(/\s+judicial district$/u, '');
      const number = /(?:no\.?|#)\s*([1-9]\d?)$/u.exec(ndContestText(row.office_text))?.[1];
      if (area === '' || number === undefined) return null;
      const wanted = `district judge, ${area} judicial district, judgeship no. ${number}`;
      return pickOne(
        ofType.filter(
          (office) => office.jurisdictionKey === ND_STATE_KEY && plain(office.title) === wanted,
        ),
        row,
        parse,
      );
    }
    case 'county':
    case 'county_seat': {
      const area =
        row.jurisdiction_text === null
          ? null
          : row.jurisdiction_text.trim().replace(/\s+county$/iu, '');
      const county =
        area === null || area === '' ? null : jurisdictionKey(parse, 'county', `${area} County`);
      if (county === null) return null;
      const inCounty = ofType.filter((office) => office.jurisdictionKey === county);
      if (rule.place === 'county') return pickOne(inCounty, row, parse);
      const seatDistrict = district ?? titleDistrictOf(row.office_text);
      return seatDistrict === null
        ? pickOne(
            inCounty.filter((office) => !isSubUnitDistrictKey(office.districtKey)),
            row,
            parse,
          )
        : pickOne(
            inCounty.filter((office) =>
              matchesSubDistrictKey(
                office.districtKey,
                county,
                `district-${String(Number(seatDistrict))}`,
              ),
            ),
            row,
            parse,
          );
    }
    case 'city': {
      const base =
        row.jurisdiction_text === null
          ? null
          : row.jurisdiction_text
              .trim()
              .replace(/^city of\s+/iu, '')
              .replace(/(?:\s*-\s*|\s+)(?:ward|district)\s+0*\d{1,2}$/iu, '')
              .trim();
      if (base === null || base === '') return null;
      // Try `${base} city` before stripping trailing `City`, so cities whose proper name ends in
      // "City" (Valley City, Watford City, Tower City, Grace City, Pick City, Willow City) match
      // their Census name (`<Name> City city`) cleanly.
      let city = jurisdictionKey(parse, 'city', `${base} city`);
      if (city === null) {
        const stripped = base.replace(/\s+city$/iu, '').trim();
        if (stripped !== '' && stripped !== base) {
          city = jurisdictionKey(parse, 'city', `${stripped} city`);
        }
      }
      if (city === null) {
        const cityStem = (value: string): string =>
          foldPunct(
            plain(value)
              .replace(/\s+city$/u, '')
              .replace(/\s*\([^)]*\)\s*/gu, ' ')
              .trim()
              .replace(/\s+city$/u, '')
              .trim(),
          );
        const wanted = cityStem(base);
        if (wanted !== '') {
          const found = parse.jurisdictions.filter(
            (j) => j.kind === 'city' && cityStem(j.name) === wanted,
          );
          city = found.length === 1 ? (found[0]?.key ?? null) : null;
        }
      }
      if (city === null) return null;
      const inCity = ofType.filter((office) => office.jurisdictionKey === city);
      const seat = citySeatOf(row.office_text, row.jurisdiction_text);
      if (seat !== null && inCity.length > 1) {
        const narrowed = inCity.filter((office) => plain(office.title).endsWith(seat));
        if (narrowed.length > 0) return pickOne(narrowed, row, parse);
      }
      return pickOne(inCity, row, parse);
    }
    case 'township': {
      const area =
        row.jurisdiction_text === null
          ? null
          : row.jurisdiction_text
              .trim()
              .replace(/\s+(?:township|twp\.?)$/iu, '')
              .trim();
      const township =
        area === null || area === ''
          ? null
          : jurisdictionKey(parse, 'township', `${area} township`);
      return township === null
        ? null
        : pickOne(
            ofType.filter((office) => office.jurisdictionKey === township),
            row,
            parse,
          );
    }
    case 'school_district': {
      if (row.jurisdiction_text === null) return null;
      const strip = (value: string): string =>
        plain(value)
          .replace(/\//gu, '-')
          .replace(/\s+#\d+(?=\s+(?:public\s+)?school)/u, '')
          .replace(
            /\s+(?:public\s+school\s+dist(?:rict)?\.?|school\s+dist(?:rict)?\.?|public\s+schools?|schools?|psd|sd|district)(?:\s*(?:no\.?\s*)?#?\d+)?$/u,
            '',
          )
          .replace(/(?<=[a-z]{3})sd\s*#?\d+$/u, '')
          .trim();
      const wanted = strip(row.jurisdiction_text);
      if (wanted === '') return null;
      const schools = parse.jurisdictions.filter((j) => j.kind === 'school_district');
      let found = schools.filter((j) => strip(j.name) === wanted);
      if (found.length === 0) {
        const foldSchool = (value: string): string =>
          foldPunct(
            strip(value)
              .replace(/-/gu, ' ')
              .replace(/\s+county$/u, '')
              .trim(),
          ).replace(/\s+/gu, '');
        const wantedFold = foldSchool(row.jurisdiction_text);
        if (wantedFold !== '') {
          found = schools.filter((j) => foldSchool(j.name) === wantedFold);
        }
      }
      const key = found.length === 1 ? (found[0]?.key ?? null) : null;
      return key === null
        ? null
        : pickOne(
            ofType.filter((office) => office.jurisdictionKey === key),
            row,
            parse,
          );
    }
    case 'special_district': {
      if (row.jurisdiction_text === null) return null;
      const strip = (value: string): string =>
        plain(value)
          .replace(/^city of\s+/u, '')
          .replace(
            /\s+(?:soil (?:and|&) water conservation district|soil conservation district|conservation district|soil conservation|swcd|scd|park district|park board|park|district)$/u,
            '',
          )
          .trim();
      const wanted = strip(row.jurisdiction_text);
      if (wanted === '') return null;
      const ofTypeKeys = new Set(ofType.map((office) => office.jurisdictionKey));
      const candidates = parse.jurisdictions.filter(
        (j) => j.kind === 'special_district' && ofTypeKeys.has(j.key),
      );
      let found = candidates.filter((j) => strip(j.name) === wanted);
      if (found.length === 0 && rule.id === 'soil-conservation-supervisor') {
        const stripCounty = (value: string): string => value.replace(/\s+county$/u, '').trim();
        const wantedStem = stripCounty(wanted);
        if (wantedStem !== '') {
          found = candidates.filter((j) => stripCounty(strip(j.name)) === wantedStem);
        }
      }
      if (found.length === 0 && rule.id === 'park-commissioner') {
        const parkStem = (value: string): string =>
          foldPunct(
            strip(value)
              .replace(/\s+city$/u, '')
              .trim(),
          );
        const wantedStem = parkStem(row.jurisdiction_text);
        if (wantedStem !== '') {
          found = candidates.filter((j) => parkStem(j.name) === wantedStem);
        }
      }
      const key = found.length === 1 ? (found[0]?.key ?? null) : null;
      return key === null
        ? null
        : pickOne(
            ofType.filter((office) => office.jurisdictionKey === key),
            row,
            parse,
          );
    }
    case 'southwest_water': {
      if (row.jurisdiction_text === null) return null;
      const area = plain(row.jurisdiction_text);
      if (area === '') return null;
      const matches = ofType.filter((office) => {
        const title = plain(office.title);
        return (
          title.endsWith(`director, ${area}`) ||
          title.endsWith(`director, ${area} county`) ||
          title.endsWith(`director, city of ${area}`)
        );
      });
      return pickOne(matches, row, parse);
    }
    case 'garrison_diversion': {
      const area =
        row.jurisdiction_text === null
          ? ''
          : plain(row.jurisdiction_text)
              .replace(/\s+county$/u, '')
              .trim();
      if (area !== '') {
        const countyMatches = ofType.filter((office) => {
          const title = plain(office.title);
          return (
            title.endsWith(`director, ${area}`) ||
            title.endsWith(`director, ${area} county`) ||
            title.endsWith(`${area} county director`) ||
            title.endsWith(`(${area} county)`)
          );
        });
        if (countyMatches.length > 0) return pickOne(countyMatches, row, parse);
      }
      const districtWide = ofType.filter((office) => !/director,\s+[^,]+$/iu.test(office.title));
      return districtWide.length > 0 ? pickOne(districtWide, row, parse) : null;
    }
  }
}

/** Strips a trailing county name matching `jurisdictionText` from a normalised contest title. */
function stripMatchingCounty(contestText: string, jurisdictionText: string | null): string | null {
  if (jurisdictionText === null) return null;
  const county = plain(jurisdictionText)
    .replace(/\s+county$/u, '')
    .trim();
  if (county === '') return null;
  for (const suffix of [` ${county} county`, ` ${county}`]) {
    if (contestText.endsWith(suffix)) {
      const trimmed = contestText
        .slice(0, -suffix.length)
        .replace(/\s*[-,]\s*$/u, '')
        .trim();
      if (trimmed !== '') return trimmed;
    }
  }
  return null;
}

/** The rule a contest name matches first; null when none does. */
export function ndRuleOf(officeText: string): NdOfficeRule | null {
  const text = ndContestText(officeText);
  return ND_RESULTS_RULES.find((rule) => rule.test.test(text)) ?? null;
}

/** The slug of the one office the first matching rule places; null when no rule matches or it finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  let rule = ndRuleOf(row.office_text);
  if (rule === null) {
    const withoutCounty = stripMatchingCounty(
      ndContestText(row.office_text),
      row.jurisdiction_text,
    );
    if (withoutCounty !== null) {
      const candidate = ND_RESULTS_RULES.find((entry) => entry.test.test(withoutCounty)) ?? null;
      if (
        candidate !== null &&
        (candidate.place === 'county' ||
          candidate.place === 'county_seat' ||
          candidate.place === 'garrison_diversion')
      ) {
        rule = candidate;
      }
    }
  }
  if (rule === null) return null;
  const ofType = parse.offices.filter(
    (office) =>
      !office.placeholder &&
      (rule.officeTypeId === null || office.officeTypeId === rule.officeTypeId) &&
      (rule.title === null || rule.title.test(office.title)),
  );
  const placed = placeOn(rule, ofType, row, parse);
  // A U.S. Senator contest on a date with no Senate election in the stage outputs (an archived
  // general, or a primary) is the seat of the class up in the date's year.
  return placed !== null || rule.id !== 'us-senate' ? placed : senateSeatOfYear(row, parse);
}
