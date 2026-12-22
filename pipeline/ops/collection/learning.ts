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

export type MethodHealthStatus = 'healthy' | 'repair_needed' | 'demoted';
export type DemotionReason = 'consecutive_zero_yield' | 'low_yield_per_cost' | 'yield_drop';

export type MethodTrendOptions = {
  /** Trailing consecutive zero-yield attempts (with zero verified) before demotion (default 10). */
  readonly minZeroYieldForDemotion?: number;
  /** Minimum attempts before evaluating yield-per-cost degradation (default 5). */
  readonly minAttemptsForEfficiency?: number;
  /** Minimum acceptable verified yield per unit of cost before demotion (default 0.1). */
  readonly minYieldPerCost?: number;
  /** Maximum recent/prior yield-per-cost ratio before flagging repair_needed (default 0.5). */
  readonly maxDropRatio?: number;
  /** Maximum number of trailing editions included in the recent window (default 3). */
  readonly recentWindow?: number;
};

export type MethodTrend = {
  readonly state: string;
  readonly method: string;
  readonly editions: number;
  readonly attempted: number;
  readonly verified: number;
  readonly zeroYield: number;
  readonly rejected: number;
  readonly totalCost: number;
  readonly consecutiveZeroYield: number;
  readonly yieldPerCost: number | null;
  readonly priorYieldPerCost: number | null;
  readonly recentYieldPerCost: number | null;
  readonly yieldPerCostRatio: number | null;
  readonly status: MethodHealthStatus;
  readonly reason: DemotionReason | null;
};

export type DemotedMethod = Omit<MethodTrend, 'status' | 'reason'> & {
  readonly status: 'repair_needed' | 'demoted';
  readonly reason: DemotionReason;
};

export type YieldDiagnostics = {
  readonly byMethod: readonly MethodYieldSummary[];
  readonly topZeroYieldHotspots: readonly ZeroYieldHotspot[];
  readonly demotedMethods: readonly DemotedMethod[];
};

function roundMetric(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

const STATUS_ORDER: Readonly<Record<MethodHealthStatus, number>> = {
  demoted: 0,
  repair_needed: 1,
  healthy: 2,
};

function computeMethodTrends(
  deduped: readonly Outcome[],
  opts: MethodTrendOptions = {},
): MethodTrend[] {
  const minZeroYieldForDemotion = Math.max(1, Math.floor(opts.minZeroYieldForDemotion ?? 10));
  const minAttemptsForEfficiency = Math.max(1, Math.floor(opts.minAttemptsForEfficiency ?? 5));
  const minYieldPerCost = Math.max(0, opts.minYieldPerCost ?? 0.1);
  const maxDropRatio = Math.min(1, Math.max(0, opts.maxDropRatio ?? 0.5));
  const recentWindow = Math.max(1, Math.floor(opts.recentWindow ?? 3));

  type Bucket = {
    attempted: number;
    verified: number;
    zeroYield: number;
    rejected: number;
    totalCost: number;
  };
  type Cohort = {
    state: string;
    method: string;
    editions: Map<string, Bucket>;
  };

  const cohorts = new Map<string, Cohort>();
  for (const row of deduped) {
    const key = `${row.state}|${row.method}`;
    let cohort = cohorts.get(key);
    if (!cohort) {
      cohort = { state: row.state, method: row.method, editions: new Map() };
      cohorts.set(key, cohort);
    }
    const zeroYield = row.attempted - row.verified - row.rejected;
    const bucket = cohort.editions.get(row.edition) ?? {
      attempted: 0,
      verified: 0,
      zeroYield: 0,
      rejected: 0,
      totalCost: 0,
    };
    bucket.attempted += row.attempted;
    bucket.verified += row.verified;
    bucket.zeroYield += zeroYield;
    bucket.rejected += row.rejected;
    bucket.totalCost += row.cost;
    cohort.editions.set(row.edition, bucket);
  }

  const sumBuckets = (list: readonly Bucket[]): Bucket => {
    const out: Bucket = { attempted: 0, verified: 0, zeroYield: 0, rejected: 0, totalCost: 0 };
    for (const b of list) {
      out.attempted += b.attempted;
      out.verified += b.verified;
      out.zeroYield += b.zeroYield;
      out.rejected += b.rejected;
      out.totalCost += b.totalCost;
    }
    return out;
  };

  const trends: MethodTrend[] = [];
  for (const cohort of cohorts.values()) {
    const orderedKeys = [...cohort.editions.keys()].sort();
    const ordered: Bucket[] = [];
    for (const k of orderedKeys) {
      const b = cohort.editions.get(k);
      if (b) ordered.push(b);
    }
    const total = sumBuckets(ordered);

    // Count trailing zero-yield attempts across consecutive unverified editions.
    let consecutiveZeroYield = 0;
    for (let i = ordered.length - 1; i >= 0; i--) {
      const b = ordered[i];
      if (!b || b.verified > 0) break;
      consecutiveZeroYield += b.zeroYield;
    }

    const yieldPerCost = total.totalCost > 0 ? roundMetric(total.verified / total.totalCost) : null;
    let priorYieldPerCost: number | null = null;
    let recentYieldPerCost: number | null = yieldPerCost;
    let yieldPerCostRatio: number | null = null;
    let recentBucket: Bucket = total;

    if (ordered.length >= 2) {
      const windowSize = Math.min(recentWindow, Math.floor(ordered.length / 2));
      const priorBucket = sumBuckets(ordered.slice(0, ordered.length - windowSize));
      recentBucket = sumBuckets(ordered.slice(ordered.length - windowSize));
      priorYieldPerCost =
        priorBucket.totalCost > 0
          ? roundMetric(priorBucket.verified / priorBucket.totalCost)
          : null;
      recentYieldPerCost =
        recentBucket.totalCost > 0
          ? roundMetric(recentBucket.verified / recentBucket.totalCost)
          : null;
      if (priorYieldPerCost !== null && priorYieldPerCost > 0 && recentYieldPerCost !== null) {
        yieldPerCostRatio = roundMetric(recentYieldPerCost / priorYieldPerCost);
      }
    }

    const overallYieldPerCost = total.totalCost > 0 ? total.verified / total.totalCost : null;
    const recentRawYieldPerCost =
      ordered.length >= 2 && recentBucket.totalCost > 0
        ? recentBucket.verified / recentBucket.totalCost
        : null;
    const lowRecentEfficiency =
      ordered.length >= 2 &&
      recentBucket.attempted >= minAttemptsForEfficiency &&
      recentRawYieldPerCost !== null &&
      recentRawYieldPerCost < minYieldPerCost;
    const lowOverallEfficiency =
      total.attempted >= minAttemptsForEfficiency &&
      overallYieldPerCost !== null &&
      overallYieldPerCost < minYieldPerCost;

    let status: MethodHealthStatus = 'healthy';
    let reason: DemotionReason | null = null;
    if (consecutiveZeroYield >= minZeroYieldForDemotion) {
      status = 'demoted';
      reason = 'consecutive_zero_yield';
    } else if (lowRecentEfficiency || lowOverallEfficiency) {
      status = 'demoted';
      reason = 'low_yield_per_cost';
    } else if (
      yieldPerCostRatio !== null &&
      yieldPerCostRatio <= maxDropRatio &&
      recentBucket.attempted >= minAttemptsForEfficiency
    ) {
      status = 'repair_needed';
      reason = 'yield_drop';
    }

    trends.push({
      state: cohort.state,
      method: cohort.method,
      editions: ordered.length,
      attempted: total.attempted,
      verified: total.verified,
      zeroYield: total.zeroYield,
      rejected: total.rejected,
      totalCost: roundMetric(total.totalCost),
      consecutiveZeroYield,
      yieldPerCost,
      priorYieldPerCost,
      recentYieldPerCost,
      yieldPerCostRatio,
      status,
      reason,
    });
  }

  return trends.sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      b.consecutiveZeroYield - a.consecutiveZeroYield ||
      b.zeroYield - a.zeroYield ||
      b.totalCost - a.totalCost ||
      a.state.localeCompare(b.state) ||
      a.method.localeCompare(b.method),
  );
}

/**
 * Rolling yield-efficiency trend per `(state, method)` cohort (ENG-08 / D-116).
 * Deterministic and privacy-safe: contains only state codes, method names, and aggregate metrics.
 */
export function methodTrend(
  history: readonly Outcome[],
  opts: MethodTrendOptions = {},
): MethodTrend[] {
  return computeMethodTrends(deduplicate(history), opts);
}

/**
 * Flags `(state, method)` cohorts whose consecutive zero-yield count or yield-per-cost crossed
 * demotion/repair thresholds so the daily engine surfaces decaying parsers before coverage drops.
 */
export function demotedMethods(
  history: readonly Outcome[],
  opts: MethodTrendOptions = {},
): DemotedMethod[] {
  return computeMethodTrends(deduplicate(history), opts).filter(
    (row): row is DemotedMethod => row.status !== 'healthy' && row.reason !== null,
  );
}

/**
 * Privacy-safe per-method yield efficiency, top zero-yield `(state, method)` repair targets,
 * and rolling demotion/repair signals (ENG-08 / D-116). Contains only aggregate counts, state
 * codes, and method names.
 */
export function yieldDiagnostics(
  history: readonly Outcome[],
  opts: MethodTrendOptions & {
    readonly topHotspots?: number;
    readonly topDemoted?: number;
  } = {},
): YieldDiagnostics {
  const topHotspots = Math.max(0, Math.floor(opts.topHotspots ?? 10));
  const topDemoted = Math.max(0, Math.floor(opts.topDemoted ?? 20));
  const deduped = deduplicate(history);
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

  for (const row of deduped) {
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

  const flagged = computeMethodTrends(deduped, opts)
    .filter((row): row is DemotedMethod => row.status !== 'healthy' && row.reason !== null)
    .slice(0, topDemoted);

  return { byMethod, topZeroYieldHotspots, demotedMethods: flagged };
}

export type RecoveryProbeReason = 'parser-upgrade' | 'cooldown-expired';

export type RecoveryProbeCandidate = {
  readonly state: string;
  readonly method: string;
  readonly status: MethodHealthStatus;
  readonly lastZeroYieldDate: string;
  readonly daysSinceLastAttempt: number;
  readonly zeroYield: number;
  readonly consecutiveZeroYield: number;
  readonly reason: RecoveryProbeReason;
  readonly probeUnits: number;
};

export type CooldownMethod = {
  readonly state: string;
  readonly method: string;
  readonly status: 'demoted';
  readonly reason: DemotionReason;
  readonly lastAttemptDate: string;
  readonly daysSinceLastAttempt: number;
  readonly cooldownRemainingDays: number;
};

export type RecoveryProbeOptions = MethodTrendOptions & {
  readonly day: string;
  /** Optional ISO date (YYYY-MM-DD) or per-method map recording when parser improvements landed. */
  readonly parserUpdatedOn?: string | Readonly<Record<string, string>>;
  /** Minimum days before a demoted method may receive a bounded recovery probe (default 14). */
  readonly demotedCooldownDays?: number;
  /** Minimum days before a non-demoted zero-yield cohort receives a cooldown-expiry probe (default 7). */
  readonly recoveryCooldownDays?: number;
  /** Bounded probe slot size for parser-upgraded recovery candidates (default 3). */
  readonly maxProbeUnits?: number;
  /** Bounded probe slot size for cooldown-expired demoted candidates (default 1). */
  readonly demotedProbeUnits?: number;
};

export type RecoveryProbeReport = {
  readonly candidates: readonly RecoveryProbeCandidate[];
  readonly coolingDown: readonly CooldownMethod[];
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/u;

function resolveParserUpdateDate(
  parserUpdatedOn: RecoveryProbeOptions['parserUpdatedOn'],
  method: string,
): string | null {
  if (parserUpdatedOn === undefined) return null;
  const raw = typeof parserUpdatedOn === 'string' ? parserUpdatedOn : parserUpdatedOn[method];
  return raw !== undefined && ISO_DAY.test(raw) ? raw : null;
}

/**
 * Identifies zero-yield `(state, method)` cohorts eligible for bounded recovery probes after
 * a parser upgrade or cooldown expiry, while explicitly tracking actively demoted methods
 * still within their cooldown window so dispatch respects `demotedMethods` cooldowns.
 * Strict D-116 privacy: emits only state codes, method tokens, dates, and aggregate counts.
 */
export function recoveryProbeCandidates(
  history: readonly Outcome[],
  opts: RecoveryProbeOptions,
): RecoveryProbeReport {
  if (!ISO_DAY.test(opts.day)) return { candidates: [], coolingDown: [] };
  const dayMs = Date.parse(`${opts.day}T00:00:00Z`);
  const demotedCooldownDays = Math.max(1, Math.floor(opts.demotedCooldownDays ?? 14));
  const recoveryCooldownDays = Math.max(1, Math.floor(opts.recoveryCooldownDays ?? 7));
  const maxProbeUnits = Math.max(1, Math.floor(opts.maxProbeUnits ?? 3));
  const demotedProbeUnits = Math.max(
    1,
    Math.min(maxProbeUnits, Math.floor(opts.demotedProbeUnits ?? 1)),
  );

  const deduped = deduplicate(history);
  const trends = computeMethodTrends(deduped, opts);
  const datesByCohort = new Map<
    string,
    { lastAttemptDate: string | null; lastZeroYieldDate: string | null }
  >();
  for (const row of deduped) {
    if (!ISO_DAY.test(row.edition)) continue;
    const key = `${row.state}|${row.method}`;
    const entry = datesByCohort.get(key) ?? { lastAttemptDate: null, lastZeroYieldDate: null };
    if (entry.lastAttemptDate === null || row.edition > entry.lastAttemptDate) {
      entry.lastAttemptDate = row.edition;
    }
    const zeroYield = row.attempted - row.verified - row.rejected;
    if (
      zeroYield > 0 &&
      (entry.lastZeroYieldDate === null || row.edition > entry.lastZeroYieldDate)
    ) {
      entry.lastZeroYieldDate = row.edition;
    }
    datesByCohort.set(key, entry);
  }

  const candidates: RecoveryProbeCandidate[] = [];
  const coolingDown: CooldownMethod[] = [];

  for (const trend of trends) {
    const dates = datesByCohort.get(`${trend.state}|${trend.method}`);
    if (!dates?.lastAttemptDate) continue;
    const daysSinceLastAttempt = Math.max(
      0,
      Math.floor((dayMs - Date.parse(`${dates.lastAttemptDate}T00:00:00Z`)) / 86_400_000),
    );
    const methodParserDate = resolveParserUpdateDate(opts.parserUpdatedOn, trend.method);
    const parserUpgraded =
      dates.lastZeroYieldDate !== null &&
      methodParserDate !== null &&
      methodParserDate <= opts.day &&
      dates.lastZeroYieldDate < methodParserDate;

    if (trend.status === 'demoted' && trend.reason !== null) {
      if (daysSinceLastAttempt < demotedCooldownDays) {
        coolingDown.push({
          state: trend.state,
          method: trend.method,
          status: 'demoted',
          reason: trend.reason,
          lastAttemptDate: dates.lastAttemptDate,
          daysSinceLastAttempt,
          cooldownRemainingDays: demotedCooldownDays - daysSinceLastAttempt,
        });
        continue;
      }
      if (dates.lastZeroYieldDate !== null) {
        candidates.push({
          state: trend.state,
          method: trend.method,
          status: trend.status,
          lastZeroYieldDate: dates.lastZeroYieldDate,
          daysSinceLastAttempt,
          zeroYield: trend.zeroYield,
          consecutiveZeroYield: trend.consecutiveZeroYield,
          reason: parserUpgraded ? 'parser-upgrade' : 'cooldown-expired',
          probeUnits: parserUpgraded ? maxProbeUnits : demotedProbeUnits,
        });
      }
      continue;
    }

    if (dates.lastZeroYieldDate === null) continue;
    if (trend.consecutiveZeroYield <= 0 && trend.status === 'healthy') continue;

    if (parserUpgraded) {
      candidates.push({
        state: trend.state,
        method: trend.method,
        status: trend.status,
        lastZeroYieldDate: dates.lastZeroYieldDate,
        daysSinceLastAttempt,
        zeroYield: trend.zeroYield,
        consecutiveZeroYield: trend.consecutiveZeroYield,
        reason: 'parser-upgrade',
        probeUnits: maxProbeUnits,
      });
    } else if (daysSinceLastAttempt >= recoveryCooldownDays) {
      candidates.push({
        state: trend.state,
        method: trend.method,
        status: trend.status,
        lastZeroYieldDate: dates.lastZeroYieldDate,
        daysSinceLastAttempt,
        zeroYield: trend.zeroYield,
        consecutiveZeroYield: trend.consecutiveZeroYield,
        reason: 'cooldown-expired',
        probeUnits: demotedProbeUnits,
      });
    }
  }

  candidates.sort(
    (a, b) =>
      Number(a.reason !== 'parser-upgrade') - Number(b.reason !== 'parser-upgrade') ||
      b.consecutiveZeroYield - a.consecutiveZeroYield ||
      b.zeroYield - a.zeroYield ||
      a.state.localeCompare(b.state) ||
      a.method.localeCompare(b.method),
  );
  coolingDown.sort(
    (a, b) =>
      a.cooldownRemainingDays - b.cooldownRemainingDays ||
      a.state.localeCompare(b.state) ||
      a.method.localeCompare(b.method),
  );
  return { candidates, coolingDown };
}

export type ChronicZeroYieldOptions = {
  readonly day: string;
  /** Minimum trailing consecutive zero-yield attempts (with zero verified) to cool down a unit (default 3). */
  readonly minUnitZeroYield?: number;
  /** Cooldown window in days before retrying a chronically zero-yield unit (default 14). */
  readonly unitCooldownDays?: number;
  /** Optional ISO date or per-method map of parser upgrades; lifts cooldowns dated before the upgrade. */
  readonly parserUpdatedOn?: string | Readonly<Record<string, string>>;
};

export type ChronicZeroYieldCohortSummary = {
  readonly state: string;
  readonly method: string;
  readonly cooledUnits: number;
  readonly zeroYieldAttempts: number;
};

export type ChronicZeroYieldSummary = {
  readonly totalCooledUnits: number;
  readonly totalSuppressedZeroYieldAttempts: number;
  readonly byStateMethod: readonly ChronicZeroYieldCohortSummary[];
};

export type ChronicZeroYieldReport = {
  /** Internal unit keys cooled down for routing/ordering (never serialized to logs or markdown). */
  readonly cooledUnits: ReadonlySet<string>;
  /** Internal unit keys keyed by `state|method`. */
  readonly cooledByStateMethod: ReadonlyMap<string, ReadonlySet<string>>;
  /** Privacy-safe aggregate summary containing only state codes, method tokens, and counts. */
  readonly summary: ChronicZeroYieldSummary;
};

/**
 * Identifies individual units experiencing repeated consecutive zero-yield attempts with zero
 * verified outcomes, so discovery and crawl ordering automatically stop burning budget on
 * chronically zero-yield pages and redirect capacity toward untried units and fresh directories.
 */
export function chronicZeroYieldUnits(
  history: readonly Outcome[],
  opts: ChronicZeroYieldOptions,
): ChronicZeroYieldReport {
  if (!ISO_DAY.test(opts.day)) {
    return {
      cooledUnits: new Set(),
      cooledByStateMethod: new Map(),
      summary: { totalCooledUnits: 0, totalSuppressedZeroYieldAttempts: 0, byStateMethod: [] },
    };
  }
  const dayMs = Date.parse(`${opts.day}T00:00:00Z`);
  const minUnitZeroYield = Math.max(1, Math.floor(opts.minUnitZeroYield ?? 3));
  const unitCooldownDays = Math.max(1, Math.floor(opts.unitCooldownDays ?? 14));

  type EditionBucket = { verified: number; zeroYield: number };
  type UnitSeries = {
    state: string;
    unit: string;
    method: string;
    editions: Map<string, EditionBucket>;
  };

  const series = new Map<string, UnitSeries>();
  for (const row of deduplicate(history)) {
    if (!ISO_DAY.test(row.edition)) continue;
    const key = `${row.state}|${row.unit}|${row.method}`;
    let entry = series.get(key);
    if (!entry) {
      entry = { state: row.state, unit: row.unit, method: row.method, editions: new Map() };
      series.set(key, entry);
    }
    const bucket = entry.editions.get(row.edition) ?? { verified: 0, zeroYield: 0 };
    bucket.verified += row.verified;
    bucket.zeroYield += row.attempted - row.verified - row.rejected;
    entry.editions.set(row.edition, bucket);
  }

  const cooledUnits = new Set<string>();
  const cooledByStateMethod = new Map<string, Set<string>>();
  const cohortTotals = new Map<
    string,
    { state: string; method: string; units: Set<string>; zeroYieldAttempts: number }
  >();

  for (const item of series.values()) {
    const orderedDates = [...item.editions.keys()].sort();
    const lastAttemptDate = orderedDates.at(-1);
    if (!lastAttemptDate) continue;

    let consecutiveZeroYield = 0;
    let lastZeroYieldDate: string | null = null;
    for (let i = orderedDates.length - 1; i >= 0; i--) {
      const ed = orderedDates[i];
      if (!ed) continue;
      const b = item.editions.get(ed);
      if (!b || b.verified > 0) break;
      if (b.zeroYield > 0 && lastZeroYieldDate === null) lastZeroYieldDate = ed;
      consecutiveZeroYield += b.zeroYield;
    }
    if (consecutiveZeroYield < minUnitZeroYield || lastZeroYieldDate === null) continue;

    const daysSinceLastAttempt = Math.max(
      0,
      Math.floor((dayMs - Date.parse(`${lastAttemptDate}T00:00:00Z`)) / 86_400_000),
    );
    if (daysSinceLastAttempt >= unitCooldownDays) continue;

    const parserDate = resolveParserUpdateDate(opts.parserUpdatedOn, item.method);
    if (parserDate !== null && parserDate <= opts.day && lastZeroYieldDate < parserDate) {
      continue;
    }

    cooledUnits.add(item.unit);
    const smKey = `${item.state}|${item.method}`;
    const smSet = cooledByStateMethod.get(smKey) ?? new Set<string>();
    smSet.add(item.unit);
    cooledByStateMethod.set(smKey, smSet);

    const agg = cohortTotals.get(smKey) ?? {
      state: item.state,
      method: item.method,
      units: new Set<string>(),
      zeroYieldAttempts: 0,
    };
    agg.units.add(item.unit);
    agg.zeroYieldAttempts += consecutiveZeroYield;
    cohortTotals.set(smKey, agg);
  }

  const byStateMethod: ChronicZeroYieldCohortSummary[] = [...cohortTotals.values()]
    .map((c) => ({
      state: c.state,
      method: c.method,
      cooledUnits: c.units.size,
      zeroYieldAttempts: c.zeroYieldAttempts,
    }))
    .sort(
      (a, b) =>
        b.cooledUnits - a.cooledUnits ||
        b.zeroYieldAttempts - a.zeroYieldAttempts ||
        a.state.localeCompare(b.state) ||
        a.method.localeCompare(b.method),
    );

  const totalSuppressedZeroYieldAttempts = byStateMethod.reduce(
    (sum, c) => sum + c.zeroYieldAttempts,
    0,
  );

  return {
    cooledUnits,
    cooledByStateMethod,
    summary: {
      totalCooledUnits: cooledUnits.size,
      totalSuppressedZeroYieldAttempts,
      byStateMethod,
    },
  };
}
