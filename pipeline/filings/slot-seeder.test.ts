import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { loadSnapshotSources } from '../lib/data-files.ts';
import { loadTimezoneRegister } from '../lib/timezones.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { buildFilingRegistry } from './adapters/index.ts';
import { loadTableAdapterConfigs } from './adapters/table/config.ts';
import {
  inventoryFromAdaptersAndSnapshots,
  markSlotsCompleted,
  markSlotsDelivered,
  materializeMissedSlots,
  readSlotCursor,
  readSlotLedger,
  slotLedgerKey,
  tickSlotSeeder,
  writeSlotCursor,
} from './slot-seeder.ts';
import type { SlotSourceDescriptor } from './slot-seeder.ts';
import { resolveAuthorityZone } from './windows.ts';

describe('independent daily slot seeding and missed-09-UTC recovery', () => {
  it('recovers a completely skipped 09 UTC hour and interrupted prior day starting at 10:01 UTC, delivering every overdue adapter and snapshot-only source exactly once per required observation', async () => {
    const configs = await loadTableAdapterConfigs();
    const registry = buildFilingRegistry(configs);
    const snapshots = await loadSnapshotSources();
    const tzRegister = await loadTimezoneRegister();
    const zoneOf = (state: string, jurisdictionKey: string | null = null) =>
      resolveAuthorityZone(tzRegister, state, jurisdictionKey);

    const inventory = inventoryFromAdaptersAndSnapshots(
      registry.adapters,
      registry.jurisdictions,
      snapshots,
    );
    expect(inventory.some((item) => item.kind === 'adapter')).toBe(true);
    expect(inventory.some((item) => item.kind === 'snapshot')).toBe(true);
    // Blocked snapshots must never enter the snapshot-only slot inventory.
    const blockedSnapshotIds = new Set(
      snapshots.filter((s) => s.blocked === true).map((s) => s.source),
    );
    for (const item of inventory.filter((entry) => entry.kind === 'snapshot')) {
      expect(blockedSnapshotIds.has(item.source)).toBe(false);
    }

    const bucket = createMemoryBucket();
    // Simulate an interrupted prior day: cursor stopped at 2026-12-28T08:00:00.000Z before the
    // 2026-12-28 09 UTC run AND the entire 2026-12-29 09 UTC hour was skipped, with the first
    // tick arriving after midnight at 2026-12-29T10:01:00.000Z.
    await writeSlotCursor(bucket, {
      version: 1,
      last_materialized_at: '2026-12-28T08:00:00.000Z',
      calendar_version: '2027-season-v1',
      updated_at: '2026-12-28T08:00:00.000Z',
    });

    const deliveredObservations: string[] = [];
    const firstTickAt = new Date('2026-12-29T10:01:00.000Z');
    const firstTick = await tickSlotSeeder(bucket, {
      inventory,
      now: firstTickAt,
      calendarVersion: '2027-season-v1',
      zoneOf,
      deliver: (slots) => {
        for (const slot of slots) {
          deliveredObservations.push(slot.slot_key);
        }
        return Promise.resolve(slots.map((slot) => slot.slot_key));
      },
    });

    const dec28Slots = firstTick.deliverableSlots.filter(
      (slot) => slot.intended_slot_at === '2026-12-28T09:00:00.000Z',
    );
    const dec29Slots = firstTick.deliverableSlots.filter(
      (slot) => slot.intended_slot_at === '2026-12-29T09:00:00.000Z',
    );

    // Every overdue source (adapters + eligible snapshot-only sources) is materialized for both
    // the interrupted prior day and the skipped 09 UTC day.
    expect(dec28Slots.length).toBeGreaterThan(80);
    expect(dec29Slots.length).toBeGreaterThan(80);
    expect(dec29Slots.some((slot) => slot.kind === 'snapshot')).toBe(true);
    expect(dec29Slots.some((slot) => slot.state === 'US')).toBe(true);

    // Strictly once per required observation: zero duplicate slot keys delivered.
    expect(deliveredObservations.length).toBe(firstTick.deliverableSlots.length);
    expect(new Set(deliveredObservations).size).toBe(deliveredObservations.length);
    expect(firstTick.deliveredCount).toBe(firstTick.deliverableSlots.length);

    // Cursor advances after durable ledger exists.
    const savedCursor = await readSlotCursor(bucket);
    expect(savedCursor?.last_materialized_at).toBe('2026-12-29T10:01:00.000Z');

    // A follow-up hourly tick at 11:01 UTC must NOT re-deliver any already-delivered slot.
    const secondDelivered: string[] = [];
    const secondTick = await tickSlotSeeder(bucket, {
      inventory,
      now: new Date('2026-12-29T11:01:00.000Z'),
      calendarVersion: '2027-season-v1',
      zoneOf,
      deliver: (slots) => {
        for (const slot of slots) secondDelivered.push(slot.slot_key);
        return Promise.resolve(slots.map((slot) => slot.slot_key));
      },
    });
    expect(secondTick.newlyMaterialized).toEqual([]);
    expect(secondTick.deliverableSlots).toEqual([]);
    expect(secondDelivered).toEqual([]);
    expect(secondTick.deliveredCount).toBe(0);
  });

  it('recovers today even with no prior cursor when starting after midnight at 10:01 UTC', () => {
    const inventory: SlotSourceDescriptor[] = [
      { source: 'ca-sos', state: 'CA', kind: 'adapter', jurisdictionKey: null },
      { source: 'tx-el-paso', state: 'TX', kind: 'adapter', jurisdictionKey: 'county:48141' },
      {
        source: 'al-archive-list',
        state: 'AL',
        kind: 'snapshot',
        jurisdictionKey: null,
        always: true,
      },
    ];
    const zoneOf = (state: string, jurisdictionKey: string | null = null) => {
      if (jurisdictionKey === 'county:48141') return 'America/Denver';
      if (state === 'CA') return 'America/Los_Angeles';
      return 'America/Chicago';
    };

    const result = materializeMissedSlots({
      inventory,
      cursor: null,
      existingLedger: null,
      now: new Date('2026-12-29T10:01:00.000Z'),
      calendarVersion: 'cal-2027-r1',
      zoneOf,
    });

    expect(result.deliverableSlots).toHaveLength(3);
    expect(result.deliverableSlots.map((s) => `${s.source}:${s.timezone}`)).toEqual([
      'al-archive-list:America/Chicago',
      'ca-sos:America/Los_Angeles',
      'tx-el-paso:America/Denver',
    ]);
    // Marks delivered strictly once; a second markSlotsDelivered call is a no-op.
    const keys = new Set(result.deliverableSlots.map((s) => s.slot_key));
    const once = markSlotsDelivered(result.nextLedger, keys, new Date('2026-12-29T10:02:00.000Z'));
    expect(once.delivered).toHaveLength(3);
    const twice = markSlotsDelivered(once.ledger, keys, new Date('2026-12-29T10:05:00.000Z'));
    expect(twice.delivered).toHaveLength(0);
    const completed = markSlotsCompleted(once.ledger, keys, new Date('2026-12-29T10:10:00.000Z'));
    expect(completed.slots.every((s) => s.status === 'completed')).toBe(true);
  });

  it('never advances the durable cursor if persisting the slot ledger fails', async () => {
    const inner = createMemoryBucket();
    const initialCursor = {
      version: 1 as const,
      last_materialized_at: '2026-12-29T08:00:00.000Z',
      calendar_version: 'cal-2027-r1',
      updated_at: '2026-12-29T08:00:00.000Z',
    };
    await writeSlotCursor(inner, initialCursor);

    const failingBucket: DataBucket = {
      ...inner,
      async putJson(key, value, schema) {
        if (key === slotLedgerKey()) {
          throw new Error('simulated durable ledger write failure');
        }
        return inner.putJson(key, value, schema);
      },
    };

    const inventory: SlotSourceDescriptor[] = [
      { source: 'ky-sos', state: 'KY', kind: 'adapter', jurisdictionKey: null },
    ];

    await expect(
      tickSlotSeeder(failingBucket, {
        inventory,
        now: new Date('2026-12-29T10:01:00.000Z'),
        calendarVersion: 'cal-2027-r1',
        zoneOf: () => 'America/New_York',
      }),
    ).rejects.toThrow('simulated durable ledger write failure');

    // Cursor MUST remain untouched at 08:00Z and ledger must remain absent.
    expect(await readSlotCursor(inner)).toEqual(initialCursor);
    expect(await readSlotLedger(inner)).toBeNull();
  });

  it('records irreconstructible historical gaps explicitly rather than silently dropping old missed slots', () => {
    const inventory: SlotSourceDescriptor[] = [
      { source: 'dc-boe-general', state: 'DC', kind: 'adapter', jurisdictionKey: null },
    ];

    const result = materializeMissedSlots({
      inventory,
      cursor: {
        version: 1,
        last_materialized_at: '2026-12-20T08:00:00.000Z',
        calendar_version: 'cal-2027-r1',
        updated_at: '2026-12-20T08:00:00.000Z',
      },
      existingLedger: null,
      now: new Date('2026-12-29T10:01:00.000Z'),
      calendarVersion: 'cal-2027-r1',
      zoneOf: () => 'America/New_York',
      maxReconstructibleDays: 2,
    });

    // Dec 20..26 (7 days older than maxReconstructibleDays=2) are recorded as explicit gaps.
    expect(result.newlyRecordedGaps).toHaveLength(7);
    expect(
      result.newlyRecordedGaps.every((gap) => gap.reason === 'historical_gap_irreconstructible'),
    ).toBe(true);
    // Dec 27, 28, 29 are materialized as deliverable pending slots.
    expect(result.deliverableSlots).toHaveLength(3);
    expect(result.deliverableSlots.map((slot) => slot.slot_day)).toEqual([
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
    ]);
  });
});
