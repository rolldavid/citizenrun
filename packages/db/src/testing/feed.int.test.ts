import { isItemKey } from '@citizenrun/shared';
import { getTableColumns, sql } from 'drizzle-orm';
import type { Table } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  feedHides,
  feedSeen,
  feedSnapshots,
  modelVersions,
  suggestions,
  userAffinities,
} from '../schema/feed.ts';
import { feedEvents, feedFeatures } from '../schema/partitioned.ts';
import { monthPartitionName } from '../sql/partitions.ts';
import {
  insertFeedEvent,
  insertFeedFeature,
  insertFeedHide,
  insertFeedSeen,
  insertFeedSnapshot,
  insertModelVersion,
  insertSuggestion,
  insertUserAffinity,
  makeFeedEvent,
  makeFeedFeature,
  makeFeedHide,
  makeFeedSeen,
  makeFeedSnapshot,
  makeModelVersion,
  makeSuggestion,
  makeUserAffinity,
} from './factories/feed.ts';
import { getTestDb } from './worker.ts';

// The properties of `table` that are `not null` with no database default: a factory fills each.
function requiredProperties(table: Table): string[] {
  return Object.entries(getTableColumns(table))
    .filter(([, column]) => column.notNull && !column.hasDefault)
    .map(([property]) => property);
}

function expectFilled(row: Record<string, unknown>, table: Table): void {
  for (const property of requiredProperties(table)) {
    expect({ property, filled: row[property] !== undefined && row[property] !== null }).toEqual({
      property,
      filled: true,
    });
  }
}

function expectNull(row: Record<string, unknown>, properties: readonly string[]): void {
  for (const property of properties) {
    expect({ property, value: row[property] }).toEqual({ property, value: null });
  }
}

async function count(table: string): Promise<number> {
  const [row] = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from ${sql.identifier(table)}`,
    'objects',
  );
  return row?.n ?? -1;
}

describe('the feed factories', () => {
  it('factories build complete rows', async () => {
    const snapshot = makeFeedSnapshot();
    expectFilled(snapshot, feedSnapshots);
    expect(snapshot).toMatchObject({ arm: 'rules', logFeatures: false, items: [] });
    expectNull(snapshot, ['modelVersion']);

    const event = makeFeedEvent();
    expectFilled(event, feedEvents);
    expect(event).toMatchObject({
      cardType: 'run_against',
      position: 0,
      event: 'impression',
      explore: false,
      arm: 'rules',
      platform: 'web',
    });
    expect(isItemKey(event.itemKey)).toBe(true);
    expectNull(event, ['snapshotId', 'value', 'modelVersion']);

    const feature = makeFeedFeature();
    expectFilled(feature, feedFeatures);
    expect(feature).toMatchObject({ arm: 'rules', features: { term_r: 0.7 } });
    expect(isItemKey(feature.itemKey)).toBe(true);
    expectNull(feature, ['modelVersion']);

    const hide = makeFeedHide();
    expectFilled(hide, feedHides);
    expect(isItemKey(hide.itemKey)).toBe(true);

    const seen = makeFeedSeen();
    expectFilled(seen, feedSeen);
    expect(seen.lastShownAt).toBeUndefined();

    const affinity = makeUserAffinity();
    expectFilled(affinity, userAffinities);
    expect(affinity).toMatchObject({ kind: 'issue', key: 'schools', weight: 0.1 });

    const suggestion = makeSuggestion();
    expectFilled(suggestion, suggestions);
    expect(suggestion).toMatchObject({ targetType: 'user', score: 1, reason: 'co_follow' });

    const version = makeModelVersion();
    expectFilled(version, modelVersions);
    expect(version.name).toBe('feed_engage');
    expect(version.version).toMatch(/^20270101-[0-9a-f]{7}$/);
    expect(version.objectKey).toBe(`models/feed_engage/${version.version}/model.json`);
    expect(version.status).toBe('candidate');
    expectNull(version, ['model', 'metrics', 'activatedAt', 'activatedBy', 'retiredAt']);

    // Each insert writes its row, creating the users it needs.
    const db = getTestDb();
    const storedSnapshot = await insertFeedSnapshot(db);
    expect(storedSnapshot.items).toEqual([]);
    const storedEvent = await insertFeedEvent(db);
    expect(storedEvent.platform).toBe('web');
    expect(storedEvent.value).toBeNull();
    await insertFeedFeature(db);
    await insertFeedHide(db);
    const storedSeen = await insertFeedSeen(db);
    expect(storedSeen.lastShownAt).toBeInstanceOf(Date);
    await insertUserAffinity(db);
    const storedSuggestion = await insertSuggestion(db);
    const [target] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from users where id = ${storedSuggestion.targetId}::uuid`,
      'objects',
    );
    expect(target?.n).toBe(1);
    const storedVersion = await insertModelVersion(db);
    expect(storedVersion.status).toBe('candidate');
    for (const table of [
      'feed_snapshots',
      'feed_events',
      'feed_features',
      'feed_hides',
      'feed_seen',
      'user_affinities',
      'suggestions',
      'model_versions',
    ]) {
      expect({ table, n: await count(table) }).toEqual({ table, n: 1 });
    }
  });

  it("a snapshot's items are checked", async () => {
    const db = getTestDb();
    const withoutRef = {
      key: 'set_location',
      type: 'set_location',
      reason: 'state',
      reason_ref: null,
      explore: false,
      issue_id: null,
      office_type_id: null,
      score: 1,
      features: null,
    };
    const item = { ...withoutRef, ref: {} };
    await expect(insertFeedSnapshot(db, { items: [withoutRef] })).rejects.toThrow();
    expect(await count('feed_snapshots')).toBe(0);
    expect(await count('users')).toBe(0);
    const stored = await insertFeedSnapshot(db, { items: [item] });
    expect(stored.items).toEqual([item]);
  });

  it('an old event gets its partition', async () => {
    const db = getTestDb();
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const createdAt = new Date(monthStart.getTime() - 40 * 24 * 60 * 60 * 1000);
    const event = await insertFeedEvent(db, { createdAt });
    expect(event.createdAt.getTime()).toBe(createdAt.getTime());
    const [stored] = await db.execute<{ part: string }>(
      sql`select tableoid::regclass::text as part from feed_events where id = ${event.id}`,
      'objects',
    );
    expect(stored?.part).toBe(monthPartitionName('feed_events', createdAt));
  });
});
