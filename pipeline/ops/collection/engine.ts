// The planner can reorder existing collection work. It never adds crawl permissions or facts.
import { createHash } from 'node:crypto';
import { IsoDateSchema, RefIdSchema, SlugSchema, SourceKeySchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { classifyAccess } from '../../stages/local/directory-access.ts';
import { readRosterState, StoredDirectoriesSchema } from '../../stages/local/state.ts';
import {
  collectAttempts,
  observationSchema,
  outcomes,
  quarantinePlacements,
  reconcile,
} from './feedback.ts';
import type { Observation } from './feedback.ts';
import { routeFor, rotateMethods } from './schedule.ts';
import { movement, movementSchema } from './movement.ts';
import { learner } from './learning.ts';
import { playbook } from './playbook.ts';
import { capacityRoute, pendingCapacity } from './roster-capacity.ts';
import type { CapacityCheck } from './roster-capacity.ts';
import { synthesizeSelfImprovement } from './self-improve.ts';
import type {
  MethodPriorityOverrides,
  SelfImproveInput,
  SelfImproveReport,
} from './self-improve.ts';

export const fields = [
  'nonPlaceholder',
  'sourcedRoster',
  'paySignal',
  'powers',
  'upcoming',
  'eligibility',
  'bodyPage',
  'contact',
  'termLength',
  'partisan',
  'electorate',
  'meetings',
  'certifiedOutcome',
  'nearBasics',
  'nearThreshold',
  // Keep the original 15 positions stable across saved office ledgers.
  'sized',
  'withHolder',
  'nonResultHolder',
  'headcountAgrees',
  'holderAndPay',
  'nearHolder',
  'hours',
  'schedule',
  'citedPay',
  'citedAuthority',
  'track',
  'filingDestination',
  'filingBasics',
  'filingThreshold',
  'cutoffTime',
] as const;
type Field = (typeof fields)[number];
export function bit(name: Field) {
  return 1 << fields.indexOf(name);
}
const token = z.string().regex(/^[a-z][a-z0-9-]{0,80}$/u);
const count = z.int().nonnegative();
const trend = z.strictObject({
  type: RefIdSchema,
  field: z.enum(fields),
  population: z.string().regex(/^[a-f0-9]{64}$/u),
  n: count,
  observed: count,
  deficit: count,
  flat: count,
  delta: z.int().nullable(),
  change: movementSchema.optional(),
});
const action = z.strictObject({
  office: SlugSchema,
  unit: SourceKeySchema,
  district: SourceKeySchema.nullable(),
  type: RefIdSchema,
  field: z.enum(fields),
  rule: token,
  methods: z.array(token).min(1),
  lane: token,
  refreshDays: z.int().positive(),
  due: IsoDateSchema.nullable(),
  review: z.enum(['free', 'identity', 'search-review']),
});
export const ReaderRepairReasonSchema = z.enum(['format', 'not_found']);
export type ReaderRepairReason = z.infer<typeof ReaderRepairReasonSchema>;
export const PlanSchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/u),
  version: z.string().regex(/^\d{8}T\d{6}Z-full$/u),
  day: IsoDateSchema,
  receipts: z.array(observationSchema),
  pending: count,
  metrics: z.array(trend),
  access: z.array(
    z.strictObject({
      source: token,
      kind: z.enum(['terms-stop', 'owner-review', 'reader-repair', 'retry']),
      reason: ReaderRepairReasonSchema.optional(),
    }),
  ),
  actions: z.array(action).max(2000),
});
export type Plan = z.infer<typeof PlanSchema>;
export function planKey(state: string) {
  if (!/^[A-Z]{2}$/u.test(state)) throw Error('Invalid collection scope');
  return 'reports/collection/v1/' + state + '.json';
}

export { classifyAccess };

type Input = {
  state: string;
  version: string;
  day: string;
  offices: ReadonlyMap<string, Observation>;
  previous: Plan | null;
  receipts: Plan['receipts'];
  pending: number;
  capacity?: readonly CapacityCheck[];
  access: Plan['access'];
  methodOverrides?: MethodPriorityOverrides;
};
type Cohort = {
  field: Field;
  type: string;
  n: number;
  observed: number;
  first: string | null;
  priority: number;
  present: number[];
};
function cohortId(type: string, field: string) {
  return type + '|' + field;
}
function deadline(value: string | null) {
  return value ?? '9999-12-31';
}

// Compare the same office and district inventory. A changed filing population resets its
// comparison. Repeated snapshots of the same publication never create additional trials.
export function prepare(input: Input) {
  const { state, version, day, offices, previous, receipts, pending, access } = input;
  if (previous && (previous.state !== state || previous.version > version || previous.day > day))
    throw Error('Stale or mismatched collection input');
  const conflicts = pendingCapacity(input.capacity ?? [], offices, day, bit('sourcedRoster'));
  const old = new Map(previous?.metrics.map((m) => [cohortId(m.type, m.field), m]));
  const populations = new Map<string, ReturnType<typeof createHash>>();
  const identities = new Map<string, string[]>();
  const losses = new Map<string, Set<Field>>();
  const cohorts = new Map<string, Cohort>();
  const holderGaps = new Map<string, string>();
  const flatByKey = new Map<string, number>();
  // With the same filing date, prefer the roster that can settle more seats.
  // Leave other fields, lost links, mandatory reviews and unit rotation alone.
  const preferRoster = (next: Observation, prior: string) => {
    const current = offices.get(prior);
    const a = deadline(next.due),
      b = deadline(current?.due ?? null);
    return a < b || (a === b && (next.missingEvidence ?? 0) > (current?.missingEvidence ?? 0));
  };
  const sorted = [...offices.keys()].sort();
  for (const slug of sorted) {
    const o = offices.get(slug);
    if (!o) continue;
    const { type, unit, district, due, hits } = o;
    const identity = JSON.stringify([slug, unit, district, o.seats ?? null]);
    for (const key of [type, ...(due ? [type + '|due'] : [])]) {
      const hash = populations.get(key) ?? createHash('sha256');
      hash.update(identity);
      if (key !== type) hash.update(due ?? '');
      populations.set(key, hash);
      const members = identities.get(key) ?? [];
      members.push(slug);
      identities.set(key, members);
    }
    const chosen = holderGaps.get(unit);
    if (!(hits & bit('sourcedRoster')) && (!chosen || preferRoster(o, chosen)))
      holderGaps.set(unit, slug);
    for (const field of fields) {
      if (!due && field.startsWith('near')) continue;
      const key = cohortId(type, field);
      const c: Cohort = cohorts.get(key) ?? {
        field,
        type,
        n: 0,
        observed: 0,
        first: null,
        priority: 0,
        present: [],
      };
      c.n++;
      if (hits & bit(field)) {
        c.observed++;
        c.present.push(c.n - 1);
      } else if (
        !c.first ||
        (field === 'sourcedRoster'
          ? preferRoster(o, c.first)
          : deadline(due) < deadline(offices.get(c.first)?.due ?? null))
      )
        c.first = slug;
      cohorts.set(key, c);
    }
  }
  const ids = new Map([...populations].map(([k, v]) => [k, v.digest('hex')]));
  const metrics: Plan['metrics'] = [];
  for (const [key, c] of cohorts) {
    const { n, observed, field, type } = c;
    const population = ids.get(type + (field.startsWith('near') ? '|due' : ''));
    if (!population) throw Error('Missing population');
    const prior = old.get(key);
    const same = prior?.population === population && prior.n === n;
    const replay = version === previous?.version;
    const { change, removed } = movement(n, c.present, same ? prior.change : undefined, replay);
    const members = identities.get(type + (field.startsWith('near') ? '|due' : ''));
    for (const i of removed) {
      const slug = members?.[i];
      if (!slug) throw Error('Missing prior office');
      const fieldsLost = losses.get(slug) ?? new Set<Field>();
      fieldsLost.add(field);
      losses.set(slug, fieldsLost);
    }
    const delta = same
      ? replay
        ? prior.observed === observed && (!prior.change || prior.change.present === change.present)
          ? prior.delta
          : null
        : observed - prior.observed
      : null;
    const deficit = Math.max(0, n - Math.floor(n / 20) - observed);
    const flat =
      prior &&
      same &&
      deficit > 0 &&
      prior.observed === observed &&
      !!prior.change &&
      prior.change.present === change.present
        ? prior.flat + Number(!replay)
        : 0;
    metrics.push({ type, field, population, n, observed, deficit, flat, delta, change });
    c.priority = deficit;
    flatByKey.set(key, flat);
  }
  const history = outcomes(state, receipts);
  const rank = learner(history);
  const byScope = new Map<string, typeof history>();
  const legacyCounts = new Map<string, number>();
  if (history.some((t) => !t.office))
    for (const o of offices.values()) {
      const key = JSON.stringify([o.type, o.unit, o.district]);
      legacyCounts.set(key, (legacyCounts.get(key) ?? 0) + 1);
    }
  const byType = new Set<string>();
  for (const row of history) {
    const key = JSON.stringify([row.type, row.unit, row.district]);
    const list = byScope.get(key) ?? [];
    list.push(row);
    byScope.set(key, list);
    byType.add(row.type + '|' + row.field + '|' + row.method);
  }
  const scores = new Map<string, number>();
  const actions: Plan['actions'] = [];
  // Prioritize recoveries and open cohorts, then fill spare slots with individual roster targets.
  const seen = new Set<string>();
  const add = (slug: string, field: Field) => {
    const o = offices.get(slug);
    if (!o) return;
    const { unit, district, type, due } = o;
    const key = JSON.stringify([slug, field]);
    if (seen.has(key)) return;
    seen.add(key);
    const scope = {
      state,
      unit,
      district,
      type,
      field,
      office: slug,
      ...(o.seats === undefined ? {} : { seats: o.seats }),
    };
    const scopeKey = JSON.stringify([type, unit, district]);
    const priority = capacityRoute(scope, conflicts.get(slug));
    const spec = priority ?? playbook(scope);
    const hasHistory = spec.methods.some((m) => byType.has(type + '|' + field + '|' + m));
    const baseMethods = priority
      ? spec.methods
      : hasHistory
        ? rank(scope, spec.methods)
        : rotateMethods(spec.methods, flatByKey.get(cohortId(type, field)) ?? 0);
    const override = !priority ? input.methodOverrides?.get(cohortId(type, field)) : undefined;
    const methods = override
      ? [
          ...override.filter((m) => baseMethods.includes(m)),
          ...baseMethods.filter((m) => !override.includes(m)),
        ]
      : baseMethods;
    const local = hasHistory
      ? (byScope.get(scopeKey) ?? []).filter(
          (t) =>
            t.field === field &&
            methods.includes(t.method) &&
            (t.office
              ? t.office === slug && t.seats === o.seats
              : legacyCounts.get(scopeKey) === 1),
        )
      : [];
    // A more recent conflict reopens a method. A tie still needs review.
    const rejects = spec.methods.filter((method) => {
      let ok = '',
        bad = '';
      for (const trial of local) {
        if (trial.method !== method) continue;
        if (trial.rejected && trial.edition > bad) bad = trial.edition;
        if (trial.verified && trial.edition > ok) ok = trial.edition;
      }
      return bad !== '' && bad >= ok;
    });
    const review = priority
      ? 'identity'
      : rejects.length >= 2
        ? 'search-review'
        : rejects.length
          ? 'identity'
          : 'free';
    if (
      field === 'sourcedRoster' ||
      ((field === 'bodyPage' || field === 'contact') && hasHistory)
    ) {
      const page = (m?: string) => m === 'roster-page' || m === 'body-page';
      const move = Number(page(methods[0])) - Number(page(spec.methods[0]));
      scores.set(unit, Math.max(scores.get(unit) ?? -1, move));
    }
    const lost = losses.get(slug)?.has(field) ?? false;
    if (lost && (field === 'sourcedRoster' || field === 'bodyPage' || field === 'contact'))
      scores.set(unit, 2);
    if (actions.length < 2000)
      actions.push({
        office: slug,
        unit,
        district: o.district,
        type,
        field,
        rule: spec.rule,
        methods,
        lane: routeFor(methods[0] ?? ''),
        refreshDays: lost || due ? 1 : spec.refreshDays,
        due,
        review,
      });
  };
  // A loss can be hidden by a gain elsewhere, even in a group already above 95%.
  const recovery = [...losses.keys()].sort((a, b) =>
    deadline(offices.get(a)?.due ?? null).localeCompare(deadline(offices.get(b)?.due ?? null)),
  );
  for (const slug of recovery) for (const field of losses.get(slug) ?? []) add(slug, field);
  for (const c of [...cohorts.values()].sort((a, b) => b.priority - a.priority)) {
    if (c.first && c.priority > 0) add(c.first, c.field);
  }
  // A capacity discrepancy can block a whole roster before any learning receipt
  // exists. Include the exact office, even if a different office in its unit is due.
  const priority = [...conflicts.values()].sort(
    (a, b) =>
      deadline(offices.get(a.office)?.due ?? null).localeCompare(
        deadline(offices.get(b.office)?.due ?? null),
      ) ||
      b.listed - a.listed ||
      a.office.localeCompare(b.office),
  );
  for (const row of priority) add(row.office, 'sourcedRoster');
  // Rotate ties on new editions, including units beyond the cap. Keep actual deadlines first.
  const tie = (slug: string) =>
    createHash('sha256')
      .update(version + '|' + slug)
      .digest('hex');
  const order = [...holderGaps.values()].map((slug) => ({
    slug,
    close: deadline(offices.get(slug)?.due ?? null),
    tie: tie(slug),
  }));
  order.sort((a, b) => a.close.localeCompare(b.close) || a.tie.localeCompare(b.tie));
  for (const { slug } of order) {
    add(slug, 'sourcedRoster');
  }
  const plan: Plan = { state, version, day, receipts, pending, metrics, access, actions };
  return { plan, scores, capacity: conflicts };
}
export async function statePlan(
  ctx: RunContext,
  state: string,
  version: string,
  day: string,
  offices: ReadonlyMap<string, Observation>,
  proofs: ReadonlySet<string>,
) {
  const { bucket } = ctx;
  const previous = await bucket.getJson(planKey(state), PlanSchema);
  const {
    rows: attempts,
    withoutWikidata,
    capacity,
    localDiagnostics,
  } = state === 'US'
    ? { rows: [], withoutWikidata: false, capacity: [], localDiagnostics: {} }
    : await collectAttempts(bucket, state);
  if (withoutWikidata) ctx.log.warn('collection.wikidata_unavailable', { state });
  const eligible = quarantinePlacements(previous?.receipts ?? [], attempts, proofs);
  if (eligible.disputed)
    ctx.log.warn('collection.publication_conflict', { state, count: eligible.disputed });
  const { receipts, pending, quarantined, quarantineReasons } = reconcile(
    eligible.previous,
    eligible.attempts,
    offices,
    proofs,
    day,
    bit('sourcedRoster'),
  );
  if (quarantined) {
    ctx.log.warn('collection.receipt_quarantined', {
      state,
      count: quarantined,
      reasons: quarantineReasons,
    });
  }
  const access: Plan['access'] = [];
  const dirs =
    state === 'US'
      ? null
      : await readRosterState(ctx, state, 'directories', StoredDirectoriesSchema);
  if (
    dirs &&
    dirs.state === state &&
    dirs.read_on <= day &&
    Date.parse(day) - Date.parse(dirs.read_on) <= 14 * 86400000
  ) {
    for (const [source, status] of Object.entries(dirs.payload.outcomes)) {
      const kind = classifyAccess(status);
      if (kind && token.safeParse(source).success) {
        const reason =
          kind === 'reader-repair' && (status === 'format' || status === 'not_found')
            ? status
            : undefined;
        access.push(reason ? { source, kind, reason } : { source, kind });
      }
    }
  }
  return {
    ...prepare({ state, version, day, offices, previous, receipts, pending, access, capacity }),
    withoutWikidata,
    disputed: eligible.disputed,
    localDiagnostics,
  };
}

export type ReaderRepairEntry = {
  readonly state: string;
  readonly source: string;
  readonly reason: ReaderRepairReason | 'unknown';
};

export type ReaderRepairStateSummary = {
  readonly state: string;
  readonly count: number;
  readonly format: number;
  readonly not_found: number;
  readonly unknown: number;
};

export type ReaderRepairSummary = {
  readonly reader_repair: number;
  readonly states: number;
  readonly byReason: Readonly<Record<ReaderRepairReason | 'unknown', number>>;
  readonly byState: readonly ReaderRepairStateSummary[];
  readonly top: readonly ReaderRepairEntry[];
};

/** Lists broken readers recorded on one state plan using directory keys and failure reasons only. */
export function readerRepairEntries(plan: Plan): readonly ReaderRepairEntry[] {
  return plan.access
    .filter((entry) => entry.kind === 'reader-repair')
    .map((entry): ReaderRepairEntry => ({
      state: plan.state,
      source: entry.source,
      reason: entry.reason ?? 'unknown',
    }))
    .sort((a, b) => a.source.localeCompare(b.source) || a.reason.localeCompare(b.reason));
}

/**
 * Aggregates broken readers across state plans: counts, failure reasons, per-state totals, and a
 * state-balanced top list so a single state with many stopped readers does not hide other states.
 */
export function summarizeReaderRepairs(plans: readonly Plan[], topLimit = 25): ReaderRepairSummary {
  const byReason: Record<ReaderRepairReason | 'unknown', number> = {
    format: 0,
    not_found: 0,
    unknown: 0,
  };
  const grouped = new Map<string, ReaderRepairEntry[]>();
  let total = 0;
  for (const plan of plans) {
    const stateEntries = readerRepairEntries(plan);
    if (stateEntries.length === 0) continue;
    const list = grouped.get(plan.state) ?? [];
    for (const entry of stateEntries) {
      byReason[entry.reason] += 1;
      list.push(entry);
      total += 1;
    }
    grouped.set(plan.state, list);
  }
  const sortedStates = [...grouped.keys()].sort((a, b) => a.localeCompare(b));
  const byState: ReaderRepairStateSummary[] = sortedStates.map((state) => {
    const list = grouped.get(state) ?? [];
    list.sort((a, b) => a.source.localeCompare(b.source) || a.reason.localeCompare(b.reason));
    const counts = { format: 0, not_found: 0, unknown: 0 };
    for (const entry of list) counts[entry.reason] += 1;
    return { state, count: list.length, ...counts };
  });
  const limit = Math.max(0, topLimit);
  const top: ReaderRepairEntry[] = [];
  for (let round = 0; top.length < limit; round += 1) {
    let added = false;
    for (const state of sortedStates) {
      const entry = grouped.get(state)?.[round];
      if (entry === undefined) continue;
      top.push(entry);
      added = true;
      if (top.length >= limit) break;
    }
    if (!added) break;
  }
  return {
    reader_repair: total,
    states: sortedStates.length,
    byReason,
    byState,
    top,
  };
}

export function summary(plan: Plan) {
  const repairs = readerRepairEntries(plan);
  const topRepairs =
    repairs.length === 0
      ? '—'
      : repairs
          .slice(0, 3)
          .map((entry) =>
            entry.reason === 'unknown' ? entry.source : `${entry.source} (${entry.reason})`,
          )
          .join(', ') + (repairs.length > 3 ? ` +${String(repairs.length - 3)}` : '');
  return [
    plan.state,
    plan.actions.length,
    plan.receipts.filter((r) => !r.rejected && r.outcome !== 'zero_yield').length,
    plan.receipts.filter((r) => r.rejected).length,
    plan.pending,
    plan.metrics.filter((m) => (m.change?.losses ?? 0) > 0 || (m.delta !== null && m.delta < 0))
      .length,
    plan.metrics.filter((m) => m.flat >= 2).length,
    plan.access.filter((a) => a.kind === 'owner-review').length,
    repairs.length,
    topRepairs,
    plan.actions.filter((a) => a.review === 'search-review').length,
  ];
}

export function selfImproveFromPlan(
  plan: Plan,
  extras: Omit<SelfImproveInput, 'day' | 'plans'> = {},
): SelfImproveReport {
  return synthesizeSelfImprovement({ ...extras, day: plan.day, plans: [plan] });
}
