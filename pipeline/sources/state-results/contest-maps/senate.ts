// The U.S. Senator seat of a results contest whose date has no Senate election in the stage
// outputs (an archived general, or a primary: the federal elections are the generals): the seat of
// the class whose regular election falls in the date's year (PIPE-results-state rule 1).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { SENATE_CLASS_FIRST } from '../../../stages/federal.ts';

/** The Senate class elected in a year (each class every six years), or null for a year of none. */
export function senateClassOfYear(year: number): 1 | 2 | 3 | null {
  for (const senateClass of [1, 2, 3] as const) {
    if ((((year - SENATE_CLASS_FIRST[senateClass]) % 6) + 6) % 6 === 0) return senateClass;
  }
  return null;
}

/**
 * The slug of the U.S. Senator seat (`U.S. Senator, Class N`) of the class up in the row's year,
 * when no Senate office has an election on the row's date; null when one has, or when no one seat
 * of that class is known.
 */
export function senateSeatOfYear(row: AllowedFilingRow, parse: ParseContext): string | null {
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
