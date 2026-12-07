// The Tennessee contest map: deterministic rules from a list row's office text to one office of
// the parse context. Statewide offices are placed by office type; district offices by their TIGER
// district key (`tiger:cd:47NN`, `tiger:sldu:47NNN`, `tiger:sldl:47NNN`). A row no rule places,
// or that several offices fit, keeps a null hint and the worker's matcher takes it.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';

/** Tennessee's state FIPS code, the prefix of its TIGER district keys. */
const TN_FIPS = '47';

export type TnOfficeRule = {
  readonly id: string;
  readonly test: RegExp; // over normaliseOfficeText(office_text)
  readonly officeTypeId: string;
  readonly place: 'statewide' | 'cd' | 'sldu' | 'sldl';
};

/** Over the list's Office text less a trailing `District N`; the first match wins. */
export const TN_OFFICE_RULES: readonly TnOfficeRule[] = [
  { id: 'governor', test: /^governor$/u, officeTypeId: 'governor', place: 'statewide' },
  {
    id: 'us-senate',
    test: /^united states senate$/u,
    officeTypeId: 'us-senate',
    place: 'statewide',
  },
  {
    id: 'us-house',
    test: /^united states house of representatives$/u,
    officeTypeId: 'us-house',
    place: 'cd',
  },
  { id: 'state-senate', test: /^tennessee senate$/u, officeTypeId: 'state-senate', place: 'sldu' },
  {
    id: 'state-house',
    test: /^tennessee house of representatives$/u,
    officeTypeId: 'state-house',
    place: 'sldl',
  },
];

/** The number of a `District N` text, leading zeros removed; null when it has none. */
export function tnDistrictNumber(text: string | null): string | null {
  if (text === null) {
    return null;
  }
  return /^district 0*(\d{1,3})$/iu.exec(text.trim())?.[1] ?? null;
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

/** The slug of the one office the first matching rule places; null when no rule matches or it finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = normaliseOfficeText(row.office_text).replace(/ district \d{1,3}$/u, '');
  const rule = TN_OFFICE_RULES.find((candidate) => candidate.test.test(text));
  if (rule === undefined) {
    return null;
  }
  const ofType = parse.offices.filter(
    (office) => office.officeTypeId === rule.officeTypeId && !office.placeholder,
  );
  if (rule.place === 'statewide') {
    return pickOne(ofType, row, parse);
  }
  const number = tnDistrictNumber(row.district_text);
  if (number === null) {
    return null;
  }
  const key = `tiger:${rule.place}:${TN_FIPS}${number.padStart(rule.place === 'cd' ? 2 : 3, '0')}`;
  return pickOne(
    ofType.filter((office) => office.districtKey === key),
    row,
    parse,
  );
}
