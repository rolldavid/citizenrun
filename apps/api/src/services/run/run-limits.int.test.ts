import { insertDeclaration, insertUser } from '@citizenrun/db/testing';
import { ApiError, LIMITS } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { checkCanGoPublic, checkRunTapLimit } from './run-limits.ts';

// TEST-rate-limits for Run taps and public declarations (CTL-40, CTL-41): the limits are
// counted from the real `declarations` rows.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

function now(): Date {
  return testApp.deps.clock.now();
}

async function userAged(ageMs: number) {
  return insertUser(testApp.deps.db, { createdAt: new Date(now().getTime() - ageMs) });
}

/** `count` declarations by the user on new offices, the oldest `oldestAgoMs` before now, a minute apart. */
async function declarationsOf(userId: string, count: number, oldestAgoMs: number) {
  for (let index = 0; index < count; index += 1) {
    await insertDeclaration(testApp.deps.db, {
      userId,
      createdAt: new Date(now().getTime() - oldestAgoMs + index * MINUTE_MS),
    });
  }
}

function tapLimit(user: { id: string; createdAt: Date }): Promise<void> {
  return testApp.deps.db.transaction((tx) =>
    checkRunTapLimit(tx, { userId: user.id, createdAt: user.createdAt }, now()),
  );
}

async function expectApiError(
  promise: Promise<unknown>,
  code: ApiError['code'],
): Promise<ApiError> {
  const error: unknown = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof ApiError)) {
    throw new Error('Expected an ApiError.');
  }
  expect(error.code).toBe(code);
  return error;
}

describe('the Run-tap limit', () => {
  it('exactly at the limit passes', async () => {
    const user = await userAged(3 * DAY_MS);
    await declarationsOf(user.id, LIMITS.runTapsPerDayNew - 1, 20 * HOUR_MS);
    await expect(tapLimit(user)).resolves.toBeUndefined();
    await declarationsOf(user.id, 1, HOUR_MS);
    const error = await expectApiError(tapLimit(user), 'daily_limit_reached');
    // The oldest counted row leaves the window four hours from now.
    expect(error.retryAfterSeconds).toBe((4 * HOUR_MS) / SECOND_MS);
  });

  it('rows older than a day and ended rows', async () => {
    const user = await userAged(3 * DAY_MS);
    await declarationsOf(user.id, LIMITS.runTapsPerDayNew, 25 * HOUR_MS);
    await expect(tapLimit(user)).resolves.toBeUndefined();
    // A withdrawn row is kept, so it still counts (PC-53).
    for (let index = 0; index < LIMITS.runTapsPerDayNew; index += 1) {
      await insertDeclaration(testApp.deps.db, {
        userId: user.id,
        createdAt: new Date(now().getTime() - HOUR_MS),
        endedAt: now(),
      });
    }
    await expectApiError(tapLimit(user), 'daily_limit_reached');
  });

  it('a 6 days 23 hours old account is limited, 7 days is not', async () => {
    const almost = await userAged(7 * DAY_MS - HOUR_MS);
    await declarationsOf(almost.id, LIMITS.runTapsPerDayNew, HOUR_MS);
    await expectApiError(tapLimit(almost), 'daily_limit_reached');

    const week = await userAged(7 * DAY_MS);
    await declarationsOf(week.id, LIMITS.runTapsPerDayNew * 4, HOUR_MS);
    await expect(tapLimit(week)).resolves.toBeUndefined();
  });
});

describe('the public limit', () => {
  function goPublic(
    user: { id: string; createdAt: Date },
    declaration: { id: string; hiddenAt: Date | null },
  ): Promise<void> {
    return testApp.deps.db.transaction((tx) =>
      checkCanGoPublic(
        tx,
        {
          userId: user.id,
          userCreatedAt: user.createdAt,
          declarationId: declaration.id,
          hiddenAt: declaration.hiddenAt,
        },
        now(),
      ),
    );
  }

  it('the public limit counts open public rows only', async () => {
    const user = await userAged(30 * DAY_MS);
    const { db } = testApp.deps;
    await insertDeclaration(db, { userId: user.id, public: true });
    await insertDeclaration(db, { userId: user.id, public: true });
    await insertDeclaration(db, { userId: user.id, public: true, endedAt: now() });
    await insertDeclaration(db, { userId: user.id });
    const fourth = await insertDeclaration(db, { userId: user.id });
    await expect(goPublic(user, fourth)).resolves.toBeUndefined();

    await insertDeclaration(db, { userId: user.id, public: true });
    await expectApiError(goPublic(user, fourth), 'public_limit');
  });

  it('the row itself does not count against it', async () => {
    const user = await userAged(30 * DAY_MS);
    const { db } = testApp.deps;
    await insertDeclaration(db, { userId: user.id, public: true });
    await insertDeclaration(db, { userId: user.id, public: true });
    const third = await insertDeclaration(db, { userId: user.id, public: true });
    await expect(goPublic(user, third)).resolves.toBeUndefined();
  });

  it('hidden, then too new, in that order', async () => {
    const young = await userAged(2 * HOUR_MS);
    const hidden = await insertDeclaration(testApp.deps.db, {
      userId: young.id,
      hiddenAt: now(),
    });
    await expectApiError(goPublic(young, hidden), 'declaration_hidden');
    const plain = await insertDeclaration(testApp.deps.db, { userId: young.id });
    await expectApiError(goPublic(young, plain), 'account_too_new');

    const day = await userAged(25 * HOUR_MS);
    const ready = await insertDeclaration(testApp.deps.db, { userId: day.id });
    await expect(goPublic(day, ready)).resolves.toBeUndefined();
  });
});
