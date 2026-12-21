import { helpOffers } from '@citizenrun/db';
import { insertUser } from '@citizenrun/db/testing';
import { LIMITS } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { checkDailyLimit } from './daily-limits.ts';

// L-social-limits, the helpOffers kind: offers made in the 24 hours before now.
const SECOND_MS = 1000;
const HOUR_MS = 60 * 60 * SECOND_MS;
const DAY_MS = 24 * HOUR_MS;
const NOW = new Date('2027-03-05T18:00:00.000Z');

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

/** An offerer `ageDays` days old at NOW. */
async function offerer(ageDays: number) {
  const createdAt = new Date(NOW.getTime() - ageDays * DAY_MS);
  const user = await insertUser(testApp.deps.db, { createdAt, onboardedAt: createdAt });
  return { userId: user.id, createdAt };
}

/** One offer per time, each to a new candidate user. */
async function insertOffers(userId: string, times: readonly Date[]): Promise<void> {
  const rows = [];
  for (const createdAt of times) {
    const candidate = await insertUser(testApp.deps.db);
    rows.push({ userId, candidateUserId: candidate.id, createdAt });
  }
  if (rows.length > 0) {
    await testApp.deps.db.insert(helpOffers).values(rows);
  }
}

function minutesBefore(count: number): Date[] {
  return Array.from(
    { length: count },
    (_, index) => new Date(NOW.getTime() - (index + 1) * 60_000),
  );
}

describe('checkDailyLimit helpOffers', () => {
  it('the 20th offer in 24 hours is allowed and the 21st refused', async () => {
    expect(LIMITS.helpOffersPerDay).toBe(20);
    const viewer = await offerer(30);
    const times = minutesBefore(20);
    await insertOffers(viewer.userId, times.slice(0, 19));
    // 19 made: the 20th is allowed.
    expect(await checkDailyLimit(testApp.deps.db, 'helpOffers', viewer, NOW)).toEqual({
      ok: true,
    });
    await insertOffers(viewer.userId, times.slice(19));
    // 20 made: the 21st is refused.
    const result = await checkDailyLimit(testApp.deps.db, 'helpOffers', viewer, NOW);
    expect(result.ok).toBe(false);
  });

  it('an offer 24 hours and 1 second old is not counted', async () => {
    const viewer = await offerer(30);
    await insertOffers(viewer.userId, [
      ...minutesBefore(19),
      new Date(NOW.getTime() - DAY_MS - SECOND_MS),
    ]);
    expect(await checkDailyLimit(testApp.deps.db, 'helpOffers', viewer, NOW)).toEqual({
      ok: true,
    });
    // A withdrawn offer keeps its row and still counts.
    await insertOffers(viewer.userId, [new Date(NOW.getTime() - HOUR_MS)]);
    await testApp.deps.db.update(helpOffers).set({ withdrawnAt: NOW });
    expect((await checkDailyLimit(testApp.deps.db, 'helpOffers', viewer, NOW)).ok).toBe(false);
  });

  it('a new account has the same 20', async () => {
    const viewer = await offerer(1);
    await insertOffers(viewer.userId, minutesBefore(19));
    expect(await checkDailyLimit(testApp.deps.db, 'helpOffers', viewer, NOW)).toEqual({
      ok: true,
    });
    await insertOffers(viewer.userId, [new Date(NOW.getTime() - SECOND_MS)]);
    expect((await checkDailyLimit(testApp.deps.db, 'helpOffers', viewer, NOW)).ok).toBe(false);
  });

  it('Retry-After is the seconds until the oldest counted offer is 24 hours old', async () => {
    const viewer = await offerer(30);
    const oldest = new Date(NOW.getTime() - 23 * HOUR_MS - 30 * SECOND_MS);
    await insertOffers(viewer.userId, [...minutesBefore(19), oldest]);
    expect(await checkDailyLimit(testApp.deps.db, 'helpOffers', viewer, NOW)).toEqual({
      ok: false,
      retryAfterSeconds: Math.ceil((oldest.getTime() + DAY_MS - NOW.getTime()) / SECOND_MS),
    });
    // 59 minutes and 30 seconds, counted from the oldest offer.
    expect(Math.ceil((oldest.getTime() + DAY_MS - NOW.getTime()) / SECOND_MS)).toBe(3570);
  });

  it("another user's offers are not counted", async () => {
    const viewer = await offerer(30);
    const other = await offerer(30);
    await insertOffers(other.userId, minutesBefore(20));
    expect(await checkDailyLimit(testApp.deps.db, 'helpOffers', viewer, NOW)).toEqual({
      ok: true,
    });
  });
});
