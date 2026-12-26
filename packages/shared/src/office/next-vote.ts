import type { ElectionView } from '../schemas/civic.ts';

type ElectionKind = ElectionView['kind'];

/** The elections in which voters choose who holds an office. */
export const VOTE_KINDS = [
  'primary',
  'general',
  'primary_runoff',
  'general_runoff',
  'special',
] as const satisfies readonly ElectionKind[];

export type VoteKind = (typeof VOTE_KINDS)[number];

/** Whether voters choose who holds the office in it: a vote on keeping a holder is another question. */
export function isVoteKind(kind: ElectionKind): kind is VoteKind {
  return VOTE_KINDS.some((each) => each === kind);
}

/**
 * The next vote on an office: the first election on `today` or later in which voters choose who holds
 * it, also when filing for it has closed. It is not the next election a person can still file for. A
 * date no source states is left out, never shown as a fact; so is an election after the last day of
 * the office's government, which will not be held. Null where no such date is known. Of several on
 * one day, the first as they are given.
 */
export function nextVoteOf<
  E extends Pick<ElectionView, 'electionDate' | 'electionDateMeta' | 'kind'>,
>(
  elections: readonly E[],
  /** The office's own calendar day, YYYY-MM-DD: the day of a vote still counts. */
  today: string,
  /** The last day of the office's government; null while it has none. */
  endedOn: string | null = null,
): (E & { kind: VoteKind }) | null {
  let next: (E & { kind: VoteKind }) | null = null;
  for (const election of elections) {
    if (
      hasVoteKind(election) &&
      election.electionDateMeta !== null &&
      election.electionDate >= today &&
      (endedOn === null || election.electionDate <= endedOn) &&
      (next === null || election.electionDate < next.electionDate)
    ) {
      next = election;
    }
  }
  return next;
}

function hasVoteKind<E extends { kind: ElectionKind }>(
  election: E,
): election is E & { kind: VoteKind } {
  return isVoteKind(election.kind);
}
