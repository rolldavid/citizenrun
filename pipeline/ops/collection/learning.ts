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

// Deduplicate and quarantine conflicting receipts once per batch.
function deduplicate(history: readonly Outcome[]): Outcome[] {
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
  const out: Outcome[] = [];
  // Sort for repeatable floating-point cost sums.
  for (const key of [...receipts.keys()].sort()) {
    const row = receipts.get(key);
    if (row) out.push(row);
  }
  return out;
}

// Deduplicate and aggregate once per plan. Each query looks up a fixed number of
// cumulative counts per allowed method, regardless of the number of receipts.
export function learner(history: readonly Outcome[]) {
  const pools = new Map<string, Totals>();
  for (const row of deduplicate(history)) {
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

export type MethodYieldSummary = {
  readonly method: string;
  readonly attempted: number;
  readonly verified: number;
  readonly zeroYield: number;
  readonly rejected: number;
  readonly totalCost: number;
  /** Verified outcomes per unit of measured cost, or null when totalCost is 0. */
  readonly yieldPerCost: number | null;
};

export type ZeroYieldHotspot = {
  readonly state: string;
  readonly method: string;
  readonly attempted: number;
  readonly verified: number;
  readonly zeroYield: number;
  readonly rejected: number;
  readonly totalCost: number;
  /** Share of attempts in this (state, method) cohort that yielded zero verified placements. */
  readonly zeroYieldRate: number;
};

export type YieldDiagnostics = {
  readonly byMethod: readonly MethodYieldSummary[];
  readonly topZeroYieldHotspots: readonly ZeroYieldHotspot[];
};

function roundMetric(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/**
 * Privacy-safe per-method yield efficiency and top zero-yield `(state, method)` repair targets
 * (ENG-08 / D-116). Contains only aggregate counts, state codes, and method names.
 */
export function yieldDiagnostics(
  history: readonly Outcome[],
  opts: { readonly topHotspots?: number } = {},
): YieldDiagnostics {
  const topHotspots = Math.max(0, Math.floor(opts.topHotspots ?? 10));
  const methodTotals = new Map<
    string,
    { attempted: number; verified: number; zeroYield: number; rejected: number; totalCost: number }
  >();
  const hotspotTotals = new Map<
    string,
    {
      state: string;
      method: string;
      attempted: number;
      verified: number;
      zeroYield: number;
      rejected: number;
      totalCost: number;
    }
  >();

  for (const row of deduplicate(history)) {
    const zeroYield = row.attempted - row.verified - row.rejected;
    const m = methodTotals.get(row.method) ?? {
      attempted: 0,
      verified: 0,
      zeroYield: 0,
      rejected: 0,
      totalCost: 0,
    };
    m.attempted += row.attempted;
    m.verified += row.verified;
    m.zeroYield += zeroYield;
    m.rejected += row.rejected;
    m.totalCost += row.cost;
    methodTotals.set(row.method, m);

    const hKey = `${row.state}|${row.method}`;
    const h = hotspotTotals.get(hKey) ?? {
      state: row.state,
      method: row.method,
      attempted: 0,
      verified: 0,
      zeroYield: 0,
      rejected: 0,
      totalCost: 0,
    };
    h.attempted += row.attempted;
    h.verified += row.verified;
    h.zeroYield += zeroYield;
    h.rejected += row.rejected;
    h.totalCost += row.cost;
    hotspotTotals.set(hKey, h);
  }

  const byMethod: MethodYieldSummary[] = [...methodTotals.entries()]
    .map(([method, totals]) => ({
      method,
      attempted: totals.attempted,
      verified: totals.verified,
      zeroYield: totals.zeroYield,
      rejected: totals.rejected,
      totalCost: roundMetric(totals.totalCost),
      yieldPerCost: totals.totalCost > 0 ? roundMetric(totals.verified / totals.totalCost) : null,
    }))
    .sort((a, b) => b.attempted - a.attempted || a.method.localeCompare(b.method));

  const topZeroYieldHotspots: ZeroYieldHotspot[] = [...hotspotTotals.values()]
    .filter((h) => h.zeroYield > 0)
    .map((h) => ({
      state: h.state,
      method: h.method,
      attempted: h.attempted,
      verified: h.verified,
      zeroYield: h.zeroYield,
      rejected: h.rejected,
      totalCost: roundMetric(h.totalCost),
      zeroYieldRate: h.attempted > 0 ? roundMetric(h.zeroYield / h.attempted) : 0,
    }))
    .sort(
      (a, b) =>
        b.zeroYield - a.zeroYield ||
        b.totalCost - a.totalCost ||
        b.zeroYieldRate - a.zeroYieldRate ||
        a.state.localeCompare(b.state) ||
        a.method.localeCompare(b.method),
    )
    .slice(0, topHotspots);

  return { byMethod, topZeroYieldHotspots };
}
