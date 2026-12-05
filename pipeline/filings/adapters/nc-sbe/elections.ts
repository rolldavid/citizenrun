// The election kind of a North Carolina filing row. The file gives each row its election date; the
// kind only steers the matcher's election lookup, which queues a row whose election is missing.
import type { ElectionKind } from '@citizenrun/shared';
import type { ContestElection, ParseContext } from '../../types.ts';

/** The order that breaks a tie between kinds equally common on one date. */
const KIND_ORDER: readonly ElectionKind[] = [
  'primary',
  'general',
  'primary_runoff',
  'general_runoff',
  'special',
];

/** The placed office's election on the date: the party primary (or its runoff) of the contest party when it is set, else the election with no party. */
function officeElection(
  elections: readonly ContestElection[],
  contestParty: string | null,
): ContestElection | null {
  if (contestParty !== null) {
    const primary = elections.find((election) => election.party === contestParty);
    if (primary !== undefined) {
      return primary;
    }
  }
  return elections.find((election) => election.party === null) ?? null;
}

/** The kind most of the context's elections on the date have, ties broken by KIND_ORDER; null with none. */
function commonKind(elections: readonly ContestElection[]): ElectionKind | null {
  const counts = new Map<ElectionKind, number>();
  for (const election of elections) {
    counts.set(election.kind, (counts.get(election.kind) ?? 0) + 1);
  }
  let best: ElectionKind | null = null;
  for (const kind of KIND_ORDER) {
    const count = counts.get(kind) ?? 0;
    if (count > 0 && (best === null || count > (counts.get(best) ?? 0))) {
      best = kind;
    }
  }
  return best;
}

/**
 * The election kind of an NC row: (1) the placed office's election on the date, a
 * party primary chosen by the contest party; (2) else the kind most NC elections of the context have
 * on the date, ties in the order primary, general, primary_runoff, general_runoff, special;
 * (3) else `primary` when the contest has a party, otherwise `general`.
 */
export function ncElectionKind(
  input: { officeSlug: string | null; electionDate: string; contestParty: string | null },
  parse: ParseContext,
): ElectionKind {
  const onDate = parse.elections.filter((election) => election.date === input.electionDate);
  if (input.officeSlug !== null) {
    const office = officeElection(
      onDate.filter((election) => election.officeSlug === input.officeSlug),
      input.contestParty,
    );
    if (office !== null) {
      return office.kind;
    }
  }
  return commonKind(onDate) ?? (input.contestParty === null ? 'general' : 'primary');
}
