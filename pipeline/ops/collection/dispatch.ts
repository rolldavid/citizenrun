// Count each in-scope instruction once, under the first method selected for this
// office. A unit with many offices and fields can share a reader. These are routing
// hints, not permission to fetch and not a claim the reader covers every unit.
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { Plan } from './engine.ts';
import { routeFor } from './schedule.ts';
import type { Work } from './work-order.ts';

const count = z.int().nonnegative();
const token = z.string().regex(/^[a-zA-Z][a-zA-Z0-9-]{0,90}$/u);
const fieldRow = z.strictObject({
  field: token,
  scheduled: count,
  due: count,
  overdue: count,
  oldest: IsoDateSchema.nullable(),
  missing: count,
  lost: count,
  applicability: count,
});
type Row = z.infer<typeof fieldRow>;
const routeRow = z.strictObject({
  lane: token,
  method: token,
  unitsDue: count,
  fields: z.array(fieldRow).min(1),
});
type Route = z.infer<typeof routeRow>;
export const DispatchSchema = z
  .strictObject({
    state: z.string().regex(/^[A-Z]{2}$/u),
    version: z.string().regex(/^\d{8}T\d{6}Z-full$/u),
    day: IsoDateSchema,
    offices: count,
    routes: z.array(routeRow),
  })
  .refine(({ routes, day, offices }) => {
    if (new Set(routes.map((r) => r.method)).size !== routes.length) return false;
    return routes.every(
      ({ method, lane, fields, unitsDue }) =>
        routeFor(method) === lane &&
        new Set(fields.map((r) => r.field)).size === fields.length &&
        unitsDue <= offices &&
        unitsDue <= fields.reduce((n, r) => n + r.due, 0) &&
        fields.every(
          (f) =>
            f.scheduled > 0 &&
            f.scheduled <= offices &&
            f.due <= f.scheduled &&
            f.overdue <= f.due &&
            f.lost <= f.missing &&
            f.missing + f.applicability <= f.scheduled &&
            (f.due === 0
              ? f.oldest === null
              : f.oldest !== null && f.oldest <= day && f.oldest < day === f.overdue > 0) &&
            (f.due === 0 || unitsDue > 0),
        ),
    );
  });
export type Dispatch = z.infer<typeof DispatchSchema>;

export function dispatchKey(state: string) {
  if (!/^[A-Z]{2}$/u.test(state)) throw Error('Invalid collection scope');
  return 'reports/collection/v2/dispatch/' + state + '.json';
}

type Unit = { unit: string; type: string; due: string | null };
type Selection = { work: Work; closes: Set<string> };
type Group = { route: Route; units: Set<string>; fields: Map<string, Row>; selection?: Selection };

export function dispatchFor(plan: Plan) {
  const { state, version, day } = plan;
  const groups = new Map<string, Group>();
  const selections = new Map<string, Selection>();
  for (const lane of ['local', 'crawl'] as const) {
    selections.set('pipeline-' + lane, {
      work: { state, lane, deadlines: [], loss: 0, gap: 0, outstanding: null },
      closes: new Set(),
    });
  }
  // A type's deficit is shared in proportion to the missing offices actually
  // assigned to each method. Never charge a whole deficit to each alternative.
  const weights = new Map<string, number>();
  for (const m of plan.metrics) {
    const missing = m.n - m.observed;
    if (missing > 0) weights.set(m.type + '|' + m.field, m.deficit / missing);
  }
  const buckets = new Map<string, Map<string, number>>();
  const body = new Map<string, string>();
  const roster = new Map<string, string>();
  function note(
    unit: Unit,
    field: string,
    method: string,
    date: string,
    applicableUnknown: boolean,
    missing: boolean,
    lost: boolean,
  ) {
    let group = groups.get(method);
    if (!group) {
      const lane = routeFor(method);
      const selection = selections.get(lane);
      group = {
        route: { method, lane, unitsDue: 0, fields: [] },
        units: new Set(),
        fields: new Map(),
      };
      if (selection) group.selection = selection;
      groups.set(method, group);
    }
    let row = group.fields.get(field);
    if (!row) {
      row = {
        field,
        scheduled: 0,
        due: 0,
        overdue: 0,
        oldest: null,
        missing: 0,
        lost: 0,
        applicability: 0,
      };
      group.fields.set(field, row);
      group.route.fields.push(row);
    }
    row.scheduled++;
    if (applicableUnknown) row.applicability++;
    if (missing) row.missing++;
    if (lost) row.lost++;
    const selection = group.selection;
    if (missing && selection) {
      if (unit.due) selection.closes.add(unit.due);
      if (lost) selection.work.loss++;
      const counts = buckets.get(group.route.lane) ?? new Map<string, number>();
      buckets.set(group.route.lane, counts);
      const key = unit.type + '|' + field;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    if (date > day) return;
    group.units.add(unit.unit);
    row.due++;
    if (date < day) row.overdue++;
    if (!row.oldest || date < row.oldest) row.oldest = date;
    if (selection) {
      const work = selection.work;
      if (!work.outstanding || date < work.outstanding) work.outstanding = date;
    }
    if (!missing) return;
    // Only reorder the candidates the respective readers already admit.
    const targets =
      field === 'bodyPage' || field === 'contact'
        ? body
        : field === 'sourcedRoster'
          ? roster
          : null;
    if (targets && date < (targets.get(unit.unit) ?? '9999-12-31')) targets.set(unit.unit, date);
  }
  function finish(offices: number) {
    const order: Work[] = [];
    for (const [lane, { work, closes }] of selections) {
      work.deadlines = [...closes].sort();
      for (const [key, n] of buckets.get(lane) ?? []) work.gap += n * (weights.get(key) ?? 0);
      order.push(work);
    }
    const routes = [];
    for (const { route, units } of groups.values()) {
      route.unitsDue = units.size;
      route.fields.sort((a, b) => a.field.localeCompare(b.field));
      routes.push(route);
    }
    routes.sort((a, b) => a.method.localeCompare(b.method));
    const dispatch: Dispatch = { state, version, day, offices, routes };
    return { dispatch, order, body, roster };
  }
  return { note, finish };
}

export type StarvedRoute = {
  readonly lane: string;
  readonly method: string;
  readonly field: string;
  readonly overdue: number;
  readonly oldest: string;
  readonly ageDays: number;
};

export type LaneBacklog = {
  readonly due: number;
  readonly overdue: number;
  readonly unitsDue: number;
  readonly oldest: string | null;
};

export type DispatchHealth = {
  readonly state: string;
  readonly day: string;
  readonly noReaderDue: number;
  readonly noReaderOverdue: number;
  readonly oldestMissed: string | null;
  readonly starvedRoutes: readonly StarvedRoute[];
  readonly byLane: Readonly<Record<string, LaneBacklog>>;
};

/**
 * Self-improvement routing diagnostic (ENG-07): surfaces no-reader backlogs (`source-review`)
 * and starved overdue routes (older than `staleDays`) per scope so daily runs automatically
 * feed neglected methods and missing adapters back into the gap-closure queue.
 */
export function dispatchHealth(
  dispatch: Dispatch,
  opts: { readonly staleDays?: number } = {},
): DispatchHealth {
  const staleDays = opts.staleDays ?? 14;
  const dayMs = Date.parse(`${dispatch.day}T00:00:00Z`);
  let noReaderDue = 0;
  let noReaderOverdue = 0;
  let oldestMissed: string | null = null;
  const starvedRoutes: StarvedRoute[] = [];
  const laneMap = new Map<
    string,
    { due: number; overdue: number; unitsDue: number; oldest: string | null }
  >();
  for (const route of dispatch.routes) {
    const laneEntry = laneMap.get(route.lane) ?? {
      due: 0,
      overdue: 0,
      unitsDue: 0,
      oldest: null,
    };
    laneEntry.unitsDue += route.unitsDue;
    for (const field of route.fields) {
      laneEntry.due += field.due;
      laneEntry.overdue += field.overdue;
      if (field.oldest !== null && (laneEntry.oldest === null || field.oldest < laneEntry.oldest)) {
        laneEntry.oldest = field.oldest;
      }
      if (route.lane === 'source-review') {
        noReaderDue += field.due;
        noReaderOverdue += field.overdue;
      }
      if (field.overdue > 0 && field.oldest !== null) {
        if (oldestMissed === null || field.oldest < oldestMissed) {
          oldestMissed = field.oldest;
        }
        const ageDays = Math.floor((dayMs - Date.parse(`${field.oldest}T00:00:00Z`)) / 86_400_000);
        if (ageDays >= staleDays) {
          starvedRoutes.push({
            lane: route.lane,
            method: route.method,
            field: field.field,
            overdue: field.overdue,
            oldest: field.oldest,
            ageDays,
          });
        }
      }
    }
    laneMap.set(route.lane, laneEntry);
  }
  starvedRoutes.sort(
    (a, b) =>
      b.ageDays - a.ageDays ||
      b.overdue - a.overdue ||
      a.method.localeCompare(b.method) ||
      a.field.localeCompare(b.field),
  );
  const byLane: Record<string, LaneBacklog> = {};
  for (const lane of [...laneMap.keys()].sort()) {
    const entry = laneMap.get(lane);
    if (entry) byLane[lane] = entry;
  }
  return {
    state: dispatch.state,
    day: dispatch.day,
    noReaderDue,
    noReaderOverdue,
    oldestMissed,
    starvedRoutes,
    byLane,
  };
}

export type DispatchScope = 'federal' | 'state' | 'local' | 'party';

export type DispatchDemand = {
  readonly state: string;
  readonly lane: string;
  readonly method: string;
  readonly field: string;
  readonly scope?: DispatchScope;
  readonly due: number;
  readonly overdue: number;
  readonly unitsDue: number;
  readonly oldest: string;
  readonly loss?: number;
  /** Due units on untried newly-discovered official routes (zero prior attempts, high expected yield). */
  readonly untriedUnits?: number;
  /** Bounded probe slots for zero-yield recovery candidates after parser upgrade or cooldown expiry. */
  readonly recoveryProbeUnits?: number;
};

export type AllocatedRoute = DispatchDemand & {
  readonly allocated: number;
  readonly reason:
    | 'starved-oldest'
    | 'underserved-lane'
    | 'untried-discovery'
    | 'parser-recovery'
    | 'priority-backlog';
  readonly ageDays: number;
};

export type BudgetedDispatch = {
  readonly day: string;
  readonly budget: number;
  readonly allocatedTotal: number;
  readonly reservedUsed: number;
  readonly untriedAllocated: number;
  readonly recoveryProbeAllocated: number;
  readonly coolingDownDeferredUnits: number;
  readonly items: readonly AllocatedRoute[];
  readonly deferred: readonly DispatchDemand[];
  readonly byLane: Readonly<Record<string, number>>;
};

export type DispatchBudgetOptions = {
  readonly day: string;
  readonly budget: number;
  /** Minimum overdue age in days before a route qualifies for starvation protection (default 14). */
  readonly staleDays?: number;
  /** Fraction of budget reserved for oldest-missed & protected scopes (default 0.3). */
  readonly reserveShare?: number;
  /** Fraction of budget reserved for untried newly-discovered official routes (default 0.25). */
  readonly untriedShare?: number;
  /** Fraction of budget reserved for bounded parser-recovery probes (default 0.1). */
  readonly recoveryProbeShare?: number;
  /** Maximum bounded recovery probe units granted per `(state, method)` per run (default 3). */
  readonly maxRecoveryProbePerRoute?: number;
  /** Maximum fraction of budget a single lane may consume while other lanes wait (default 0.7). */
  readonly maxSharePerLane?: number;
  /** Underserved lanes guaranteed a slice when overdue/due (default: pipeline-local). */
  readonly protectedLanes?: ReadonlySet<string>;
  /** Lanes temporarily blocked by rate/terms/refusal controls. */
  readonly blockedLanes?: ReadonlySet<string>;
  /** Methods temporarily blocked by rate/terms/refusal controls. */
  readonly blockedMethods?: ReadonlySet<string>;
  /** `(state|method)` or `method` keys currently in demotion cooldown; excluded from allocation until cooldown expires or parser upgrades land. */
  readonly coolingDownMethods?: ReadonlySet<string>;
  /** `(state|method)` or `method` keys flagged `repair_needed` (`yield_drop`); steady-state re-crawls are throttled while untried units stay boosted. */
  readonly repairNeededMethods?: ReadonlySet<string>;
  /** Maximum steady-state units granted per `repair_needed` `(state, method)` while healthy or untried demand waits (default 5). */
  readonly maxRepairNeededPerRoute?: number;
};

const DEFAULT_PROTECTED_LANES: ReadonlySet<string> = new Set(['pipeline-local']);
export const DEFAULT_NATIONAL_DISPATCH_BUDGET = 2000;
const REASON_ORDER: Readonly<Record<AllocatedRoute['reason'], number>> = {
  'starved-oldest': 0,
  'underserved-lane': 1,
  'untried-discovery': 2,
  'parser-recovery': 3,
  'priority-backlog': 4,
};

export type DispatchBudgetSummary = {
  readonly budget: number;
  readonly allocatedTotal: number;
  readonly reservedUsed: number;
  readonly protectedAllocated: number;
  readonly starvedAllocated: number;
  readonly untriedAllocated: number;
  readonly recoveryProbeAllocated: number;
  readonly coolingDownDeferredUnits: number;
  readonly deferredDemands: number;
  readonly deferredUnits: number;
  readonly byLane: Readonly<Record<string, number>>;
};

function isDispatchArray(value: Dispatch | readonly Dispatch[]): value is readonly Dispatch[] {
  return Array.isArray(value);
}

/**
 * Extract actionable, coalesced route demands from one or more published state dispatches.
 * Excludes `source-review` (no automated reader) and zero-due fields.
 */
export function dispatchDemands(
  dispatches: Dispatch | readonly Dispatch[],
  opts: {
    readonly scopeFor?: (route: {
      readonly state: string;
      readonly lane: string;
      readonly method: string;
      readonly field: string;
    }) => DispatchScope | undefined;
    /** Optional untried newly-discovered official units keyed by `state|lane|method|field`. */
    readonly untriedUnitsByRoute?: ReadonlyMap<string, number>;
    /** Optional bounded recovery-probe unit allowance keyed by `state|method`. */
    readonly recoveryProbeByMethod?: ReadonlyMap<string, number>;
  } = {},
): DispatchDemand[] {
  const list: readonly Dispatch[] = isDispatchArray(dispatches) ? dispatches : [dispatches];
  const coalesced = new Map<
    string,
    {
      state: string;
      lane: string;
      method: string;
      field: string;
      scope?: DispatchScope;
      due: number;
      overdue: number;
      unitsDue: number;
      oldest: string;
      loss: number;
      untriedUnits: number;
      recoveryProbeUnits: number;
    }
  >();
  for (const d of list) {
    for (const route of d.routes) {
      if (route.lane === 'source-review' || route.unitsDue <= 0) continue;
      for (const field of route.fields) {
        if (field.due <= 0 || field.oldest === null) continue;
        const scope = opts.scopeFor?.({
          state: d.state,
          lane: route.lane,
          method: route.method,
          field: field.field,
        });
        const routeUnitsDue = Math.min(route.unitsDue, field.due);
        const untriedRaw =
          opts.untriedUnitsByRoute?.get(
            `${d.state}|${route.lane}|${route.method}|${field.field}`,
          ) ?? 0;
        const recoveryRaw = opts.recoveryProbeByMethod?.get(`${d.state}|${route.method}`) ?? 0;
        const key = `${d.state}|${route.lane}|${route.method}|${field.field}|${scope ?? ''}`;
        const existing = coalesced.get(key);
        if (!existing) {
          coalesced.set(key, {
            state: d.state,
            lane: route.lane,
            method: route.method,
            field: field.field,
            ...(scope !== undefined ? { scope } : {}),
            due: field.due,
            overdue: field.overdue,
            unitsDue: routeUnitsDue,
            oldest: field.oldest,
            loss: field.lost,
            untriedUnits: Math.min(routeUnitsDue, Math.max(0, Math.floor(untriedRaw))),
            recoveryProbeUnits: Math.min(routeUnitsDue, Math.max(0, Math.floor(recoveryRaw))),
          });
        } else {
          existing.due += field.due;
          existing.overdue += field.overdue;
          existing.unitsDue += routeUnitsDue;
          if (field.oldest < existing.oldest) existing.oldest = field.oldest;
          existing.loss += field.lost;
          existing.untriedUnits = Math.min(
            existing.unitsDue,
            existing.untriedUnits + Math.max(0, Math.floor(untriedRaw)),
          );
          existing.recoveryProbeUnits = Math.min(
            existing.unitsDue,
            Math.max(existing.recoveryProbeUnits, Math.max(0, Math.floor(recoveryRaw))),
          );
        }
      }
    }
  }
  return [...coalesced.values()].map(
    ({ untriedUnits, recoveryProbeUnits, ...rest }): DispatchDemand => ({
      ...rest,
      ...(untriedUnits > 0 ? { untriedUnits } : {}),
      ...(recoveryProbeUnits > 0 ? { recoveryProbeUnits } : {}),
    }),
  );
}

function demandKey(d: DispatchDemand): string {
  return `${d.state}|${d.lane}|${d.method}|${d.field}|${d.scope ?? ''}`;
}

function compareLexical(a: DispatchDemand, b: DispatchDemand): number {
  return (
    a.state.localeCompare(b.state) ||
    a.lane.localeCompare(b.lane) ||
    a.method.localeCompare(b.method) ||
    a.field.localeCompare(b.field) ||
    (a.scope ?? '').localeCompare(b.scope ?? '')
  );
}

/**
 * Starvation-proof budget allocator (ENG-07):
 * 1. Coalesces duplicate demands and enforces rate/terms/refusal/no-reader exclusions.
 * 2. Reserves a guaranteed slice for the oldest missed checks (`oldestMissed`) and
 *    protected underserved scopes (especially `pipeline-local` and `party` scopes).
 * 3. Guarantees every waiting lane/protected scope at least a minimal slice.
 * 4. Boosts untried newly-discovered official routes and bounded parser-recovery probes
 *    (respecting demotion cooldowns) ahead of steady-state re-crawls.
 * 5. Fills remaining backlog under a fair-share lane cap, remaining work-conserving
 *    when only one lane has demand and 100% deterministic.
 */
export function allocateDispatchBudget(
  demands: readonly DispatchDemand[],
  opts: DispatchBudgetOptions,
): BudgetedDispatch {
  const budget = Math.max(0, Math.floor(opts.budget));
  const staleDays = opts.staleDays ?? 14;
  const reserveShare = Math.min(1, Math.max(0, opts.reserveShare ?? 0.3));
  const untriedShare = Math.min(1, Math.max(0, opts.untriedShare ?? 0.25));
  const recoveryProbeShare = Math.min(1, Math.max(0, opts.recoveryProbeShare ?? 0.1));
  const maxRecoveryProbePerRoute = Math.max(0, Math.floor(opts.maxRecoveryProbePerRoute ?? 3));
  const maxSharePerLane = Math.min(1, Math.max(0.1, opts.maxSharePerLane ?? 0.7));
  const protectedLanes = opts.protectedLanes ?? DEFAULT_PROTECTED_LANES;
  const coolingDown = opts.coolingDownMethods;
  const repairNeeded = opts.repairNeededMethods;
  const maxRepairNeededPerRoute = Math.max(0, Math.floor(opts.maxRepairNeededPerRoute ?? 5));
  const dayMs = Date.parse(`${opts.day}T00:00:00Z`);

  type Entry = {
    demand: DispatchDemand;
    remaining: number;
    untriedRemaining: number;
    recoveryProbeRemaining: number;
    allocated: number;
    steadyAllocated: number;
    reason: AllocatedRoute['reason'] | null;
    ageDays: number;
    isProtected: boolean;
    isStarved: boolean;
    isCoolingDown: boolean;
    isRepairNeeded: boolean;
  };

  // Coalesce duplicate route demands and enforce no-reader/refusal/terms exclusions.
  const merged = new Map<
    string,
    {
      state: string;
      lane: string;
      method: string;
      field: string;
      scope?: DispatchScope;
      due: number;
      overdue: number;
      unitsDue: number;
      oldest: string;
      loss: number;
      untriedUnits: number;
      recoveryProbeUnits: number;
    }
  >();
  for (const d of demands) {
    if (
      d.lane === 'source-review' ||
      opts.blockedLanes?.has(d.lane) ||
      opts.blockedMethods?.has(d.method) ||
      d.due <= 0 ||
      d.unitsDue <= 0
    ) {
      continue;
    }
    const key = demandKey(d);
    const untried = Math.max(0, Math.floor(d.untriedUnits ?? 0));
    const recovery = Math.max(0, Math.floor(d.recoveryProbeUnits ?? 0));
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, {
        state: d.state,
        lane: d.lane,
        method: d.method,
        field: d.field,
        ...(d.scope !== undefined ? { scope: d.scope } : {}),
        due: d.due,
        overdue: d.overdue,
        unitsDue: d.unitsDue,
        oldest: d.oldest,
        loss: d.loss ?? 0,
        untriedUnits: Math.min(d.unitsDue, untried),
        recoveryProbeUnits: Math.min(d.unitsDue, recovery),
      });
    } else {
      existing.due += d.due;
      existing.overdue += d.overdue;
      existing.unitsDue += d.unitsDue;
      if (d.oldest < existing.oldest) existing.oldest = d.oldest;
      existing.loss += d.loss ?? 0;
      existing.untriedUnits = Math.min(existing.unitsDue, existing.untriedUnits + untried);
      existing.recoveryProbeUnits = Math.min(
        existing.unitsDue,
        existing.recoveryProbeUnits + recovery,
      );
    }
  }

  const entries: Entry[] = [...merged.values()].map(
    ({ untriedUnits, recoveryProbeUnits, ...rest }) => {
      const d: DispatchDemand = {
        ...rest,
        ...(untriedUnits > 0 ? { untriedUnits } : {}),
        ...(recoveryProbeUnits > 0 ? { recoveryProbeUnits } : {}),
      };
      const ageDays = Math.max(
        0,
        Math.floor((dayMs - Date.parse(`${d.oldest}T00:00:00Z`)) / 86_400_000),
      );
      const isProtected = d.scope === 'party' || d.scope === 'local' || protectedLanes.has(d.lane);
      const isStarved = d.overdue > 0 && ageDays >= staleDays;
      const isCoolingDown = Boolean(
        coolingDown?.has(`${d.state}|${d.method}`) || coolingDown?.has(d.method),
      );
      const isRepairNeeded =
        !isCoolingDown &&
        Boolean(repairNeeded?.has(`${d.state}|${d.method}`) || repairNeeded?.has(d.method));
      return {
        demand: d,
        remaining: d.unitsDue,
        untriedRemaining: untriedUnits,
        recoveryProbeRemaining: recoveryProbeUnits,
        allocated: 0,
        steadyAllocated: 0,
        reason: null,
        ageDays,
        isProtected,
        isStarved,
        isCoolingDown,
        isRepairNeeded,
      };
    },
  );

  const laneAllocated = new Map<string, number>();
  let remainingBudget = budget;
  let reservedUsed = 0;
  let untriedAllocated = 0;
  let recoveryProbeAllocated = 0;

  const grant = (entry: Entry, countToGive: number, reason: AllocatedRoute['reason']): number => {
    const actual = Math.min(countToGive, entry.remaining, remainingBudget);
    if (actual <= 0) return 0;
    entry.remaining -= actual;
    entry.allocated += actual;
    if (reason === 'untried-discovery') {
      entry.untriedRemaining = Math.max(0, entry.untriedRemaining - actual);
      untriedAllocated += actual;
    } else if (reason === 'parser-recovery') {
      entry.recoveryProbeRemaining = Math.max(0, entry.recoveryProbeRemaining - actual);
      recoveryProbeAllocated += actual;
    } else {
      entry.steadyAllocated += actual;
    }
    entry.untriedRemaining = Math.min(entry.untriedRemaining, entry.remaining);
    entry.recoveryProbeRemaining = Math.min(entry.recoveryProbeRemaining, entry.remaining);
    if (entry.reason === null || REASON_ORDER[reason] < REASON_ORDER[entry.reason]) {
      entry.reason = reason;
    }
    remainingBudget -= actual;
    laneAllocated.set(entry.demand.lane, (laneAllocated.get(entry.demand.lane) ?? 0) + actual);
    return actual;
  };

  const sortOldestProtected = (a: Entry, b: Entry) =>
    a.demand.oldest.localeCompare(b.demand.oldest) ||
    Number(b.isProtected) - Number(a.isProtected) ||
    (b.demand.loss ?? 0) - (a.demand.loss ?? 0) ||
    b.demand.overdue - a.demand.overdue ||
    compareLexical(a.demand, b.demand);

  // Pass 1: Reserved starvation-protection slice for oldest-missed & overdue protected scopes.
  // Actively cooling-down demoted methods are strictly excluded so zero budget is wasted on them.
  const steadyUsedByRepairStateMethod = new Map<string, number>();
  const repairRoom = (entry: Entry): number => {
    if (!entry.isRepairNeeded) return entry.remaining;
    const smKey = `${entry.demand.state}|${entry.demand.method}`;
    const used = steadyUsedByRepairStateMethod.get(smKey) ?? 0;
    return Math.max(0, maxRepairNeededPerRoute - used);
  };
  const noteRepairSteady = (entry: Entry, gave: number): void => {
    if (!entry.isRepairNeeded || gave <= 0) return;
    const smKey = `${entry.demand.state}|${entry.demand.method}`;
    steadyUsedByRepairStateMethod.set(
      smKey,
      (steadyUsedByRepairStateMethod.get(smKey) ?? 0) + gave,
    );
  };

  const pass1 = entries
    .filter((e) => !e.isCoolingDown && (e.isStarved || (e.demand.overdue > 0 && e.isProtected)))
    .sort(
      (a, b) => Number(a.isRepairNeeded) - Number(b.isRepairNeeded) || sortOldestProtected(a, b),
    );
  if (remainingBudget > 0 && pass1.length > 0) {
    let reserve = Math.min(remainingBudget, Math.max(1, Math.ceil(budget * reserveShare)));
    // Round-robin 1 unit per eligible route first so no single route monopolizes the reserve.
    let progressed = true;
    while (reserve > 0 && progressed) {
      progressed = false;
      for (const entry of pass1) {
        if (reserve <= 0) break;
        if (entry.remaining <= 0 || repairRoom(entry) <= 0) continue;
        const gave = grant(entry, 1, entry.isStarved ? 'starved-oldest' : 'underserved-lane');
        if (gave > 0) {
          noteRepairSteady(entry, gave);
          reserve -= gave;
          reservedUsed += gave;
          progressed = true;
        }
      }
    }
  }

  // Pass 2: Underserved lane & protected-scope floor (at least 1 unit per waiting lane/protected scope).
  if (remainingBudget > 0) {
    const unserved = entries
      .filter(
        (e) =>
          !e.isCoolingDown &&
          e.remaining > 0 &&
          ((laneAllocated.get(e.demand.lane) ?? 0) === 0 || (e.isProtected && e.allocated === 0)),
      )
      .sort(
        (a, b) => Number(a.isRepairNeeded) - Number(b.isRepairNeeded) || sortOldestProtected(a, b),
      );
    const touchedLanes = new Set<string>();
    for (const entry of unserved) {
      if (remainingBudget <= 0) break;
      if (repairRoom(entry) <= 0) continue;
      const laneZero = (laneAllocated.get(entry.demand.lane) ?? 0) === 0;
      if (!laneZero && !(entry.isProtected && entry.allocated === 0)) continue;
      if (laneZero && touchedLanes.has(entry.demand.lane) && !entry.isProtected) continue;
      const gave = grant(entry, 1, 'underserved-lane');
      if (gave > 0) {
        noteRepairSteady(entry, gave);
        touchedLanes.add(entry.demand.lane);
      }
    }
  }

  // Pass 2b: Priority boost for untried newly-discovered official routes (zero prior attempts).
  if (remainingBudget > 0 && untriedShare > 0) {
    const untriedCandidates = entries
      .filter((e) => e.remaining > 0 && e.untriedRemaining > 0 && !e.isCoolingDown)
      .sort(
        (a, b) =>
          Number(b.isProtected) - Number(a.isProtected) ||
          b.untriedRemaining - a.untriedRemaining ||
          a.demand.oldest.localeCompare(b.demand.oldest) ||
          compareLexical(a.demand, b.demand),
      );
    if (untriedCandidates.length > 0) {
      let slice = Math.min(remainingBudget, Math.max(1, Math.ceil(budget * untriedShare)));
      let progressed = true;
      while (slice > 0 && progressed) {
        progressed = false;
        for (const entry of untriedCandidates) {
          if (slice <= 0) break;
          if (entry.remaining <= 0 || entry.untriedRemaining <= 0) continue;
          const gave = grant(entry, 1, 'untried-discovery');
          if (gave > 0) {
            slice -= gave;
            progressed = true;
          }
        }
      }
    }
  }

  // Pass 2c: Bounded recovery probe slots for parser-upgraded / cooldown-expired zero-yield routes.
  // Strictly skips cohorts still inside `coolingDownMethods` cooldowns.
  if (remainingBudget > 0 && recoveryProbeShare > 0 && maxRecoveryProbePerRoute > 0) {
    const probeCandidates = entries
      .filter((e) => e.remaining > 0 && e.recoveryProbeRemaining > 0 && !e.isCoolingDown)
      .sort(
        (a, b) =>
          Number(b.isProtected) - Number(a.isProtected) ||
          a.demand.oldest.localeCompare(b.demand.oldest) ||
          b.demand.overdue - a.demand.overdue ||
          compareLexical(a.demand, b.demand),
      );
    if (probeCandidates.length > 0) {
      let slice = Math.min(remainingBudget, Math.max(1, Math.ceil(budget * recoveryProbeShare)));
      const usedByStateMethod = new Map<string, number>();
      let progressed = true;
      while (slice > 0 && progressed) {
        progressed = false;
        for (const entry of probeCandidates) {
          if (slice <= 0) break;
          if (entry.remaining <= 0 || entry.recoveryProbeRemaining <= 0) continue;
          const smKey = `${entry.demand.state}|${entry.demand.method}`;
          const used = usedByStateMethod.get(smKey) ?? 0;
          if (used >= maxRecoveryProbePerRoute) continue;
          const gave = grant(entry, 1, 'parser-recovery');
          if (gave > 0) {
            slice -= gave;
            usedByStateMethod.set(smKey, used + gave);
            progressed = true;
          }
        }
      }
    }
  }

  // Pass 3: General priority backlog with fair-share lane cap, then work-conserving fill.
  // Actively cooling-down demoted cohorts stay deferred (0 budget wasted); repair_needed routes
  // stay capped while non-degraded routes wait, redirecting budget to healthy & untried work.
  const sortBacklog = (a: Entry, b: Entry) =>
    Number(a.isRepairNeeded) - Number(b.isRepairNeeded) ||
    (b.demand.loss ?? 0) - (a.demand.loss ?? 0) ||
    Number(b.untriedRemaining > 0) - Number(a.untriedRemaining > 0) ||
    a.demand.oldest.localeCompare(b.demand.oldest) ||
    b.demand.overdue - a.demand.overdue ||
    b.demand.due - a.demand.due ||
    compareLexical(a.demand, b.demand);

  if (remainingBudget > 0) {
    const activeLanes = new Set(
      entries.filter((e) => !e.isCoolingDown && e.remaining > 0).map((e) => e.demand.lane),
    );
    const laneCap =
      activeLanes.size > 1 && budget >= 2
        ? Math.max(1, Math.floor(budget * maxSharePerLane))
        : budget;
    const backlog = entries.filter((e) => !e.isCoolingDown && e.remaining > 0).sort(sortBacklog);
    for (const entry of backlog) {
      if (remainingBudget <= 0) break;
      const used = laneAllocated.get(entry.demand.lane) ?? 0;
      const room = Math.min(Math.max(0, laneCap - used), repairRoom(entry));
      if (room <= 0) continue;
      const gave = grant(entry, room, 'priority-backlog');
      noteRepairSteady(entry, gave);
    }
    // Work-conserving spill for healthy routes first, then throttled repair_needed routes if idle.
    if (remainingBudget > 0) {
      for (const entry of backlog) {
        if (remainingBudget <= 0) break;
        if (entry.remaining <= 0 || entry.isRepairNeeded) continue;
        grant(entry, entry.remaining, 'priority-backlog');
      }
    }
    if (remainingBudget > 0) {
      for (const entry of backlog) {
        if (remainingBudget <= 0) break;
        if (entry.remaining <= 0 || !entry.isRepairNeeded) continue;
        const room = repairRoom(entry);
        if (room <= 0) continue;
        const gave = grant(entry, room, 'priority-backlog');
        noteRepairSteady(entry, gave);
      }
    }
  }

  const items: AllocatedRoute[] = entries
    .filter((e) => e.allocated > 0 && e.reason !== null)
    .sort(
      (a, b) =>
        REASON_ORDER[a.reason ?? 'priority-backlog'] -
          REASON_ORDER[b.reason ?? 'priority-backlog'] ||
        a.demand.oldest.localeCompare(b.demand.oldest) ||
        compareLexical(a.demand, b.demand),
    )
    .map((e) => ({
      ...e.demand,
      allocated: e.allocated,
      reason: e.reason ?? 'priority-backlog',
      ageDays: e.ageDays,
    }));

  const deferred: DispatchDemand[] = entries
    .filter((e) => e.remaining > 0)
    .sort(sortOldestProtected)
    .map((e) => ({
      state: e.demand.state,
      lane: e.demand.lane,
      method: e.demand.method,
      field: e.demand.field,
      ...(e.demand.scope !== undefined ? { scope: e.demand.scope } : {}),
      oldest: e.demand.oldest,
      ...(e.demand.loss !== undefined ? { loss: e.demand.loss } : {}),
      unitsDue: e.remaining,
      due: Math.max(0, e.demand.due - e.allocated),
      overdue: Math.max(0, e.demand.overdue - e.allocated),
      ...(e.untriedRemaining > 0 ? { untriedUnits: e.untriedRemaining } : {}),
      ...(e.recoveryProbeRemaining > 0 ? { recoveryProbeUnits: e.recoveryProbeRemaining } : {}),
    }));

  const byLane: Record<string, number> = {};
  for (const lane of [...laneAllocated.keys()].sort()) {
    const n = laneAllocated.get(lane);
    if (n !== undefined && n > 0) byLane[lane] = n;
  }

  const coolingDownDeferredUnits = entries
    .filter((e) => e.isCoolingDown)
    .reduce((sum, e) => sum + e.remaining, 0);

  return {
    day: opts.day,
    budget,
    allocatedTotal: budget - remainingBudget,
    reservedUsed,
    untriedAllocated,
    recoveryProbeAllocated,
    coolingDownDeferredUnits,
    items,
    deferred,
    byLane,
  };
}

/**
 * Compact starvation-protection summary derived from a national `BudgetedDispatch` (ENG-07).
 * Safe for `collection.engine_health` and daily ops summary markdown.
 */
export function summarizeBudgetedDispatch(
  schedule: BudgetedDispatch,
  protectedLanes: ReadonlySet<string> = DEFAULT_PROTECTED_LANES,
): DispatchBudgetSummary {
  let protectedAllocated = 0;
  let starvedAllocated = 0;
  for (const item of schedule.items) {
    if (item.reason === 'starved-oldest') starvedAllocated += item.allocated;
    if (item.scope === 'local' || item.scope === 'party' || protectedLanes.has(item.lane)) {
      protectedAllocated += item.allocated;
    }
  }
  const deferredUnits = schedule.deferred.reduce((sum, d) => sum + d.unitsDue, 0);
  return {
    budget: schedule.budget,
    allocatedTotal: schedule.allocatedTotal,
    reservedUsed: schedule.reservedUsed,
    protectedAllocated,
    starvedAllocated,
    untriedAllocated: schedule.untriedAllocated,
    recoveryProbeAllocated: schedule.recoveryProbeAllocated,
    coolingDownDeferredUnits: schedule.coolingDownDeferredUnits,
    deferredDemands: schedule.deferred.length,
    deferredUnits,
    byLane: schedule.byLane,
  };
}

/**
 * Reorders `reports/collection/v2/order.json` rows so states/lanes prioritized by the
 * starvation-proof dispatch schedule appear first, preserving every row and schema contract.
 */
export function orderWorkBySchedule(rows: readonly Work[], schedule: BudgetedDispatch): Work[] {
  if (rows.length < 2 || schedule.items.length === 0) return [...rows];
  const rank = new Map<string, number>();
  for (const [i, item] of schedule.items.entries()) {
    const key = `${item.state}|${item.lane}`;
    if (!rank.has(key)) rank.set(key, i);
  }
  return rows
    .map((row, index) => ({
      row,
      index,
      priority: rank.get(`${row.state}|pipeline-${row.lane}`),
    }))
    .sort(
      (a, b) =>
        (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER) ||
        a.index - b.index,
    )
    .map(({ row, priority }) =>
      priority === undefined ? row : { ...row, scheduleRank: priority },
    );
}
