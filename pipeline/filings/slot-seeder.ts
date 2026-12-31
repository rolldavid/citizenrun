// Independent daily slot seeding and missed-trigger recovery for the filings pipeline.
//
// Seeds expected business-day filing checks directly from the active source inventory (registered
// adapters plus eligible snapshot-only inputs) rather than relying on today's 09 UTC run having
// already written a plan. On every hourly tick, materializes every missed slot since the durable
// cursor — including a completely skipped 09 UTC hour or an interrupted prior day — using the
// intended slot timestamp, jurisdiction civil time zone, and calendar version. Delivers every
// overdue source strictly once per required observation, advances the cursor only after durable
// slot state is written, and records irreconstructible historical gaps explicitly.
import {
  IsoDateSchema,
  IsoInstantSchema,
  SlugSchema,
  StateCodeSchema,
  localDateTimeIn,
} from '@citizenrun/shared';
import { z } from 'zod';
import { isDue as snapshotIsDue } from '../crawlers/archiver.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { SnapshotSource } from '../lib/data-files.ts';
import type { FilingAdapter } from './types.ts';
import { DAILY_HOUR_UTC, dueThisRun } from './windows.ts';
import type { OpenWindows, ZoneResolver } from './windows.ts';

const DAY_MS = 86_400_000;
const DEFAULT_MAX_RECONSTRUCTIBLE_DAYS = 2;
const DEFAULT_ZONE = 'America/New_York';
const NATIONAL_STATE = 'US';
const SLOT_SEEDER_PREFIX = 'pipeline-state/filings/slot-seeder/';

export const SlotKindSchema = z.enum(['daily', 'hourly_window']);
export type SlotKind = z.infer<typeof SlotKindSchema>;

export const SlotStatusSchema = z.enum(['pending', 'delivered', 'completed', 'historical_gap']);
export type SlotStatus = z.infer<typeof SlotStatusSchema>;

export const HistoricalGapReasonSchema = z.enum([
  'historical_gap_irreconstructible',
  'calendar_version_missing',
]);
export type HistoricalGapReason = z.infer<typeof HistoricalGapReasonSchema>;

/** Active filing source descriptor from either the adapter registry or snapshot inventory. */
export type SlotSourceDescriptor = {
  readonly source: string;
  readonly state: string;
  readonly kind: 'adapter' | 'snapshot';
  readonly jurisdictionKey: string | null;
  readonly blocked?: boolean;
  readonly always?: boolean;
  readonly opensOn?: string;
  readonly windows?: readonly { readonly from: string; readonly to: string }[];
};

export const SeededSlotSchema = z.strictObject({
  slot_key: z.string().min(1).max(400),
  source: SlugSchema,
  state: StateCodeSchema,
  kind: z.enum(['adapter', 'snapshot']),
  jurisdiction_key: z.string().min(1).max(120).nullable(),
  slot_day: IsoDateSchema,
  slot_kind: SlotKindSchema,
  intended_slot_at: IsoInstantSchema,
  timezone: z.string().min(1).max(80),
  calendar_version: z.string().min(1).max(80),
  status: SlotStatusSchema,
  materialized_at: IsoInstantSchema,
  delivered_at: IsoInstantSchema.nullable(),
  completed_at: IsoInstantSchema.nullable(),
  delivery_count: z.int().min(0),
});
export type SeededSlot = z.infer<typeof SeededSlotSchema>;

export const HistoricalSlotGapSchema = z.strictObject({
  slot_key: z.string().min(1).max(400),
  source: SlugSchema,
  state: StateCodeSchema,
  kind: z.enum(['adapter', 'snapshot']),
  jurisdiction_key: z.string().min(1).max(120).nullable(),
  slot_day: IsoDateSchema,
  slot_kind: SlotKindSchema,
  intended_slot_at: IsoInstantSchema,
  timezone: z.string().min(1).max(80),
  calendar_version: z.string().min(1).max(80),
  recorded_at: IsoInstantSchema,
  reason: HistoricalGapReasonSchema,
});
export type HistoricalSlotGap = z.infer<typeof HistoricalSlotGapSchema>;

export const SlotCursorSchema = z.strictObject({
  version: z.literal(1),
  last_materialized_at: IsoInstantSchema,
  calendar_version: z.string().min(1).max(80),
  updated_at: IsoInstantSchema,
});
export type SlotCursor = z.infer<typeof SlotCursorSchema>;

export const SlotLedgerSchema = z.strictObject({
  version: z.literal(1),
  updated_at: IsoInstantSchema,
  slots: z.array(SeededSlotSchema),
  historical_gaps: z.array(HistoricalSlotGapSchema),
});
export type SlotLedger = z.infer<typeof SlotLedgerSchema>;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** `pipeline-state/filings/slot-seeder/cursor.json`. */
export function slotCursorKey(): string {
  return `${SLOT_SEEDER_PREFIX}cursor.json`;
}

/** `pipeline-state/filings/slot-seeder/ledger.json`. */
export function slotLedgerKey(): string {
  return `${SLOT_SEEDER_PREFIX}ledger.json`;
}

/** Builds a deterministic identity key for one required observation slot. */
export function buildSlotKey(input: {
  readonly source: string;
  readonly state: string;
  readonly jurisdictionKey: string | null;
  readonly slotDay: string;
  readonly slotKind: SlotKind;
  readonly intendedSlotAt: string;
  readonly calendarVersion: string;
}): string {
  const scope =
    input.jurisdictionKey ?? (input.state === NATIONAL_STATE ? 'national' : 'statewide');
  const slotToken = input.slotKind === 'daily' ? input.slotDay : input.intendedSlotAt.slice(0, 13);
  return [input.source, input.state, scope, slotToken, input.slotKind, input.calendarVersion].join(
    '|',
  );
}

/**
 * Builds the active source inventory from registered filing adapters plus eligible snapshot-only
 * inputs (snapshot entries not already backed by a registered adapter and not marked blocked).
 */
export function inventoryFromAdaptersAndSnapshots(
  adapters: readonly FilingAdapter[],
  jurisdictions: ReadonlyMap<string, string>,
  snapshots: readonly SnapshotSource[],
): SlotSourceDescriptor[] {
  const adapterIds = new Set(adapters.map((adapter) => adapter.id));
  const out: SlotSourceDescriptor[] = [];

  for (const adapter of adapters) {
    out.push({
      source: adapter.id,
      state: adapter.state,
      kind: 'adapter',
      jurisdictionKey: jurisdictions.get(adapter.id) ?? null,
      ...(adapter.opensOn !== undefined && adapter.opensOn !== null
        ? { opensOn: adapter.opensOn }
        : {}),
    });
  }

  for (const snap of snapshots) {
    if (adapterIds.has(snap.source) || snap.blocked === true) {
      continue;
    }
    out.push({
      source: snap.source,
      state: snap.state,
      kind: 'snapshot',
      jurisdictionKey: null,
      blocked: false,
      always: snap.always,
      ...(snap.windows !== undefined ? { windows: snap.windows } : {}),
    });
  }

  return out.sort(
    (a, b) =>
      byteOrder(a.state, b.state) || byteOrder(a.source, b.source) || byteOrder(a.kind, b.kind),
  );
}

function utcDaysRange(fromDay: string, toDay: string): string[] {
  const start = Date.parse(`${fromDay}T00:00:00.000Z`);
  const end = Date.parse(`${toDay}T00:00:00.000Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || start > end) {
    return [];
  }
  const days: string[] = [];
  for (let ms = start; ms <= end; ms += DAY_MS) {
    days.push(new Date(ms).toISOString().slice(0, 10));
  }
  return days;
}

function dailySlotInstantForUtcDay(utcDay: string, dailyHourUtc: number): Date {
  const hh = String(dailyHourUtc).padStart(2, '0');
  return new Date(`${utcDay}T${hh}:00:00.000Z`);
}

function hourlySlotInstant(now: Date): Date {
  const copy = new Date(now.getTime());
  copy.setUTCMinutes(0, 0, 0);
  return copy;
}

function snapshotDueOnDay(entry: SlotSourceDescriptor, day: string): boolean {
  if (entry.kind !== 'snapshot') {
    return true;
  }
  if (entry.blocked === true) {
    return false;
  }
  return snapshotIsDue(
    {
      source: entry.source,
      state: entry.state,
      always: entry.always,
      windows: entry.windows,
    } as SnapshotSource,
    day,
  );
}

export type MaterializeMissedSlotsInput = {
  readonly inventory: readonly SlotSourceDescriptor[];
  readonly cursor: SlotCursor | null;
  readonly existingLedger: SlotLedger | null;
  readonly now: Date;
  readonly calendarVersion: string;
  readonly zoneOf: ZoneResolver;
  readonly open?: OpenWindows;
  readonly dailyHourUtc?: number;
  readonly maxReconstructibleDays?: number;
  readonly states?: readonly string[] | null;
};

export type MaterializeMissedSlotsResult = {
  readonly nextLedger: SlotLedger;
  readonly newlyMaterialized: readonly SeededSlot[];
  /** Pending slots with delivery_count === 0 ready for exactly-once delivery on this tick. */
  readonly deliverableSlots: readonly SeededSlot[];
  readonly newlyRecordedGaps: readonly HistoricalSlotGap[];
  readonly nextCursor: SlotCursor;
};

/**
 * Pure: materializes every missed daily slot since the durable cursor (including a completely
 * skipped 09 UTC hour or an interrupted prior day) plus any currently open hourly window slot.
 *
 * - Never relies on a 09 UTC planner run having already created a plan.
 * - Uses intended slot timestamp, jurisdiction civil time zone, and calendar version.
 * - Records historical slots older than `maxReconstructibleDays` explicitly in `historical_gaps`.
 * - Guarantees every overdue source is returned in `deliverableSlots` at most once per slot.
 */
export function materializeMissedSlots(
  input: MaterializeMissedSlotsInput,
): MaterializeMissedSlotsResult {
  const dailyHourUtc = input.dailyHourUtc ?? DAILY_HOUR_UTC;
  const maxReconstructibleDays = input.maxReconstructibleDays ?? DEFAULT_MAX_RECONSTRUCTIBLE_DAYS;
  const nowIso = input.now.toISOString();
  const todayUtc = nowIso.slice(0, 10);
  const todayStartMs = Date.parse(`${todayUtc}T00:00:00.000Z`);

  const inScope = (state: string): boolean =>
    input.states === undefined || input.states === null || input.states.includes(state);

  const slotsByKey = new Map<string, SeededSlot>();
  const gapsByKey = new Map<string, HistoricalSlotGap>();
  for (const slot of input.existingLedger?.slots ?? []) {
    slotsByKey.set(slot.slot_key, SeededSlotSchema.parse(slot));
  }
  for (const gap of input.existingLedger?.historical_gaps ?? []) {
    gapsByKey.set(gap.slot_key, HistoricalSlotGapSchema.parse(gap));
  }

  const cursorMs = input.cursor === null ? null : Date.parse(input.cursor.last_materialized_at);
  const startUtcDay =
    input.cursor === null ? todayUtc : input.cursor.last_materialized_at.slice(0, 10);
  const candidateDays = utcDaysRange(startUtcDay, todayUtc);

  const newlyMaterialized: SeededSlot[] = [];
  const newlyRecordedGaps: HistoricalSlotGap[] = [];

  for (const utcDay of candidateDays) {
    const intendedAt = dailySlotInstantForUtcDay(utcDay, dailyHourUtc);
    if (intendedAt.getTime() > input.now.getTime()) {
      continue;
    }
    const dayStartMs = Date.parse(`${utcDay}T00:00:00.000Z`);
    const ageDays = Math.floor((todayStartMs - dayStartMs) / DAY_MS);
    const irreconstructible = ageDays > maxReconstructibleDays;
    const intendedIso = intendedAt.toISOString();

    for (const source of input.inventory) {
      if (!inScope(source.state) || source.blocked === true) {
        continue;
      }
      const timezone = input.zoneOf(source.state, source.jurisdictionKey) ?? DEFAULT_ZONE;
      const localSlotDay = localDateTimeIn(timezone, intendedAt).date;
      if (source.opensOn !== undefined && localSlotDay < source.opensOn) {
        continue;
      }
      if (!snapshotDueOnDay(source, localSlotDay)) {
        continue;
      }

      const slotKey = buildSlotKey({
        source: source.source,
        state: source.state,
        jurisdictionKey: source.jurisdictionKey,
        slotDay: localSlotDay,
        slotKind: 'daily',
        intendedSlotAt: intendedIso,
        calendarVersion: input.calendarVersion,
      });

      if (slotsByKey.has(slotKey) || gapsByKey.has(slotKey)) {
        continue;
      }

      // Skip already-covered historical days strictly before the cursor when the cursor already
      // passed the slot and the day is not missing from an interrupted prior day.
      if (cursorMs !== null && intendedAt.getTime() <= cursorMs) {
        continue;
      }

      if (irreconstructible) {
        const gap = HistoricalSlotGapSchema.parse({
          slot_key: slotKey,
          source: source.source,
          state: source.state,
          kind: source.kind,
          jurisdiction_key: source.jurisdictionKey,
          slot_day: localSlotDay,
          slot_kind: 'daily',
          intended_slot_at: intendedIso,
          timezone,
          calendar_version: input.calendarVersion,
          recorded_at: nowIso,
          reason: 'historical_gap_irreconstructible',
        });
        gapsByKey.set(slotKey, gap);
        newlyRecordedGaps.push(gap);
        continue;
      }

      const slot = SeededSlotSchema.parse({
        slot_key: slotKey,
        source: source.source,
        state: source.state,
        kind: source.kind,
        jurisdiction_key: source.jurisdictionKey,
        slot_day: localSlotDay,
        slot_kind: 'daily',
        intended_slot_at: intendedIso,
        timezone,
        calendar_version: input.calendarVersion,
        status: 'pending',
        materialized_at: nowIso,
        delivered_at: null,
        completed_at: null,
        delivery_count: 0,
      });
      slotsByKey.set(slotKey, slot);
      newlyMaterialized.push(slot);
    }
  }

  // Materialize current hourly window slots for sources with an open window at `now`.
  if (input.open !== undefined) {
    const hourSlot = hourlySlotInstant(input.now);
    const hourSlotIso = hourSlot.toISOString();
    for (const source of input.inventory) {
      if (!inScope(source.state) || source.blocked === true || source.state === NATIONAL_STATE) {
        continue;
      }
      const inOpenWindow = dueThisRun(
        { state: source.state, jurisdictionKey: source.jurisdictionKey },
        input.open,
        // Use a non-daily hour probe so only genuinely open windows trigger hourly slots.
        new Date(`${todayUtc}T${String((dailyHourUtc + 1) % 24).padStart(2, '0')}:00:00.000Z`),
      );
      if (!inOpenWindow) {
        continue;
      }
      const timezone = input.zoneOf(source.state, source.jurisdictionKey) ?? DEFAULT_ZONE;
      const localSlotDay = localDateTimeIn(timezone, hourSlot).date;
      if (source.opensOn !== undefined && localSlotDay < source.opensOn) {
        continue;
      }
      if (!snapshotDueOnDay(source, localSlotDay)) {
        continue;
      }
      const slotKey = buildSlotKey({
        source: source.source,
        state: source.state,
        jurisdictionKey: source.jurisdictionKey,
        slotDay: localSlotDay,
        slotKind: 'hourly_window',
        intendedSlotAt: hourSlotIso,
        calendarVersion: input.calendarVersion,
      });
      if (slotsByKey.has(slotKey)) {
        continue;
      }
      const slot = SeededSlotSchema.parse({
        slot_key: slotKey,
        source: source.source,
        state: source.state,
        kind: source.kind,
        jurisdiction_key: source.jurisdictionKey,
        slot_day: localSlotDay,
        slot_kind: 'hourly_window',
        intended_slot_at: hourSlotIso,
        timezone,
        calendar_version: input.calendarVersion,
        status: 'pending',
        materialized_at: nowIso,
        delivered_at: null,
        completed_at: null,
        delivery_count: 0,
      });
      slotsByKey.set(slotKey, slot);
      newlyMaterialized.push(slot);
    }
  }

  const sortedSlots = [...slotsByKey.values()].sort(
    (a, b) =>
      byteOrder(a.intended_slot_at, b.intended_slot_at) ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.source, b.source) ||
      byteOrder(a.slot_key, b.slot_key),
  );
  const sortedGaps = [...gapsByKey.values()].sort(
    (a, b) =>
      byteOrder(a.intended_slot_at, b.intended_slot_at) ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.source, b.source) ||
      byteOrder(a.slot_key, b.slot_key),
  );

  const deliverableSlots = sortedSlots.filter(
    (slot) => slot.status === 'pending' && slot.delivery_count === 0,
  );

  const nextLedger = SlotLedgerSchema.parse({
    version: 1,
    updated_at: nowIso,
    slots: sortedSlots,
    historical_gaps: sortedGaps,
  });

  const nextCursor = SlotCursorSchema.parse({
    version: 1,
    last_materialized_at:
      cursorMs !== null && cursorMs > input.now.getTime()
        ? (input.cursor?.last_materialized_at ?? nowIso)
        : nowIso,
    calendar_version: input.calendarVersion,
    updated_at: nowIso,
  });

  return {
    nextLedger,
    newlyMaterialized: newlyMaterialized.sort((a, b) => byteOrder(a.slot_key, b.slot_key)),
    deliverableSlots,
    newlyRecordedGaps: newlyRecordedGaps.sort((a, b) => byteOrder(a.slot_key, b.slot_key)),
    nextCursor,
  };
}

/**
 * Pure: marks pending slots as delivered exactly once. Any slot that has already been delivered
 * or completed is left untouched so no observation slot can be delivered twice.
 */
export function markSlotsDelivered(
  ledger: SlotLedger,
  slotKeys: ReadonlySet<string>,
  deliveredAt: Date,
): { readonly ledger: SlotLedger; readonly delivered: readonly SeededSlot[] } {
  const deliveredIso = deliveredAt.toISOString();
  const delivered: SeededSlot[] = [];
  const nextSlots = ledger.slots.map((slot) => {
    if (!slotKeys.has(slot.slot_key)) {
      return slot;
    }
    if (slot.status !== 'pending' || slot.delivery_count > 0) {
      return slot;
    }
    const updated: SeededSlot = {
      ...slot,
      status: 'delivered',
      delivered_at: deliveredIso,
      delivery_count: 1,
    };
    delivered.push(updated);
    return updated;
  });
  return {
    ledger: SlotLedgerSchema.parse({
      ...ledger,
      updated_at: deliveredIso,
      slots: nextSlots,
    }),
    delivered,
  };
}

/** Pure: marks delivered slots as completed after a verified comparable read. */
export function markSlotsCompleted(
  ledger: SlotLedger,
  slotKeys: ReadonlySet<string>,
  completedAt: Date,
): SlotLedger {
  const completedIso = completedAt.toISOString();
  return SlotLedgerSchema.parse({
    ...ledger,
    updated_at: completedIso,
    slots: ledger.slots.map((slot) =>
      slotKeys.has(slot.slot_key) && (slot.status === 'delivered' || slot.status === 'pending')
        ? { ...slot, status: 'completed', completed_at: completedIso }
        : slot,
    ),
  });
}

/** Reads the durable slot cursor from the bucket, or null when absent. */
export async function readSlotCursor(bucket: DataBucket): Promise<SlotCursor | null> {
  return bucket.readIndexFile(slotCursorKey(), SlotCursorSchema);
}

/** Writes the durable slot cursor to the bucket. */
export async function writeSlotCursor(bucket: DataBucket, cursor: SlotCursor): Promise<void> {
  await bucket.putJson(slotCursorKey(), SlotCursorSchema.parse(cursor), SlotCursorSchema);
}

/** Reads the durable slot ledger from the bucket, or null when absent. */
export async function readSlotLedger(bucket: DataBucket): Promise<SlotLedger | null> {
  return bucket.readIndexFile(slotLedgerKey(), SlotLedgerSchema);
}

/** Writes the durable slot ledger to the bucket. */
export async function writeSlotLedger(bucket: DataBucket, ledger: SlotLedger): Promise<void> {
  await bucket.putJson(slotLedgerKey(), SlotLedgerSchema.parse(ledger), SlotLedgerSchema);
}

/**
 * Durable hourly tick for independent slot seeding:
 * 1. Loads existing cursor and ledger from the bucket.
 * 2. Materializes all missed slots since the cursor (and records irreconstructible gaps).
 * 3. Persists the durable slot ledger FIRST.
 * 4. Advances the durable cursor ONLY AFTER the ledger write succeeds.
 * 5. Optional delivery hook delivers each pending slot once and persists delivery state.
 */
export async function tickSlotSeeder(
  bucket: DataBucket,
  input: Omit<MaterializeMissedSlotsInput, 'cursor' | 'existingLedger'> & {
    readonly deliver?: (slots: readonly SeededSlot[]) => Promise<readonly string[]>;
  },
): Promise<MaterializeMissedSlotsResult & { readonly deliveredCount: number }> {
  const cursor = await readSlotCursor(bucket);
  const existingLedger = await readSlotLedger(bucket);
  const result = materializeMissedSlots({
    ...input,
    cursor,
    existingLedger,
  });

  // Persist durable work BEFORE advancing the cursor. If this fails, the cursor stays behind.
  await writeSlotLedger(bucket, result.nextLedger);
  await writeSlotCursor(bucket, result.nextCursor);

  if (input.deliver === undefined || result.deliverableSlots.length === 0) {
    return { ...result, deliveredCount: 0 };
  }

  const deliveredKeys = new Set(await input.deliver(result.deliverableSlots));
  if (deliveredKeys.size === 0) {
    return { ...result, deliveredCount: 0 };
  }

  const marked = markSlotsDelivered(result.nextLedger, deliveredKeys, input.now);
  await writeSlotLedger(bucket, marked.ledger);
  return {
    ...result,
    nextLedger: marked.ledger,
    deliveredCount: marked.delivered.length,
  };
}
