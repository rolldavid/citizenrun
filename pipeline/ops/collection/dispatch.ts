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
