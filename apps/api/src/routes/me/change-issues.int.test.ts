import { appEvents, issues, userIssues, users } from '@citizenrun/db';
import { insertRateCounter, insertUser, setUserIssues } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, IssuePicksSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// PATCH /v1/me/issues: named issues are liked, unliked or starred, and every other pick is kept.
const PATH = '/v1/me/issues';
const MINUTE_MS = 60_000;
const ME_ISSUES_LIMIT = 90;

type Pick = { issueId: string; starred: boolean };

let testApp: TestApp;
// Every issue id, in issue order.
let ids: string[];

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5_000));
  const rows = await testApp.deps.db
    .select({ id: issues.id })
    .from(issues)
    .orderBy(asc(issues.sort));
  ids = rows.map((row) => row.id);
});

/** The id of the issue at a place of the issue order. */
function id(place: number): string {
  const found = ids[place];
  if (found === undefined) {
    throw new Error('No issue has this place.');
  }
  return found;
}

const picks = (count: number, starred = 0): Pick[] =>
  ids.slice(0, count).map((issueId, index) => ({ issueId, starred: index < starred }));

const patch = (changes: unknown, options: TestRequestOptions = {}): Promise<TestResponse> =>
  testApp.request.patch(PATH, { body: { changes }, ...options });

async function expectPicks(response: TestResponse): Promise<Pick[]> {
  expect(response.status).toBe(200);
  return IssuePicksSchema.parse(await response.json()).issues;
}

async function expectError(response: TestResponse, code: ErrorCode): Promise<unknown> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  const { error } = ErrorEnvelopeSchema.parse(await response.json());
  expect(error.code).toBe(code);
  return error.fields;
}

async function person(stored: Pick[], overrides: Parameters<typeof insertUser>[1] = {}) {
  const user = await insertUser(testApp.deps.db, overrides);
  if (stored.length > 0) {
    await setUserIssues(testApp.deps.db, user.id, stored);
  }
  return { user, auth: await signIn(testApp.deps.db, user, 'bearer') };
}

function storedPicks(userId: string): Promise<Pick[]> {
  return testApp.deps.db
    .select({ issueId: userIssues.issueId, starred: userIssues.starred })
    .from(userIssues)
    .innerJoin(issues, eq(issues.id, userIssues.issueId))
    .where(eq(userIssues.userId, userId))
    .orderBy(asc(issues.sort));
}

describe('PATCH /v1/me/issues', () => {
  it('likes one issue and keeps every other pick and star', async () => {
    const { user, auth } = await person(picks(4, 2));
    const now = await expectPicks(await patch([{ issueId: id(6), liked: true }], { auth }));
    expect(now).toEqual([...picks(4, 2), { issueId: id(6), starred: false }]);
    expect(await storedPicks(user.id)).toEqual(now);
  });

  it('unlikes one issue, its star included, and keeps the others', async () => {
    const { user, auth } = await person(picks(4, 2));
    await expectPicks(await patch([{ issueId: id(0), liked: false }], { auth }));
    expect(await storedPicks(user.id)).toEqual(picks(4, 2).slice(1));
  });

  it('is the same however often it is sent', async () => {
    const { user, auth } = await person(picks(3, 1));
    for (let round = 0; round < 3; round += 1) {
      // Liking a starred issue again keeps its star; unliking an issue that is not liked is no error.
      await expectPicks(
        await patch(
          [
            { issueId: id(0), liked: true },
            { issueId: id(9), liked: false },
          ],
          { auth },
        ),
      );
    }
    expect(await storedPicks(user.id)).toEqual(picks(3, 1));
  });

  it('every issue can be liked, one after another, and all of them cleared', async () => {
    const { user, auth } = await person([]);
    for (const issueId of ids) {
      await expectPicks(await patch([{ issueId, liked: true }], { auth }));
    }
    expect(ids.length).toBeGreaterThan(10);
    expect(await storedPicks(user.id)).toEqual(picks(ids.length));
    const none = await patch(
      ids.map((issueId) => ({ issueId, liked: false })),
      { auth },
    );
    expect(await expectPicks(none)).toEqual([]);
    expect(await storedPicks(user.id)).toEqual([]);
    const me = await testApp.request.get('/v1/me', { auth });
    expect(await me.json()).toMatchObject({ issues: [], onboardingStep: 'done' });
  });

  it('an issue added to the list later can be liked', async () => {
    const { user, auth } = await person(picks(ids.length));
    await testApp.deps.db.insert(issues).values({
      id: 'test-later-issue',
      name: 'Later issue',
      colorLight: '#123456',
      colorDark: '#123456',
      icon: 'schools',
      sort: 900,
    });
    try {
      await expectPicks(await patch([{ issueId: 'test-later-issue', liked: true }], { auth }));
      expect((await storedPicks(user.id)).map((pick) => pick.issueId)).toEqual([
        ...ids,
        'test-later-issue',
      ]);
    } finally {
      // The list of issues is not among what is reset between two tests.
      await testApp.deps.db.delete(userIssues).where(eq(userIssues.issueId, 'test-later-issue'));
      await testApp.deps.db.delete(issues).where(eq(issues.id, 'test-later-issue'));
    }
  });

  it('keeps every like of fast taps on two devices', async () => {
    const { user, auth } = await person(picks(3, 1));
    const other = await signIn(testApp.deps.db, user, 'bearer');
    const responses = await Promise.all(
      ids
        .slice(3, 11)
        .map((issueId, index) =>
          patch([{ issueId, liked: true }], { auth: index % 2 === 0 ? auth : other }),
        ),
    );
    expect(responses.map((response) => response.status)).toEqual(Array(8).fill(200));
    expect(await storedPicks(user.id)).toEqual(picks(11, 1));
  });

  it('stars and unstars, and refuses a fourth star without changing anything', async () => {
    const { user, auth } = await person(picks(5, 2));
    await expectPicks(
      await patch(
        [
          { issueId: id(0), liked: true, starred: false },
          { issueId: id(3), liked: true, starred: true },
          { issueId: id(7), liked: true, starred: true },
        ],
        { auth },
      ),
    );
    const stored = await storedPicks(user.id);
    expect(stored.filter((pick) => pick.starred).map((pick) => pick.issueId)).toEqual([
      id(1),
      id(3),
      id(7),
    ]);
    const refused = await patch(
      [
        { issueId: id(2), liked: false },
        { issueId: id(4), liked: true, starred: true },
      ],
      { auth },
    );
    expect(await expectError(refused, 'invalid_request')).toEqual({ changes: 'too_many' });
    expect(await storedPicks(user.id)).toEqual(stored);
  });

  it('never moves the setup on', async () => {
    const { user, auth } = await person([], { onboardingStep: 'issues', onboardedAt: null });
    for (const issueId of ids.slice(0, 5)) {
      await expectPicks(await patch([{ issueId, liked: true }], { auth }));
    }
    const [row] = await testApp.deps.db
      .select({ step: users.onboardingStep })
      .from(users)
      .where(eq(users.id, user.id));
    expect(row?.step).toBe('issues');
    expect(
      await testApp.deps.db.select().from(appEvents).where(eq(appEvents.userId, user.id)),
    ).toEqual([]);
  });

  it('refuses an unknown issue with its index and changes nothing', async () => {
    const { user, auth } = await person(picks(3));
    const response = await patch(
      [
        { issueId: id(5), liked: true },
        { issueId: 'no-such-issue', liked: true },
      ],
      { auth },
    );
    expect(await expectError(response, 'unknown_issue')).toEqual({
      'changes.1.issueId': 'invalid_value',
    });
    expect(await storedPicks(user.id)).toEqual(picks(3));
  });

  it('refuses no change, an issue named twice, and a star on an issue that is unliked', async () => {
    const { auth } = await person(picks(3));
    expect(await expectError(await patch([], { auth }), 'invalid_request')).toEqual({
      changes: 'too_few',
    });
    const twice = [
      { issueId: id(0), liked: true },
      { issueId: id(0), liked: false },
    ];
    expect(await expectError(await patch(twice, { auth }), 'invalid_request')).toEqual({
      changes: 'invalid_value',
    });
    const star = [{ issueId: id(0), liked: false, starred: true }];
    expect(await expectError(await patch(star, { auth }), 'invalid_request')).toEqual({
      'changes.0.starred': 'not_allowed',
    });
  });

  it('needs a session, and an account that may write', async () => {
    const change = [{ issueId: id(0), liked: true }];
    await expectError(await patch(change), 'unauthenticated');
    const { user, auth } = await person([], {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    await expectError(await patch(change, { auth }), 'account_suspended');
    expect(await storedPicks(user.id)).toEqual([]);
  });

  it('is limited on its own, so hearts never use up the other writes of an account', async () => {
    const { user, auth } = await person([]);
    const now = testApp.deps.clock.now().getTime();
    await insertRateCounter(testApp.deps.db, {
      key: `u:${user.id}:me_issues:1m`,
      windowStart: new Date(Math.floor(now / MINUTE_MS) * MINUTE_MS),
      count: ME_ISSUES_LIMIT,
    });
    await expectError(await patch([{ issueId: id(0), liked: true }], { auth }), 'rate_limited');
    const named = await testApp.request.patch('/v1/me', {
      body: { displayName: 'Test Person' },
      auth,
    });
    expect(named.status).toBe(200);
  });

  it('writes no issue to the log', async () => {
    const { auth } = await person([]);
    await expectPicks(await patch([{ issueId: id(2), liked: true }], { auth }));
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(id(2));
    }
  });
});

describe('PUT /v1/me/issues of an app that knows ten picks at most', () => {
  it('adds to a longer set and never cuts it', async () => {
    const { user, auth } = await person(picks(14, 2));
    const body = {
      issues: [
        { issueId: id(0), starred: false },
        { issueId: id(4), starred: true },
        { issueId: id(16), starred: true },
      ],
    };
    const response = await testApp.request.put(PATH, { body, auth });
    expect(response.status).toBe(200);
    const stored = await storedPicks(user.id);
    expect(stored.map((pick) => pick.issueId)).toEqual([...ids.slice(0, 14), id(16)]);
    // The stars it names are its own; a star it does not name stays while there is room for it.
    expect(stored.filter((pick) => pick.starred).map((pick) => pick.issueId)).toEqual([
      id(1),
      id(4),
      id(16),
    ]);
  });

  it('never leaves more than three stars', async () => {
    const { user, auth } = await person(picks(12, 3));
    const body = {
      issues: ids.slice(5, 8).map((issueId) => ({ issueId, starred: true })),
    };
    expect((await testApp.request.put(PATH, { body, auth })).status).toBe(200);
    const stored = await storedPicks(user.id);
    expect(stored).toHaveLength(12);
    expect(stored.filter((pick) => pick.starred).map((pick) => pick.issueId)).toEqual(
      ids.slice(5, 8),
    );
  });

  it('replaces the set at the setup step, as before', async () => {
    const { user, auth } = await person(picks(14), { onboardingStep: 'issues', onboardedAt: null });
    expect((await testApp.request.put(PATH, { body: { issues: picks(3) }, auth })).status).toBe(
      200,
    );
    expect(await storedPicks(user.id)).toEqual(picks(3));
  });
});
