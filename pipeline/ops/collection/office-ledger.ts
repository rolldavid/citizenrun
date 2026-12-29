// Daily work by modeled office. The plan's example limit is unrelated to this inventory.
// Store identical plans once. Unknown fields are research instructions, never missing facts.
import { IsoDateSchema, RefIdSchema, SlugSchema, SourceKeySchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  countRefresh,
  deadlineChange,
  exceptionsSchema,
  refreshCounts,
  stagger,
  VERIFIED_CHECK_FIELDS,
  verifiedChecks,
} from './refresh.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { bit, fields } from './engine.ts';
import type { Plan } from './engine.ts';
import { dispatchFor, dispatchHealth, DispatchSchema, dispatchKey } from './dispatch.ts';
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
import type { OfficeWatchDueCheck } from '../../stages/derive/office-watch-shadow.ts';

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
  start: IsoDateSchema.optional(),
  windowStart: IsoDateSchema.optional(),
  changes: exceptionsSchema.optional(),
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
      if (
        (o.start && o.start > l.day) ||
        (o.windowStart && (!o.due || o.windowStart > l.day)) ||
        (!o.start && (o.changes || o.windowStart))
      )
        invalid();
      for (const [field, clock] of Object.entries(o.changes ?? {})) {
        const i = l.fields.indexOf(field);
        const rule = l.rules[l.programs[o.program]?.[i] ?? -1];
        if (
          !tracked(o, field) ||
          !rule ||
          (clock.verified &&
            (clock.verified > l.day ||
              !(VERIFIED_CHECK_FIELDS as readonly string[]).includes(field))) ||
          Date.parse(clock.due) > Date.parse(l.day) + rule.days * 86400000
        )
          invalid();
      }
      seen.add(o.office);
    }
  });
export type Ledger = z.infer<typeof LedgerSchema>;
type Row = Ledger['offices'][number];
export function ledgerKey(state: string) {
  if (!/^[A-Z]{2}$/u.test(state)) throw Error('Bad state code');
  return 'reports/collection/v2/offices/' + state + '.json';
}

export async function readLedger(bucket: DataBucket, state: string) {
  const key = ledgerKey(state);
  const current = await bucket.getJson(key, LedgerSchema);
  if (current) {
    if (current.state !== state || current.offices.some((o) => !o.start))
      throw Error('Incomplete office refresh history');
    return current;
  }
  const legacy = await bucket.getJson(
    'reports/collection/v1/offices/' + state + '.json',
    LedgerSchema,
  );
  if (legacy?.state !== state && legacy) throw Error('Incorrect office ledger');
  return legacy;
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

const OFFICIAL_PAGE_FIELDS: ReadonlySet<string> = new Set([
  'sourcedRoster',
  'withHolder',
  'contact',
  'bodyPage',
  'hours',
  'meetings',
  'schedule',
]);

export type LedgerWatchSummary = {
  readonly dueOffices: number;
  readonly openOffices: number;
  readonly vacancyFollowupOffices: number;
  readonly filledOffices: number;
  readonly filledWithoutRouteOffices: number;
  readonly unknownSizeOffices: number;
};

export type LedgerBuildOptions = {
  /** Bounded parser-recovery probe allowance per method for this state. */
  readonly recoveryProbes?: ReadonlyMap<string, number>;
  /** Methods actively in demotion cooldown for this state; shifted behind healthier alternatives. */
  readonly coolingDownMethods?: ReadonlySet<string>;
  /** Unit keys experiencing chronic consecutive zero-yield; suppressed from steady-state priority boosts. */
  readonly chronicZeroYieldUnits?: ReadonlySet<string>;
  /**
   * Offices whose sitting member vanished on two distinct good reads (`office_key -> unconfirmedSince`).
   * Placed first in the work list with daily refresh cadence to check minutes, vacancy notices, and county lists.
   */
  readonly vanishedOffices?: ReadonlyMap<string, string>;
  /** Optional shadow-mode office watch daily due checks indexed by office slug. */
  readonly watchDueChecks?: ReadonlyMap<string, OfficeWatchDueCheck>;
};

export function buildLedger(
  plan: Plan,
  inventory: ReadonlyMap<string, Observation>,
  previous: Ledger | null,
  capacity?: ReadonlyMap<string, CapacityCheck>,
  opts: LedgerBuildOptions = {},
) {
  const { state, version, day } = plan;
  const base = stateMemory(previous, plan);
  const refresh = refreshCounts();
  const routes = dispatchFor(plan);
  const receipts = new Map(plan.receipts.map((r) => [r.digest, r]));
  if (receipts.size !== plan.receipts.length) throw Error('Duplicate source receipt');
  const oldFields = new Map(previous?.fields.map((name, i) => [name, i]));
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
  const untriedRouteUnits = new Map<string, Set<string>>();
  const probeUnitsByMethod = new Map<string, Set<string>>();
  const signals = new Map<string, number>(fields.map((f, i) => [f, i]));
  let watchDueOffices = 0;
  let watchOpenOffices = 0;
  let watchVacancyFollowupOffices = 0;
  let watchFilledOffices = 0;
  let watchFilledWithoutRouteOffices = 0;
  let watchUnknownSizeOffices = 0;
  for (const office of [...inventory.keys()].sort()) {
    const o = inventory.get(office);
    if (!o) throw Error('Missing office');
    const watchCheck = opts.watchDueChecks?.get(office);
    if (watchCheck !== undefined) {
      watchDueOffices += 1;
      if (watchCheck.capacity_mode === 'unknown_size') {
        watchUnknownSizeOffices += 1;
      } else if (watchCheck.capacity_mode !== 'placeholder') {
        const editionHasHolder = Boolean(o.hits & bit('withHolder'));
        const editionSeatOpen =
          watchCheck.sized_slots === 1
            ? watchCheck.seat_open && !editionHasHolder
            : watchCheck.seat_open;
        if (editionSeatOpen) {
          watchOpenOffices += 1;
        } else if (watchCheck.check_kind === 'vacancy_followup') {
          watchVacancyFollowupOffices += 1;
        } else {
          watchFilledOffices += 1;
          if (!watchCheck.has_primary_route) {
            watchFilledWithoutRouteOffices += 1;
          }
        }
      }
    }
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
    const prior = base.get(office);
    current(row, prior, previous?.version === version);
    const same =
      prior &&
      prior.type === row.type &&
      prior.unit === row.unit &&
      prior.district === row.district &&
      prior.seats === row.seats
        ? prior
        : undefined;
    row.start = same?.start ?? (same && previous ? previous.day : day);
    if (row.due)
      row.windowStart = same?.due === row.due ? (same.windowStart ?? previous?.day ?? day) : day;
    const checked = verifiedChecks(office, row, day, o.evidence, receipts);
    const priorProgram = same && previous?.programs[same.program];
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
      let methods = priority
        ? spec.methods
        : eligible
          ? rank(query, spec.methods)
          : flat >= 2
            ? rotateMethods(spec.methods, flat)
            : spec.methods;
      let probeSelected = false;
      if (!priority && missing && !lost && opts.recoveryProbes && opts.recoveryProbes.size > 0) {
        const probeCandidate = spec.methods.find((m) => {
          const allowance = opts.recoveryProbes?.get(m) ?? 0;
          if (allowance <= 0) return false;
          const used = probeUnitsByMethod.get(m);
          return (used?.has(unit) ?? false) || (used?.size ?? 0) < allowance;
        });
        if (probeCandidate !== undefined) {
          probeSelected = true;
          const used = probeUnitsByMethod.get(probeCandidate) ?? new Set<string>();
          used.add(unit);
          probeUnitsByMethod.set(probeCandidate, used);
          if (methods[0] !== probeCandidate) {
            methods = [probeCandidate, ...methods.filter((m) => m !== probeCandidate)];
          }
        }
      }
      if (
        !priority &&
        !probeSelected &&
        opts.coolingDownMethods &&
        opts.coolingDownMethods.size > 0
      ) {
        const active = methods.filter((m) => !opts.coolingDownMethods?.has(m));
        if (active.length > 0 && active.length < methods.length) {
          methods = [...active, ...methods.filter((m) => opts.coolingDownMethods?.has(m))];
        }
      }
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
      const vanishedSince =
        field === 'sourcedRoster' || field === 'withHolder'
          ? opts.vanishedOffices?.get(office)
          : undefined;
      const days = lost || due || vanishedSince !== undefined ? 1 : spec.refreshDays;
      const primaryMethod = methods[0] ?? 'review';
      const primaryLane = routeFor(primaryMethod);
      const triedPrimary = local.some((t) => t.field === field && t.method === primaryMethod);
      const newlyPaged =
        prior !== undefined && !(prior.hits & bit('bodyPage')) && Boolean(hits & bit('bodyPage'));
      const hasOfficialPage = o.page || Boolean(hits & bit('bodyPage'));
      if (tracked(row, field)) {
        const near = field.startsWith('near');
        const start = (near ? row.windowStart : row.start) ?? day;
        const position = oldFields.get(field);
        const oldRule =
          position === undefined ? undefined : previous?.rules[priorProgram?.[position] ?? -1];
        const old =
          oldRule && same && previous && (!near || same.due === row.due)
            ? {
                start: (near ? same.windowStart : same.start) ?? previous.day,
                days: oldRule.days,
                lost: i !== undefined && Boolean(same.lost & (1 << i)),
                clock: same.changes?.[field],
              }
            : undefined;
        const verified =
          !missing && !lost && !priority && vanishedSince === undefined
            ? checked?.get(field)
            : undefined;
        const change = deadlineChange(
          start,
          day,
          office,
          field,
          days,
          lost || vanishedSince !== undefined,
          verified,
          old,
        );
        if (change) (row.changes ??= {})[field] = change;
        const checkOn =
          vanishedSince !== undefined ? day : (change?.due ?? stagger(start, office, field, days));
        countRefresh(refresh, day, checkOn, verified !== undefined);
        routes.note(
          row,
          field,
          primaryMethod,
          checkOn,
          i === undefined,
          missing || vanishedSince !== undefined,
          lost || vanishedSince !== undefined,
        );
        const isCooledUnit = opts.chronicZeroYieldUnits?.has(unit) ?? false;
        const isUntriedOfficial =
          checkOn <= day &&
          missing &&
          !lost &&
          !isCooledUnit &&
          !triedPrimary &&
          old?.clock?.verified === undefined &&
          primaryLane !== 'source-review' &&
          (newlyPaged ||
            (hasOfficialPage &&
              OFFICIAL_PAGE_FIELDS.has(field) &&
              (prior === undefined || flat === 0)));
        if (isUntriedOfficial) {
          const routeKey = `${primaryLane}|${primaryMethod}|${field}`;
          const units = untriedRouteUnits.get(routeKey) ?? new Set<string>();
          units.add(unit);
          untriedRouteUnits.set(routeKey, units);
        }
      }
      // A flat metric or a unit-wide receipt cannot establish that this office tried every method.
      const exhausted =
        missing &&
        Boolean(hits & bit('nonPlaceholder')) &&
        plan.pending === 0 &&
        review === 'search-review' &&
        rejected === methods.length;
      const key = [
        sourceOrder(field, primaryMethod)[0],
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
          lane: primaryLane,
          channels: sourceChannels(field, methods, exhausted),
          review,
        });
      }
      program.push(id);
      if (vanishedSince !== undefined) {
        // Vanished sitting names take top priority (score 4 > lost 3) for minutes/vacancy/county checks.
        scores.set(unit, Math.max(4, scores.get(unit) ?? 0));
      } else if (
        missing &&
        (field === 'sourcedRoster' || field === 'contact' || field === 'bodyPage')
      ) {
        const isCooledUnit = opts.chronicZeroYieldUnits?.has(unit) ?? false;
        const preferred = primaryMethod === 'body-page' || primaryMethod === 'roster-page';
        const untriedOfficialBoost =
          !lost &&
          !isCooledUnit &&
          !triedPrimary &&
          hasOfficialPage &&
          (prior === undefined || flat === 0 || newlyPaged);
        const value = lost
          ? 3
          : isCooledUnit
            ? 0
            : preferred && flat >= 2
              ? 2
              : (preferred && eligible) || untriedOfficialBoost
                ? 1
                : 0;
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
  const untriedByRoute = new Map<string, number>();
  for (const [routeKey, units] of untriedRouteUnits) untriedByRoute.set(routeKey, units.size);
  const watchSummary: LedgerWatchSummary = {
    dueOffices: watchDueOffices,
    openOffices: watchOpenOffices,
    vacancyFollowupOffices: watchVacancyFollowupOffices,
    filledOffices: watchFilledOffices,
    filledWithoutRouteOffices: watchFilledWithoutRouteOffices,
    unknownSizeOffices: watchUnknownSizeOffices,
  };
  return {
    book,
    scores,
    refresh,
    untriedByRoute,
    watchSummary,
    ...routes.finish(book.offices.length),
  };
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
    const record = row.changes?.[field];
    const start = (field.startsWith('near') ? row.windowStart : row.start) ?? book.day;
    const checkOn =
      status === 'outside-window'
        ? null
        : (record?.due ?? stagger(start, row.office, field, step.days));
    return {
      field,
      status,
      ...step,
      channels: channelsForSource(step.channels ?? sourceChannels(field, step.methods), access),
      checkOn,
      lastVerified: record?.verified ?? null,
      overdue: checkOn !== null && checkOn < book.day,
    };
  });
}

export async function publishLedger(
  bucket: DataBucket,
  plan: Plan,
  offices: ReadonlyMap<string, Observation>,
  capacity?: ReadonlyMap<string, CapacityCheck>,
  opts: LedgerBuildOptions = {},
) {
  const key = ledgerKey(plan.state);
  const previous = await readLedger(bucket, plan.state);
  const { book, scores, refresh, dispatch, order, body, roster, untriedByRoute, watchSummary } =
    buildLedger(plan, offices, previous, capacity, opts);
  await bucket.putJson(key, book, LedgerSchema);
  await bucket.putJson(dispatchKey(plan.state), dispatch, DispatchSchema);
  // Only actual link losses on the same office can re-open a crawl priority.
  // A high score alone may reflect a different field or a neighboring office.
  const linkLosses = new Map<string, string | null>();
  const partyRoutes = new Set<string>();
  const links = bit('bodyPage') | bit('contact');
  let losses = 0;
  for (const row of book.offices) {
    if (row.type === 'party-precinct-committee' || row.type === 'party-committee') {
      const program = book.programs[row.program];
      if (program) {
        for (let i = 0; i < book.fields.length; i++) {
          const rule = book.rules[program[i] ?? -1];
          const field = book.fields[i];
          const primaryMethod = rule?.methods[0];
          if (rule && field && primaryMethod) {
            partyRoutes.add(`${book.state}|${rule.lane}|${primaryMethod}|${field}`);
          }
        }
      }
    }
    if (!row.lost) continue;
    losses++;
    if (!(row.lost & links) || !isBodyTarget(row)) continue;
    const due = linkLosses.get(row.unit);
    if (!due || (row.due && row.due < due)) linkLosses.set(row.unit, row.due);
  }
  const health = dispatchHealth(dispatch);
  return {
    linkLosses,
    order,
    body,
    roster,
    refresh,
    scores,
    health,
    dispatch,
    partyRoutes,
    untriedByRoute,
    watchSummary,
    offices: book.offices.length,
    paths: book.fields.length,
    losses,
  };
}
