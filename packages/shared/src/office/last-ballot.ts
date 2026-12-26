import type { OfficeDetail } from '../schemas/civic.ts';

/**
 * Whether everyone on a past ballot is on file as having been on it; where one is not, the list is
 * of people who filed.
 */
export function wereOnBallot(
  ballot: Pick<NonNullable<OfficeDetail['lastBallot']>, 'people'>,
): boolean {
  return ballot.people.every(({ status }) => status !== 'filed' && status !== 'qualified');
}
