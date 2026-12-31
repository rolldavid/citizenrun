// Sharded daily planning, publisher leasing, per-form checkpointing, and reconciliation for
// filing forms collection. Preserves daily coverage by partitioning due states across shards
// by observed runtime and shared publisher host rather than demoting all forms to weekly.
import { BFormSchema, IsoDateSchema, IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { FormStateRecordSchema, formsDueWeekly, readFormsState } from './collect.ts';
import type { FormEntry, FormStateRecord } from './collect.ts';
import { FORM_ID } from './field-map.ts';
import { planListPageWatches } from './list-watch.ts';
import type { FormListWatchCsvRow, PlannedListPageWatch } from './list-watch.ts';
import { FormAccessSchema } from './recovery.ts';

/** Upper bound on concurrent form shards in CI (within GitHub's 20-job concurrency budget). */
export const MAX_FORMS_SHARDS = 12;
/** Default estimated seconds per form when no prior duration observation exists. */
export const DEFAULT_SECONDS_PER_FORM = 35;
/** Default publisher lease TTL (minutes): long enough for one shard, short enough to reclaim. */
export const DEFAULT_PUBLISHER_LEASE_MS = 90 * 60_000;

const SAFE_PLAN_ID = /^[A-Za-z0-9-]{1,64}$/;
const HOST_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

export function publisherHostOf(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

/**
 * Only explicitly low-urgency forms (such as held/past-edition/online-only/issued-on-request
 * entries or entries explicitly flagged low urgency with no imminent close) may rotate weekly.
 * Ordinary active downloadable forms remain on daily coverage.
 */
export function isLowerUrgencyForm(
  entry: FormEntry,
  opts: { readonly explicitLowUrgency?: boolean; readonly closesWithinDays?: number | null } = {},
): boolean {
  if (entry.distribution !== undefined || entry.past_sha256 !== undefined) {
    return true;
  }
  if (opts.explicitLowUrgency === true) {
    return opts.closesWithinDays === null || opts.closesWithinDays === undefined
      ? true
      : opts.closesWithinDays > 30;
  }
  return false;
}

export type PlannedFormWork = {
  readonly state: string;
  readonly entries: readonly FormEntry[];
  /** Observed duration of the state's last run in seconds, if known. */
  readonly observedSeconds?: number | null;
  /** Earliest upcoming filing window open date (YYYY-MM-DD) for this state, if known. */
  readonly nearestOpenOn?: string | null;
  /** Earliest upcoming filing close date (YYYY-MM-DD) for this state, if known. */
  readonly nearestCloseOn?: string | null;
  /** Oldest unfinished/last checked instant across the state's forms (null = never checked). */
  readonly oldestCheckedAt?: string | null;
  /** Explicit per-form low-urgency flags (only those entries may rotate weekly). */
  readonly lowUrgencyFormIds?: ReadonlySet<string>;
};

/**
 * Plans list-page watch checks from `PlannedFormWork` entries carrying `list_page_url` (plus any
 * optional CSV watch rows), switching automatically from weekly to daily 30 days before opening
 * through window close.
 */
export function planFormListWatches(
  work: readonly PlannedFormWork[],
  opts: {
    readonly today: string;
    readonly csvRows?: readonly FormListWatchCsvRow[];
    readonly lastCheckedByUrl?: ReadonlyMap<string, string | null>;
  },
): PlannedListPageWatch[] {
  const entries = work.flatMap((item) =>
    item.entries.map((entry) => ({
      state: item.state,
      entry,
      windowOpensOn: item.nearestOpenOn ?? null,
      windowClosesOn: item.nearestCloseOn ?? null,
    })),
  );
  return planListPageWatches({
    today: opts.today,
    entries,
    ...(opts.csvRows !== undefined ? { csvRows: opts.csvRows } : {}),
    ...(opts.lastCheckedByUrl !== undefined ? { lastCheckedByUrl: opts.lastCheckedByUrl } : {}),
  });
}

export const FormsShardSchema = z.strictObject({
  index: z.int().min(0),
  states: z.array(StateCodeSchema).min(1),
  publishers: z.array(z.string().regex(HOST_PATTERN)),
  estimated_seconds: z.int().min(1),
  form_ids_by_state: z.record(StateCodeSchema, z.array(z.string().regex(FORM_ID))),
  nearest_close_on: IsoDateSchema.nullable(),
  oldest_checked_at: IsoInstantSchema.nullable(),
});
export type FormsShard = z.infer<typeof FormsShardSchema>;

export const FormsPlanSchema = z.strictObject({
  version: z.literal(1),
  plan_id: z.string().regex(SAFE_PLAN_ID),
  day: IsoDateSchema,
  created_at: IsoInstantSchema,
  cadence: z.enum(['daily', 'weekly']),
  states: z.array(StateCodeSchema),
  total_forms: z.int().min(0),
  shards: z.array(FormsShardSchema),
  deferred_low_urgency: z.array(
    z.strictObject({
      state: StateCodeSchema,
      form_id: z.string().regex(FORM_ID),
      reason: z.literal('weekly_low_urgency_rotation'),
    }),
  ),
});
export type FormsPlan = z.infer<typeof FormsPlanSchema>;

type PublisherGroup = {
  readonly states: string[];
  readonly publishers: string[];
  readonly formIdsByState: Record<string, string[]>;
  readonly estimatedSeconds: number;
  readonly nearestCloseOn: string | null;
  readonly oldestCheckedAt: string | null;
  readonly hasNeverChecked: boolean;
};

/**
 * Orders entries within a state so oldest unfinished (never checked first, then oldest checked_at)
 * and nearest closing forms run before recently checked forms.
 */
export function orderFormEntries(
  entries: readonly FormEntry[],
  previous: ReadonlyMap<string, FormStateRecord>,
  closeByFormId: ReadonlyMap<string, string | null> = new Map(),
): FormEntry[] {
  return [...entries].sort((a, b) => {
    const recA = previous.get(a.id);
    const recB = previous.get(b.id);
    const unfinishedA = recA === undefined || recA.checked_at === null ? 0 : 1;
    const unfinishedB = recB === undefined || recB.checked_at === null ? 0 : 1;
    if (unfinishedA !== unfinishedB) return unfinishedA - unfinishedB;
    const closeA = closeByFormId.get(a.id) ?? null;
    const closeB = closeByFormId.get(b.id) ?? null;
    if (closeA !== closeB) {
      if (closeA === null) return 1;
      if (closeB === null) return -1;
      return byteOrder(closeA, closeB);
    }
    const checkedA = recA?.checked_at ?? '';
    const checkedB = recB?.checked_at ?? '';
    if (checkedA !== checkedB) return byteOrder(checkedA, checkedB);
    return byteOrder(a.id, b.id);
  });
}

function daysUntil(today: string, date: string | null | undefined): number | null {
  if (!date) return null;
  const diff = Date.parse(`${date}T00:00:00.000Z`) - Date.parse(`${today}T00:00:00.000Z`);
  return Number.isFinite(diff) ? Math.floor(diff / 86_400_000) : null;
}

/**
 * Partitions due states across shards by shared publisher host and observed runtime.
 * - States sharing a publisher host are always assigned to the same shard so host pacing holds
 *   without cross-shard contention.
 * - Daily coverage is preserved for all ordinary forms; only explicitly low-urgency forms may
 *   rotate weekly when `allowLowUrgencyWeeklyRotation` is enabled.
 * - Within and across shards, oldest unfinished & nearest closing groups are placed first.
 */
export function planFormShards(
  work: readonly PlannedFormWork[],
  opts: {
    readonly planId: string;
    readonly day: string;
    readonly now: Date;
    readonly maxShards?: number;
    readonly cadence?: 'daily' | 'weekly';
    readonly allowLowUrgencyWeeklyRotation?: boolean;
  },
): FormsPlan {
  const maxShards = Math.max(1, Math.min(MAX_FORMS_SHARDS, opts.maxShards ?? MAX_FORMS_SHARDS));
  const cadence = opts.cadence ?? 'daily';
  const rotateLowUrgency = opts.allowLowUrgencyWeeklyRotation ?? true;

  const activeByState = new Map<
    string,
    {
      readonly formIds: string[];
      readonly publishers: Set<string>;
      readonly estimatedSeconds: number;
      readonly nearestCloseOn: string | null;
      readonly oldestCheckedAt: string | null;
      readonly hasNeverChecked: boolean;
    }
  >();
  const deferredLowUrgency: {
    state: string;
    form_id: string;
    reason: 'weekly_low_urgency_rotation';
  }[] = [];

  for (const item of [...work].sort((a, b) => byteOrder(a.state, b.state))) {
    const closeDays = daysUntil(opts.day, item.nearestCloseOn);
    const weeklyDue = formsDueWeekly(item.state, opts.day);
    const dueEntries: FormEntry[] = [];
    for (const entry of item.entries) {
      const lowUrgency = isLowerUrgencyForm(entry, {
        explicitLowUrgency: item.lowUrgencyFormIds?.has(entry.id) ?? false,
        closesWithinDays: closeDays,
      });
      if (cadence === 'daily' && rotateLowUrgency && lowUrgency && !weeklyDue) {
        deferredLowUrgency.push({
          state: item.state,
          form_id: entry.id,
          reason: 'weekly_low_urgency_rotation',
        });
        continue;
      }
      dueEntries.push(entry);
    }
    if (dueEntries.length === 0) continue;
    const publishers = new Set(dueEntries.map((entry) => publisherHostOf(entry.source_url)));
    const observed =
      item.observedSeconds !== null &&
      item.observedSeconds !== undefined &&
      Number.isFinite(item.observedSeconds) &&
      item.observedSeconds > 0
        ? Math.ceil(item.observedSeconds)
        : Math.max(1, dueEntries.length * DEFAULT_SECONDS_PER_FORM);
    activeByState.set(item.state, {
      formIds: dueEntries.map((entry) => entry.id),
      publishers,
      estimatedSeconds: observed,
      nearestCloseOn: item.nearestCloseOn ?? null,
      oldestCheckedAt: item.oldestCheckedAt ?? null,
      hasNeverChecked: item.oldestCheckedAt === null || item.oldestCheckedAt === undefined,
    });
  }

  const states = [...activeByState.keys()].sort(byteOrder);
  if (states.length === 0) {
    return FormsPlanSchema.parse({
      version: 1,
      plan_id: opts.planId,
      day: opts.day,
      created_at: opts.now.toISOString(),
      cadence,
      states: [],
      total_forms: 0,
      shards: [],
      deferred_low_urgency: deferredLowUrgency,
    });
  }

  // Union-find states that share any publisher host so one publisher stays on one shard.
  const parent = new Map(states.map((state) => [state, state]));
  const find = (state: string): string => {
    let root = state;
    while (parent.get(root) !== root) root = parent.get(root) ?? root;
    parent.set(state, root);
    return root;
  };
  const ownerByHost = new Map<string, string>();
  for (const state of states) {
    const info = activeByState.get(state);
    if (!info) continue;
    for (const host of info.publishers) {
      const first = ownerByHost.get(host);
      if (first === undefined) {
        ownerByHost.set(host, state);
        continue;
      }
      const [a, b] = [find(first), find(state)].sort(byteOrder);
      if (a !== undefined && b !== undefined && a !== b) parent.set(b, a);
    }
  }

  const grouped = new Map<string, string[]>();
  for (const state of states) {
    const root = find(state);
    grouped.set(root, [...(grouped.get(root) ?? []), state]);
  }

  const groups: PublisherGroup[] = [...grouped.values()].map((groupStates) => {
    const publishers = new Set<string>();
    const formIdsByState: Record<string, string[]> = {};
    let estimatedSeconds = 0;
    let nearestCloseOn: string | null = null;
    let oldestCheckedAt: string | null = null;
    let hasNeverChecked = false;

    // Order states inside a shared-publisher group: oldest unfinished, nearest close, longest.
    const sortedStates = [...groupStates].sort((a, b) => {
      const ia = activeByState.get(a);
      const ib = activeByState.get(b);
      if (!ia || !ib) return byteOrder(a, b);
      if (ia.hasNeverChecked !== ib.hasNeverChecked) return ia.hasNeverChecked ? -1 : 1;
      if (ia.nearestCloseOn !== ib.nearestCloseOn) {
        if (ia.nearestCloseOn === null) return 1;
        if (ib.nearestCloseOn === null) return -1;
        return byteOrder(ia.nearestCloseOn, ib.nearestCloseOn);
      }
      if (ia.oldestCheckedAt !== ib.oldestCheckedAt) {
        if (ia.oldestCheckedAt === null) return -1;
        if (ib.oldestCheckedAt === null) return 1;
        return byteOrder(ia.oldestCheckedAt, ib.oldestCheckedAt);
      }
      return ib.estimatedSeconds - ia.estimatedSeconds || byteOrder(a, b);
    });

    for (const st of sortedStates) {
      const info = activeByState.get(st);
      if (!info) continue;
      for (const h of info.publishers) publishers.add(h);
      formIdsByState[st] = [...info.formIds];
      estimatedSeconds += info.estimatedSeconds;
      if (info.hasNeverChecked) hasNeverChecked = true;
      if (
        info.nearestCloseOn !== null &&
        (nearestCloseOn === null || info.nearestCloseOn < nearestCloseOn)
      ) {
        nearestCloseOn = info.nearestCloseOn;
      }
      if (
        info.oldestCheckedAt !== null &&
        (oldestCheckedAt === null || info.oldestCheckedAt < oldestCheckedAt)
      ) {
        oldestCheckedAt = info.oldestCheckedAt;
      }
    }

    return {
      states: sortedStates,
      publishers: [...publishers].sort(byteOrder),
      formIdsByState,
      estimatedSeconds: Math.max(1, estimatedSeconds),
      nearestCloseOn,
      oldestCheckedAt,
      hasNeverChecked,
    };
  });

  // Sort publisher groups for LPT packing: largest observed duration first, breaking ties by
  // urgency (unfinished first, nearest close first) then state code.
  const packingOrder = [...groups].sort(
    (a, b) =>
      b.estimatedSeconds - a.estimatedSeconds ||
      Number(b.hasNeverChecked) - Number(a.hasNeverChecked) ||
      compareNullableDateAsc(a.nearestCloseOn, b.nearestCloseOn) ||
      byteOrder(a.states[0] ?? '', b.states[0] ?? ''),
  );

  const shardCount = Math.min(maxShards, packingOrder.length);
  const buckets: {
    groups: PublisherGroup[];
    estimatedSeconds: number;
  }[] = Array.from({ length: shardCount }, () => ({ groups: [], estimatedSeconds: 0 }));

  for (const group of packingOrder) {
    let best = buckets[0];
    if (best === undefined) break;
    for (const candidate of buckets) {
      if (candidate.estimatedSeconds < best.estimatedSeconds) best = candidate;
    }
    best.groups.push(group);
    best.estimatedSeconds += group.estimatedSeconds;
  }

  // Order groups inside each shard by oldest unfinished & nearest close first, then order shards
  // by longest estimated runtime first so long shards start first in the CI matrix.
  const rawShards = buckets
    .filter((b) => b.groups.length > 0)
    .map((bucket) => {
      const orderedGroups = [...bucket.groups].sort(
        (a, b) =>
          Number(b.hasNeverChecked) - Number(a.hasNeverChecked) ||
          compareNullableDateAsc(a.nearestCloseOn, b.nearestCloseOn) ||
          compareNullableDateAsc(a.oldestCheckedAt, b.oldestCheckedAt) ||
          b.estimatedSeconds - a.estimatedSeconds ||
          byteOrder(a.states[0] ?? '', b.states[0] ?? ''),
      );
      const shardStates: string[] = [];
      const publishers = new Set<string>();
      const formIdsByState: Record<string, string[]> = {};
      let nearestCloseOn: string | null = null;
      let oldestCheckedAt: string | null = null;
      for (const group of orderedGroups) {
        for (const st of group.states) {
          shardStates.push(st);
          formIdsByState[st] = [...(group.formIdsByState[st] ?? [])];
        }
        for (const host of group.publishers) publishers.add(host);
        if (
          group.nearestCloseOn !== null &&
          (nearestCloseOn === null || group.nearestCloseOn < nearestCloseOn)
        ) {
          nearestCloseOn = group.nearestCloseOn;
        }
        if (
          group.oldestCheckedAt !== null &&
          (oldestCheckedAt === null || group.oldestCheckedAt < oldestCheckedAt)
        ) {
          oldestCheckedAt = group.oldestCheckedAt;
        }
      }
      return {
        states: shardStates,
        publishers: [...publishers].sort(byteOrder),
        estimated_seconds: Math.max(1, bucket.estimatedSeconds),
        form_ids_by_state: formIdsByState,
        nearest_close_on: nearestCloseOn,
        oldest_checked_at: oldestCheckedAt,
      };
    })
    .sort(
      (a, b) =>
        b.estimated_seconds - a.estimated_seconds ||
        compareNullableDateAsc(a.nearest_close_on, b.nearest_close_on) ||
        byteOrder(a.states[0] ?? '', b.states[0] ?? ''),
    );

  const shards: FormsShard[] = rawShards.map((shard, index) => ({ index, ...shard }));
  const totalForms = shards.reduce(
    (sum, shard) =>
      sum + Object.values(shard.form_ids_by_state).reduce((acc, ids) => acc + ids.length, 0),
    0,
  );
  const orderedStates = shards.flatMap((shard) => shard.states);

  return FormsPlanSchema.parse({
    version: 1,
    plan_id: opts.planId,
    day: opts.day,
    created_at: opts.now.toISOString(),
    cadence,
    states: orderedStates,
    total_forms: totalForms,
    shards,
    deferred_low_urgency: deferredLowUrgency,
  });
}

function compareNullableDateAsc(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return byteOrder(a, b);
}

export async function writeFormsPlan(bucket: DataBucket, plan: FormsPlan): Promise<void> {
  await bucket.putJson(bucketKeys.formsPlan(plan.plan_id), plan, FormsPlanSchema);
}

export async function readFormsPlan(bucket: DataBucket, planId: string): Promise<FormsPlan | null> {
  try {
    return await bucket.getJson(bucketKeys.formsPlan(planId), FormsPlanSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) return null;
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// Per-publisher lease across shards

export const PublisherLeaseSchema = z.strictObject({
  host: z.string().regex(HOST_PATTERN),
  owner: z.string().min(1).max(128),
  plan_id: z.string().regex(SAFE_PLAN_ID),
  acquired_at: IsoInstantSchema,
  expires_at: IsoInstantSchema,
});
export type PublisherLease = z.infer<typeof PublisherLeaseSchema>;

export type LeaseResult =
  | { readonly acquired: true; readonly lease: PublisherLease }
  | { readonly acquired: false; readonly holder: PublisherLease };

/**
 * Acquires a durable lease for `host` unless another non-expired owner holds it.
 * Re-entrant for the same `owner`, and reclaims expired leases automatically.
 */
export async function acquirePublisherLease(
  bucket: DataBucket,
  opts: {
    readonly host: string;
    readonly owner: string;
    readonly planId: string;
    readonly now: Date;
    readonly ttlMs?: number;
  },
): Promise<LeaseResult> {
  const normalized = opts.host.toLowerCase();
  const key = bucketKeys.formsPublisherLease(normalized);
  const existing = await bucket.readIndexFile(key, PublisherLeaseSchema);
  if (
    existing !== null &&
    existing.owner !== opts.owner &&
    Date.parse(existing.expires_at) > opts.now.getTime()
  ) {
    return { acquired: false, holder: existing };
  }
  const ttl = Math.max(60_000, opts.ttlMs ?? DEFAULT_PUBLISHER_LEASE_MS);
  const lease: PublisherLease = {
    host: normalized,
    owner: opts.owner,
    plan_id: opts.planId,
    acquired_at: opts.now.toISOString(),
    expires_at: new Date(opts.now.getTime() + ttl).toISOString(),
  };
  await bucket.putJson(key, lease, PublisherLeaseSchema);
  return { acquired: true, lease };
}

export async function releasePublisherLease(
  bucket: DataBucket,
  host: string,
  owner: string,
): Promise<void> {
  const key = bucketKeys.formsPublisherLease(host.toLowerCase());
  const existing = await bucket.readIndexFile(key, PublisherLeaseSchema);
  if (existing !== null && existing.owner === owner) {
    await bucket.delete([key]);
  }
}

// ---------------------------------------------------------------------------------------------
// Per-form checkpointing & resume

export const FormCheckpointEntrySchema = z.strictObject({
  form_id: z.string().regex(FORM_ID),
  source_url: z.string().min(1).max(2048),
  record: FormStateRecordSchema,
  check: FormAccessSchema,
  rows: z.array(BFormSchema),
  refused: z.boolean(),
  no_copy: z.boolean(),
  fillable: z.int().min(0),
  completed_at: IsoInstantSchema,
});
export type FormCheckpointEntry = z.infer<typeof FormCheckpointEntrySchema>;

export const FormCheckpointSchema = z.strictObject({
  version: z.literal(1),
  plan_id: z.string().regex(SAFE_PLAN_ID),
  state: StateCodeSchema,
  updated_at: IsoInstantSchema,
  completed_state: z.boolean(),
  entries: z.record(z.string().regex(FORM_ID), FormCheckpointEntrySchema),
});
export type FormCheckpoint = z.infer<typeof FormCheckpointSchema>;

export async function readFormCheckpoint(
  bucket: DataBucket,
  state: string,
  planId: string,
): Promise<FormCheckpoint | null> {
  try {
    return await bucket.getJson(bucketKeys.formsCheckpoint(state, planId), FormCheckpointSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) return null;
    throw error;
  }
}

export async function writeFormCheckpoint(
  bucket: DataBucket,
  checkpoint: FormCheckpoint,
): Promise<void> {
  await bucket.putJson(
    bucketKeys.formsCheckpoint(checkpoint.state, checkpoint.plan_id),
    checkpoint,
    FormCheckpointSchema,
  );
}

// ---------------------------------------------------------------------------------------------
// Reconciliation

export type MissingPlannedForm = {
  readonly state: string;
  readonly formId: string;
  readonly shard: number;
  readonly reason: 'no_state_outcome' | 'form_missing_from_run';
};

export type FormsReconciliation = {
  readonly ok: boolean;
  readonly planId: string;
  readonly plannedStates: number;
  readonly plannedForms: number;
  readonly completedForms: number;
  readonly missing: readonly MissingPlannedForm[];
  readonly incompleteShards: readonly number[];
};

/**
 * Reconciles every planned form of `plan` against the persisted state/checkpoint outcomes for the
 * run. Fails (`ok: false`) whenever any planned form lacks a recorded outcome at or after the plan's
 * creation timestamp.
 */
export async function reconcileFormsPlan(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  plan: FormsPlan,
): Promise<FormsReconciliation> {
  const missing: MissingPlannedForm[] = [];
  const incompleteShards = new Set<number>();
  let plannedForms = 0;
  let completedForms = 0;
  const planCreatedMs = Date.parse(plan.created_at);

  for (const shard of plan.shards) {
    for (const state of shard.states) {
      const expectedIds = shard.form_ids_by_state[state] ?? [];
      plannedForms += expectedIds.length;
      const [saved, checkpoint] = await Promise.all([
        readFormsState(ctx as RunContext, state),
        readFormCheckpoint(ctx.bucket, state, plan.plan_id),
      ]);
      const byId = new Map((saved?.forms ?? []).map((record) => [record.id, record]));
      const hasAnyStateData = saved !== null || checkpoint !== null;

      for (const formId of expectedIds) {
        const cp = checkpoint?.entries[formId];
        const rec = byId.get(formId);
        const cpFresh = cp !== undefined && Date.parse(cp.completed_at) >= planCreatedMs;
        const recFresh = rec !== undefined && Date.parse(rec.last_attempt_at) >= planCreatedMs;
        if (cpFresh || recFresh) {
          completedForms += 1;
        } else {
          incompleteShards.add(shard.index);
          missing.push({
            state,
            formId,
            shard: shard.index,
            reason: hasAnyStateData ? 'form_missing_from_run' : 'no_state_outcome',
          });
        }
      }
    }
  }

  return {
    ok: missing.length === 0,
    planId: plan.plan_id,
    plannedStates: plan.states.length,
    plannedForms,
    completedForms,
    missing,
    incompleteShards: [...incompleteShards].sort((a, b) => a - b),
  };
}
