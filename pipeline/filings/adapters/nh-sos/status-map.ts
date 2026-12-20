import type { CandidacyStatusFromFiling } from '@citizenrun/shared';

/** Which list a part is, as its label ends. */
export type NhList = 'candidate list' | 'cumulative filings' | 'winners';

/**
 * A row's status by its list: the general list names the candidates on the general ballot; the
 * cumulative filings are the primary's declarations of candidacy; the winners won their primary.
 */
export const NH_LIST_STATUS: Readonly<Record<NhList, CandidacyStatusFromFiling>> = {
  'candidate list': 'on_ballot',
  'cumulative filings': 'filed',
  winners: 'advanced',
};
