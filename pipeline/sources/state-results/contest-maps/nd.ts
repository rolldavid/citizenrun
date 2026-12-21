// The contest map of North Dakota's results exports (PIPE-results-state rule 1, 8.4 rule 3):
// deterministic rules from a contest's name to one office of the parse context, one per office
// family. Statewide offices sit on the state; the Legislature's seats on their TIGER district
// (`tiger:sldu:38NNN`, `tiger:sldl:38NNN` or a lettered sub-district `tiger:sldl:3809A`, through the
// numbered district mapper); a county's offices in the county the row's area names, its
// commissioners by district (`parent_fallback:<county>:district-<n>`) or at large; a city's council
// in the city the area names. An unexpired term is the same office's contest. A U.S. Senator
// contest on a date with no Senate election in the stage outputs is the seat of the class up in the
// date's year. A contest no rule places, or that several offices fit, gets null and is reported
// unplaced.
import type { AllowedFilingRow } from '@citizenrun/shared';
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
  | 'school_district'
  | 'special_district'
  | 'southwest_water';

export type NdOfficeRule = {
  readonly id: string;
  /** Over the contest name, normalised, less an unexpired term's words. */
  readonly test: RegExp;
  /** The office type; null when the title alone tells the office (a county's row offices). */
  readonly officeTypeId: string | null;
  /** Over the office's title; null when the type and place alone decide. */
  readonly title: RegExp | null;
  readonly place: Place;
};

/** The first match wins: a combined county office before its parts. */
export const ND_RESULTS_RULES: readonly NdOfficeRule[] = [
  {
    id: 'us-senate',
    test: /^united states senator$/u,
    officeTypeId: 'us-senate',
    title: null,
    place: 'state',
  },
  {
    id: 'us-house',
    test: /^representative in congress$/u,
    officeTypeId: 'us-house',
    title: null,
    place: 'state',
  },
  {
    // The Governor and the Lieutenant Governor run as one ticket, a contest of the Governor's office.
    id: 'governor',
    test: /^governor(?: and lt\.? governor)?$/u,
    officeTypeId: 'governor',
    title: null,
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
    test: /^insurance commissioner$/u,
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
    test: /^agriculture commissioner$/u,
    officeTypeId: 'statewide-executive-other',
    title: /\bagricultur/iu,
    place: 'state',
  },
  {
    id: 'tax-commissioner',
    test: /^tax commissioner$/u,
    officeTypeId: 'statewide-executive-other',
    title: /\btax commissioner\b/iu,
    place: 'state',
  },
  {
    id: 'public-service-commissioner',
    test: /^public service commissioner$/u,
    officeTypeId: 'utility-commission',
    title: null,
    place: 'state',
  },
  {
    id: 'supreme-court-justice',
    test: /^justice of the supreme court$/u,
    officeTypeId: 'state-appellate-judge',
    title: /\bsupreme court\b/iu,
    place: 'state',
  },
  {
    id: 'district-court-judge',
    test: /^judge of the district court no\. [1-9]\d?$/u,
    officeTypeId: 'trial-judge',
    title: null,
    place: 'judicial_district',
  },
  {
    id: 'state-senate',
    test: /^state senator$/u,
    officeTypeId: 'state-senate',
    title: null,
    place: 'sldu',
  },
  {
    id: 'state-house',
    test: /^state representative$/u,
    officeTypeId: 'state-house',
    title: null,
    place: 'sldl',
  },
  {
    id: 'county-sheriff',
    test: /^county sheriff$/u,
    officeTypeId: 'sheriff',
    title: null,
    place: 'county',
  },
  {
    id: 'county-states-attorney',
    test: /^county state's attorney$/u,
    officeTypeId: 'district-attorney',
    title: null,
    place: 'county',
  },
  {
    id: 'county-auditor-treasurer',
    test: /^county auditor\/treasurer$/u,
    officeTypeId: null,
    title: /\bauditor\b.*\btreasurer\b/iu,
    place: 'county',
  },
  {
    id: 'county-treasurer-recorder-clerk',
    test: /^county treasurer\/recorder\/clerk of district court$/u,
    officeTypeId: null,
    title: /\btreasurer\b.*\brecorder\b.*\bclerk\b/iu,
    place: 'county',
  },
  {
    id: 'county-treasurer-recorder',
    test: /^county treasurer\/recorder$/u,
    officeTypeId: null,
    title: /\btreasurer\b.*\brecorder\b/iu,
    place: 'county',
  },
  {
    id: 'county-recorder-clerk',
    test: /^county recorder\/clerk of district court$/u,
    officeTypeId: null,
    title: /\brecorder\b.*\bclerk\b/iu,
    place: 'county',
  },
  {
    id: 'county-auditor',
    test: /^county auditor$/u,
    officeTypeId: null,
    title: /\bauditor\b/iu,
    place: 'county',
  },
  {
    id: 'county-treasurer',
    test: /^county treasurer$/u,
    officeTypeId: null,
    title: /\btreasurer\b/iu,
    place: 'county',
  },
  {
    id: 'county-recorder',
    test: /^county recorder$/u,
    officeTypeId: null,
    title: /\brecorder\b/iu,
    place: 'county',
  },
  {
    id: 'county-clerk-of-district-court',
    test: /^county clerk of district court$/u,
    officeTypeId: null,
    title: /\bclerk of (?:the )?district court\b/iu,
    place: 'county',
  },
  {
    id: 'county-commissioner',
    test: /^county commissioner(?: at large)?(?: by district)?$/u,
    officeTypeId: 'county-commission',
    title: null,
    place: 'county_seat',
  },
  {
    id: 'city-council',
    test: /^(?:council ?member|city commissioner|board of city commissioners|alderman)$/u,
    officeTypeId: 'city-council',
    title: null,
    place: 'city',
  },
  {
    id: 'soil-conservation-supervisor',
    test: /^(?:supervisor,? soil conservation district|soil conservation district supervisor)$/u,
    officeTypeId: 'soil-water-conservation-board',
    title: null,
    place: 'special_district',
  },
  {
    id: 'park-commissioner',
    test: /^(?:park (?:district |board )?commissioner|commissioner,? park district)$/u,
    officeTypeId: 'special-district-other',
    title: /\bcommissioner\b/iu,
    place: 'special_district',
  },
  {
    id: 'school-board',
    test: /^(?:school board(?: member)?|school director|member,? school board)$/u,
    officeTypeId: 'school-board',
    title: null,
    place: 'school_district',
  },
  {
    id: 'southwest-water-authority',
    test: /^(?:director,? southwest water authority|southwest water authority director)$/u,
    officeTypeId: 'water-district-board',
    title: /\bsouthwest water authority\b/iu,
    place: 'southwest_water',
  },
];

/** The contest name a rule reads: normalised, less ` unexpired <n>-year term`. */
export function ndContestText(officeText: string): string {
  return normaliseOfficeText(officeText).replace(/ unexpired \d+-year term$/u, '');
}

/** The district a district text names (`District 9A` as `9A`); null when it names none. */
function districtOf(text: string | null): string | null {
  const match = /^district 0*(\d{1,3}[a-z]?)$/iu.exec((text ?? '').trim());
  return match?.[1]?.toUpperCase() ?? null;
}

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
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
  if (offices.length === 1) return offices[0]?.slug ?? null;
  const dated = offices.filter((office) =>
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
      const area = row.jurisdiction_text === null ? '' : plain(row.jurisdiction_text);
      const number = /^judge of the district court no\. ([1-9]\d?)$/u.exec(
        ndContestText(row.office_text),
      )?.[1];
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
      return district === null
        ? pickOne(
            inCounty.filter((office) => !office.districtKey.startsWith('parent_fallback:')),
            row,
            parse,
          )
        : pickOne(
            inCounty.filter(
              (office) =>
                office.districtKey ===
                `parent_fallback:${county}:district-${String(Number(district))}`,
            ),
            row,
            parse,
          );
    }
    case 'city': {
      const area =
        row.jurisdiction_text === null
          ? null
          : row.jurisdiction_text.trim().replace(/\s+city$/iu, '');
      const city =
        area === null || area === '' ? null : jurisdictionKey(parse, 'city', `${area} city`);
      return city === null
        ? null
        : pickOne(
            ofType.filter((office) => office.jurisdictionKey === city),
            row,
            parse,
          );
    }
    case 'school_district': {
      if (row.jurisdiction_text === null) return null;
      const strip = (value: string): string =>
        plain(value)
          .replace(
            /\s+(?:public school district|school district|public schools|schools|district)(?:\s+#?\d+)?$/u,
            '',
          )
          .trim();
      const wanted = strip(row.jurisdiction_text);
      if (wanted === '') return null;
      const found = parse.jurisdictions.filter(
        (j) => j.kind === 'school_district' && strip(j.name) === wanted,
      );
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
          .replace(
            /\s+(?:soil and water conservation district|soil conservation district|conservation district|park district|district)$/u,
            '',
          )
          .trim();
      const wanted = strip(row.jurisdiction_text);
      if (wanted === '') return null;
      const found = parse.jurisdictions.filter(
        (j) => j.kind === 'special_district' && strip(j.name) === wanted,
      );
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
  }
}

/** The rule a contest name matches first; null when none does. */
export function ndRuleOf(officeText: string): NdOfficeRule | null {
  const text = ndContestText(officeText);
  return ND_RESULTS_RULES.find((rule) => rule.test.test(text)) ?? null;
}

/** The slug of the one office the first matching rule places; null when no rule matches or it finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const rule = ndRuleOf(row.office_text);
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
