// Ranking is advisory. The caller chooses which methods are eligible for this gap.
export type Scope = {
  state: string;
  unit: string;
  district: string | null;
  office?: string;
  seats?: number;
  type: string;
  field: string;
};

export type Outcome = Scope & {
  edition: string;
  method: string;
  attempted: number;
  verified: number;
  rejected: number;
  /** Total measured cost for this receipt, in the same units across methods. */
  cost: number;
};

type Totals = Pick<Outcome, 'attempted' | 'verified' | 'rejected' | 'cost'>;

function valid(row: Outcome): boolean {
  return (
    (row.office === undefined || !!row.office.trim()) &&
    (row.seats === undefined ||
      (row.office !== undefined && Number.isSafeInteger(row.seats) && row.seats > 0)) &&
    Number.isSafeInteger(row.attempted) &&
    row.attempted > 0 &&
    Number.isSafeInteger(row.verified) &&
    row.verified >= 0 &&
    Number.isSafeInteger(row.rejected) &&
    row.rejected >= 0 &&
    row.verified + row.rejected <= row.attempted &&
    Number.isFinite(row.cost) &&
    row.cost >= 0
  );
}

function same(a: Totals, b: Totals): boolean {
  return (
    a.attempted === b.attempted &&
    a.verified === b.verified &&
    a.rejected === b.rejected &&
    a.cost === b.cost
  );
}

// Ten local attempts give the local estimate equal weight to its broader prior.
const PRIOR_ATTEMPTS = 10;
function score(levels: readonly Totals[]): number {
  let estimate = 0.5;
  let attempts = 0;
  for (const { attempted, verified, rejected, cost } of levels) {
    if (!attempted) continue;
    // A rejection loses half a verified success. Cost loses at most ten
    // percentage points, half that at one cost unit per attempt.
    const costPenalty = cost === 0 ? 0 : 0.1 / (1 + attempted / cost);
    estimate =
      (PRIOR_ATTEMPTS * estimate + verified - 0.5 * rejected - attempted * costPenalty) /
      (PRIOR_ATTEMPTS + attempted);
    attempts += attempted;
  }
  // Untried methods can win close comparisons. The bonus starts at three
  // percentage points and halves after ten measured attempts.
  return estimate + (0.03 * PRIOR_ATTEMPTS) / (PRIOR_ATTEMPTS + attempts);
}

function excluding(all: Totals, local: Totals): Totals {
  return {
    attempted: all.attempted - local.attempted,
    verified: all.verified - local.verified,
    rejected: all.rejected - local.rejected,
    cost: Math.max(0, all.cost - local.cost),
  };
}

const zero: Totals = { attempted: 0, verified: 0, rejected: 0, cost: 0 };

function keys({ state, type, field, unit, district, office, seats }: Scope, method: string) {
  const group = [state, type, field, method];
  return [
    JSON.stringify(group),
    JSON.stringify([...group, unit]),
    district === null ? null : JSON.stringify([...group, unit, district]),
    office ? JSON.stringify([...group, unit, district, office]) : null,
    office ? JSON.stringify([...group, unit, district, office, seats ?? null]) : null,
  ] as const;
}

// Deduplicate and aggregate once per plan. Each query looks up a fixed number of
// cumulative counts per allowed method, regardless of the number of receipts.
export function learner(history: readonly Outcome[]) {
  const receipts = new Map<string, Outcome | null>();
  for (const row of history) {
    if (!row.edition.trim() || !row.unit.trim() || (row.district !== null && !row.district.trim()))
      continue;
    // Conflicting receipts remain quarantined even if either version arrives again.
    const key = JSON.stringify([
      row.edition,
      row.unit,
      row.district,
      row.office,
      row.seats,
      row.method,
      row.state,
      row.type,
      row.field,
    ]);
    const previous = receipts.get(key);
    if (previous === null) continue;
    if (!valid(row) || (previous && !same(previous, row))) receipts.set(key, null);
    else receipts.set(key, row);
  }
  const pools = new Map<string, Totals>();
  // Sort for repeatable floating-point cost sums.
  for (const key of [...receipts.keys()].sort()) {
    const row = receipts.get(key);
    if (!row) continue;
    for (const id of keys(row, row.method)) {
      if (id === null) continue;
      const pool = pools.get(id) ?? { ...zero };
      pool.attempted += row.attempted;
      pool.verified += row.verified;
      pool.rejected += row.rejected;
      pool.cost += row.cost;
      pools.set(id, pool);
    }
  }

  return (query: Scope, methods: readonly string[]): string[] => {
    // Stable sort retains the caller's preference on ties and on a cold start.
    return [...new Set(methods)]
      .map((method) => {
        const [allKey, unitKey, districtKey, officeKey, exactKey] = keys(query, method);
        const all = pools.get(allKey) ?? zero;
        const unit = pools.get(unitKey) ?? zero;
        const district = districtKey === null ? zero : (pools.get(districtKey) ?? zero);
        const office = officeKey === null ? zero : (pools.get(officeKey) ?? zero);
        const exact = exactKey === null ? zero : (pools.get(exactKey) ?? zero);
        // Subtract the entire office before adding back the matching seat count.
        // Otherwise old configurations would still influence this office via its prior.
        return {
          method,
          score: score([
            excluding(all, unit),
            excluding(unit, districtKey === null ? office : district),
            districtKey === null ? zero : excluding(district, office),
            exact,
          ]),
        };
      })
      .sort((a, b) => b.score - a.score)
      .map(({ method }) => method);
  };
}

export function learn(
  history: readonly Outcome[],
  query: Scope,
  methods: readonly string[],
): string[] {
  return learner(history)(query, methods);
}
