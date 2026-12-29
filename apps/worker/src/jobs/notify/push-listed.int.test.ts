import {
  commentRow,
  insertNotificationRows,
  likeRow,
  newMoneyRow,
  newRegistrationRow,
  publicDeclarationRow,
} from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import {
  getTestDb,
  idAt,
  insertCandidacy,
  insertComment,
  insertDataBundle,
  insertDeclaration,
  insertElection,
  insertJurisdiction,
  insertMoneyLoads,
  insertMoneyPersonCycle,
  insertMoneyScope,
  insertOffice,
  insertPerson,
  insertPost,
  insertPushToken,
  insertUser,
  insertVoteLoads,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakePush } from '../../testing/fakes/push.ts';
import { runJob } from '../../testing/job.ts';
import { notifyPush } from './push.ts';

// J-notify.push sends nothing for a row Activity does not list, alone or in a group
// (listedNotificationSql): the push, the list and the unread count hold the same rows.

const DAY = '2027-03-02T18:00:00.000Z';

function db() {
  return getTestDb();
}

async function write(userId: string, row: NotificationRowInput): Promise<string> {
  const id = idAt(new Date(DAY));
  await db().transaction((tx) => insertNotificationRows(tx, [{ ...row, id, userId }]));
  return id;
}

async function recipient(): Promise<string> {
  const user = await insertUser(db());
  await insertPushToken(db(), { userId: user.id, timezone: 'America/Los_Angeles' });
  return user.id;
}

/** The bodies pushed for the row alone and, unsent, for its group. */
async function pushed(userId: string, id: string, type: NotificationRowInput['type']) {
  const push = new FakePush();
  const deps = { clock: new FakeClock(DAY), push };
  await runJob(notifyPush, { kind: 'notification', notificationId: id, sessionIds: null }, deps);
  await db().execute(sql`update notifications set pushed_at = null where id = ${id}::uuid`);
  // The payload's type is the group's; every type here is one.
  await runJob(notifyPush, { kind: 'group', userId, type, sessionIds: null } as never, deps);
  return push.messages.length;
}

async function house() {
  const jurisdiction = await insertJurisdiction(db(), { name: 'Fixture County', state: 'ZZ' });
  return insertOffice(db(), { jurisdictionId: jurisdiction.id, officeTypeId: 'us-house' });
}

type Scene = { userId: string; id: string; type: NotificationRowInput['type'] };

async function registration(): Promise<Scene & { candidacyId: string; personId: string }> {
  const userId = await recipient();
  const office = await house();
  const election = await insertElection(db(), { officeId: office.id });
  const person = await insertPerson(db(), { name: 'Fixture Registrant' });
  const candidacy = await insertCandidacy(db(), {
    personId: person.id,
    electionId: election.id,
    status: 'committee_registered',
  });
  const ids = { candidacyId: candidacy.id, officeId: office.id, personId: person.id };
  const id = await write(userId, newRegistrationRow(ids));
  return { userId, id, type: 'new_registration', candidacyId: candidacy.id, personId: person.id };
}

async function money(): Promise<Scene & { personId: string }> {
  const userId = await recipient();
  await db().execute(sql`update app_flags set enabled = true where key = 'funding_on'`);
  const office = await house();
  const person = await insertPerson(db(), { name: 'Fixture Moneyholder' });
  await insertMoneyPersonCycle(db(), {
    person: { id: person.id, sourceKey: person.sourceKey },
    cycle: 2026,
    coverage: 'covered',
    totalReceiptsCents: 4_321_000,
  });
  const bundle = await insertDataBundle(db(), { kind: 'money' });
  const id = await write(
    userId,
    newMoneyRow({
      officeId: office.id,
      personId: person.id,
      bundleId: bundle.id,
      scope: 'federal',
      cycle: 2026,
    }),
  );
  return { userId, id, type: 'new_money', personId: person.id };
}

async function liked(): Promise<Scene & { postId: string }> {
  const userId = await recipient();
  const post = await insertPost(db(), { authorId: userId });
  const actor = await insertUser(db());
  const id = await write(
    userId,
    likeRow({ postId: post.id, actorId: actor.id, utcDate: '2027-03-02' }),
  );
  return { userId, id, type: 'like', postId: post.id };
}

async function commented(): Promise<Scene & { commentId: string }> {
  const userId = await recipient();
  const post = await insertPost(db(), { authorId: userId });
  const actor = await insertUser(db());
  const comment = await insertComment(db(), { postId: post.id, authorId: actor.id });
  const id = await write(
    userId,
    commentRow({
      commentId: comment.id,
      postId: post.id,
      actorId: actor.id,
      utcDate: '2027-03-02',
    }),
  );
  return { userId, id, type: 'comment', commentId: comment.id };
}

async function declared(): Promise<Scene & { declarationId: string }> {
  const userId = await recipient();
  const office = await house();
  const actor = await insertUser(db());
  const run = await insertDeclaration(db(), {
    userId: actor.id,
    officeId: office.id,
    public: true,
  });
  const id = await write(
    userId,
    publicDeclarationRow({ declarationId: run.id, officeId: office.id, declarerId: actor.id }),
  );
  return { userId, id, type: 'public_declaration', declarationId: run.id };
}

describe('J-notify.push and the rows Activity lists', () => {
  beforeEach(async () => {
    await insertMoneyScope(db());
  });

  const CASES: ReadonlyArray<[string, () => Promise<Scene & { hide: SQL }>]> = [
    [
      'a registration whose candidacy is withdrawn',
      async () => {
        const made = await registration();
        const hide = sql`update candidacies set status = 'withdrawn' where id = ${made.candidacyId}::uuid`;
        return { ...made, hide };
      },
    ],
    [
      'a registration of a retired person',
      async () => {
        const made = await registration();
        const hide = sql`update people set retired_at = now() where id = ${made.personId}::uuid`;
        return { ...made, hide };
      },
    ],
    [
      'a money report of a retired person',
      async () => {
        const made = await money();
        const hide = sql`update people set retired_at = now() where id = ${made.personId}::uuid`;
        return { ...made, hide };
      },
    ],
    [
      'a money report while funding is off',
      async () => {
        const made = await money();
        return {
          ...made,
          hide: sql`update app_flags set enabled = false where key = 'funding_on'`,
        };
      },
    ],
    [
      'a run that is no longer public',
      async () => {
        const made = await declared();
        const hide = sql`update declarations set is_public = false where id = ${made.declarationId}::uuid`;
        return { ...made, hide };
      },
    ],
  ];

  const CASES_OF_POSTS: typeof CASES = [
    [
      'a like of a removed post',
      async () => {
        const made = await liked();
        const hide = sql`update posts set status = 'removed' where id = ${made.postId}::uuid`;
        return { ...made, hide };
      },
    ],
    [
      'a removed comment',
      async () => {
        const made = await commented();
        const hide = sql`update comments set status = 'removed' where id = ${made.commentId}::uuid`;
        return { ...made, hide };
      },
    ],
  ];

  async function pushedOnlyBefore(scene: () => Promise<Scene & { hide: SQL }>): Promise<void> {
    const shown = await scene();
    expect(await pushed(shown.userId, shown.id, shown.type)).toBe(2);
    const { hide, ...row } = await scene();
    await db().execute(hide);
    expect(await pushed(row.userId, row.id, row.type)).toBe(0);
  }

  it.each(CASES)('%s is not pushed, and was before', (_, scene) => pushedOnlyBefore(scene));

  describe('with the feed open', () => {
    withFeedOpen();

    it.each(CASES_OF_POSTS)('%s is not pushed, and was before', (_, scene) =>
      pushedOnlyBefore(scene),
    );
  });
});

// The same scenes as the Activity list's suite (hydrate.int.test.ts): the two say the same number.
describe('J-notify.push over several loads of one day', () => {
  async function groupBody(userId: string, type: 'new_vote' | 'new_money'): Promise<string[]> {
    const push = new FakePush();
    const payload = { kind: 'group', userId, type, sessionIds: null } as const;
    const run = await runJob(notifyPush, payload, { clock: new FakeClock(DAY), push });
    expect(run.outcome, String(run.error)).toBe('completed');
    return push.messages.map((message) => message.body);
  }

  it.each([
    [[1, 1], '1 more new vote.'],
    [[3, 1], '3 more new votes.'],
    [[2, 4, 3], '8 more new votes.'],
  ])('loads of %j votes count the shown votes of the person named', async (counts, words) => {
    const userId = await recipient();
    await insertVoteLoads(db(), { userId, now: new Date(DAY), counts });
    const [body, ...more] = await groupBody(userId, 'new_vote');
    expect(more).toEqual([]);
    expect(body).toMatch(/^Fixture Holder voted yes on /);
    expect(body).toContain(` ${words}`);
  });

  it.each([
    [['Fixture One', 'Fixture One'], /^Fixture One has raised /],
    [['Fixture One', 'Fixture Two', 'Fixture One'], / for 2 people\.$/],
    [['Fixture One', 'Fixture Two', 'Fixture Three'], / for 3 people\.$/],
  ])('money loads of %j count each person once', async (people, words) => {
    const userId = await recipient();
    await insertMoneyLoads(db(), { userId, now: new Date(DAY), people });
    expect(await groupBody(userId, 'new_money')).toEqual([expect.stringMatching(words)]);
  });
});
