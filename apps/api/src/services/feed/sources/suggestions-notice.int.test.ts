import type { Db } from '@citizenrun/db';
import {
  insertBlock,
  insertFollow,
  insertPerson,
  insertSuggestion,
  insertUser,
  setUserDistricts,
} from '@citizenrun/db/testing';
import {
  CONFIRM_DISTRICTS_ITEM_KEY,
  FEED_CONSTANTS,
  SET_LOCATION_ITEM_KEY,
  SUGGESTIONS_ITEM_KEY,
} from '@citizenrun/shared';
import type { FeedCandidate, SuggestionReason } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../../testing/app.ts';
import { daysBetween } from './candidate-base.ts';
import { noticeCandidate } from './notice.ts';
import { loadSuggestionTargets, suggestionModule } from './suggestions.ts';
import { loadViewerContext } from './viewer-context.ts';
import type { ViewerContext } from './viewer-context.ts';

// S9 suggested follows and S10 the notice (L-feed-sources), on factory rows.

const DAY_MS = 24 * 60 * 60 * 1000;

let db: Db;

beforeEach(async () => {
  db = (await createTestApp()).deps.db;
});

async function contextOf(viewerId: string, now: Date): Promise<ViewerContext> {
  return db.transaction(async (tx) => loadViewerContext(tx, viewerId, now));
}

async function moduleOf(viewerId: string, now: Date): Promise<FeedCandidate | null> {
  return db.transaction(async (tx) =>
    suggestionModule(tx, await loadViewerContext(tx, viewerId, now), now),
  );
}

describe('S9 suggested follows', () => {
  it('suggested follows, best three', async () => {
    const now = new Date();
    const viewer = await insertUser(db);
    const reasons: SuggestionReason[] = [
      'co_follow',
      'posts_in_district',
      'declared_in_district',
      'candidate_in_district',
      'candidate_on_issue',
    ];
    // Five visible user targets, scores 5 down to 1; the newest row is the second best.
    const visible: string[] = [];
    for (const [i, reason] of reasons.entries()) {
      const target = await insertUser(db);
      await insertSuggestion(db, {
        userId: viewer.id,
        targetType: 'user',
        targetId: target.id,
        score: reasons.length - i,
        reason,
        createdAt: new Date(now.getTime() - (i === 1 ? 1 : 2 + i) * DAY_MS),
      });
      visible.push(target.id);
    }
    // Better-scored targets that are all left out.
    const followed = await insertUser(db);
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: followed.id });
    const ownsFollowedPerson = await insertUser(db);
    const ownedPerson = await insertPerson(db, { claimedBy: ownsFollowedPerson.id });
    await insertFollow(db, {
      followerId: viewer.id,
      targetType: 'person',
      targetId: ownedPerson.id,
    });
    const blocked = await insertUser(db);
    await insertBlock(db, { blockerId: blocked.id, blockedId: viewer.id });
    const suspended = await insertUser(db, {
      status: 'suspended',
      suspendedAt: now,
      suspendedReason: 'spam',
    });
    const survivor = await insertPerson(db);
    const retired = await insertPerson(db, { retiredAt: now });
    const merged = await insertPerson(db, { mergedInto: survivor.id });
    const leftOut: Array<{ targetType: 'user' | 'person'; targetId: string }> = [
      { targetType: 'user', targetId: followed.id },
      { targetType: 'user', targetId: ownsFollowedPerson.id },
      { targetType: 'user', targetId: blocked.id },
      { targetType: 'user', targetId: suspended.id },
      { targetType: 'person', targetId: retired.id },
      { targetType: 'person', targetId: merged.id },
    ];
    for (const [i, target] of leftOut.entries()) {
      await insertSuggestion(db, { userId: viewer.id, ...target, score: 100 - i });
    }

    const module = await moduleOf(viewer.id, now);
    expect(module).not.toBeNull();
    expect(module?.key).toBe(SUGGESTIONS_ITEM_KEY);
    expect(module?.cardType).toBe('suggested_follows');
    expect(module?.source).toBe('suggestions');
    expect(module?.r).toBe(FEED_CONSTANTS.relationship.nation);
    expect(module?.targets).toEqual(
      visible
        .slice(0, FEED_CONSTANTS.sources.suggestionsCap)
        .map((id, i) => ({ type: 'user', id, reason: reasons[i] })),
    );
    expect(module?.daysSinceChange).toBeCloseTo(
      daysBetween(new Date(now.getTime() - DAY_MS), now),
      6,
    );
    const all = await loadSuggestionTargets(db, viewer.id, 30);
    expect(all.map((row) => row.targetId)).toEqual(visible);

    const nobody = await insertUser(db);
    expect(await moduleOf(nobody.id, now)).toBeNull();
  });
});

describe('S10 notice', () => {
  it('notice', async () => {
    const now = new Date();
    const noDistricts = await insertUser(db);
    const stale = await insertUser(db, { districtsStaleAt: new Date(now.getTime() - DAY_MS) });
    await setUserDistricts(db, stale.id);
    const settled = await insertUser(db);
    await setUserDistricts(db, settled.id);

    const setLocation = noticeCandidate(await contextOf(noDistricts.id, now));
    expect(setLocation?.key).toBe(SET_LOCATION_ITEM_KEY);
    expect(setLocation?.cardType).toBe('set_location');
    expect(setLocation?.source).toBe('notice');
    expect(setLocation?.r).toBe(FEED_CONSTANTS.relationship.nation);
    expect(setLocation?.daysSinceChange).toBeNull();

    const confirm = noticeCandidate(await contextOf(stale.id, now));
    expect(confirm?.key).toBe(CONFIRM_DISTRICTS_ITEM_KEY);
    expect(confirm?.cardType).toBe('confirm_districts');

    expect(noticeCandidate(await contextOf(settled.id, now))).toBeNull();
  });
});
