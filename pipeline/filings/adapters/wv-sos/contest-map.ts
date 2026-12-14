// The West Virginia contest map: deterministic rules from a list row's race text to one office of
// the parse context. Federal and state seats are placed by office type and TIGER district key
// (`tiger:cd:54NN`, `tiger:sldu:54NNN`, `tiger:sldl:54NNN`); a Senate district elects two senators
// to one office, so an unexpired term's race is placed on the same office as the full term's.
// Circuit and family court seats are placed by their court circuit's county union. A row no rule
// places, or that several offices fit, keeps a null hint and the worker's matcher takes it.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';

/** West Virginia's state FIPS code, the prefix of its TIGER district keys. */
const WV_FIPS = '54';

export type WvOfficeRule = {
  readonly id: string;
  readonly test: RegExp; // over wvRaceOffice(office_text)
  readonly officeTypeId: string;
  readonly place: 'statewide' | 'cd' | 'sldu' | 'sldl' | 'circuit' | 'family';
};

/** Over the race text less `- UNEXPIRED` and a trailing `- DISTRICT N`; the first match wins. */
export const WV_OFFICE_RULES: readonly WvOfficeRule[] = [
  { id: 'us-senate', test: /^u\.s\. senate$/u, officeTypeId: 'us-senate', place: 'statewide' },
  {
    id: 'us-house',
    test: /^u\.s\. house of representatives$/u,
    officeTypeId: 'us-house',
    place: 'cd',
  },
  { id: 'state-senate', test: /^state senate$/u, officeTypeId: 'state-senate', place: 'sldu' },
  { id: 'state-house', test: /^house of delegates$/u, officeTypeId: 'state-house', place: 'sldl' },
  {
    id: 'circuit-judge',
    test: /^circuit court judge$/u,
    officeTypeId: 'trial-judge',
    place: 'circuit',
  },
  {
    id: 'family-court-judge',
    test: /^family court judge$/u,
    officeTypeId: 'trial-judge',
    place: 'family',
  },
];

const DISTRICT = / - district 0*(\d{1,3})$/u;

/** The race text normalised, less `- UNEXPIRED` and a trailing `- DISTRICT N`. */
export function wvRaceOffice(officeText: string): string {
  return normaliseOfficeText(officeText)
    .replace(/ - unexpired\b/u, '')
    .replace(DISTRICT, '');
}

/** The number of a race's trailing `- DISTRICT N`, leading zeros removed; null when it has none. */
export function wvDistrictNumber(officeText: string): string | null {
  return DISTRICT.exec(normaliseOfficeText(officeText))?.[1] ?? null;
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

/** The district key a rule's place gives for district number `n`. */
function districtKey(place: Exclude<WvOfficeRule['place'], 'statewide'>, n: string): string {
  switch (place) {
    case 'cd':
      return `tiger:cd:${WV_FIPS}${n.padStart(2, '0')}`;
    case 'sldu':
      return `tiger:sldu:${WV_FIPS}${n.padStart(3, '0')}`;
    case 'sldl':
      return `tiger:sldl:${WV_FIPS}${n.padStart(3, '0')}`;
    case 'circuit':
      return `county_union:WV:court-circuit-${n}`;
    case 'family':
      return `county_union:WV:court-family-${n}`;
  }
}

/** The slug of the one office the first matching rule places; null when no rule matches or it finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = wvRaceOffice(row.office_text);
  const rule = WV_OFFICE_RULES.find((candidate) => candidate.test.test(text));
  if (rule === undefined) {
    return null;
  }
  const ofType = parse.offices.filter(
    (office) => office.officeTypeId === rule.officeTypeId && !office.placeholder,
  );
  if (rule.place === 'statewide') {
    return pickOne(ofType, row, parse);
  }
  const number = wvDistrictNumber(row.office_text);
  if (number === null) {
    return null;
  }
  const key = districtKey(rule.place, number);
  return pickOne(
    ofType.filter((office) => office.districtKey === key),
    row,
    parse,
  );
}
