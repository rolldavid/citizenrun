// A state's rules module composed from a base and one part per office family (D-950, D-951), so
// the families of a state write their rules in parallel without sharing a file.
import { withBallotNameRule } from './ballot-name.ts';
import type { HolidayCalendar } from './dates.ts';
import { withObjectionDeadlines } from './objection-deadline.ts';
import type { RunPlanTemplate } from './run-plan.ts';
import type {
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  StateRules,
  TrackKind,
  TrackOut,
} from './types.ts';

type CountyPayInput = Parameters<StateRules['countyPay']>[0];

/** The state's holiday calendar for a year. */
export type StateHolidays = (year: number) => HolidayCalendar;

/**
 * One family's rules. Its schedule and track-set ids start with the family's prefix, so no two
 * parts share one; `contests`, `filingTracks` and `certificationDate` are given the state's
 * holiday calendar.
 */
export type StateRulesPart = {
  readonly family: string;
  readonly schedules: readonly string[];
  readonly trackSets: readonly string[];
  /** The office types whose run plan this part answers. */
  readonly runPlanOfficeTypes: readonly string[];
  contests(
    input: { readonly office: OfficeRef; readonly year: number },
    holidays: StateHolidays,
  ): readonly ContestOut[];
  filingTracks(
    input: { readonly office: OfficeRef; readonly contest: ContestRef },
    holidays: StateHolidays,
  ): readonly TrackOut[];
  certificationDate(
    input: { readonly office: OfficeRef; readonly contest: ContestRef },
    holidays: StateHolidays,
  ): Computed<IsoDate> | null;
  runPlan(officeTypeId: string, track: TrackKind | null, on: IsoDate): RunPlanTemplate | null;
  /** The counties family only. */
  readonly countyPay?: (input: CountyPayInput) => ReturnType<StateRules['countyPay']>;
};

/** One id declared twice in a composition: a schedule, a track set, a run-plan office type or `countyPay`. */
export class RulesCompositionError extends Error {
  override readonly name = 'RulesCompositionError';
  readonly id: string;
  readonly owners: readonly [string, string];

  constructor(what: string, id: string, owners: readonly [string, string]) {
    const named = what === id ? id : `${what} ${id}`;
    super(`${named} is declared by both ${owners[0]} and ${owners[1]}`);
    this.id = id;
    this.owners = owners;
  }
}

const BASE = 'base';

type Owner<T> = { readonly name: string; readonly value: T };

/** Each id to its one owner; a second owner of an id throws. */
function ownersOf<T>(
  what: string,
  entries: readonly { name: string; ids: readonly string[]; value: T }[],
): ReadonlyMap<string, Owner<T>> {
  const out = new Map<string, Owner<T>>();
  for (const { name, ids, value } of entries) {
    for (const id of ids) {
      const earlier = out.get(id);
      if (earlier !== undefined) {
        throw new RulesCompositionError(what, id, [earlier.name, name]);
      }
      out.set(id, { name, value });
    }
  }
  return out;
}

type Source =
  | { readonly kind: 'base'; readonly rules: StateRules }
  | { readonly kind: 'part'; readonly part: StateRulesPart };

/**
 * The state's module: `schedules` and `trackSets` the union in order (base first); `contests` and
 * `certificationDate` dispatched by `office.schedule`, `filingTracks` by `office.trackSet`,
 * `runPlan` by office type, `countyPay` from the one part or base that gives it; `holidays` from
 * the input. An id no part declares goes to the base, or, with no base, answers as a module does
 * for an id it does not export: no contests, no tracks, no certification, no pay, no run plan.
 * Declaring a schedule, track set or run-plan office type twice, or two `countyPay`s, throws
 * `RulesCompositionError` naming both owners.
 */
export function composeStateRules(input: {
  readonly state: string;
  readonly holidays: StateHolidays;
  readonly parts: readonly StateRulesPart[];
  readonly base?: StateRules;
  readonly noFilerOutcome?: StateRules['noFilerOutcome'];
}): StateRules {
  const { state, holidays, parts, base, noFilerOutcome } = input;
  if (base !== undefined && base.state !== state) {
    throw new Error(`the base rules are ${base.state}'s, not ${state}'s`);
  }
  const sources: { name: string; source: Source }[] = [
    ...(base === undefined ? [] : [{ name: BASE, source: { kind: 'base', rules: base } as const }]),
    ...parts.map((part) => ({ name: part.family, source: { kind: 'part', part } as const })),
  ];
  const ids = (pick: (source: Source) => readonly string[]) =>
    sources.map(({ name, source }) => ({ name, ids: pick(source), value: source }));
  const bySchedule = ownersOf(
    'schedule',
    ids((s) => (s.kind === 'base' ? s.rules.schedules : s.part.schedules)),
  );
  const byTrackSet = ownersOf(
    'track set',
    ids((s) => (s.kind === 'base' ? s.rules.trackSets : s.part.trackSets)),
  );
  const byRunPlanType = ownersOf(
    'run-plan office type',
    parts.map((part) => ({ name: part.family, ids: part.runPlanOfficeTypes, value: part })),
  );
  const payOwners = ownersOf('countyPay', [
    ...(base === undefined
      ? []
      : [
          { name: BASE, ids: ['countyPay'], value: (args: CountyPayInput) => base.countyPay(args) },
        ]),
    ...parts.flatMap((part) =>
      part.countyPay === undefined
        ? []
        : [{ name: part.family, ids: ['countyPay'], value: part.countyPay }],
    ),
  ]);
  const countyPay = payOwners.get('countyPay')?.value;

  return {
    state,
    schedules: sources.flatMap(({ source }) =>
      source.kind === 'base' ? source.rules.schedules : source.part.schedules,
    ),
    trackSets: sources.flatMap(({ source }) =>
      source.kind === 'base' ? source.rules.trackSets : source.part.trackSets,
    ),
    holidays,
    contests(args) {
      const owner = bySchedule.get(args.office.schedule)?.value;
      if (owner?.kind === 'part') {
        return owner.part.contests(args, holidays);
      }
      return base?.contests(args) ?? [];
    },
    filingTracks(args) {
      const owner = byTrackSet.get(args.office.trackSet)?.value;
      const tracks =
        owner?.kind === 'part'
          ? owner.part.filingTracks(args, holidays)
          : (base?.filingTracks(args) ?? []);
      return withObjectionDeadlines({
        state,
        office: args.office,
        contest: args.contest,
        tracks,
        holidays,
      });
    },
    certificationDate(args) {
      const owner = bySchedule.get(args.office.schedule)?.value;
      if (owner?.kind === 'part') {
        return owner.part.certificationDate(args, holidays);
      }
      return base?.certificationDate(args) ?? null;
    },
    countyPay(args) {
      return countyPay?.(args) ?? null;
    },
    runPlan(officeTypeId, track, on) {
      const part = byRunPlanType.get(officeTypeId)?.value;
      const template =
        part !== undefined
          ? part.runPlan(officeTypeId, track, on)
          : (base?.runPlan(officeTypeId, track, on) ?? null);
      return withBallotNameRule(template, state, officeTypeId, track, on);
    },
    ...(noFilerOutcome !== undefined || base?.noFilerOutcome !== undefined
      ? {
          noFilerOutcome(args) {
            return noFilerOutcome?.(args) ?? base?.noFilerOutcome?.(args) ?? null;
          },
        }
      : {}),
  };
}
