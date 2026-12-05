// Void and refund matching (PIPE-money-raw): a void or a refund is matched to the contribution it
// cancels by recipient, absolute amount and date, preferring its own period, and netted in the
// matched contribution's period. Pure: it takes its inputs.

/** A contribution; `amountCents` is above 0. */
export type Contribution = {
  id: string;
  recipient: string;
  cycle: number;
  date: string;
  amountCents: number;
};

/** A void or a refund; `amountCents` is above 0, the absolute value. */
export type Cancellation = {
  id: string;
  recipient: string;
  cycle: number;
  date: string;
  amountCents: number;
  kind: 'void' | 'refund';
};

export type CancelMatch = {
  cancelId: string;
  contributionId: string | null;
  nettedCycle: number | null;
  outcome: 'same_period' | 'earlier_period' | 'void_unloaded' | 'refund_own_period';
};

function byteCompare(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** True when `a` is the later candidate: a later date, or on a tie the greater id in byte order. */
function later(a: Contribution, b: Contribution): boolean {
  return a.date !== b.date ? a.date > b.date : byteCompare(a.id, b.id) > 0;
}

function latest(candidates: readonly Contribution[]): Contribution | null {
  let best: Contribution | null = null;
  for (const candidate of candidates) {
    if (best === null || later(candidate, best)) {
      best = candidate;
    }
  }
  return best;
}

/**
 * Matches each cancellation, in ascending (`date`, `id`), to the latest unmatched contribution of
 * the same recipient and amount dated on or before it: in its own cycle first, else in an earlier
 * cycle of `loadedCycles`. An unmatched void is `void_unloaded`; an unmatched refund is netted in
 * its own cycle.
 */
export function matchCancellations(
  contributions: readonly Contribution[],
  cancels: readonly Cancellation[],
  loadedCycles: readonly number[],
): CancelMatch[] {
  const loaded = new Set(loadedCycles);
  const used = new Set<Contribution>();
  const ordered = [...cancels].sort((a, b) =>
    a.date !== b.date ? (a.date < b.date ? -1 : 1) : byteCompare(a.id, b.id),
  );
  const matches: CancelMatch[] = [];
  for (const cancel of ordered) {
    const candidates = contributions.filter(
      (c) =>
        !used.has(c) &&
        c.recipient === cancel.recipient &&
        c.amountCents === cancel.amountCents &&
        c.date <= cancel.date,
    );
    const own = latest(candidates.filter((c) => c.cycle === cancel.cycle));
    const earlier =
      own === null
        ? latest(candidates.filter((c) => c.cycle < cancel.cycle && loaded.has(c.cycle)))
        : null;
    const found = own ?? earlier;
    if (found !== null) {
      used.add(found);
      matches.push({
        cancelId: cancel.id,
        contributionId: found.id,
        nettedCycle: found.cycle,
        outcome: own === null ? 'earlier_period' : 'same_period',
      });
      continue;
    }
    matches.push(
      cancel.kind === 'void'
        ? { cancelId: cancel.id, contributionId: null, nettedCycle: null, outcome: 'void_unloaded' }
        : {
            cancelId: cancel.id,
            contributionId: null,
            nettedCycle: cancel.cycle,
            outcome: 'refund_own_period',
          },
    );
  }
  return matches;
}
