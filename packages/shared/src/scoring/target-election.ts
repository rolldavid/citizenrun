import type { ElectionKind, TurnoutClass } from './turnout-class.ts';

/** One election of an office as scoring reads it (elections). */
export type ScoringElection = {
  id: string;
  electionDate: string;
  kind: ElectionKind;
  party: string | null;
  filingOpens: string | null;
  filingDeadline: string | null;
  filingDeadlineTime: string | null;
  turnoutClass: TurnoutClass;
};

/** The next fileable election and the election the office is scored on (L-target-election). */
export type TargetElection = {
  /** offices.next_election_id */
  nextFileable: ScoringElection | null;
  /** The election the scores use. */
  target: ScoringElection | null;
  /** True when no election of the office is fileable. */
  filingClosed: boolean;
};
