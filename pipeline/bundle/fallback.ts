// Per-state bundle fallback: when a state still fails checks after in-job calendar recovery,
// replace only that state's rows with its rows from the last accepted full edition so the other
// states publish fresh data. Refuses the edition only if more than MAX_FALLBACK_STATES states fall
// back; a single state still falling back MAX_CONSECUTIVE_FALLBACK_DAYS days after its first raises an
// alarm without halting the rest of the country.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  BCampaignLinkSchema,
  BCommitteeMembershipSchema,
  BContactPointSchema,
  BDistrictFallbackSchema,
  BDistrictRegistrationSchema,
  BDistrictSchema,
  BElectionSchema,
  BElectorContestSchema,
  BFilingSchema,
  BFilingTrackSchema,
  BFinanceReportDeadlineSchema,
  BFormSchema,
  BGeometrySchema,
  BJurisdictionSchema,
  BLegislativeCommitteeSchema,
  BOfficePayYearSchema,
  BOfficePowerSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  BResultSchema,
  BundleManifestSchema,
  IsoDateSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import type {
  BCampaignLink,
  BContactPoint,
  BDistrict,
  BDistrictRegistration,
  BElectorContest,
  BFiling,
  BFinanceReportDeadline,
  BForm,
  BGeometry,
  BOfficeholder,
  BResult,
  BundleManifest,
} from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext, StageId } from '../lib/runner.ts';
import {
  evaluateLocalTermHold,
  termEndHoldDaysOfSource,
} from '../stages/derive/local-term-hold.ts';
import { NATION_KEY, NATION_STATE } from '../stages/national.ts';
import { emptyRows } from './assemble.ts';
import type { AssembledRows } from './assemble.ts';
import { resolveManifestPath } from './promote-artifact.ts';
import { daysSince } from './incomplete-sources.ts';
import type { AssetRow } from './inputs.ts';
import type { LoadStatusResult } from './load-status.ts';
import { holdInvalidStateRows, settleScopes } from './row-hold.ts';
import type { DroppedKeys, HeldRow } from './row-hold.ts';
import { addCut, addCuts } from './row-repair.ts';
import type { RowCuts } from './row-repair.ts';

/** Refuse the full edition when strictly more than this many states fall back in one run. */
export const MAX_FALLBACK_STATES = 40;

/** Raise the alarm from this day on after the first day of a state that falls back. */
export const MAX_CONSECUTIVE_FALLBACK_DAYS = 3;

/** Bucket key storing since when each state that falls back does so. */
export const STATE_FALLBACK_HISTORY_KEY = 'pipeline-state/bundle/state-fallbacks.json';

const MANIFEST_FILE = 'manifest.json';

export const StateFallbackEntrySchema = z.strictObject({
  first_day: IsoDateSchema,
  last_day: IsoDateSchema,
  consecutive_days: z.int().min(1),
  reasons: z.array(z.string().min(1).max(200)).max(20),
  /**
   * The first full edition written with the part fresh again. The entry stands until the loader has
   * taken that one or a later one: the app shows the older rows until then.
   */
  fresh_in: z.string().min(1).max(60).optional(),
  /** The people whose holding went with the part's older rows (`withoutEndedTerms`); none on an older entry. */
  people: z.array(z.string().min(1)).optional(),
});

export const StateFallbackHistorySchema = z.strictObject({
  states: z.record(StateCodeSchema, StateFallbackEntrySchema),
  /** The precinct maps that failed their check, by name. */
  maps: z.record(z.string().min(2).max(40), StateFallbackEntrySchema).optional(),
});
export type StateFallbackHistory = z.infer<typeof StateFallbackHistorySchema>;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** Reads the persisted fallback streak history; returns an empty map when absent or invalid. */
export async function readFallbackHistory(bucket: DataBucket): Promise<StateFallbackHistory> {
  try {
    return (
      (await bucket.getJson(STATE_FALLBACK_HISTORY_KEY, StateFallbackHistorySchema)) ?? {
        states: {},
      }
    );
  } catch (error) {
    if (error instanceof BucketJsonError) return { states: {} };
    throw error;
  }
}

/** True when a state or a precinct map is on record. */
export function hasFallbacks({ states, maps = {} }: StateFallbackHistory): boolean {
  return Object.keys(states).length + Object.keys(maps).length > 0;
}

/** The history without what the accepted full edition `version` carries fresh again. */
export function settledHistory(
  { states, maps }: StateFallbackHistory,
  version: string | null,
): StateFallbackHistory {
  // The time a version starts with orders them.
  const open = (entries: FallbackEntries): FallbackEntries =>
    Object.fromEntries(
      Object.entries(entries).filter(
        ([, { fresh_in: fresh }]) => fresh === undefined || version === null || version < fresh,
      ),
    );
  return { states: open(states), ...(maps === undefined ? {} : { maps: open(maps) }) };
}

/** Stores since when each state that falls back does so. */
export async function writeFallbackHistory(
  bucket: DataBucket,
  history: StateFallbackHistory,
): Promise<void> {
  await bucket.putJson(STATE_FALLBACK_HISTORY_KEY, history, StateFallbackHistorySchema);
}

export type FallbackPolicyDecision = {
  readonly allowed: boolean;
  readonly tooManyStates: boolean;
  readonly exceededStates: readonly string[];
  /** The days since the first day of each state that fails, that one included. */
  readonly streaks: ReadonlyMap<string, number>;
  readonly nextHistory: StateFallbackHistory;
};

type FallbackEntries = StateFallbackHistory['states'];

/** How the edition `version` has a part of the country: fresh, by older rows, or not at all. */
export type Carried = {
  readonly version: string;
  readonly as: (name: string) => 'fresh' | 'older' | 'absent';
};

/**
 * How long each of `behind` has been so. The first day stays until the loader has taken an edition
 * that carries the part fresh again (`settledHistory`): a night without an edition, or with one the
 * loader refuses, does not start the count again, and a part this edition does not carry stays as it
 * was.
 */
export function partAges(
  before: FallbackEntries,
  behind: ReadonlyMap<string, readonly string[]>,
  today: string,
  carried?: Carried,
): { readonly entries: FallbackEntries; readonly days: ReadonlyMap<string, number> } {
  const days = new Map<string, number>();
  const entries: FallbackEntries = {};
  for (const [name, entry] of Object.entries(before)) {
    const { fresh_in: freshIn, ...older } = entry;
    const as = carried?.as(name) ?? 'absent';
    entries[name] =
      as === 'absent' || carried === undefined
        ? entry
        : as === 'older'
          ? older
          : { ...older, fresh_in: freshIn ?? carried.version };
  }
  for (const name of [...behind.keys()].sort(byteOrder)) {
    const reasons = [...new Set(behind.get(name) ?? [])].sort(byteOrder).slice(0, 20);
    const firstDay = before[name]?.first_day ?? today;
    const people = before[name]?.people;
    const count = daysSince(firstDay, today);
    days.set(name, count);
    entries[name] = {
      first_day: firstDay,
      last_day: today,
      consecutive_days: count,
      reasons: reasons.length > 0 ? reasons : ['check_failed'],
      ...(people === undefined ? {} : { people }),
    };
  }
  return { entries, days };
}

/** The people whose holding went earlier, by state, those of the state's maps among them. */
export function unseatedOfState({ states, maps = {} }: StateFallbackHistory, state: string) {
  const ofMaps = Object.entries(maps).filter(([name]) => name.slice(0, 2) === state);
  return new Set(
    [states[state], ...ofMaps.map(([, entry]) => entry)].flatMap((e) => e?.people ?? []),
  );
}

/** Adds to the entry of each part the people whose holding went with it now. */
export function noteUnseated(
  entries: FallbackEntries,
  unseated: ReadonlyMap<string, readonly string[]>,
): void {
  for (const [name, people] of unseated) {
    const entry = entries[name];
    if (entry === undefined || people.length === 0) continue;
    const all = new Set([...(entry.people ?? []), ...people]);
    entries[name] = { ...entry, people: [...all].sort(byteOrder) };
  }
}

/**
 * Evaluates whether the set of failing states is eligible for fallback on `today`.
 * Refuses the full edition only if `failedStates.size > MAX_FALLBACK_STATES`; any state whose first
 * day is `MAX_CONSECUTIVE_FALLBACK_DAYS` days ago (`partAges`) is reported in `exceededStates` as a
 * warning alarm while still allowing per-state fallback for the rest of the country.
 */
export function evaluateFallbackPolicy(
  history: StateFallbackHistory,
  failedStates: ReadonlyMap<string, readonly string[]>,
  today: string,
  carried?: Carried,
): FallbackPolicyDecision {
  const { entries, days } = partAges(history.states, failedStates, today, carried);
  const tooManyStates = failedStates.size > MAX_FALLBACK_STATES;
  return {
    allowed: !tooManyStates,
    tooManyStates,
    exceededStates: [...days]
      .filter(([, count]) => count >= MAX_CONSECUTIVE_FALLBACK_DAYS)
      .map(([state]) => state),
    streaks: days,
    nextHistory: { states: entries },
  };
}

// --- Splitting and splicing editions by state ---

type StateTableName =
  | 'jurisdictions'
  | 'districts'
  | 'district_fallbacks'
  | 'district_registrations'
  | 'offices'
  | 'office_powers'
  | 'office_pay_years'
  | 'elections'
  | 'filing_tracks'
  | 'results'
  | 'officeholders'
  | 'forms'
  | 'finance_report_deadlines'
  | 'legislative_committees'
  | 'committee_memberships'
  | 'people'
  | 'person_aliases'
  | 'campaign_links'
  | 'contact_points';

const STATE_TABLES: readonly StateTableName[] = [
  'jurisdictions',
  'districts',
  'district_fallbacks',
  'district_registrations',
  'offices',
  'office_powers',
  'office_pay_years',
  'elections',
  'filing_tracks',
  'results',
  'officeholders',
  'forms',
  'finance_report_deadlines',
  'legislative_committees',
  'committee_memberships',
  'people',
  'person_aliases',
  'campaign_links',
  'contact_points',
];

type KeyedRow = { readonly source_key: string };
type StateRow<K extends StateTableName> = NonNullable<AssembledRows[K]>[number];

/** Maps each state-scoped table -> state code -> rows belonging to that state. */
export function splitEditionByState(
  rows: AssembledRows,
): Map<StateTableName, Map<string, KeyedRow[]>> {
  const byTable = new Map<StateTableName, Map<string, KeyedRow[]>>();
  const put = (table: StateTableName, state: string, row: KeyedRow): void => {
    let byState = byTable.get(table);
    if (byState === undefined) {
      byState = new Map();
      byTable.set(table, byState);
    }
    let list = byState.get(state);
    if (list === undefined) {
      list = [];
      byState.set(state, list);
    }
    list.push(row);
  };

  const jurisdictionState = new Map<string, string>();
  for (const row of rows.jurisdictions) {
    jurisdictionState.set(row.source_key, row.state);
    put('jurisdictions', row.state, row);
  }

  const districtState = new Map<string, string>();
  for (const row of rows.districts) {
    const state = jurisdictionState.get(row.jurisdiction_key);
    if (state !== undefined) {
      districtState.set(row.source_key, state);
      put('districts', state, row);
    }
  }
  for (const row of rows.district_fallbacks) {
    const state = districtState.get(row.district_key);
    if (state !== undefined) put('district_fallbacks', state, row);
  }
  for (const row of rows.district_registrations ?? []) {
    const state = districtState.get(row.district_key);
    if (state !== undefined) put('district_registrations', state, row);
  }

  const officeState = new Map<string, string>();
  for (const row of rows.offices) {
    const state = jurisdictionState.get(row.jurisdiction_key);
    if (state !== undefined) {
      officeState.set(row.source_key, state);
      put('offices', state, row);
    }
  }
  for (const row of rows.office_powers) {
    const state = officeState.get(row.office_key);
    if (state !== undefined) put('office_powers', state, row);
  }
  for (const row of rows.office_pay_years) {
    const state = officeState.get(row.office_key);
    if (state !== undefined) put('office_pay_years', state, row);
  }

  const electionState = new Map<string, string>();
  for (const row of rows.elections) {
    const state = officeState.get(row.office_key);
    if (state !== undefined) {
      electionState.set(row.source_key, state);
      put('elections', state, row);
    }
  }
  for (const row of rows.filing_tracks) {
    const state = electionState.get(row.election_key);
    if (state !== undefined) put('filing_tracks', state, row);
  }
  for (const row of rows.results) {
    const state = officeState.get(row.office_key);
    if (state !== undefined) put('results', state, row);
  }

  const personStates = new Map<string, Set<string>>();
  const markPersonState = (personKey: string, state: string): void => {
    let set = personStates.get(personKey);
    if (set === undefined) {
      set = new Set();
      personStates.set(personKey, set);
    }
    set.add(state);
  };
  for (const row of rows.officeholders) {
    const state = officeState.get(row.office_key);
    if (state !== undefined) {
      put('officeholders', state, row);
      markPersonState(row.person_key, state);
    }
  }
  for (const row of rows.forms) {
    put('forms', row.state, row);
  }
  for (const row of rows.finance_report_deadlines ?? []) {
    put('finance_report_deadlines', row.state, row);
  }

  const committeeState = new Map<string, string>();
  for (const row of rows.legislative_committees ?? []) {
    committeeState.set(row.source_key, row.state);
    put('legislative_committees', row.state, row);
  }
  for (const row of rows.committee_memberships ?? []) {
    const state = committeeState.get(row.committee_key);
    if (state !== undefined) {
      put('committee_memberships', state, row);
      markPersonState(row.person_key, state);
    }
  }

  for (const row of rows.people) {
    for (const state of personStates.get(row.source_key) ?? []) {
      put('people', state, row);
    }
  }
  for (const row of rows.person_aliases) {
    for (const state of personStates.get(row.person_key) ?? []) {
      put('person_aliases', state, row);
    }
  }
  for (const row of rows.campaign_links ?? []) {
    for (const state of personStates.get(row.subject_key) ?? []) {
      put('campaign_links', state, row);
    }
  }
  for (const row of rows.contact_points ?? []) {
    let state: string | undefined;
    if (row.owner_kind === 'office') {
      state = officeState.get(row.owner_key);
    } else if (row.owner_kind === 'unit') {
      state = jurisdictionState.get(row.owner_key);
    } else {
      const sep = row.owner_key.indexOf('|');
      const unitKey = sep === -1 ? '' : row.owner_key.slice(0, sep);
      state = jurisdictionState.get(unitKey);
    }
    if (state !== undefined) put('contact_points', state, row);
  }

  return byTable;
}

/** What is counted of a holder an older edition can no longer speak for. */
export const ENDED_TERM_CUT = 'holder long past the end of the term';

/**
 * The rows of an older edition without the holders whose `term_end` is so long past on `today` that a
 * fresh row would no longer name them (`evaluateLocalTermHold`, with the days of the list that states
 * the end): who holds the seat is not known there.
 * Until then the holder stays, who may have been elected again. A stated end stays, for it is a fact.
 * Only the holding goes, never its person: `people` are those who lost one.
 */
export function withoutEndedTerms(
  rows: AssembledRows,
  today: string,
  cuts: RowCuts,
  opts: { readonly excludeEndedOnOrBeforeToday?: boolean } = {},
): { readonly rows: AssembledRows; readonly people: readonly string[] } {
  const people: string[] = [];
  const officeholders = rows.officeholders.filter((row) => {
    const { term_end: end, term_ended_on: endedOn, until, field_meta: proofs } = row;
    const source = (proofs['term_end'] ?? proofs['person'])?.source_url ?? null;
    const strictlyEnded = opts.excludeEndedOnOrBeforeToday === true && end !== null && end < today;
    const stays =
      until !== null ||
      (endedOn ?? null) !== null ||
      (!strictlyEnded &&
        evaluateLocalTermHold(end ?? null, today, termEndHoldDaysOfSource(source)).status !==
          'expired');
    if (!stays) people.push(row.person_key);
    return stays;
  });
  addCut(cuts, 'officeholders', ENDED_TERM_CUT, people.length);
  return { rows: { ...rows, officeholders }, people };
}

/**
 * Those of `unseated`, whose holding went in an edition before, who have no office and no committee in
 * `rows`: nothing else there says that they belong to the part. Of any other person without a seat the
 * state is not known, and the edition has them by its fresh rows or not at all.
 */
export function stillUnseated(
  rows: AssembledRows,
  unseated: ReadonlySet<string>,
): ReadonlySet<string> {
  const left = new Set(unseated);
  for (const row of rows.officeholders) left.delete(row.person_key);
  for (const row of rows.committee_memberships ?? []) left.delete(row.person_key);
  return left;
}

/**
 * The rows of `failedStates` in the accepted edition, repaired and scanned as fresh rows are, with what
 * refers to a row left out gone: an older writer may have let through what the loader now refuses. The
 * holders long past the end of their term on `today` are not among them (`withoutEndedTerms`), and
 * their people are, with those whose holding went before (`unseated`, by state; `stillUnseated`);
 * `people` names, by state, who lost one now. A person left out keeps the seat by the row `fresh` has of the same person. `failures` names a state that loses too much of its
 * accepted rows by it (`settleScopes`): there is nothing older to take.
 */
export function soundAcceptedRows(
  accepted: AssembledRows,
  failedStates: ReadonlySet<string>,
  fresh: AssembledRows,
  today: string,
  unseated: (state: string) => ReadonlySet<string>,
  opts: { readonly strictEndedTermStates?: ReadonlySet<string> } = {},
): {
  readonly rows: AssembledRows;
  readonly people: ReadonlyMap<string, readonly string[]>;
  readonly heldRows: readonly HeldRow[];
  readonly clearedRows: readonly HeldRow[];
  readonly dropped: readonly DroppedKeys[];
  readonly cuts: RowCuts;
  readonly failures: ReturnType<typeof settleScopes>['failures'];
} {
  const cuts: RowCuts = new Map();
  const split = splitEditionByState(accepted);
  const otherPeople = new Map(fresh.people.map((person) => [person.source_key, person]));
  const people = new Map<string, readonly string[]>();
  const scopes = [...failedStates].sort(byteOrder).map((state) => {
    const all = emptyRows();
    for (const table of STATE_TABLES) {
      (all as Record<string, unknown>)[table] = split.get(table)?.get(state) ?? [];
    }
    const earlier = stillUnseated(accepted, unseated(state));
    if (earlier.size > 0) {
      all.people = [...all.people, ...accepted.people.filter((p) => earlier.has(p.source_key))];
      all.person_aliases = [
        ...all.person_aliases,
        ...accepted.person_aliases.filter((row) => earlier.has(row.person_key)),
      ];
      all.campaign_links = [
        ...(all.campaign_links ?? []),
        ...(accepted.campaign_links ?? []).filter((row) => earlier.has(row.subject_key)),
      ];
    }
    const { rows: before, people: now } = withoutEndedTerms(all, today, cuts, {
      excludeEndedOnOrBeforeToday: opts.strictEndedTermStates?.has(state) === true,
    });
    people.set(state, now);
    const held = holdInvalidStateRows(state, before, emptyRows(), [], { otherPeople });
    // There are no older rows to take, so a value taken out of these is logged and fails nothing.
    return { state, before, ...held, cleared: new Map() };
  });
  const settled = settleScopes(scopes);
  for (const scope of scopes) addCuts(cuts, scope.cuts);
  addCuts(cuts, settled.cuts);
  const rows = emptyRows();
  for (const table of STATE_TABLES) {
    const byKey = new Map<string, KeyedRow>();
    for (const own of settled.rows) {
      for (const row of (own[table] ?? []) as readonly KeyedRow[]) byKey.set(row.source_key, row);
    }
    (rows as Record<string, unknown>)[table] = [...byKey.values()];
  }
  return {
    rows,
    people,
    heldRows: scopes.flatMap((scope) => scope.heldRows),
    clearedRows: scopes.flatMap((scope) => scope.clearedRows),
    dropped: scopes.map((scope) => scope.dropped),
    cuts,
    failures: settled.failures,
  };
}

/**
 * Replaces every row belonging to `failedStates` in `next` with `older`, the rows of those states
 * alone (`soundAcceptedRows`), preserving all other states' fresh rows. When a person holds offices in
 * both a failed state and a good state, the good state's copy wins.
 */
export function applyStateFallbacks(
  next: AssembledRows,
  older: AssembledRows,
  failedStates: ReadonlySet<string>,
): AssembledRows {
  if (failedStates.size === 0) return next;
  const nextSplit = splitEditionByState(next);
  const out: AssembledRows = { ...next };

  for (const table of STATE_TABLES) {
    const nextList = (next[table] ?? []) as readonly KeyedRow[];
    const inFailed = new Set<string>();
    const inGood = new Set<string>();
    for (const [state, list] of nextSplit.get(table) ?? []) {
      for (const row of list) {
        if (failedStates.has(state)) inFailed.add(row.source_key);
        else inGood.add(row.source_key);
      }
    }
    const merged = new Map<string, KeyedRow>();
    // Insert the older rows first so good-state rows overwrite on shared people.
    for (const row of (older[table] ?? []) as readonly KeyedRow[]) merged.set(row.source_key, row);
    for (const row of nextList) {
      if (inGood.has(row.source_key) || !inFailed.has(row.source_key)) {
        merged.set(row.source_key, row);
      }
    }
    const sorted = [...merged.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
    (out as Record<string, unknown>)[table] = sorted;
  }

  return out;
}

export type AdditiveCarryForward = {
  readonly state: string;
  readonly stage: StageId;
  readonly count: number;
};

/**
 * Carries forward rows or enriched fields for held additive/optional stages (`s06-contacts`,
 * `s07-money`, `s11-lean`, `s07-results`, `s08-campaign-links`, `s05-finance-reports`,
 * `s12-forms`, `s07-registration`) from the last accepted full edition for the named states,
 * while leaving all healthy stages and all other states untouched.
 */
export function applyAdditiveFallbacks(
  next: AssembledRows,
  accepted: AssembledRows,
  heldByState: ReadonlyMap<string, ReadonlySet<StageId>>,
): { readonly rows: AssembledRows; readonly carried: readonly AdditiveCarryForward[] } {
  if (heldByState.size === 0) return { rows: next, carried: [] };
  const acceptedSplit = splitEditionByState(accepted);
  const nextSplit = splitEditionByState(next);
  const out: AssembledRows = { ...next };
  const carried: AdditiveCarryForward[] = [];

  const officeKeys = new Set(next.offices.map((o) => o.source_key));
  const electionKeys = new Set(next.elections.map((e) => e.source_key));
  const personKeys = new Set(next.people.map((p) => p.source_key));
  const districtKeys = new Set(next.districts.map((d) => d.source_key));

  const statesWithStage = (stage: StageId): string[] =>
    [...heldByState.entries()]
      .filter(([, stages]) => stages.has(stage))
      .map(([state]) => state)
      .sort(byteOrder);

  const spliceTable = <T extends KeyedRow>(
    table: StateTableName,
    stage: StageId,
    adapt: (row: T) => T | null,
  ): void => {
    const affected = statesWithStage(stage);
    if (affected.length === 0) return;
    const affectedSet = new Set(affected);
    const inAffected = new Set<string>();
    const inOther = new Set<string>();
    for (const [state, list] of nextSplit.get(table) ?? []) {
      for (const row of list) {
        if (affectedSet.has(state)) inAffected.add(row.source_key);
        else inOther.add(row.source_key);
      }
    }
    const merged = new Map<string, KeyedRow>();
    for (const state of affected) {
      let count = 0;
      for (const raw of (acceptedSplit.get(table)?.get(state) ?? []) as unknown as readonly T[]) {
        const adapted = adapt(raw);
        if (adapted !== null) {
          merged.set(adapted.source_key, adapted);
          count += 1;
        }
      }
      carried.push({ state, stage, count });
    }
    for (const row of (out[table] ?? []) as readonly KeyedRow[]) {
      if (inOther.has(row.source_key) || !inAffected.has(row.source_key)) {
        merged.set(row.source_key, row);
      }
    }
    (out as Record<string, unknown>)[table] = [...merged.values()].sort((a, b) =>
      byteOrder(a.source_key, b.source_key),
    );
  };

  spliceTable<BResult>('results', 's07-results', (row) => {
    if (!officeKeys.has(row.office_key)) return null;
    if (row.election_key !== null && !electionKeys.has(row.election_key)) {
      return { ...row, election_key: null };
    }
    return row;
  });
  spliceTable<BCampaignLink>('campaign_links', 's08-campaign-links', (row) =>
    personKeys.has(row.subject_key) ? row : null,
  );
  spliceTable<BFinanceReportDeadline>(
    'finance_report_deadlines',
    's05-finance-reports',
    (row) => row,
  );
  spliceTable<BContactPoint>('contact_points', 's06-contacts', (row) => row);
  spliceTable<BForm>('forms', 's12-forms', (row) => row);
  spliceTable<BDistrictRegistration>('district_registrations', 's07-registration', (row) =>
    districtKeys.has(row.district_key) ? row : null,
  );

  // s07-money enriches officeholder cash fields rather than owning a separate table.
  const moneyStates = statesWithStage('s07-money');
  if (moneyStates.length > 0) {
    const holderByKey = new Map<string, { state: string; row: BOfficeholder }>();
    const counts = new Map<string, number>(moneyStates.map((st) => [st, 0]));
    for (const state of moneyStates) {
      for (const row of (acceptedSplit.get('officeholders')?.get(state) ??
        []) as unknown as readonly BOfficeholder[]) {
        if (row.cash_on_hand_cents !== null) {
          holderByKey.set(row.source_key, { state, row });
        }
      }
    }
    out.officeholders = out.officeholders.map((holder) => {
      if (holder.cash_on_hand_cents !== null) return holder;
      const prior = holderByKey.get(holder.source_key);
      if (prior === undefined) return holder;
      counts.set(prior.state, (counts.get(prior.state) ?? 0) + 1);
      const cashMeta = prior.row.field_meta['cash_on_hand_cents'];
      return {
        ...holder,
        cash_on_hand_cents: prior.row.cash_on_hand_cents,
        cash_as_of: prior.row.cash_as_of,
        cash_source_url: prior.row.cash_source_url,
        field_meta:
          cashMeta === undefined
            ? holder.field_meta
            : { ...holder.field_meta, cash_on_hand_cents: cashMeta },
      };
    });
    for (const state of moneyStates) {
      carried.push({ state, stage: 's07-money', count: counts.get(state) ?? 0 });
    }
  }

  // s11-lean enriches district lean fields rather than owning a separate table.
  const leanStates = statesWithStage('s11-lean');
  if (leanStates.length > 0) {
    const distByKey = new Map<string, { state: string; row: BDistrict }>();
    const counts = new Map<string, number>(leanStates.map((st) => [st, 0]));
    for (const state of leanStates) {
      for (const row of (acceptedSplit.get('districts')?.get(state) ??
        []) as unknown as readonly BDistrict[]) {
        if (row.lean !== null) {
          distByKey.set(row.source_key, { state, row });
        }
      }
    }
    out.districts = out.districts.map((dist) => {
      if (dist.lean !== null) return dist;
      const prior = distByKey.get(dist.source_key);
      if (prior === undefined) return dist;
      counts.set(prior.state, (counts.get(prior.state) ?? 0) + 1);
      const leanMeta = prior.row.field_meta['lean'];
      return {
        ...dist,
        lean: prior.row.lean,
        lean_basis: prior.row.lean_basis,
        field_meta:
          leanMeta === undefined ? dist.field_meta : { ...dist.field_meta, lean: leanMeta },
      };
    });
    for (const state of leanStates) {
      carried.push({ state, stage: 's11-lean', count: counts.get(state) ?? 0 });
    }
  }

  return { rows: out, carried };
}

// --- Loading the last accepted full edition from the bucket ---

/**
 * Returns the version of the last known accepted full edition reported by `currentLoads`, or null.
 * Allows falling back to the last accepted edition even when the load receipt is older than the
 * freshness window (`stale`) so a missed worker poll never stops an entire edition.
 */
export function acceptedFullVersion(loads: LoadStatusResult | null): string | null {
  if (
    loads === null ||
    (loads.status !== 'ok' && loads.status !== 'stale') ||
    loads.report === null
  ) {
    return null;
  }
  const active = loads.report.loads.find((row) => row.kind === 'full')?.active;
  return active !== null && active !== undefined && active.version !== '' ? active.version : null;
}

export type AcceptedEdition = {
  readonly version: string;
  readonly manifest: BundleManifest;
  readonly rows: AssembledRows;
  readonly filings: readonly BFiling[];
  readonly electorContests: readonly BElectorContest[];
  readonly geometry: ReadonlyMap<string, readonly BGeometry[]>;
  readonly photoAssets: ReadonlyMap<string, AssetRow>;
};

export type AcceptedEditionResult =
  | { readonly ok: true; readonly edition: AcceptedEdition }
  | { readonly ok: false; readonly reason: string };

function resolveBundleManifestFileKey(manifestKey: string, relPath: string): string | null {
  let key: string;
  try {
    key = resolveManifestPath(manifestKey, relPath);
  } catch {
    return null;
  }
  return key.startsWith('bundles/') ? key : null;
}

async function readVerifiedBundleRows<T>(
  bucket: DataBucket,
  version: string,
  manifest: BundleManifest,
  name: string,
  schema: z.ZodType<T>,
  keep: (row: T) => boolean = () => true,
): Promise<T[] | null> {
  const entries = manifest.files.filter((file) => file.name === name);
  if (entries.length === 0) return [];
  const manifestKey = bucketKeys.bundleFile(version, MANIFEST_FILE);
  const out: T[] = [];
  for (const entry of entries) {
    const key = resolveBundleManifestFileKey(manifestKey, entry.path);
    if (key === null) return null;
    const bytes = await bucket.getBytes(key);
    if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
      return null;
    }
    try {
      for await (const row of readNdjsonGz(Readable.from([Buffer.from(bytes)]), schema)) {
        if (keep(row)) out.push(row);
      }
    } catch {
      return null;
    }
  }
  return out;
}

/**
 * Loads and SHA-256 verifies the rows, filings and geometry of `statesNeeded` in the last accepted full
 * edition, and photo asset metadata, so failed states can fall back cleanly. Every file is read whole
 * and a row of another state is let go at once: of those only the keys of the people in office stay,
 * until the people are read. A person with no seat in any state is kept, for the history may name them (`stillUnseated`).
 */
export async function readAcceptedEdition(
  ctx: Pick<RunContext, 'bucket'>,
  version: string,
  statesNeeded: ReadonlySet<string>,
): Promise<AcceptedEditionResult> {
  let manifest: BundleManifest | null;
  try {
    manifest = await ctx.bucket.getJson(
      bucketKeys.bundleFile(version, MANIFEST_FILE),
      BundleManifestSchema,
    );
  } catch {
    return { ok: false, reason: 'accepted_manifest_unreadable' };
  }
  if (manifest === null || manifest.kind !== 'full') {
    return { ok: false, reason: 'accepted_manifest_missing' };
  }
  const availableStates = new Set(manifest.states);
  for (const state of statesNeeded) {
    // The manifest names the states only; the nation is looked for among the rows.
    if (state !== NATION_STATE && !availableStates.has(state)) {
      return { ok: false, reason: `accepted_missing_state:${state}` };
    }
  }

  const rows = emptyRows();
  const unverified: string[] = [];
  /** Reads a file into `rows`, and answers the keys of the rows kept. */
  const read = async <K extends StateTableName>(
    table: K,
    schema: z.ZodType<StateRow<K>>,
    keep: (row: StateRow<K>) => boolean,
  ): Promise<ReadonlySet<string>> => {
    if (unverified.length > 0) return new Set();
    const list = await readVerifiedBundleRows(ctx.bucket, version, manifest, table, schema, keep);
    if (list === null) unverified.push(table);
    (rows as Record<string, unknown>)[table] = list ?? [];
    return new Set((list ?? []).map((row) => row.source_key));
  };
  const ofState = (row: { readonly state: string }) => statesNeeded.has(row.state);
  // Each file after those its rows are known by, and the people after all that seat them.
  const units = await read('jurisdictions', BJurisdictionSchema, ofState);
  const drawn = await read('districts', BDistrictSchema, (row) => units.has(row.jurisdiction_key));
  const ofDistrict = (row: { readonly district_key: string }) => drawn.has(row.district_key);
  await read('district_fallbacks', BDistrictFallbackSchema, ofDistrict);
  await read('district_registrations', BDistrictRegistrationSchema, ofDistrict);
  const offices = await read('offices', BOfficeSchema, (row) => units.has(row.jurisdiction_key));
  const ofOffice = (row: { readonly office_key: string }) => offices.has(row.office_key);
  await read('office_powers', BOfficePowerSchema, ofOffice);
  await read('office_pay_years', BOfficePayYearSchema, ofOffice);
  const elections = await read('elections', BElectionSchema, ofOffice);
  await read('filing_tracks', BFilingTrackSchema, (row) => elections.has(row.election_key));
  await read('results', BResultSchema, ofOffice);
  await read('forms', BFormSchema, ofState);
  await read('finance_report_deadlines', BFinanceReportDeadlineSchema, ofState);
  const seated = new Set<string>();
  const seatedElsewhere = new Set<string>();
  const seats = (person: string, here: boolean): boolean => {
    (here ? seated : seatedElsewhere).add(person);
    return here;
  };
  await read('officeholders', BOfficeholderSchema, (row) => seats(row.person_key, ofOffice(row)));
  const committees = await read('legislative_committees', BLegislativeCommitteeSchema, ofState);
  await read('committee_memberships', BCommitteeMembershipSchema, (row) =>
    seats(row.person_key, committees.has(row.committee_key)),
  );
  const people = await read(
    'people',
    BPersonSchema,
    ({ source_key: key }) => seated.has(key) || !seatedElsewhere.has(key),
  );
  await read('person_aliases', BPersonAliasSchema, (row) => people.has(row.person_key));
  await read('campaign_links', BCampaignLinkSchema, (row) => people.has(row.subject_key));
  await read('contact_points', BContactPointSchema, (row) => {
    if (row.owner_kind === 'office') return offices.has(row.owner_key);
    if (row.owner_kind === 'unit') return units.has(row.owner_key);
    const sep = row.owner_key.indexOf('|');
    return sep !== -1 && units.has(row.owner_key.slice(0, sep));
  });
  if (unverified.length > 0) {
    return { ok: false, reason: `accepted_file_unverified:${unverified.join(',')}` };
  }
  if (
    statesNeeded.has(NATION_STATE) &&
    !rows.jurisdictions.some((row) => row.source_key === NATION_KEY)
  ) {
    return { ok: false, reason: `accepted_missing_state:${NATION_STATE}` };
  }
  const filings = await readVerifiedBundleRows(
    ctx.bucket,
    version,
    manifest,
    'filings',
    BFilingSchema,
    ofState,
  );
  if (filings === null) return { ok: false, reason: 'accepted_file_unverified:filings' };
  const electorContests = await readVerifiedBundleRows(
    ctx.bucket,
    version,
    manifest,
    'elector_contests',
    BElectorContestSchema,
  );
  if (electorContests === null) {
    return { ok: false, reason: 'accepted_file_unverified:elector_contests' };
  }

  const geometry = new Map<string, readonly BGeometry[]>();
  if (manifest.geometry_version !== null) {
    const geomManifestKey = bucketKeys.bundleFile(manifest.geometry_version, MANIFEST_FILE);
    let geomManifest: BundleManifest | null;
    try {
      geomManifest = await ctx.bucket.getJson(geomManifestKey, BundleManifestSchema);
    } catch {
      return { ok: false, reason: 'accepted_geometry_manifest_unreadable' };
    }
    if (geomManifest === null) {
      return { ok: false, reason: 'accepted_geometry_manifest_missing' };
    }
    for (const state of statesNeeded) {
      const entry = geomManifest.files.find((f) => f.name === 'geometry' && f.state === state);
      if (entry === undefined) continue;
      const key = resolveBundleManifestFileKey(geomManifestKey, entry.path);
      if (key === null) {
        return { ok: false, reason: `accepted_geometry_unverified:${state}` };
      }
      const bytes = await ctx.bucket.getBytes(key);
      if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
        return { ok: false, reason: `accepted_geometry_unverified:${state}` };
      }
      const list: BGeometry[] = [];
      try {
        for await (const row of readNdjsonGz(
          Readable.from([Buffer.from(bytes)]),
          BGeometrySchema,
        )) {
          list.push(row);
        }
      } catch {
        return { ok: false, reason: `accepted_geometry_unverified:${state}` };
      }
      geometry.set(state, list);
    }
  }

  const photoAssets = new Map<string, AssetRow>();
  for (const asset of manifest.assets) {
    if (asset.kind !== 'photo') continue;
    const path = asset.path.startsWith('../../') ? asset.path.slice('../../'.length) : asset.path;
    photoAssets.set(path, {
      path,
      sha256: asset.sha256,
      bytes: asset.bytes,
      width: 1,
      height: 1,
      content_type: 'image/jpeg',
    });
  }

  return {
    ok: true,
    edition: { version, manifest, rows, filings, electorContests, geometry, photoAssets },
  };
}
