// The planner can reorder existing collection work. It never adds crawl permissions or facts.
import { createHash } from 'node:crypto';
import { IsoDateSchema, RefIdSchema, SlugSchema, SourceKeySchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { readRosterState, StoredDirectoriesSchema } from '../../stages/local/state.ts';
import { collectAttempts, observationSchema, outcomes, reconcile } from './feedback.ts';
import type { Observation } from './feedback.ts';
import { routeFor, rotateMethods } from './schedule.ts';
import { learner } from './learning.ts';
import { playbook } from './playbook.ts';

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
    }),
  ),
  actions: z.array(action).max(2000),
});
export type Plan = z.infer<typeof PlanSchema>;
export function planKey(state: string) {
  if (!/^[A-Z]{2}$/u.test(state)) throw Error('Invalid collection scope');
  return 'reports/collection/v1/' + state + '.json';
}

export function classifyAccess(status: string) {
  if (status === 'terms_refused') return 'terms-stop';
  if (status === 'refused' || status === 'ok_partly_refused') return 'owner-review';
  if (status === 'format' || status === 'not_found') return 'reader-repair';
  if (status === 'deferred' || status === 'failed' || status === 'fetch_error') return 'retry';
  return null;
}

type Input = {
  state: string;
  version: string;
  day: string;
  offices: ReadonlyMap<string, Observation>;
  previous: Plan | null;
  receipts: Plan['receipts'];
  pending: number;
  access: Plan['access'];
};
type Cohort = {
  field: Field;
  type: string;
  n: number;
  observed: number;
  first: string | null;
  priority: number;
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
  const old = new Map(previous?.metrics.map((m) => [cohortId(m.type, m.field), m]));
  const populations = new Map<string, ReturnType<typeof createHash>>();
  const cohorts = new Map<string, Cohort>();
  const holderGaps = new Map<string, string>();
  const flatByKey = new Map<string, number>();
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
    }
    const chosen = holderGaps.get(unit);
    if (
      !(hits & bit('sourcedRoster')) &&
      (!chosen || deadline(due) < deadline(offices.get(chosen)?.due ?? null))
    )
      holderGaps.set(unit, slug);
    for (const field of fields) {
      if (!due && field.startsWith('near')) continue;
      const key = cohortId(type, field);
      const c = cohorts.get(key) ?? { field, type, n: 0, observed: 0, first: null, priority: 0 };
      c.n++;
      if (hits & bit(field)) c.observed++;
      else if (!c.first || deadline(due) < deadline(offices.get(c.first)?.due ?? null))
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
    const delta = same
      ? replay
        ? prior.observed === observed
          ? prior.delta
          : null
        : observed - prior.observed
      : null;
    const deficit = Math.max(0, n - Math.floor(n / 20) - observed);
    const flat =
      prior && same && deficit > 0 && prior.observed === observed
        ? prior.flat + Number(!replay)
        : 0;
    metrics.push({ type, field, population, n, observed, deficit, flat, delta });
    c.priority = deficit;
    flatByKey.set(key, flat);
  }
  const history = outcomes(state, receipts);
  const rank = learner(history);
  const byScope = new Map<string, typeof history>();
  const byType = new Set<string>();
  for (const row of history) {
    const key = JSON.stringify([row.type, row.unit, row.district]);
    const list = byScope.get(key) ?? [];
    list.push(row);
    byScope.set(key, list);
    byType.add(row.type + '|' + row.method);
  }
  const scores = new Map<string, number>();
  const actions: Plan['actions'] = [];
  // First cover every open type and field. Fill spare slots with individual roster targets.
  const seen = new Set<string>();
  const add = (slug: string, field: Field) => {
    const o = offices.get(slug);
    if (!o) return;
    const { unit, district, type, due } = o;
    const key = JSON.stringify([slug, field]);
    if (seen.has(key)) return;
    seen.add(key);
    const scope = { state, unit, district, type, field };
    const spec = playbook(scope);
    const hasHistory =
      field === 'sourcedRoster' && spec.methods.some((m) => byType.has(type + '|' + m));
    const methods = hasHistory
      ? rank(scope, spec.methods)
      : rotateMethods(spec.methods, flatByKey.get(cohortId(type, field)) ?? 0);
    const local = hasHistory
      ? (byScope.get(JSON.stringify([type, unit, district])) ?? []).filter((t) =>
          methods.includes(t.method),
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
    const review = rejects.length >= 2 ? 'search-review' : rejects.length ? 'identity' : 'free';
    if (field === 'sourcedRoster') {
      const page = (m?: string) => m === 'roster-page' || m === 'body-page';
      const move = Number(page(methods[0])) - Number(page(spec.methods[0]));
      scores.set(unit, Math.max(scores.get(unit) ?? -1, move));
    }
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
        refreshDays: spec.refreshDays,
        due,
        review,
      });
  };
  for (const c of [...cohorts.values()].sort((a, b) => b.priority - a.priority)) {
    if (c.first && c.priority > 0) add(c.first, c.field);
  }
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
  return { plan, scores };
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
  const attempts = state === 'US' ? [] : await collectAttempts(bucket, state);
  const { receipts, pending } = reconcile(
    previous?.receipts ?? [],
    attempts,
    offices,
    proofs,
    day,
    bit('sourcedRoster'),
  );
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
      if (kind && token.safeParse(source).success) access.push({ source, kind });
    }
  }
  return prepare({ state, version, day, offices, previous, receipts, pending, access });
}

export function summary(plan: Plan) {
  return [
    plan.state,
    plan.actions.length,
    plan.receipts.filter((r) => !r.rejected).length,
    plan.receipts.filter((r) => r.rejected).length,
    plan.pending,
    plan.metrics.filter((m) => m.delta !== null && m.delta < 0).length,
    plan.metrics.filter((m) => m.flat >= 2).length,
    plan.access.filter((a) => a.kind === 'owner-review').length,
    plan.actions.filter((a) => a.review === 'search-review').length,
  ];
}
