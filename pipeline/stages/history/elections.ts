// Past elections from the results history (D-1024): every certified result since 2018 gives its
// election a row, so a person's past races have an election to hang on. The row takes the result's
// office, date, kind, party and turnout class, and its date's proof is the result's source. An
// election the bundle already holds is kept as it is. Pure: no clock, no I/O.
import type { BElection, BResult, FieldMetaMap } from '@citizenrun/shared';

/** The first day of the results history (D-1024 ruling 1). */
export const HISTORY_FROM = '2018-01-01';

/** The keys of the elections that have a certified result: a result's key is its election's key. */
export function certifiedElectionKeys(
  results: readonly Pick<BResult, 'source_key' | 'certified'>[],
): Set<string> {
  return new Set(results.filter((result) => result.certified).map((result) => result.source_key));
}

/** The proof of the election date: the result's source, without a quote, so `low`. */
function dateProof(result: BResult): FieldMetaMap {
  if (result.source_url === null || result.checked_at === null) {
    return {};
  }
  return {
    election_date: {
      source_url: result.source_url,
      quote: null,
      confidence: 'low',
      checked_at: result.checked_at,
    },
  };
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * The election rows the history adds: one per certified result dated on or after HISTORY_FROM whose
 * office is in `officeKeys` and whose key no election in `elections` has, keyed by the result's own
 * key. When two results share a key, the first in byte order of its source URL gives the row.
 */
export function historyElections(input: {
  readonly results: readonly BResult[];
  readonly elections: readonly Pick<BElection, 'source_key'>[];
  readonly officeKeys: ReadonlySet<string>;
}): BElection[] {
  const known = new Set(input.elections.map((election) => election.source_key));
  const chosen = new Map<string, BResult>();
  for (const result of input.results) {
    if (
      !result.certified ||
      result.election_date < HISTORY_FROM ||
      known.has(result.source_key) ||
      !input.officeKeys.has(result.office_key)
    ) {
      continue;
    }
    const seen = chosen.get(result.source_key);
    if (seen === undefined || byteOrder(result.source_url ?? '', seen.source_url ?? '') < 0) {
      chosen.set(result.source_key, result);
    }
  }
  return [...chosen.values()]
    .sort((a, b) => byteOrder(a.source_key, b.source_key))
    .map((result) => ({
      source_key: result.source_key,
      office_key: result.office_key,
      election_date: result.election_date,
      kind: result.kind,
      party: result.party,
      turnout_class: result.turnout_class,
      deadline_conflict: null,
      elects_outright: null,
      field_meta: dateProof(result),
    }));
}
