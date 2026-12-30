import {
  FLAG_CACHE_MS,
  candidacyChangedRow,
  claimDecisionRow,
  claimPromptRow,
  commentRow,
  discussionAddedRow,
  groupInvitedRow,
  insertNotificationRows,
  likeRow,
  newChatRow,
  newFilingRow,
  newMoneyRow,
  newRegistrationRow,
  newVoteRow,
  roomReplyRow,
} from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import {
  idAt,
  insertBlock,
  insertCandidacy,
  insertComment,
  insertConversation,
  insertConversationMember,
  insertDataBundle,
  insertDiscussion,
  insertElection,
  insertFinanceFilerLink,
  insertGroup,
  insertJurisdiction,
  insertMeasure,
  insertMeasureVersion,
  insertMemberVote,
  insertMessage,
  insertMoneyPersonCycle,
  insertMoneyScope,
  insertOffice,
  insertPerson,
  insertPost,
  insertRecordBody,
  insertRecordHold,
  insertRecordOverride,
  insertReport,
  insertRollCall,
  insertRoomInvitation,
  insertRoomMember,
  insertRoomMessage,
  insertUser,
  itWithFeedOpen,
  updateRoomMember,
} from '@citizenrun/db/testing';
import {
  CandidacyStatusSchema,
  MarkNotificationsReadResponseSchema,
  MeSchema,
  NotificationsPageSchema,
  newId,
} from '@citizenrun/shared';
import type { CandidacyNews, CandidacyStatus } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth } from '../../testing/request.ts';

// The Activity list and the unread count hold the same rows (E-NOTIF-01, E-ME-01 step 4): what the
// list leaves out is not counted, whatever hid it, and is counted again once it is shown.

const MINUTE_MS = 60_000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  await setFlag('records_on', true);
  await setFlag('funding_on', true);
});

function db() {
  return testApp.deps.db;
}

async function run(statement: SQL): Promise<void> {
  await db().execute(statement);
}

async function setFlag(key: 'records_on' | 'funding_on', enabled: boolean): Promise<void> {
  await run(sql`update app_flags set enabled = ${enabled} where key = ${key}`);
  // The server flag helper keeps a switch for its cache time.
  testApp.deps.clock.advance(FLAG_CACHE_MS);
}

type Viewer = { id: string; auth: TestAuth };

async function viewer(): Promise<Viewer> {
  const row = await insertUser(db());
  return { id: row.id, auth: await signIn(db(), row, 'bearer') };
}

let written = 0;

/** Writes one row for the viewer a few minutes before the clock, each newer than the last. */
async function write(userId: string, row: NotificationRowInput): Promise<string> {
  written += 1;
  const at = testApp.deps.clock.now().getTime() - 10 * MINUTE_MS + (written % 500);
  const id = idAt(new Date(at));
  await db().transaction((tx) => insertNotificationRows(tx, [{ ...row, id, userId }]));
  return id;
}

/** The type and row count of each listed group, and the unread count of the viewer's `Me`. */
async function shown(me: Viewer, client = 'ios/1.4.0') {
  const list = await testApp.request.get('/v1/notifications', { auth: me.auth, client });
  expect(list.status).toBe(200);
  const page = NotificationsPageSchema.parse(await list.json());
  const own = await testApp.request.get('/v1/me', { auth: me.auth, client });
  expect(own.status).toBe(200);
  return {
    listed: [...page.pinned, ...page.items].map((view) => [view.type, view.count]),
    unread: MeSchema.parse(await own.json()).unreadNotifications,
  };
}

async function houseOffice() {
  const jurisdiction = await insertJurisdiction(db(), { name: 'Fixture County', state: 'ZZ' });
  return insertOffice(db(), { jurisdictionId: jurisdiction.id, officeTypeId: 'us-house' });
}

async function registration(me: Viewer) {
  const office = await houseOffice();
  const election = await insertElection(db(), { officeId: office.id });
  const person = await insertPerson(db(), { name: 'Fixture Registrant' });
  const candidacy = await insertCandidacy(db(), {
    personId: person.id,
    electionId: election.id,
    status: 'committee_registered',
  });
  const ids = { candidacyId: candidacy.id, officeId: office.id, personId: person.id };
  await write(me.id, newRegistrationRow(ids));
  return { office, person, candidacy, ids };
}

async function vote(me: Viewer) {
  const office = await houseOffice();
  const person = await insertPerson(db(), { name: 'Fixture Holder' });
  const body = await insertRecordBody(db(), {
    congress: 'us-house',
    stage: 'listed',
    listedOn: '2026-01-05',
  });
  const measure = await insertMeasure(db(), { bodyId: body.id, identifier: 'H.R. 7' });
  const measureRef = { id: measure.id, sourceKey: measure.sourceKey };
  const version = await insertMeasureVersion(db(), { measure: measureRef });
  const rollCall = await insertRollCall(db(), {
    body: { id: body.id, sourceKey: body.sourceKey },
    measure: measureRef,
    version: { id: version.id, sourceKey: version.sourceKey },
    voteDate: '2027-03-01',
  });
  await insertMemberVote(db(), {
    rollCall: { id: rollCall.id, measureVersionId: version.id },
    person: { id: person.id, sourceKey: person.sourceKey },
    option: 'no',
  });
  const bundle = await insertDataBundle(db(), { kind: 'records' });
  const row = (headlineRollCallId: string) =>
    newVoteRow({
      officeId: office.id,
      personId: person.id,
      bundleId: bundle.id,
      voteDate: '2027-03-01',
      rollCallCount: 1,
      issueIds: [],
      headlineRollCallId,
    });
  await write(me.id, row(rollCall.id));
  return { office, person, body, measure, rollCall, row };
}

async function money(me: Viewer) {
  await insertMoneyScope(db());
  const office = await houseOffice();
  const person = await insertPerson(db(), { name: 'Fixture Moneyholder' });
  const personRef = { id: person.id, sourceKey: person.sourceKey };
  await insertMoneyPersonCycle(db(), {
    person: personRef,
    cycle: 2026,
    coverage: 'covered',
    totalReceiptsCents: 4_321_000,
    through: '2026-09-30',
    candidateIds: ['H6ZZ00001'],
  });
  const link = await insertFinanceFilerLink(db(), {
    person: personRef,
    cycle: 2026,
    fecCandidateId: 'H6ZZ00001',
  });
  const bundle = await insertDataBundle(db(), { kind: 'money' });
  const target = { officeId: office.id, personId: person.id, bundleId: bundle.id };
  await write(me.id, newMoneyRow({ ...target, scope: 'federal', cycle: 2026 }));
  return { office, person, link };
}

const NOTHING = { listed: [], unread: 0 };

function retireOffice(id: string) {
  return run(sql`update offices set retired_at = now() where id = ${id}::uuid`);
}

function retirePerson(id: string) {
  return run(sql`update people set retired_at = now() where id = ${id}::uuid`);
}

describe('a registration in the list and the count', () => {
  const HIDES: Record<
    string,
    (made: Awaited<ReturnType<typeof registration>>) => Promise<unknown>
  > = {
    'its office is retired': ({ office }) => retireOffice(office.id),
    'its person is retired': ({ person }) => retirePerson(person.id),
    'its candidacy is withdrawn': ({ candidacy }) =>
      run(sql`update candidacies set status = 'withdrawn' where id = ${candidacy.id}::uuid`),
    'its candidacy is disqualified': ({ candidacy }) =>
      run(sql`update candidacies set status = 'disqualified' where id = ${candidacy.id}::uuid`),
  };

  it('is in both while it stands, and stays once the candidate has filed', async () => {
    const me = await viewer();
    const { candidacy } = await registration(me);
    const both = { listed: [['new_registration', 1]], unread: 1 };
    expect(await shown(me)).toEqual(both);
    await run(sql`update candidacies set status = 'filed' where id = ${candidacy.id}::uuid`);
    expect(await shown(me)).toEqual(both);
  });

  it.each(Object.entries(HIDES))('is in neither once %s', async (_, hide) => {
    const me = await viewer();
    await hide(await registration(me));
    expect(await shown(me)).toEqual(NOTHING);
  });
});

/** A filed candidacy whose history then takes the steps, and the row that tells of the last one. */
async function changed(me: Viewer, news: CandidacyNews, status: CandidacyStatus) {
  testApp.deps.chatsClientMin = { ios: '1.4.0', android: '1.4.0', web: '1.4.0' };
  const office = await houseOffice();
  const election = await insertElection(db(), { officeId: office.id });
  const person = await insertPerson(db(), { name: 'Fixture Candidate' });
  const candidacy = await insertCandidacy(db(), {
    personId: person.id,
    electionId: election.id,
    party: 'democratic',
    status,
  });
  const ids = { candidacyId: candidacy.id, officeId: office.id, personId: person.id };
  await write(me.id, candidacyChangedRow({ ...ids, contestId: candidacy.id, news, step: 1 }));
  return { office, election, person, candidacy, ids };
}

function setStatus(id: string, status: CandidacyStatus, absent = false) {
  const step = { status, on: '2027-02-01', source_url: null, ...(absent ? { absent } : {}) };
  return run(sql`update candidacies
    set status = ${status}, status_history = status_history || ${JSON.stringify([step])}::jsonb
    where id = ${id}::uuid`);
}

describe('news of a known candidacy in the list and the count', () => {
  const ROW = { listed: [['candidacy_changed', 1]], unread: 1 };

  it.each<[CandidacyNews, CandidacyStatus, CandidacyStatus[], CandidacyStatus[]]>([
    ['withdrawn', 'withdrawn', [], ['filed', 'on_ballot', 'disqualified']],
    ['disqualified', 'disqualified', [], ['filed', 'withdrawn']],
    ['qualified', 'qualified', ['on_ballot', 'won', 'lost'], ['filed', 'withdrawn']],
    ['on_ballot', 'on_ballot', ['advanced', 'lost'], ['qualified', 'disqualified']],
    ['advanced', 'advanced', ['won'], ['on_ballot', 'withdrawn']],
    ['again', 'filed', ['qualified', 'won'], ['withdrawn', 'committee_registered']],
  ])('"%s" is in both while it is so', async (news, status, stays, ends) => {
    const me = await viewer();
    const { candidacy } = await changed(me, news, status);
    expect(await shown(me)).toEqual(ROW);
    for (const next of stays) {
      await setStatus(candidacy.id, next);
      expect(await shown(me), next).toEqual(ROW);
    }
    for (const next of ends) {
      await setStatus(candidacy.id, next);
      expect(await shown(me), next).toEqual(NOTHING);
    }
    await setStatus(candidacy.id, status);
    expect(await shown(me)).toEqual(ROW);
  });

  it('a withdrawal no list states any more is in neither', async () => {
    const me = await viewer();
    const { candidacy } = await changed(me, 'withdrawn', 'withdrawn');
    await setStatus(candidacy.id, 'withdrawn', true);
    expect(await shown(me)).toEqual(NOTHING);
  });

  it('who still stands on another party line has not left the race', async () => {
    const me = await viewer();
    const { person, election } = await changed(me, 'withdrawn', 'withdrawn');
    const other = await insertCandidacy(db(), {
      personId: person.id,
      electionId: election.id,
      party: 'working_families',
      status: 'filed',
    });
    expect(await shown(me)).toEqual(NOTHING);
    await setStatus(other.id, 'withdrawn');
    expect(await shown(me)).toEqual(ROW);
  });

  it.each<[string, (made: Awaited<ReturnType<typeof changed>>) => Promise<unknown>]>([
    ['its office is retired', ({ office }) => retireOffice(office.id)],
    ['its person is retired', ({ person }) => retirePerson(person.id)],
    [
      'an undone load took the candidacy away',
      ({ candidacy }) => run(sql`delete from candidacies where id = ${candidacy.id}::uuid`),
    ],
  ])('is in neither once %s', async (_, hide) => {
    const me = await viewer();
    await hide(await changed(me, 'on_ballot', 'on_ballot'));
    expect(await shown(me)).toEqual(NOTHING);
  });

  it('an app that has no words for it neither lists nor counts it', async () => {
    const me = await viewer();
    const { ids } = await changed(me, 'on_ballot', 'on_ballot');
    await write(me.id, newFilingRow(ids));
    const older = { listed: [['new_filing', 1]], unread: 1 };
    for (const client of ['ios/1.3.9', 'web']) {
      expect(await shown(me, client), client).toEqual(older);
    }
    expect((await shown(me, 'ios/1.4.0')).unread).toBe(2);
    // Marking all read answers the count of the same app.
    const answer = await testApp.request.post('/v1/notifications/read', {
      auth: me.auth,
      client: 'ios/1.3.9',
      body: { ids: [newId()] },
    });
    expect(MarkNotificationsReadResponseSchema.parse(await answer.json()).unread).toBe(1);
    // A platform with no release that has the words.
    testApp.deps.chatsClientMin = { ios: null, android: null, web: null };
    expect(await shown(me)).toEqual(older);
  });

  it.each<[string, (made: Awaited<ReturnType<typeof changed>>) => Promise<unknown>]>([
    [
      'while a report on the candidacy is open',
      ({ candidacy }) =>
        insertReport(db(), { targetType: 'candidacy', targetId: candidacy.id, status: 'open' }),
    ],
    [
      'once the election is retired',
      ({ election }) =>
        run(sql`update elections set retired_at = now() where id = ${election.id}::uuid`),
    ],
  ])('no news of a candidacy is in either %s', async (_, hide) => {
    const me = await viewer();
    const made = await changed(me, 'on_ballot', 'on_ballot');
    await write(me.id, newFilingRow(made.ids));
    const registered = await insertCandidacy(db(), {
      personId: made.person.id,
      electionId: made.election.id,
      status: 'committee_registered',
    });
    await write(me.id, newRegistrationRow({ ...made.ids, candidacyId: registered.id }));
    expect((await shown(me)).unread).toBe(3);
    await hide(made);
    await hide({ ...made, candidacy: registered });
    expect(await shown(me)).toEqual(NOTHING);
    await run(sql`update reports set status = 'dismissed'`);
    await run(sql`update elections set retired_at = null`);
    expect((await shown(me)).unread).toBe(3);
  });

  it('a filing is in neither once its candidacy is gone', async () => {
    const me = await viewer();
    const { candidacy, ids } = await registration(me);
    await setStatus(candidacy.id, 'filed');
    await write(me.id, newFilingRow(ids));
    expect((await shown(me)).unread).toBe(2);
    await run(sql`delete from candidacies where id = ${candidacy.id}::uuid`);
    expect(await shown(me)).toEqual(NOTHING);
  });
});

describe('a vote in the list and the count', () => {
  const HIDES: Record<string, (made: Awaited<ReturnType<typeof vote>>) => Promise<unknown>> = {
    'the vote is held': ({ rollCall, person, measure }) =>
      insertRecordHold(db(), {
        targetType: 'member_vote',
        targetId: rollCall.id,
        personId: person.id,
        measureId: measure.id,
        targetKey: `${rollCall.sourceKey}|${person.sourceKey}`,
      }),
    "its measure's label is withdrawn": ({ measure }) =>
      insertRecordOverride(db(), {
        targetType: 'measure_label',
        targetKey: measure.sourceKey,
        value: { target_type: 'measure_label', action: 'withdraw' },
      }),
    'its body is off': ({ body }) =>
      run(sql`update record_bodies set stage = 'off' where id = ${body.id}::uuid`),
    'its person is retired': ({ person }) => retirePerson(person.id),
    'its office is retired': ({ office }) => retireOffice(office.id),
  };

  it('is in both while records are on, in neither while they are off', async () => {
    const me = await viewer();
    await vote(me);
    const both = { listed: [['new_vote', 1]], unread: 1 };
    expect(await shown(me)).toEqual(both);
    await setFlag('records_on', false);
    expect(await shown(me)).toEqual(NOTHING);
    await setFlag('records_on', true);
    expect(await shown(me)).toEqual(both);
  });

  it.each(Object.entries(HIDES))('is in neither once %s', async (_, hide) => {
    const me = await viewer();
    await hide(await vote(me));
    expect(await shown(me)).toEqual(NOTHING);
  });

  it('a hidden row does not take the shown rows of its group with it', async () => {
    const me = await viewer();
    const { row } = await vote(me);
    // A newer row of the same office and day, whose roll call is not shown.
    await write(me.id, { ...row(newId()), dedupeKey: `fixture:${newId()}` });
    expect(await shown(me)).toEqual({ listed: [['new_vote', 1]], unread: 1 });
  });
});

describe('a money report in the list and the count', () => {
  const HIDES: Record<string, (made: Awaited<ReturnType<typeof money>>) => Promise<unknown>> = {
    "the person's finance link is held": ({ person }) =>
      insertRecordHold(db(), {
        targetType: 'finance_link',
        personId: person.id,
        targetKey: `fixture-finance-link-${person.id}`,
      }),
    'the finance link of its period is withdrawn': ({ link }) =>
      insertRecordOverride(db(), {
        targetType: 'finance_link',
        targetKey: link.sourceKey,
        value: { target_type: 'finance_link', action: 'withdraw' },
      }),
    'its period is no longer covered': ({ person }) =>
      run(sql`delete from money_person_cycles where person_id = ${person.id}::uuid`),
    'its person is retired': ({ person }) => retirePerson(person.id),
  };

  it('is in both while funding is on, in neither while it is off', async () => {
    const me = await viewer();
    await money(me);
    expect(await shown(me)).toEqual({ listed: [['new_money', 1]], unread: 1 });
    await setFlag('funding_on', false);
    expect(await shown(me)).toEqual(NOTHING);
  });

  it.each(Object.entries(HIDES))('is in neither once %s', async (_, hide) => {
    const me = await viewer();
    await hide(await money(me));
    expect(await shown(me)).toEqual(NOTHING);
  });

  it('marking another row read answers the same count', async () => {
    const me = await viewer();
    await registration(me);
    const { person } = await money(me);
    await retirePerson(person.id);
    const response = await testApp.request.post('/v1/notifications/read', {
      auth: me.auth,
      body: { ids: [newId()] },
    });
    expect(response.status).toBe(200);
    expect(MarkNotificationsReadResponseSchema.parse(await response.json()).unread).toBe(1);
  });
});

describe('the other rows in the list and the count', () => {
  it('a filing, a prompt and a claim decision of a retired person are in neither', async () => {
    const me = await viewer();
    const { ids, person, candidacy } = await registration(me);
    await setStatus(candidacy.id, 'filed');
    await write(me.id, newFilingRow(ids));
    await write(me.id, claimPromptRow(ids));
    await write(
      me.id,
      claimDecisionRow({ claimId: candidacy.id, personId: person.id, decision: 'approved' }),
    );
    expect((await shown(me)).unread).toBe(4);
    await retirePerson(person.id);
    expect(await shown(me)).toEqual(NOTHING);
  });

  it.each(CandidacyStatusSchema.options)(
    'a filing and a prompt with a candidacy that is %s say what is on file',
    async (status) => {
      const me = await viewer();
      const { ids, candidacy } = await registration(await viewer());
      await setStatus(candidacy.id, status);
      await write(me.id, newFilingRow(ids));
      await write(me.id, claimPromptRow(ids));
      // Both sentences say that the person filed. Who has only a committee did not.
      expect((await shown(me)).unread).toBe(status === 'committee_registered' ? 0 : 2);
    },
  );

  it('a person merged into one who has a page keeps the row', async () => {
    const me = await viewer();
    const { person } = await registration(me);
    const survivor = await insertPerson(db(), { name: 'Fixture Survivor' });
    await run(
      sql`update people set merged_into = ${survivor.id}::uuid, retired_at = now()
          where id = ${person.id}::uuid`,
    );
    expect(await shown(me)).toEqual({ listed: [['new_registration', 1]], unread: 1 });
    await retirePerson(survivor.id);
    expect(await shown(me)).toEqual(NOTHING);
  });

  itWithFeedOpen(
    'a like of a removed post and a row of a blocked user are in neither',
    async () => {
      const me = await viewer();
      const [liker, commenter] = [await insertUser(db()), await insertUser(db())];
      const post = await insertPost(db(), { authorId: me.id });
      const comment = await insertComment(db(), { postId: post.id, authorId: commenter.id });
      await write(me.id, likeRow({ postId: post.id, actorId: liker.id, utcDate: '2027-03-01' }));
      await write(
        me.id,
        commentRow({
          commentId: comment.id,
          postId: post.id,
          actorId: commenter.id,
          utcDate: '2027-03-01',
        }),
      );
      expect((await shown(me)).unread).toBe(2);
      await insertBlock(db(), { blockerId: me.id, blockedId: commenter.id });
      expect(await shown(me)).toEqual({ listed: [['like', 1]], unread: 1 });
      await run(sql`update posts set status = 'removed' where id = ${post.id}::uuid`);
      expect(await shown(me)).toEqual(NOTHING);
    },
  );

  itWithFeedOpen('a removed comment leaves its group, and the others stay', async () => {
    const me = await viewer();
    const post = await insertPost(db(), { authorId: me.id });
    const made = [];
    for (let index = 0; index < 2; index += 1) {
      const author = await insertUser(db());
      const comment = await insertComment(db(), { postId: post.id, authorId: author.id });
      await write(
        me.id,
        commentRow({
          commentId: comment.id,
          postId: post.id,
          actorId: author.id,
          utcDate: '2027-03-01',
        }),
      );
      made.push(comment);
    }
    expect(await shown(me)).toEqual({ listed: [['comment', 2]], unread: 2 });
    await run(sql`update comments set status = 'removed' where id = ${made[1]?.id ?? ''}::uuid`);
    expect(await shown(me)).toEqual({ listed: [['comment', 1]], unread: 1 });
  });
});

type ChatType = 'new_chat' | 'group_invited' | 'discussion_added' | 'room_reply';

/** Each kind of row about a chat, as it is stored when it is told; it is listed and counted. */
async function toldOfChat(type: ChatType) {
  testApp.deps.chatsClientMin = { ios: '1.4.0', android: '1.4.0', web: '1.4.0' };
  const made = await storeChatRow(type);
  expect(await shown(made.me)).toEqual({ listed: [[type, 1]], unread: 1 });
  return made;
}

async function storeChatRow(type: ChatType) {
  const me = await viewer();
  const other = (await insertUser(db())).id;
  switch (type) {
    case 'new_chat': {
      const { id } = await insertConversation(db(), { users: [me.id, other] });
      await insertMessage(db(), { conversationId: id, senderId: other });
      await write(me.id, newChatRow({ conversationId: id, otherId: other }));
      return { me, other, id };
    }
    case 'group_invited': {
      const room = await insertGroup(db());
      await insertRoomMember(db(), room.id, other, { role: 'owner', entry: 'created' });
      const input = { roomId: room.id, inviterId: other };
      const { id } = await insertRoomInvitation(db(), { ...input, inviteeId: me.id });
      await write(me.id, groupInvitedRow({ ...input, invitationId: id, day: '2027-01-21' }));
      return { me, other, id, roomId: room.id };
    }
    case 'discussion_added': {
      const person = await insertPerson(db(), { name: 'Fixture Subject' });
      const room = await insertDiscussion(db(), { kind: 'person', id: person.id });
      const joinedAt = new Date('2027-01-21T23:59:00.000Z');
      await insertRoomMember(db(), room.id, me.id, { entry: 'follow', joinedAt });
      await write(me.id, discussionAddedRow({ day: '2027-01-21' }));
      return { me, other, id: person.id, roomId: room.id };
    }
    case 'room_reply': {
      const room = await insertDiscussion(db(), { kind: 'office', id: (await houseOffice()).id });
      await insertRoomMember(db(), room.id, me.id);
      await insertRoomMember(db(), room.id, other);
      const said = await insertRoomMessage(db(), { roomId: room.id, senderId: me.id });
      const reply = { roomId: room.id, senderId: other };
      const { id, position } = await insertRoomMessage(db(), { ...reply, replyToId: said.id });
      await write(me.id, roomReplyRow({ ...reply, messageId: id, position }));
      return { me, other, id, roomId: room.id };
    }
  }
}

describe('rows about chats in the list and the count', () => {
  const leave = { status: 'left', endedAt: new Date() } as const;

  it.each(['new_chat', 'group_invited', 'discussion_added', 'room_reply'] as const)(
    '%s is in both for an app with chats, and in neither for one without',
    async (type) => {
      const { me } = await toldOfChat(type);
      expect(await shown(me, 'ios/1.3.9')).toEqual(NOTHING);
    },
  );

  it.each(['new_chat', 'group_invited', 'room_reply'] as const)(
    '%s is in neither across a block, whoever made it, or once the other one is suspended',
    async (type) => {
      const { me, other } = await toldOfChat(type);
      await insertBlock(db(), { blockerId: me.id, blockedId: other });
      expect(await shown(me)).toEqual(NOTHING);
      await run(sql`delete from blocks`);
      expect((await shown(me)).unread).toBe(1);
      await insertBlock(db(), { blockerId: other, blockedId: me.id });
      expect(await shown(me)).toEqual(NOTHING);
      await run(sql`delete from blocks`);
      await run(sql`update users set status = 'suspended', suspended_at = now(),
        suspended_reason = 'spam' where id = ${other}::uuid`);
      expect(await shown(me)).toEqual(NOTHING);
    },
  );

  it('a conversation whose only message is held, refused or removed has no row', async () => {
    const { me } = await toldOfChat('new_chat');
    for (const change of [
      sql`status = 'processing', media_key = 'fixture'`,
      sql`status = 'blocked', media_key = 'fixture'`,
      sql`status = 'sent', deleted_at = now()`,
    ]) {
      await run(sql`update messages set ${change}`);
      expect(await shown(me)).toEqual(NOTHING);
    }
  });

  it.each<[string, { muted?: boolean; clearedAt?: Date } | 'declined']>([
    ['muted', { muted: true }],
    ['deleted by the viewer', { clearedAt: new Date() }],
    ['declined', 'declined'],
  ])('a conversation that is %s has no row', async (_, change) => {
    const { me, id } = await toldOfChat('new_chat');
    if (change === 'declined') {
      await run(sql`update conversations set status = 'declined', declined_at = now()
        where id = ${id}::uuid`);
    } else {
      await insertConversationMember(db(), { conversationId: id, userId: me.id, ...change });
    }
    expect(await shown(me)).toEqual(NOTHING);
  });

  it.each<[string, SQL]>([
    ['accepted', sql`update room_invitations set status = 'accepted', decided_at = now()`],
    ['declined', sql`update room_invitations set status = 'declined', decided_at = now()`],
    ['taken back', sql`update room_invitations set status = 'revoked', decided_at = now()`],
    ['past its last day', sql`update room_invitations set expires_at = now()`],
    ['silent', sql`update room_invitations set silent = true`],
    ['into a group that was closed', sql`update rooms set state = 'archived'`],
  ])('an invitation that is %s has no row', async (_, statement) => {
    const { me } = await toldOfChat('group_invited');
    await run(statement);
    expect(await shown(me)).toEqual(NOTHING);
  });

  it.each<[string, (made: { me: Viewer; roomId: string }) => Promise<unknown>]>([
    ['is left', ({ me, roomId }) => updateRoomMember(db(), roomId, me.id, leave)],
    ['is muted', ({ me, roomId }) => updateRoomMember(db(), roomId, me.id, { muted: true })],
    ['is hidden', ({ roomId }) => run(sql`update rooms set state = 'hidden' where id = ${roomId}`)],
  ])('an added discussion and an answer have no row once the room %s', async (_, hide) => {
    for (const type of ['discussion_added', 'room_reply'] as const) {
      const { me, roomId = '' } = await toldOfChat(type);
      await hide({ me, roomId });
      expect(await shown(me), type).toEqual(NOTHING);
    }
  });

  it('an added discussion goes with the page of its person, and stays with a retired one', async () => {
    const { me, id } = await toldOfChat('discussion_added');
    await retirePerson(id);
    expect((await shown(me)).unread).toBe(1);
    await run(sql`insert into suppressions (id, target_table, target_key, field, reason)
      select ${newId()}::uuid, 'people', source_key, '*', 'legal' from people
      where id = ${id}::uuid`);
    expect(await shown(me)).toEqual(NOTHING);
  });

  it('only discussions that a follow of the day brought count for its row', async () => {
    const { me, roomId = '' } = await toldOfChat('discussion_added');
    await run(sql`update room_members set joined_at = '2027-01-22T00:00:00Z'
      where room_id = ${roomId}::uuid`);
    expect(await shown(me)).toEqual(NOTHING);
    await run(sql`update room_members set joined_at = '2027-01-21T00:00:00Z', entry = 'fill_in'
      where room_id = ${roomId}::uuid`);
    expect(await shown(me)).toEqual(NOTHING);
  });

  it.each<[string, SQL]>([
    [
      'removed',
      sql`update room_messages set deleted_at = now(), removed_by = 'author' where id = `,
    ],
    ['held', sql`update room_messages set status = 'held' where id = `],
  ])('an answer that is %s has no row', async (_, statement) => {
    const { me, id } = await toldOfChat('room_reply');
    await run(sql`${statement} ${id}::uuid`);
    expect(await shown(me)).toEqual(NOTHING);
  });

  it('an answer from before the viewer came back has no row', async () => {
    const { me, roomId = '' } = await toldOfChat('room_reply');
    await updateRoomMember(db(), roomId, me.id, { historyFloor: 2 });
    expect(await shown(me)).toEqual(NOTHING);
  });
});
