// The contest map of Alaska's precinct exports (PIPE-results-state rule 1, 8.4 rule 3). A contest is
// its office (`U.S. Senator`, `U.S. Representative`, `Governor / Lieutenant Governor`) or its
// district (`House District 12`, `Senate District B`). The contest is written back as the
// candidate list's heading (`UNITED STATES SENATOR`, `GOVERNOR`, `HOUSE DISTRICT 12`) and placed by
// the Alaska filing contest map, which reads the same offices. The Governor and Lieutenant Governor
// run as one ticket, a contest of the Governor's office. A U.S. Senator contest on a date with no
// Senate election in the stage outputs (a primary: the federal elections are the generals) is the
// seat of the class whose regular election falls in the date's year. A ballot measure, a judge's
// retention and the presidential ticket name no office of the state and place nothing.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveListOffice } from '../../../filings/adapters/ak-elections/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { SENATE_CLASS_FIRST } from '../../../stages/federal.ts';

const US_SENATOR = 'UNITED STATES SENATOR';

/** Each contest family: its test over the normalised contest name and the list's heading of it. */
const HEADINGS: readonly {
  readonly test: RegExp;
  readonly heading: (m: RegExpExecArray) => string;
}[] = [
  { test: /^u\.? ?s\.? senator$/u, heading: () => US_SENATOR },
  { test: /^u\.? ?s\.? representative$/u, heading: () => 'UNITED STATES REPRESENTATIVE' },
  { test: /^governor(?: ?\/ ?lieutenant governor)?$/u, heading: () => 'GOVERNOR' },
  { test: /^lieutenant governor$/u, heading: () => 'LIEUTENANT GOVERNOR' },
  {
    test: /^(?<chamber>house|senate) district (?<label>[a-z]|\d{1,2})$/u,
    heading: (m) =>
      `${(m.groups?.['chamber'] ?? '').toUpperCase()} DISTRICT ${(m.groups?.['label'] ?? '').toUpperCase()}`,
  },
];

/** The candidate list's heading of a contest; null for a contest of no office of the state. */
export function akListHeading(contestName: string): string | null {
  const text = normaliseOfficeText(contestName);
  for (const { test, heading } of HEADINGS) {
    const match = test.exec(text);
    if (match !== null) return heading(match);
  }
  return null;
}

/** The Senate class elected in a year (each class every six years), or null for a year of none. */
export function senateClassOfYear(year: number): 1 | 2 | 3 | null {
  for (const senateClass of [1, 2, 3] as const) {
    if ((((year - SENATE_CLASS_FIRST[senateClass]) % 6) + 6) % 6 === 0) return senateClass;
  }
  return null;
}

/** The U.S. Senator seat of the class up in the row's year, when no Senate office has an election on its date. */
function senateSeatOfYear(row: AllowedFilingRow, parse: ParseContext): string | null {
  const seats = parse.offices.filter(
    (office) => office.officeTypeId === 'us-senate' && !office.placeholder,
  );
  const dated = parse.elections.some(
    (election) =>
      election.date === row.election_date &&
      seats.some((office) => office.slug === election.officeSlug),
  );
  const senateClass = senateClassOfYear(Number(row.election_date.slice(0, 4)));
  if (dated || senateClass === null) return null;
  const title = `u.s. senator, class ${String(senateClass)}`;
  const found = seats.filter((office) => normaliseOfficeText(office.title) === title);
  const [only] = found;
  return found.length === 1 && only !== undefined ? only.slug : null;
}

/** The slug of the one office a contest places; null when it places none or several fit. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const heading = akListHeading(row.office_text);
  if (heading === null) return null;
  const placed = resolveListOffice({ ...row, office_text: heading }, parse);
  if (placed !== null || heading !== US_SENATOR) return placed;
  return senateSeatOfYear(row, parse);
}
