/** The office types whose election is the electoral college: scored for Impact only (L-score-office, D-943). */
export const ELECTORAL_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'us-president',
  'us-vice-president',
]);

/** True for an office type whose election is the electoral college (L-score-office). */
export function isElectoralOfficeType(officeTypeId: string): boolean {
  return ELECTORAL_OFFICE_TYPES.has(officeTypeId);
}

/** Electoral votes to win: a majority of the whole number of electors appointed, floor(total / 2) + 1 (L-electoral-votes-to-win); RangeError for no electors or a count that is not a positive whole number. */
export function electoralVotesToWin(totalElectors: number): number {
  if (!Number.isInteger(totalElectors) || totalElectors <= 0) {
    throw new RangeError('The electors appointed are a positive whole number.');
  }
  return Math.floor(totalElectors / 2) + 1;
}
