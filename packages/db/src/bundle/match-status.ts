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

/** One step of `candidacies.status_history`. */
export type StatusStep = {
  status: string;
  on: string;
  source_url: string | null;
  /** Of a withdrawal no source states: every list the person was on lacks them. */
  absent?: true;
};

/**
 * The history once `step` is reached. A withdrawal that came only from absence and is the last step was
 * wrong when the person is seen again, so it goes; a step then equal to the one before it is not added.
 */
export function historyWith(history: unknown, step: StatusStep): readonly unknown[] {
  const steps: readonly unknown[] = Array.isArray(history) ? history : [];
  const last = steps.at(-1) as Partial<StatusStep> | undefined;
  if (last?.absent !== true) {
    return [...steps, step];
  }
  const kept = steps.slice(0, -1);
  const before = kept.at(-1) as Partial<StatusStep> | undefined;
  return before?.status === step.status ? kept : [...kept, step];
}
