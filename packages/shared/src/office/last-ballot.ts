import type { OfficeDetail } from '../schemas/civic.ts';

const OUTCOMES: ReadonlySet<string> = new Set(['won', 'lost', 'advanced']);

/**
 * Whether a file already says how someone on a past ballot did: then only the count of the votes is
 * not known, not the results.
 */
export function outcomeOnFile(
  ballot: Pick<NonNullable<OfficeDetail['lastBallot']>, 'people'>,
): boolean {
  return ballot.people.some(({ status }) => OUTCOMES.has(status));
}

/**
 * Whether everyone on a past ballot is on file as having been on it; where one is not, the list is
 * of people who filed.
 */
export function wereOnBallot(
  ballot: Pick<NonNullable<OfficeDetail['lastBallot']>, 'people'>,
): boolean {
  return ballot.people.every(({ status }) => status !== 'filed' && status !== 'qualified');
}
