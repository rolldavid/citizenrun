// Daily work by modeled office. The plan's example limit is unrelated to this inventory.
// Store identical plans once. Unknown fields are research instructions, never missing facts.
import { IsoDateSchema, RefIdSchema, SlugSchema, SourceKeySchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../../lib/bucket.ts';
import { bit, fields } from './engine.ts';
import type { Plan } from './engine.ts';
import { isBodyTarget } from './discovery.ts';
import { outcomes } from './feedback.ts';
import type { Observation } from './feedback.ts';
import { learner } from './learning.ts';
import { playbook, strategyFields } from './playbook.ts';
import { capacityRoute } from './roster-capacity.ts';
import type { CapacityCheck } from './roster-capacity.ts';
import { rotateMethods, routeFor } from './schedule.ts';
import {
  channelsForSource,
  sourceChannels,
  SourceChannelSchema,
  sourceOrder,
} from './source-routing.ts';

const token = z.string().regex(/^[a-zA-Z][a-zA-Z0-9-]{0,90}$/u);
const index = z.int().nonnegative();
const interval = z.int().min(1).max(365);
const ruleSchema = z.strictObject({
  rule: token,
  methods: z.array(token).min(1),
  lane: token,
  channels: z.array(SourceChannelSchema).min(1).max(9).optional(),
  days: interval,
  review: z.enum(['free', 'identity', 'search-review']),
});
const officeSchema = z.strictObject({
  office: SlugSchema,
  unit: SourceKeySchema,
  type: RefIdSchema,
  district: SourceKeySchema.nullable(),
  seats: z.int().min(1).max(1000).nullable(),
  due: IsoDateSchema.nullable(),
  hits: index,
  lost: index,
  flat: z.array(z.int().min(0).max(255)),
  program: index,
});
const versionSchema = z.string().regex(/^\d{8}T\d{6}Z-full$/u);
export const LedgerSchema = z
  .strictObject({
    version: versionSchema,
    day: IsoDateSchema,
    state: z.string().regex(/^[A-Z]{2}$/u),
    signals: z.array(token).min(1).max(30),
    fields: z.array(token).min(1),
    rules: z.array(ruleSchema),
    programs: z.array(z.array(index)),
    offices: z.array(officeSchema),
  })
  .superRefine((l, ctx) => {
    const seen = new Set<string>();
    const invalid = () => {
      ctx.addIssue({ code: 'custom', message: 'Invalid office ledger' });
    };
    if (new Set(l.fields).size !== l.fields.length || new Set(l.signals).size !== l.signals.length)
      invalid();
    for (const program of l.programs) {
      if (program.length !== l.fields.length) invalid();
      for (const [i, id] of program.entries()) {
        const rule = l.rules[id];
        if (!rule) {
          invalid();
          continue;
        }
        if (!rule.channels) continue;
        const paid = rule.channels.includes('paid-discovery-review');
        if (
          (paid && rule.review !== 'search-review') ||
          rule.channels.join('|') !==
            sourceChannels(l.fields[i] ?? '', rule.methods, paid).join('|')
        )
          invalid();
      }
    }
    for (const o of l.offices) {
      if (
        seen.has(o.office) ||
        o.program >= l.programs.length ||
        o.flat.length !== l.signals.length ||
        (o.lost & o.hits) !== 0 ||
        o.hits >= 2 ** l.signals.length ||
        o.lost >= 2 ** l.signals.length
      )
        invalid();
      seen.add(o.office);
    }
  });
export type Ledger = z.infer<typeof LedgerSchema>;
type Row = Ledger['offices'][number];
export function ledgerKey(state: string) {
  if (!/^[A-Z]{2}$/u.test(state)) throw Error('Bad state code');
  return 'reports/collection/v1/offices/' + state + '.json';
}

function tracked(row: Row, field: string) {
  return !field.startsWith('near') || row.due !== null;
}
function current(row: Row, prior: Row | undefined, sameEdition: boolean) {
  if (
    !prior ||
    row.type !== prior.type ||
    row.unit !== prior.unit ||
    row.district !== prior.district ||
    row.seats !== prior.seats
  )
    return;
  for (const [i, field] of fields.entries()) {
    if (
      i >= prior.flat.length ||
      !tracked(row, field) ||
      (field.startsWith('near') && prior.due !== row.due)
    )
      continue;
    const flag = bit(field);
    if (row.hits & flag) continue;
    if (prior.lost & flag || (!sameEdition && prior.hits & flag)) row.lost |= flag;
    if (!(prior.hits & flag))
      row.flat[i] = Math.min(255, (prior.flat[i] ?? 0) + (sameEdition ? 0 : 1));
  }
}

// Only the original 15-bit prefix can be upgraded. Newly observed signals have
// no previous history, even when a scan advances to the next publication.
function stateMemory(previous: Ledger | null, plan: Plan) {
  if (!previous) return new Map<string, Row>();
  if (previous.state !== plan.state || previous.day > plan.day || previous.version > plan.version)
    throw Error('Superseded office ledger');
  if (
    ![15, fields.length].includes(previous.signals.length) ||
    previous.signals.some((name, i) => fields[i] !== name)
  )
    throw Error('Incompatible signal layout');
  return new Map(previous.offices.map((row) => [row.office, row]));
}

export function buildLedger(
  plan: Plan,
  inventory: ReadonlyMap<string, Observation>,
  previous: Ledger | null,
  capacity?: ReadonlyMap<string, CapacityCheck>,
) {
  const { state, version, day } = plan;
  const base = stateMemory(previous, plan);
  const history = outcomes(state, plan.receipts);
  const rank = learner(history);
  const methodsByType = new Set(history.map((r) => [r.type, r.field, r.method].join('|')));
  const trials = new Map<string, typeof history>();
  for (const r of history) {
    if (!r.office) continue;
    const list = trials.get(r.office) ?? [];
    list.push(r);
    trials.set(r.office, list);
  }
  const book: Ledger = {
    state,
    version,
    day,
    signals: [...fields],
    fields: [...strategyFields],
    rules: [],
    programs: [],
    offices: [],
  };
  const ruleIds = new Map<string, number>(),
    programIds = new Map<string, number>();
  const scores = new Map<string, number>();
  const signals = new Map<string, number>(fields.map((f, i) => [f, i]));
  for (const office of [...inventory.keys()].sort()) {
    const o = inventory.get(office);
    if (!o) throw Error('Missing office');
    const { unit, type, district, seats, due, hits } = o;
    const row: Row = {
      office,
      unit,
      type,
      district,
      seats: seats ?? null,
      due,
      hits,
      lost: 0,
      flat: fields.map(() => 0),
      program: 0,
    };
    current(row, base.get(office), previous?.version === version);
    const scope = {
      state,
      office,
      unit,
      type,
      district,
      ...(seats === undefined ? {} : { seats }),
    };
    const local = (trials.get(office) ?? []).filter(
      (t) => t.type === type && t.unit === unit && t.district === district && t.seats === seats,
    );
    const program: number[] = [];
    for (const field of book.fields) {
      const query = { ...scope, field };
      const priority = capacityRoute(query, capacity?.get(office));
      const spec = priority ?? playbook(query);
      if (spec.rule === 'unknown-field') throw Error('No office strategy');
      const i = signals.get(field);
      const missing = i !== undefined && tracked(row, field) && !(hits & (1 << i));
      const lost = i !== undefined && Boolean(row.lost & (1 << i));
      const flat = i === undefined ? 0 : (row.flat[i] ?? 0);
      const eligible =
        history.length > 0 &&
        spec.methods.some((m) => methodsByType.has([type, field, m].join('|')));
      const methods = priority
        ? spec.methods
        : eligible
          ? rank(query, spec.methods)
          : flat >= 2
            ? rotateMethods(spec.methods, flat)
            : spec.methods;
      let conflicts = 0,
        rejected = 0;
      if (local.length)
        for (const method of methods) {
          let ok = '',
            bad = '';
          for (const t of local)
            if (t.field === field && t.method === method) {
              if (t.verified && t.edition > ok) ok = t.edition;
              if (t.rejected && t.edition > bad) bad = t.edition;
            }
          if (bad && bad >= ok) conflicts++;
          if (bad > ok && bad <= day) rejected++;
        }
      const review = priority
        ? 'identity'
        : conflicts > 1
          ? 'search-review'
          : conflicts
            ? 'identity'
            : 'free';
      const days = lost || due ? 1 : spec.refreshDays;
      // A flat metric or a unit-wide receipt cannot establish that this office tried every method.
      const exhausted =
        missing &&
        Boolean(hits & bit('nonPlaceholder')) &&
        plan.pending === 0 &&
        review === 'search-review' &&
        rejected === methods.length;
      const key = [
        sourceOrder(field, methods[0] ?? '')[0],
        spec.rule,
        days,
        review,
        exhausted,
        ...methods,
      ].join('|');
      let id = ruleIds.get(key);
      if (id === undefined) {
        id = book.rules.length;
        ruleIds.set(key, id);
        book.rules.push({
          rule: spec.rule,
          days,
          methods,
          lane: routeFor(methods[0] ?? ''),
          channels: sourceChannels(field, methods, exhausted),
          review,
        });
      }
      program.push(id);
      if (missing && (field === 'sourcedRoster' || field === 'contact' || field === 'bodyPage')) {
        const preferred = methods[0] === 'body-page' || methods[0] === 'roster-page';
        const value = lost ? 3 : preferred && flat >= 2 ? 2 : preferred && eligible ? 1 : 0;
        if (value > 0) scores.set(unit, Math.max(value, scores.get(unit) ?? 0));
      }
    }
    const key = program.join(',');
    const id = programIds.get(key) ?? book.programs.length;
    if (id === book.programs.length) {
      book.programs.push(program);
      programIds.set(key, id);
    }
    row.program = id;
    book.offices.push(row);
  }
  return { book, scores };
}

// Spread work across calendar days, keeping the same office and field on the same cadence.
function nextCheck(day: string, office: string, field: string, days: number) {
  if (days === 1) return day;
  let seed = 2166136261;
  for (const c of office + '|' + field) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  const epoch = Date.parse(day + 'T00:00:00Z') / 86400000;
  const offset = (((seed >>> 0) % days) - (epoch % days) + days) % days;
  return new Date((epoch + offset) * 86400000).toISOString().slice(0, 10);
}

// Expand a single office lazily, including conditional checks that have no measuring
// instrument in this publication. A suggested date is not a record of a successful fetch.
export function officeSteps(
  book: Ledger,
  row: Row,
  access: Plan['access'][number]['kind'] | 'open' = 'open',
) {
  const program = book.programs[row.program];
  return book.fields.map((field, i) => {
    const step = book.rules[program?.[i] ?? -1];
    if (!step) throw Error('Missing office instruction');
    const signal = book.signals.indexOf(field);
    const status = !tracked(row, field)
      ? 'outside-window'
      : signal === -1
        ? 'check-applicability'
        : row.lost & (1 << signal)
          ? 'recover'
          : row.hits & (1 << signal)
            ? 'monitor'
            : 'research';
    return {
      field,
      status,
      ...step,
      channels: channelsForSource(step.channels ?? sourceChannels(field, step.methods), access),
      checkOn:
        status === 'outside-window' ? null : nextCheck(book.day, row.office, field, step.days),
    };
  });
}

export async function publishLedger(
  bucket: DataBucket,
  plan: Plan,
  offices: ReadonlyMap<string, Observation>,
  capacity?: ReadonlyMap<string, CapacityCheck>,
) {
  const key = ledgerKey(plan.state);
  const previous = await bucket.getJson(key, LedgerSchema);
  const { book, scores } = buildLedger(plan, offices, previous, capacity);
  await bucket.putJson(key, book, LedgerSchema);
  // Only actual link losses on the same office can re-open a crawl priority.
  // A high score alone may reflect a different field or a neighboring office.
  const linkLosses = new Map<string, string | null>();
  const links = bit('bodyPage') | bit('contact');
  let losses = 0;
  for (const row of book.offices) {
    if (!row.lost) continue;
    losses++;
    if (!(row.lost & links) || !isBodyTarget(row)) continue;
    const due = linkLosses.get(row.unit);
    if (!due || (row.due && row.due < due)) linkLosses.set(row.unit, row.due);
  }
  return {
    linkLosses,
    scores,
    offices: book.offices.length,
    paths: book.fields.length,
    losses,
  };
}
