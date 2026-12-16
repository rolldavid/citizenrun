import type { CandidacyStatus } from '@citizenrun/shared';

// T-candidacy_filings rule 5: a candidacy's status from its filings. A ballot filing is one whose
// status is not committee_registered.

// The precedence among present ballot filings, first wins.
const BALLOT_PRECEDENCE: readonly CandidacyStatus[] = [
  'disqualified',
  'withdrawn',
  'advanced',
  'on_ballot',
  'qualified',
  'filed',
];

/** The status rule 5 gives a candidacy; won and lost are returned unchanged. */
export function candidacyStatusFromFilings(
  current: CandidacyStatus,
  filings: readonly { status: CandidacyStatus; goneAt: Date | null }[],
): CandidacyStatus {
  if (current === 'won' || current === 'lost') {
    return current;
  }
  const ballot = filings.filter((f) => f.status !== 'committee_registered');
  if (ballot.length > 0) {
    const present = ballot.filter((f) => f.goneAt === null);
    if (present.length === 0) {
      return 'withdrawn';
    }
    for (const status of BALLOT_PRECEDENCE) {
      if (present.some((f) => f.status === status)) {
        return status;
      }
    }
    // Only a won or lost filing is present: no filing states anything rule 5 ranks.
    return current;
  }
  return filings.some((f) => f.goneAt === null) ? 'committee_registered' : 'withdrawn';
}
