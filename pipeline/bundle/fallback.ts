// Per-state bundle fallback: when a state still fails checks after in-job calendar recovery,
// replace only that state's rows with its rows from the last accepted full edition so the other
// states publish fresh data. Refuses the edition only if more than MAX_FALLBACK_STATES states fall
// back; a single state falling back for MAX_CONSECUTIVE_FALLBACK_DAYS consecutive days raises an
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
  BCommitteeMembership,
  BContactPoint,
  BDistrict,
  BDistrictFallback,
  BDistrictRegistration,
  BElection,
  BElectorContest,
  BFiling,
  BFilingTrack,
  BFinanceReportDeadline,
  BForm,
  BGeometry,
  BJurisdiction,
  BLegislativeCommittee,
  BOffice,
  BOfficePayYear,
  BOfficePower,
  BOfficeholder,
  BPerson,
  BPersonAlias,
  BResult,
  BundleManifest,
} from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext, StageId } from '../lib/runner.ts';
import { emptyRows } from './assemble.ts';
import type { AssembledRows } from './assemble.ts';
import type { AssetRow } from './inputs.ts';
import type { LoadStatusResult } from './load-status.ts';

/** Refuse the full edition when strictly more than this many states fall back in one run. */
export const MAX_FALLBACK_STATES = 10;

/** Raise a consecutive-fallback alarm when any single state falls back for this many days in a row. */
export const MAX_CONSECUTIVE_FALLBACK_DAYS = 3;

/** Bucket key storing active per-state consecutive fallback streaks. */
export const STATE_FALLBACK_HISTORY_KEY = 'pipeline-state/bundle/state-fallbacks.json';

const MANIFEST_FILE = 'manifest.json';
const MS_PER_DAY = 86_400_000;

export const StateFallbackEntrySchema = z.strictObject({
  first_day: IsoDateSchema,
  last_day: IsoDateSchema,
  consecutive_days: z.int().min(1),
  reasons: z.array(z.string().min(1).max(200)).max(20),
});

export const StateFallbackHistorySchema = z.strictObject({
  states: z.record(StateCodeSchema, StateFallbackEntrySchema),
});
export type StateFallbackHistory = z.infer<typeof StateFallbackHistorySchema>;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function dayDiff(earlier: string, later: string): number {
  return Math.round(
    (Date.parse(`${later}T00:00:00.000Z`) - Date.parse(`${earlier}T00:00:00.000Z`)) / MS_PER_DAY,
  );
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

/** Persists active fallback streaks; states not currently falling back are cleared. */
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
  readonly streaks: ReadonlyMap<string, number>;
  readonly nextHistory: StateFallbackHistory;
};

/**
 * Evaluates whether the set of failing states is eligible for fallback on `today`.
 * Refuses the full edition only if `failedStates.size > MAX_FALLBACK_STATES`; any state reaching
 * `MAX_CONSECUTIVE_FALLBACK_DAYS` consecutive days is reported in `exceededStates` as a warning
 * alarm while still allowing per-state fallback for the rest of the country.
 */
export function evaluateFallbackPolicy(
  history: StateFallbackHistory,
  failedStates: ReadonlyMap<string, readonly string[]>,
  today: string,
): FallbackPolicyDecision {
  const streaks = new Map<string, number>();
  const nextStates: StateFallbackHistory['states'] = {};
  const exceededStates: string[] = [];

  for (const state of [...failedStates.keys()].sort(byteOrder)) {
    const reasons = [...new Set(failedStates.get(state) ?? [])].sort(byteOrder).slice(0, 20);
    const prev = history.states[state];
    let firstDay = today;
    let consecutiveDays = 1;
    if (prev !== undefined) {
      const diff = dayDiff(prev.last_day, today);
      if (diff === 0) {
        firstDay = prev.first_day;
        consecutiveDays = prev.consecutive_days;
      } else if (diff === 1) {
        firstDay = prev.first_day;
        consecutiveDays = prev.consecutive_days + 1;
      }
    }
    streaks.set(state, consecutiveDays);
    nextStates[state] = {
      first_day: firstDay,
      last_day: today,
      consecutive_days: consecutiveDays,
      reasons: reasons.length > 0 ? reasons : ['check_failed'],
    };
    if (consecutiveDays >= MAX_CONSECUTIVE_FALLBACK_DAYS) {
      exceededStates.push(state);
    }
  }

  const tooManyStates = failedStates.size > MAX_FALLBACK_STATES;
  return {
    allowed: !tooManyStates,
    tooManyStates,
    exceededStates,
    streaks,
    nextHistory: { states: nextStates },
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

/**
 * Replaces every row belonging to `failedStates` in `next` with the corresponding rows from
 * `accepted`, preserving all other states' fresh rows. When a person holds offices in both a
 * failed state and a good state, the good state's copy wins.
 */
export function applyStateFallbacks(
  next: AssembledRows,
  accepted: AssembledRows,
  failedStates: ReadonlySet<string>,
): AssembledRows {
  if (failedStates.size === 0) return next;
  const acceptedSplit = splitEditionByState(accepted);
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
    // Insert accepted rows for failed states first so good-state rows overwrite on shared people.
    for (const state of [...failedStates].sort(byteOrder)) {
      for (const row of acceptedSplit.get(table)?.get(state) ?? []) {
        merged.set(row.source_key, row);
      }
    }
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

async function readVerifiedBundleRows<T>(
  bucket: DataBucket,
  version: string,
  manifest: BundleManifest,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[] | null> {
  const entries = manifest.files.filter((file) => file.name === name);
  if (entries.length === 0) return [];
  const out: T[] = [];
  for (const entry of entries) {
    const bytes = await bucket.getBytes(bucketKeys.bundleFile(version, entry.path));
    if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
      return null;
    }
    try {
      for await (const row of readNdjsonGz(Readable.from([Buffer.from(bytes)]), schema)) {
        out.push(row);
      }
    } catch {
      return null;
    }
  }
  return out;
}

/**
 * Loads and SHA-256 verifies the last accepted full edition's rows, geometry for `statesNeeded`,
 * and photo asset metadata so failed states can fall back cleanly.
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
    if (state === 'US') continue;
    if (!availableStates.has(state)) {
      return { ok: false, reason: `accepted_missing_state:${state}` };
    }
  }

  const rows = emptyRows();
  const loaders: readonly (readonly [string, z.ZodType, (list: unknown[]) => void])[] = [
    ['jurisdictions', BJurisdictionSchema, (l) => (rows.jurisdictions = l as BJurisdiction[])],
    ['districts', BDistrictSchema, (l) => (rows.districts = l as BDistrict[])],
    [
      'district_fallbacks',
      BDistrictFallbackSchema,
      (l) => (rows.district_fallbacks = l as BDistrictFallback[]),
    ],
    [
      'district_registrations',
      BDistrictRegistrationSchema,
      (l) => (rows.district_registrations = l as BDistrictRegistration[]),
    ],
    ['offices', BOfficeSchema, (l) => (rows.offices = l as BOffice[])],
    ['office_powers', BOfficePowerSchema, (l) => (rows.office_powers = l as BOfficePower[])],
    [
      'office_pay_years',
      BOfficePayYearSchema,
      (l) => (rows.office_pay_years = l as BOfficePayYear[]),
    ],
    ['elections', BElectionSchema, (l) => (rows.elections = l as BElection[])],
    ['filing_tracks', BFilingTrackSchema, (l) => (rows.filing_tracks = l as BFilingTrack[])],
    ['results', BResultSchema, (l) => (rows.results = l as BResult[])],
    ['people', BPersonSchema, (l) => (rows.people = l as BPerson[])],
    ['person_aliases', BPersonAliasSchema, (l) => (rows.person_aliases = l as BPersonAlias[])],
    ['officeholders', BOfficeholderSchema, (l) => (rows.officeholders = l as BOfficeholder[])],
    ['forms', BFormSchema, (l) => (rows.forms = l as BForm[])],
    [
      'finance_report_deadlines',
      BFinanceReportDeadlineSchema,
      (l) => (rows.finance_report_deadlines = l as BFinanceReportDeadline[]),
    ],
    ['campaign_links', BCampaignLinkSchema, (l) => (rows.campaign_links = l as BCampaignLink[])],
    [
      'legislative_committees',
      BLegislativeCommitteeSchema,
      (l) => (rows.legislative_committees = l as BLegislativeCommittee[]),
    ],
    [
      'committee_memberships',
      BCommitteeMembershipSchema,
      (l) => (rows.committee_memberships = l as BCommitteeMembership[]),
    ],
    ['contact_points', BContactPointSchema, (l) => (rows.contact_points = l as BContactPoint[])],
  ];

  for (const [name, schema, assign] of loaders) {
    const loaded = await readVerifiedBundleRows(ctx.bucket, version, manifest, name, schema);
    if (loaded === null) return { ok: false, reason: `accepted_file_unverified:${name}` };
    assign(loaded);
  }
  const filings = await readVerifiedBundleRows(
    ctx.bucket,
    version,
    manifest,
    'filings',
    BFilingSchema,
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
    let geomManifest: BundleManifest | null;
    try {
      geomManifest = await ctx.bucket.getJson(
        bucketKeys.bundleFile(manifest.geometry_version, MANIFEST_FILE),
        BundleManifestSchema,
      );
    } catch {
      return { ok: false, reason: 'accepted_geometry_manifest_unreadable' };
    }
    if (geomManifest === null) {
      return { ok: false, reason: 'accepted_geometry_manifest_missing' };
    }
    for (const state of statesNeeded) {
      const entry = geomManifest.files.find((f) => f.name === 'geometry' && f.state === state);
      if (entry === undefined) continue;
      const bytes = await ctx.bucket.getBytes(
        bucketKeys.bundleFile(manifest.geometry_version, entry.path),
      );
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
