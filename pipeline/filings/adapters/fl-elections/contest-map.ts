// The Florida contest map: deterministic rules from a list row's office text to one office of the
// parse context. The office text is the list's office description followed by its district or
// circuit number and its group or seat number (`State Representative, District 53`, `Circuit
// Judge, Circuit 20, Group 20`). Federal and legislative seats are placed by office type and TIGER
// district key (`tiger:cd:12NN`, `tiger:sldu:12NNN`, `tiger:sldl:12NNN`); the Cabinet and the
// Supreme Court by office type on the state district; the district courts of appeal, the circuit
// courts and the state attorneys and public defenders by the county union of their district or
// circuit; a multicounty special district by its name, to the office the template creates on it.
// A row no rule places, or that several offices fit, keeps a null hint for the worker's matcher.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';

/** Florida's state FIPS code, the prefix of its TIGER district keys. */
const FL_FIPS = '12';
/** The district key of the state's statewide offices. */
const FL_STATE_DISTRICT = `tiger:state:${FL_FIPS}`;

export type FlPlace =
  'statewide' | 'cd' | 'sldu' | 'sldl' | 'dca' | 'circuit' | 'sa-pd' | 'special-district';

export type FlOfficeRule = {
  readonly id: string;
  readonly test: RegExp; // over flRaceOffice(office_text)
  readonly officeTypeId: string | null; // null: any office type of the place
  readonly title: RegExp | null; // over the office title, where one type holds several offices
  readonly place: FlPlace;
};

/** Over the office text less its number parts; the first match wins. */
export const FL_OFFICE_RULES: readonly FlOfficeRule[] = [
  {
    id: 'us-senate',
    test: /^united states senator$/u,
    officeTypeId: 'us-senate',
    title: null,
    place: 'statewide',
  },
  {
    id: 'us-house',
    test: /^united states representative$/u,
    officeTypeId: 'us-house',
    title: null,
    place: 'cd',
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
    id: 'governor',
    test: /^governor$/u,
    officeTypeId: 'governor',
    title: null,
    place: 'statewide',
  },
  {
    id: 'attorney-general',
    test: /^attorney general$/u,
    officeTypeId: 'attorney-general',
    title: null,
    place: 'statewide',
  },
  {
    id: 'chief-financial-officer',
    test: /^chief financial officer$/u,
    officeTypeId: 'state-treasurer',
    title: null,
    place: 'statewide',
  },
  {
    id: 'commissioner-of-agriculture',
    test: /^commissioner of agriculture$/u,
    officeTypeId: 'statewide-executive-other',
    title: /\bcommissioner of agriculture\b/iu,
    place: 'statewide',
  },
  {
    id: 'supreme-court',
    test: /^supreme court justice$/u,
    officeTypeId: 'state-appellate-judge',
    title: null,
    place: 'statewide',
  },
  {
    id: 'district-court-of-appeal',
    test: /^district court of appeal$/u,
    officeTypeId: 'state-appellate-judge',
    title: null,
    place: 'dca',
  },
  {
    id: 'circuit-judge',
    test: /^circuit judge$/u,
    officeTypeId: 'trial-judge',
    title: null,
    place: 'circuit',
  },
  {
    id: 'state-attorney',
    test: /^state attorney$/u,
    officeTypeId: 'district-attorney',
    title: null,
    place: 'sa-pd',
  },
  {
    id: 'public-defender',
    test: /^public defender$/u,
    officeTypeId: 'county-row-other',
    title: /\bpublic defender\b/iu,
    place: 'sa-pd',
  },
  {
    id: 'special-district',
    test: /\b(?:district|dist|authority)$/u,
    officeTypeId: null,
    title: null,
    place: 'special-district',
  },
];

const NUMBER_PART = /, (?:district|circuit|group|group\/seat) [^,]+$/u;
const DISTRICT_NUMBER = /, (?:district|circuit) 0*(\d{1,3})(?:,|$)/u;
const GROUP_NUMBER = /, group 0*(\d{1,3})(?:,|$)/u;

/** The office text normalised, less its trailing district, circuit, group and seat parts. */
export function flRaceOffice(officeText: string): string {
  let text = normaliseOfficeText(officeText);
  while (NUMBER_PART.test(text)) {
    text = text.replace(NUMBER_PART, '');
  }
  return text;
}

/** The district or circuit number of the office text, leading zeros removed; null when it has none. */
export function flDistrictNumber(officeText: string): string | null {
  return DISTRICT_NUMBER.exec(normaliseOfficeText(officeText))?.[1] ?? null;
}

/** The judicial group number of the office text (`Group 20` -> `'20'`), leading zeros removed; null when absent. */
export function flGroupNumber(officeText: string): string | null {
  return GROUP_NUMBER.exec(normaliseOfficeText(officeText))?.[1] ?? null;
}

/** A special district's name as the list and the Census listing both write it: `&` as `and`, `Dist` as `District`, punctuation and case dropped. */
export function flDistrictName(name: string): string {
  return normaliseOfficeText(name)
    .replace(/&/gu, ' and ')
    .replace(/\bdist\.?$/u, 'district')
    .replace(/[^a-z0-9 ]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** The one office alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  if (offices.length === 1) {
    return offices[0]?.slug ?? null;
  }
  const dated = offices.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  return dated.length === 1 ? (dated[0]?.slug ?? null) : null;
}

/** The district key a numbered place gives for number `n`. */
function districtKey(place: Exclude<FlPlace, 'statewide' | 'special-district'>, n: string): string {
  switch (place) {
    case 'cd':
      return `tiger:cd:${FL_FIPS}${n.padStart(2, '0')}`;
    case 'sldu':
      return `tiger:sldu:${FL_FIPS}${n.padStart(3, '0')}`;
    case 'sldl':
      return `tiger:sldl:${FL_FIPS}${n.padStart(3, '0')}`;
    case 'dca':
      return `county_union:FL:court-dca-${n}`;
    case 'circuit':
      return `county_union:FL:court-circuit-${n}`;
    case 'sa-pd':
      return `county_union:FL:sa-pd-circuit-${n}`;
  }
}

/** The offices of the special district the office text names: the one special-district unit of that name, its offices that are not placeholders. */
function specialDistrictOffices(row: AllowedFilingRow, parse: ParseContext): ContestOffice[] {
  const name = flDistrictName(flRaceOffice(row.office_text));
  const units = parse.jurisdictions.filter(
    (unit) => unit.kind === 'special_district' && flDistrictName(unit.name) === name,
  );
  const [unit] = units;
  if (unit === undefined || units.length !== 1) {
    return [];
  }
  return parse.offices.filter(
    (office) => office.jurisdictionKey === unit.key && !office.placeholder,
  );
}

/** The slug of the one office the first matching rule places; null when no rule matches or it finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = flRaceOffice(row.office_text);
  const rule = FL_OFFICE_RULES.find((candidate) => candidate.test.test(text));
  if (rule === undefined) {
    return null;
  }
  if (rule.place === 'special-district') {
    return pickOne(specialDistrictOffices(row, parse), row, parse);
  }
  const ofType = parse.offices.filter(
    (office) =>
      office.officeTypeId === rule.officeTypeId &&
      !office.placeholder &&
      (rule.title === null || rule.title.test(office.title)),
  );
  if (rule.place === 'statewide') {
    return pickOne(
      ofType.filter((office) => office.districtKey === FL_STATE_DISTRICT),
      row,
      parse,
    );
  }
  const number = flDistrictNumber(row.office_text);
  if (number === null) {
    return null;
  }
  const key = districtKey(rule.place, number);
  if (rule.place === 'circuit') {
    const group = flGroupNumber(row.office_text);
    if (group !== null) {
      const byGroup = pickOne(
        ofType.filter(
          (office) =>
            office.seats === 1 &&
            (office.districtKey === `${key}:group-${group}` ||
              (office.districtKey === key &&
                normaliseOfficeText(office.title).endsWith(`group ${group}`))),
        ),
        row,
        parse,
      );
      if (byGroup !== null) {
        return byGroup;
      }
    }
  }
  return pickOne(
    ofType.filter((office) => office.districtKey === key),
    row,
    parse,
  );
}
