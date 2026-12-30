import { APP_PICTURES, buildSharedCard, sharedCardAlt } from '@citizenrun/cards/shared';
import { posts } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  idAt,
  insertCandidacy,
  insertComment,
  insertElection,
  insertFeedSnapshot,
  insertLike,
  insertOffice,
  insertPerson,
  insertPost,
  insertRateCounter,
  insertRecordBodyMember,
  insertRecordHold,
  insertRecordOverride,
  insertResult,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  CreateShareResponseSchema,
  ErrorEnvelopeSchema,
  FeedPageSchema,
  LIMITS,
  PostViewPageSchema,
  PostViewSchema,
  SharePreviewSchema,
  moneyShareKey,
  postItemKey,
} from '@citizenrun/shared';
import type {
  CreateShareResponse,
  FeedSnapshotItem,
  PostView,
  SharedThing,
  SharePreview,
  ShareType,
} from '@citizenrun/shared';
import { findForbiddenKeys } from '@citizenrun/shared/record';
import { marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { earlyInMinute, expectEnvelope } from '../../services/funding/testing/routes.ts';
import {
  insertFederalScope,
  insertFundedPerson,
} from '../../services/funding/testing/worked-examples.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type { RecordFixture } from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';
import { pageTranslator } from '../../web/public-pages/context.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// E-SHR-01 and E-SHR-02 (D-1160): what may be shared, what a share says as the record changes, and
// where a share is read.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
const CAMPAIGN = {
  fecId: 'C99999701',
  name: 'Fixture Share Campaign',
  candidateId: 'H9ZZ97001',
  group: 'house',
};

/** The proof of an election day that a page states. */
const READ_DAY = {
  election_date: {
    source_url: 'https://example.test/calendar',
    quote: null,
    checked_at: '2026-09-01T00:00:00Z',
    confidence: 'high',
  },
};
const WORKED_OUT_DAY = {
  election_date: { ...READ_DAY.election_date, derived: { rule: 'fixture' } },
};

type Member = { userId: string; auth: TestAuth };

let testApp: TestApp;
let db: Db;
let f: RecordFixture;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
  f = await insertRecordFixture(db);
  await turnRecordSwitches(db, testApp.deps.clock, { records: true, funding: true });
  await openSharing(true);
});

function now(): Date {
  return testApp.deps.clock.now();
}

async function openSharing(enabled: boolean): Promise<void> {
  await db.execute(sql`update app_flags set enabled = ${enabled} where key = 'shares_open'`);
  testApp.deps.clock.advance(31 * SECOND_MS);
}

async function member(ageMs: number = 30 * DAY_MS): Promise<Member> {
  const createdAt = new Date(now().getTime() - ageMs);
  const row = await insertUser(db, { createdAt, onboardedAt: createdAt });
  return { userId: row.id, auth: await signIn(db, row, 'bearer') };
}

function post(as: Member | null, body: unknown): Promise<TestResponse> {
  return testApp.request.post('/v1/shares', { body, ...(as === null ? {} : { auth: as.auth }) });
}

async function share(
  as: Member,
  type: ShareType,
  key: string,
  extra: { note?: string; id?: string; replaces?: string; status?: number } = {},
): Promise<CreateShareResponse> {
  const { status = 201, id = idAt(now()), ...rest } = extra;
  const response = await post(as, { id, type, key, ...rest });
  const text = await response.text();
  expect(response.status, text).toBe(status);
  const body: unknown = JSON.parse(text);
  const parsed = CreateShareResponseSchema.parse(body);
  // Exactly the declared keys, and none that names a giver.
  expect(parsed).toStrictEqual(body);
  expect(findForbiddenKeys(body)).toEqual([]);
  return parsed;
}

async function preview(as: Member | null, type: ShareType, key: string): Promise<SharePreview> {
  const response = await testApp.request.get(
    `/v1/shares/preview?type=${type}&key=${encodeURIComponent(key)}`,
    as === null ? {} : { auth: as.auth },
  );
  expect(response.status).toBe(200);
  return SharePreviewSchema.parse(await response.json());
}

async function postOf(as: Member | null, id: string): Promise<PostView | null> {
  const response = await testApp.request.get(
    `/v1/posts/${id}`,
    as === null ? {} : { auth: as.auth },
  );
  if (response.status === 404) {
    return null;
  }
  return PostViewSchema.parse(await response.json());
}

async function sharedOf(as: Member | null, id: string): Promise<SharedThing | null> {
  return (await postOf(as, id))?.shared ?? null;
}

function voteKey(index = 0, person = f.member): string {
  const measure = f.measures[index];
  if (measure === undefined) {
    throw new Error('no such measure');
  }
  return `${measure.rollCallKey}|${person.key}`;
}

/** A person whose campaign reported a total through a day. */
async function funded(slug = 'fixture-share-funded') {
  await insertFederalScope(db);
  resetRecordContextCache();
  const official = await insertFundedPerson(db, {
    name: 'Fixture Funded',
    slug,
    campaign: CAMPAIGN,
  });
  const key = moneyShareKey({ personId: official.person.id, scope: 'federal', cycle: 2026 });
  return { ...official, key };
}

/** A result of a new office, won by the first of two candidates. */
async function decided(marginVotes = 312) {
  const office = await insertOffice(db, { seats: 1 });
  const result = await insertResult(db, {
    officeId: office.id,
    contested: true,
    totalVotes: 1000,
    marginVotes,
    candidates: [
      { name: 'Fixture Winner', party: null, votes: 656, winner: true },
      { name: 'Fixture Loser', party: null, votes: 344, winner: false },
    ],
  });
  return { office, result };
}

/** A district that leans 20 points one way: its office is called decided in the primary, with the general ahead. */
async function leaning(officeId: string): Promise<void> {
  await db.execute(
    sql`update offices set partisan = true, decided_in = 'primary' where id = ${officeId}::uuid`,
  );
  await db.execute(
    sql`update districts set lean = 20
        where id = (select district_id from offices where id = ${officeId}::uuid)`,
  );
  await insertElection(db, {
    officeId,
    kind: 'general',
    electionDate: new Date(now().getTime() + 60 * DAY_MS).toISOString().slice(0, 10),
  });
}

async function holdVote(key: string): Promise<void> {
  await insertRecordHold(db, {
    targetType: 'member_vote',
    targetKey: key,
    personId: f.member.id,
    measureId: f.measures[0]?.id ?? null,
  });
}

function storedPost(postId: string): FeedSnapshotItem {
  return {
    key: postItemKey(postId),
    type: 'post',
    ref: { post_id: postId },
    reason: 'popular',
    reason_ref: null,
    explore: false,
    issue_id: null,
    office_type_id: null,
    score: 1,
    features: null,
  };
}

describe('POST /v1/shares: what may be shared', () => {
  it('shares each kind, with the thing drawn from the record', async () => {
    const as = await member();
    const money = await funded();
    const { office, result } = await decided();

    const vote = await share(as, 'vote', voteKey(), { note: 'A fixture note.' });
    expect(vote.outcome).toBe('created');
    expect(vote.post).toMatchObject({
      kind: 'share',
      status: 'live',
      caption: 'A fixture note.',
      media: [],
      viewer: { isAuthor: true },
      shared: {
        type: 'vote',
        key: voteKey(),
        state: 'ok',
        statement: { template: 'share.vote', values: { name: 'Fixture Member A', option: 'yes' } },
      },
    });
    expect(vote.post.shared?.href).toContain(`/c/${f.member.slug}/record/`);

    const raised = await share(as, 'money', money.key);
    expect(raised.post.shared).toMatchObject({
      type: 'money',
      state: 'ok',
      href: `/c/${money.person.slug}/funding?cycle=2026`,
      statement: {
        template: 'share.money',
        values: { raisedCents: 400_000_000, cycle: 2026, through: '2026-09-30' },
      },
    });

    const won = await share(as, 'result', result.id);
    expect(won.post.shared).toMatchObject({
      type: 'result',
      href: `/office/${office.slug}`,
      statement: {
        template: 'share.result_won',
        values: { winner: 'Fixture Winner', count: 312, certified: false },
      },
    });

    const person = await share(as, 'person', f.member.id);
    expect(person.post.shared).toMatchObject({
      type: 'person',
      href: `/c/${f.member.slug}`,
      statement: { template: 'share.person_holds' },
    });

    // An office keeps the row and the wire kind every client knows, and gains `shared`.
    const seat = await share(as, 'office', office.id);
    expect(seat.post).toMatchObject({
      kind: 'office_share',
      sharedOffice: { id: office.id },
      shared: { type: 'office', key: office.id, state: 'ok', href: `/office/${office.slug}` },
    });
    // The app's own card draws each answer, and none as the quiet card of a thing with no facts.
    const t = pageTranslator('Fixture');
    const ctx = { locale: 'en', now: now() };
    for (const { post: shown } of [vote, raised, won, person, seat]) {
      const thing = shown.shared;
      if (thing === null || thing === undefined) {
        throw new Error('a share says what it is about');
      }
      expect(buildSharedCard(thing, t, ctx, APP_PICTURES).kind, thing.type).not.toBe('quiet');
      expect(sharedCardAlt(thing, t, ctx), thing.type).not.toBe('');
    }
    // Nobody is told that they were shared about.
    expect(await queuedJobs(db, 'notify.event')).toEqual([]);
  });

  it('says who the person is to the office, and where the vote was', async () => {
    const as = await member();
    // A member until 2025 who runs again.
    await db.execute(sql`delete from position_claim_evidence`);
    await db.execute(
      sql`update member_votes set person_id = ${f.candidate.id}::uuid
          where person_id = ${f.member.id}::uuid
            and roll_call_id = (select id from roll_calls where source_key = ${voteKey().split('|')[0]})`,
    );
    await insertRecordBodyMember(db, {
      body: { id: f.bodyId, sourceKey: f.bodyKey },
      person: { id: f.candidate.id, sourceKey: f.candidate.key },
      firstDay: '2023-01-03',
      lastDay: '2025-12-31',
      isCurrent: false,
    });
    const { post: vote } = await share(as, 'vote', voteKey(0, f.candidate));
    expect(vote.shared).toMatchObject({
      details: {
        person: { standing: 'candidate', until: null, office: { state: 'ZZ' } },
        vote: { issueId: f.issueId },
      },
    });
    if (vote.shared?.type !== 'vote') {
      throw new Error('not a vote');
    }
    // A day that was worked out is not said as the day people vote.
    expect(vote.shared.details?.person.electionDate).toBeNull();
    await db.execute(sql`update elections set field_meta = ${JSON.stringify(READ_DAY)}::jsonb`);
    expect(await sharedOf(as, vote.id)).toMatchObject({
      details: {
        person: { electionDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/u) as string },
      },
    });
    const [body] = await db.execute<{ name: string }>(
      sql`select name from record_bodies`,
      'objects',
    );
    expect(vote.shared.details?.vote.body).toBe(body?.name);

    // Somebody who left the seat is an earlier holder, with the day.
    await db.execute(
      sql`update officeholders set since = '2023-01-03', until = '2025-06-30'
          where person_id = ${f.member.id}::uuid`,
    );
    const shown = await preview(null, 'person', f.member.id);
    expect(shown.shared).toMatchObject({
      statement: { template: 'share.person_held' },
      details: { person: { standing: 'held', until: '2025-06-30' } },
    });
  });

  it('names the office money was raised for, which is not always the one held', async () => {
    const as = await member();
    const money = await funded();
    await db.execute(sql`update money_person_cycles set office_id = null`);
    const { post: raised } = await share(as, 'money', money.key);
    expect(raised.shared).toMatchObject({
      statement: { values: { cycle: 2026, level: 'federal' } },
      details: { money: { level: 'federal', campaign: null } },
    });
    const sought = await insertOffice(db, { title: 'Fixture Other Seat' });
    await db.execute(sql`update money_person_cycles set office_id = ${sought.id}::uuid`);
    const later = await sharedOf(null, raised.id);
    expect(later).toMatchObject({
      state: 'ok',
      details: { money: { campaign: { office: 'Fixture Other Seat', state: sought.state } } },
    });
  });

  it('says that a vote was no vote on the measure only where its kind says so', async () => {
    const as = await member();
    const { post: vote } = await share(as, 'vote', voteKey());
    const said: [string, string, string][] = [
      ['passage', 'for_measure', 'share.vote'],
      ['fast_track', 'for_measure', 'share.vote'],
      ['nomination', 'none', 'share.vote'],
      ['committee', 'none', 'share.vote'],
      ['unknown', 'none', 'share.vote'],
      ['amendment', 'none', 'share.vote_motion'],
      ['killing', 'stopped_measure', 'share.vote_motion'],
      ['procedure', 'none', 'share.vote_motion'],
      ['special_rule', 'none', 'share.vote_motion'],
    ];
    for (const [kind, relation, template] of said) {
      await db.execute(sql`update roll_calls set kind = ${kind}, yes_relation = ${relation},
                             fast_track_statute = ${kind === 'fast_track' ? 'aeca_36b' : null},
                             not_counted_reason = ${relation === 'for_measure' ? null : 'motion_kind'}
                           where source_key = ${voteKey().split('|')[0]}`);
      expect((await sharedOf(null, vote.id))?.statement?.template, kind).toBe(template);
    }
  });

  it('names no topic whose label was withdrawn, and no title that only repeats the number', async () => {
    const as = await member();
    const [first] = f.measures;
    if (first === undefined) {
      throw new Error('no such measure');
    }
    const { post: vote } = await share(as, 'vote', voteKey());
    await db.execute(sql`update measures set title = identifier where id = ${first.id}::uuid`);
    expect(await sharedOf(null, vote.id)).toMatchObject({
      details: { vote: { issueId: f.issueId, measure: { title: null } } },
    });
    await insertRecordOverride(db, {
      targetType: 'measure_label',
      targetKey: first.key,
      measureId: first.id,
      action: 'withdraw',
      value: { target_type: 'measure_label', action: 'withdraw' },
    });
    expect(await sharedOf(null, vote.id)).toMatchObject({ details: { vote: { issueId: null } } });
  });

  it('refuses a key nobody made', async () => {
    const as = await member();
    const money = await funded();
    const [rollCall = ''] = voteKey().split('|');
    const refused: [ShareType, string][] = [
      ['vote', `${rollCall}|${f.candidate.key}`],
      ['vote', `${rollCall}9999|${f.member.key}`],
      ['vote', 'nothing'],
      ['money', moneyShareKey({ personId: money.person.id, scope: 'federal', cycle: 2024 })],
      ['money', moneyShareKey({ personId: money.person.id, scope: 'wa', cycle: 2026 })],
      ['money', 'nothing'],
      ['result', UNKNOWN_ID],
      ['result', 'nothing'],
      ['person', UNKNOWN_ID],
      ['person', 'nothing'],
      ['office', UNKNOWN_ID],
      ['office', 'nothing'],
    ];
    for (const [type, key] of refused) {
      await expectEnvelope(await post(as, { id: idAt(now()), type, key }), 'not_found');
      const asked = await testApp.request.get(
        `/v1/shares/preview?type=${type}&key=${encodeURIComponent(key)}`,
      );
      await expectEnvelope(asked, 'not_found');
      testApp.deps.clock.advance(10 * SECOND_MS);
    }
    expect(await db.select().from(posts).where(eq(posts.authorId, as.userId))).toHaveLength(0);
  });

  it('refuses a held vote, a vote worked out from a result and a held total', async () => {
    const as = await member();
    const money = await funded();
    await holdVote(voteKey(0));
    await db.execute(
      sql`update member_votes set vote_basis = 'tally_derived'
          where person_id = ${f.member.id}::uuid
            and roll_call_id = (select id from roll_calls where source_key = ${voteKey(1).split('|')[0]})`,
    );
    await insertRecordHold(db, {
      targetType: 'finance_link',
      targetKey: money.link.sourceKey,
      personId: money.person.id,
    });
    const cases: [ShareType, string, SharePreview['refusal']][] = [
      ['vote', voteKey(0), 'under_review'],
      ['vote', voteKey(1), 'not_recorded'],
      ['money', money.key, 'under_review'],
    ];
    for (const [type, key, refusal] of cases) {
      const response = await post(as, { id: idAt(now()), type, key });
      await expectEnvelope(response, 'shared_item_unavailable');
      const shown = await preview(null, type, key);
      expect(shown.refusal).toBe(refusal);
      // The preview of a refused thing says nothing of the fact either.
      expect(shown.shared?.statement ?? null).toBeNull();
      expect(shown.shared?.details ?? null).toBeNull();
    }
  });

  it('refuses the total of a person with several campaigns, and an earlier share says no amount', async () => {
    const as = await member();
    const money = await funded();
    const { post: earlier } = await share(as, 'money', money.key);
    await db.execute(
      sql`update money_person_cycles set candidate_ids = array['H9ZZ97001', 'S6ZZ97001']
          where person_id = ${money.person.id}::uuid`,
    );
    const response = await post(as, { id: idAt(now()), type: 'money', key: money.key });
    await expectEnvelope(response, 'shared_item_unavailable');
    const shown = await preview(null, 'money', money.key);
    expect(shown.refusal).toBe('not_shareable');
    expect(JSON.stringify([shown, await sharedOf(null, earlier.id)])).not.toContain('400000000');
  });

  it('refuses a withdrawn vote, a total with no day and an office out of use', async () => {
    const as = await member();
    const money = await funded();
    await db.execute(sql`update money_person_cycles set through = null`);
    await insertRecordOverride(db, {
      targetType: 'member_vote',
      targetKey: voteKey(),
      personId: f.member.id,
      action: 'withdraw',
      value: { target_type: 'member_vote', action: 'withdraw' },
    });
    const { office, result } = await decided();
    await db.execute(sql`update offices set retired_at = now() where id = ${office.id}::uuid`);
    const cases: [ShareType, string][] = [
      ['vote', voteKey()],
      ['money', money.key],
      ['office', office.id],
      ['result', result.id],
    ];
    for (const [type, key] of cases) {
      const response = await post(as, { id: idAt(now()), type, key });
      await expectEnvelope(response, 'shared_item_unavailable');
    }
  });

  it('refuses a vote and money of somebody who is not in the current edition', async () => {
    const as = await member();
    const money = await funded();
    await db.execute(
      sql`update people set retired_at = now()
          where id in (${f.member.id}::uuid, ${money.person.id}::uuid)`,
    );
    const cases: [ShareType, string][] = [
      ['person', f.member.id],
      ['vote', voteKey()],
      ['money', money.key],
    ];
    for (const [type, key] of cases) {
      const response = await post(as, { id: idAt(now()), type, key });
      await expectEnvelope(response, 'shared_item_unavailable');
      expect((await preview(null, type, key)).refusal, type).toBe('not_shareable');
    }
  });

  it('refuses every primary, also one that an estimate calls deciding', async () => {
    const as = await member();
    const cases: [string, { kind: string; party: string | null }, boolean][] = [
      ['a primary', { kind: 'primary', party: 'democratic' }, false],
      ['the other primary', { kind: 'primary', party: 'republican' }, false],
      ['a nonpartisan primary', { kind: 'primary', party: null }, false],
      ['a primary runoff', { kind: 'primary_runoff', party: 'democratic' }, false],
      ['a general runoff', { kind: 'general_runoff', party: null }, true],
    ];
    for (const [name, of, shareable] of cases) {
      const { office, result } = await decided();
      await leaning(office.id);
      await db.execute(
        sql`update results set kind = ${of.kind}, party = ${of.party} where id = ${result.id}::uuid`,
      );
      const response = await post(as, { id: idAt(now()), type: 'result', key: result.id });
      const shown = await preview(null, 'result', result.id);
      if (shareable) {
        expect(response.status, name).toBe(201);
        expect(shown.shared?.statement?.template, name).toBe('share.result_won');
      } else {
        await expectEnvelope(response, 'shared_item_unavailable');
        // Nothing says that its winner won the office.
        expect(shown, name).toMatchObject({ refusal: 'not_shareable', shared: null });
      }
      testApp.deps.clock.advance(10 * SECOND_MS);
    }
  });

  it('shows a stored share of a primary to nobody but its author', async () => {
    const as = await member();
    const reader = await member();
    const { office, result } = await decided();
    await leaning(office.id);
    const { post: shared } = await share(as, 'result', result.id);
    const page = async (): Promise<{ status: number; text: string }> => {
      const response = await testApp.request.get(`/p/${shared.id}`);
      return { status: response.status, text: await response.text() };
    };
    const before = await page();
    expect(before.status).toBe(200);
    expect(before.text).toContain('Fixture Winner');

    await db.execute(
      sql`update results set kind = 'primary', party = 'democratic' where id = ${result.id}::uuid`,
    );
    const after = await page();
    expect(after.status).toBe(404);
    expect(after.text).not.toContain('Fixture Winner');
    expect(await postOf(null, shared.id)).toBeNull();
    expect(await postOf(reader, shared.id)).toBeNull();
    expect(await sharedOf(as, shared.id)).toMatchObject({ state: 'gone', statement: null });
  });

  it('shares nothing while the record or the money is switched off', async () => {
    const as = await member();
    const money = await funded();
    const { post: shared } = await share(as, 'vote', voteKey());
    await turnRecordSwitches(db, testApp.deps.clock, { records: false, funding: false });
    resetRecordContextCache();
    for (const [type, key] of [
      ['vote', voteKey()],
      ['money', money.key],
    ] as const) {
      await expectEnvelope(await post(as, { id: idAt(now()), type, key }), 'not_found');
    }
    expect(await postOf(null, shared.id)).toBeNull();
    expect((await sharedOf(as, shared.id))?.state).toBe('gone');
  });

  it('is off until the switch is on, and a repeat is answered all the same', async () => {
    const as = await member();
    const { office } = await decided();
    const id = idAt(now());
    const first = await share(as, 'office', office.id, { id });
    await openSharing(false);
    const again = await share(as, 'office', office.id, { id, status: 200 });
    expect(again.post.id).toBe(first.post.id);
    const refused = await post(as, { id: idAt(now()), type: 'vote', key: voteKey() });
    await expectEnvelope(refused, 'posting_paused');
    const shown = await preview(as, 'vote', voteKey());
    expect(shown).toMatchObject({ open: false, refusal: null, shared: { state: 'ok' } });
  });

  it('checks the session, the body, the id and the note as a post does', async () => {
    const as = await member();
    const key = voteKey();
    const id = idAt(now());
    await expectEnvelope(await post(null, { id, type: 'vote', key }), 'unauthenticated');
    const long = 'a'.repeat(LIMITS.repostNoteChars + 1);
    for (const body of [
      { id, type: 'vote' },
      { id, type: 'quote', key },
      { id, type: 'vote', key: '' },
      { id, type: 'vote', key, note: long },
      { id: 'nothing', type: 'vote', key },
    ]) {
      await expectEnvelope(await post(as, body), 'invalid_request');
    }
    const old = idAt(new Date(now().getTime() - 2 * DAY_MS));
    await expectEnvelope(await post(as, { id: old, type: 'vote', key }), 'id_out_of_window');
    const young = await member(2 * DAY_MS);
    await expectEnvelope(
      await post(young, { id, type: 'vote', key, note: 'see example.com' }),
      'links_not_allowed',
    );
    // The body names a kind and a key; whatever else a client says is not kept.
    const secret = marker();
    const response = await post(as, { id, type: 'vote', key, statement: secret, option: 'no' });
    expect(response.status).toBe(201);
    expect(await response.text()).not.toContain(secret);
    // Another account's id, and an id of a post that is no share.
    await expectEnvelope(await post(young, { id, type: 'vote', key }), 'id_conflict');
  });

  it('counts in the limits of posts, and screens a new account’s note', async () => {
    const as = await member();
    const at = now();
    const windowStart = new Date(Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(db, { key: `u:${as.userId}:post:1m`, windowStart, count: 10 });
    const limited = await post(as, { id: idAt(at), type: 'vote', key: voteKey() });
    expect(limited.status).toBe(429);

    const young = await member(2 * DAY_MS);
    const made = await share(young, 'vote', voteKey(), { note: 'A fixture note.' });
    expect(made.post.status).toBe('processing');
    const [job] = await queuedJobs(db, 'moderate.text');
    expect(job?.data).toEqual({ kind: 'caption', targetId: made.post.id, reason: 'new_account' });
    // Nobody else sees it before its note is released.
    expect(await postOf(as, made.post.id)).toBeNull();

    for (let index = 1; index < LIMITS.postsPerDay.newAccount; index += 1) {
      const { office } = await decided();
      await share(young, 'office', office.id);
      testApp.deps.clock.advance(10 * SECOND_MS);
    }
    const over = await post(young, { id: idAt(now()), type: 'person', key: f.member.id });
    await expectEnvelope(over, 'daily_limit_reached');
  });
});

describe('POST /v1/shares: the same thing again', () => {
  it('leads to the earlier share for 7 days, then replaces it when it is named', async () => {
    const as = await member();
    const first = await share(as, 'vote', voteKey(), { note: 'First words.' });
    testApp.deps.clock.advance(7 * DAY_MS - MINUTE_MS);
    const fresh = await signInAgain(as);
    const again = await share(fresh, 'vote', voteKey(), { note: 'New words.', status: 200 });
    expect(again).toMatchObject({
      outcome: 'existing',
      replaceable: false,
      post: { caption: 'First words.' },
    });
    expect(again.post.id).toBe(first.post.id);
    expect((await preview(fresh, 'vote', voteKey())).earlier).toMatchObject({
      postId: first.post.id,
      note: 'First words.',
      replaceable: false,
    });

    testApp.deps.clock.advance(2 * MINUTE_MS);
    expect((await preview(fresh, 'vote', voteKey())).earlier?.replaceable).toBe(true);
    // Nobody said yet that the earlier share goes, with its likes and comments.
    const unnamed = await share(fresh, 'vote', voteKey(), { note: 'New words.', status: 200 });
    expect(unnamed).toMatchObject({
      outcome: 'existing',
      replaceable: true,
      post: { id: first.post.id, caption: 'First words.' },
    });
    const later = await share(fresh, 'vote', voteKey(), {
      note: 'New words.',
      replaces: first.post.id,
    });
    expect(later).toMatchObject({
      outcome: 'replaced',
      replaceable: false,
      post: { caption: 'New words.' },
    });
    expect(await postOf(fresh, first.post.id)).toBeNull();
    // Another person's share of the same thing is their own.
    expect((await share(await member(), 'vote', voteKey())).outcome).toBe('created');
    expect((await preview(null, 'vote', voteKey())).earlier).toBeNull();
  });

  it('replaces nothing but the share of the same thing it names', async () => {
    const as = await member();
    const { post: vote } = await share(as, 'vote', voteKey());
    const { post: other } = await share(as, 'vote', voteKey(1));
    const { post: theirs } = await share(await member(), 'vote', voteKey());
    testApp.deps.clock.advance(8 * DAY_MS);
    const fresh = await signInAgain(as);
    const answers: unknown[] = [];
    for (const replaces of [other.id, theirs.id, UNKNOWN_ID]) {
      const response = await post(fresh, {
        id: idAt(now()),
        type: 'vote',
        key: voteKey(),
        replaces,
      });
      expect(response.status).toBe(400);
      const { error } = ErrorEnvelopeSchema.parse(await response.json());
      answers.push({ ...error, requestId: null });
    }
    // The answer does not say what the id is.
    expect(answers[0]).toMatchObject({
      code: 'invalid_request',
      fields: { replaces: 'not_allowed' },
    });
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    // A thing not shared before has nothing to replace.
    await expectEnvelope(
      await post(fresh, { id: idAt(now()), type: 'vote', key: voteKey(2), replaces: vote.id }),
      'invalid_request',
    );
    for (const { id } of [vote, other, theirs]) {
      expect(await postOf(fresh, id)).not.toBeNull();
    }
  });

  it('answers a repeat with other words by the words that stand', async () => {
    const as = await member();
    const id = idAt(now());
    await share(as, 'vote', voteKey(), { id, note: 'First words.' });
    const repeat = await share(as, 'vote', voteKey(), { id, note: ' First words. ', status: 200 });
    expect(repeat).toMatchObject({ outcome: 'created', replaceable: false });
    for (const note of ['New words.', undefined]) {
      const other = await share(as, 'vote', voteKey(), {
        id,
        status: 200,
        ...(note === undefined ? {} : { note }),
      });
      expect(other).toMatchObject({
        outcome: 'existing',
        replaceable: false,
        post: { id, caption: 'First words.' },
      });
    }
    // The id names this thing and no other.
    await expectEnvelope(await post(as, { id, type: 'vote', key: voteKey(1) }), 'id_conflict');
    await expectEnvelope(await post(as, { id, type: 'person', key: f.member.id }), 'id_conflict');
  });

  it('stores one share of a request that comes twice at once', async () => {
    const { office } = await decided();
    const things: [ShareType, string][] = [
      ['vote', voteKey()],
      ['office', office.id],
    ];
    for (let round = 0; round < 20; round += 1) {
      const as = await member();
      const [type, key] = things[round % 2] ?? things[0] ?? ['vote', voteKey()];
      const id = idAt(now());
      const answers = await Promise.all(
        [1, 2, 3].map(async () => {
          const response = await post(as, { id, type, key, note: 'A fixture note.' });
          return { status: response.status, body: await response.json() };
        }),
      );
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 200, 201]);
      for (const { body } of answers) {
        expect(CreateShareResponseSchema.parse(body)).toMatchObject({
          outcome: 'created',
          post: { id, caption: 'A fixture note.' },
        });
      }
      expect(await db.select().from(posts).where(eq(posts.authorId, as.userId))).toHaveLength(1);
    }
  });

  it('answers a request that comes twice at once with the day’s last place', async () => {
    for (let round = 0; round < 20; round += 1) {
      const as = await member(2 * DAY_MS);
      for (let index = 1; index < LIMITS.postsPerDay.newAccount; index += 1) {
        await insertPost(db, { id: idAt(now()), authorId: as.userId, createdAt: now() });
      }
      const body = { id: idAt(now()), type: 'vote', key: voteKey() };
      const answers = await Promise.all([1, 2, 3].map(() => post(as, body)));
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 200, 201]);
      // Another share finds the day full.
      const over = await post(as, { id: idAt(now()), type: 'person', key: f.member.id });
      await expectEnvelope(over, 'daily_limit_reached');
    }
  });

  it('gives an id to one of two things sent at once', async () => {
    const { office } = await decided();
    for (let round = 0; round < 20; round += 1) {
      const as = await member();
      const id = idAt(now());
      const answers = await Promise.all([
        post(as, { id, type: 'vote', key: voteKey() }),
        post(as, { id, type: 'office', key: office.id }),
      ]);
      expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
      const refused = answers.find(({ status }) => status === 409);
      if (refused !== undefined) {
        await expectEnvelope(refused, 'id_conflict');
      }
      expect(await db.select().from(posts).where(eq(posts.authorId, as.userId))).toHaveLength(1);
    }
  });

  it('replaces an earlier share once, and keeps it where the new id was taken meanwhile', async () => {
    const made: { as: Member; earlier: string }[] = [];
    for (let round = 0; round < 30; round += 1) {
      const as = await member();
      made.push({ as, earlier: (await share(as, 'vote', voteKey())).post.id });
    }
    testApp.deps.clock.advance(8 * DAY_MS);
    for (const { as, earlier } of made.splice(0, 10)) {
      const fresh = await signInAgain(as);
      const id = idAt(now());
      const answers = await Promise.all(
        [1, 2, 3].map(() => post(fresh, { id, type: 'vote', key: voteKey(), replaces: earlier })),
      );
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 200, 201]);
      const rows = await db.select().from(posts).where(eq(posts.authorId, as.userId));
      expect(rows.map((row) => row.id)).toEqual([id]);
    }
    for (const { as, earlier } of made) {
      const fresh = await signInAgain(as);
      const other = await member();
      const id = idAt(now());
      const [replaced, taken] = await Promise.all([
        post(fresh, { id, type: 'vote', key: voteKey(), replaces: earlier }),
        post(other, { id, type: 'vote', key: voteKey() }),
      ]);
      expect([replaced.status, taken.status].sort()).toEqual([201, 409]);
      const stands = replaced.status === 201 ? id : earlier;
      const rows = await db.select().from(posts).where(eq(posts.authorId, as.userId));
      expect(rows.map((row) => row.id)).toEqual([stands]);
    }
  });

  it('keeps one share of an office, whichever address it is made at', async () => {
    const as = await member();
    const { office } = await decided();
    const old = await testApp.request.post(`/v1/offices/${office.id}/share`, {
      auth: as.auth,
      body: { note: 'First words.' },
    });
    expect(old.status).toBe(201);
    const first = PostViewSchema.parse(await old.json());
    const again = await share(as, 'office', office.id, { status: 200 });
    expect(again).toMatchObject({ outcome: 'existing', post: { id: first.id } });
    testApp.deps.clock.advance(8 * DAY_MS);
    const fresh = await signInAgain(as);
    const response = await testApp.request.post(`/v1/offices/${office.id}/share`, {
      auth: fresh.auth,
      body: { note: 'New words.' },
    });
    // This address cannot name the share to replace, so the earlier one stands.
    expect(response.status).toBe(200);
    expect(PostViewSchema.parse(await response.json())).toMatchObject({
      id: first.id,
      caption: 'First words.',
    });
    const second = await share(fresh, 'office', office.id, {
      note: 'New words.',
      replaces: first.id,
    });
    expect(second).toMatchObject({ outcome: 'replaced', post: { caption: 'New words.' } });
    expect(await postOf(fresh, first.id)).toBeNull();
  });

  async function signInAgain(as: Member): Promise<Member> {
    const [row] = await db.execute<{ id: string }>(
      sql`select id from users where id = ${as.userId}::uuid`,
      'objects',
    );
    if (row === undefined) {
      throw new Error('no such user');
    }
    return { userId: row.id, auth: await signIn(db, row, 'bearer') };
  }
});

describe('a share as the record changes', () => {
  it('a correction reaches it, and says so', async () => {
    const as = await member();
    const { post: vote } = await share(as, 'vote', voteKey());
    const { result } = await decided();
    const { post: won } = await share(as, 'result', result.id);
    await insertRecordOverride(db, {
      targetType: 'member_vote',
      targetKey: voteKey(),
      personId: f.member.id,
      action: 'set',
      value: { target_type: 'member_vote', action: 'set', option: 'no' },
    });
    expect(await sharedOf(null, vote.id)).toMatchObject({
      state: 'changed',
      statement: { values: { option: 'no' } },
      details: { vote: { option: 'no' } },
    });
    // The final count as it stood is no correction; another count is one.
    await db.execute(sql`update results set certified = true where id = ${result.id}::uuid`);
    expect(await sharedOf(null, won.id)).toMatchObject({
      state: 'ok',
      statement: { values: { certified: true } },
    });
    await db.execute(sql`update results set margin_votes = 300 where id = ${result.id}::uuid`);
    expect(await sharedOf(null, won.id)).toMatchObject({
      state: 'changed',
      statement: { values: { count: 300 } },
    });
  });

  it('names filled in later are no correction', async () => {
    const as = await member();
    const { result } = await decided();
    const named = JSON.stringify(result.candidates);
    await db.execute(sql`update results set candidates = null where id = ${result.id}::uuid`);
    const { post: won } = await share(as, 'result', result.id);
    expect(won.shared).toMatchObject({ statement: { values: { winner: null } } });
    await db.execute(
      sql`update results set candidates = ${named}::jsonb where id = ${result.id}::uuid`,
    );
    expect(await sharedOf(null, won.id)).toMatchObject({
      state: 'ok',
      statement: { template: 'share.result_won', values: { winner: 'Fixture Winner' } },
    });
  });

  it('a total that grows is no correction', async () => {
    const as = await member();
    const money = await funded();
    const { post: raised } = await share(as, 'money', money.key);
    await db.execute(
      sql`update money_person_cycles set total_receipts_cents = 500000000, through = '2026-10-15'`,
    );
    expect(await sharedOf(null, raised.id)).toMatchObject({
      state: 'ok',
      statement: { values: { raisedCents: 500_000_000, through: '2026-10-15' } },
    });
  });

  it('a hold takes the fact off it at the next read', async () => {
    const as = await member();
    const money = await funded();
    const { post: vote } = await share(as, 'vote', voteKey());
    const { post: raised } = await share(as, 'money', money.key);
    await holdVote(voteKey());
    await insertRecordHold(db, {
      targetType: 'finance_link',
      targetKey: money.link.sourceKey,
      personId: money.person.id,
    });
    for (const [id, name] of [
      [vote.id, 'Fixture Member A'],
      [raised.id, 'Fixture Funded'],
    ] as const) {
      expect(await sharedOf(null, id)).toMatchObject({
        state: 'under_review',
        subject: { name },
        statement: null,
        details: null,
        source: null,
      });
    }
  });

  it('a merge leads to who stands for the person now, and is no correction', async () => {
    const as = await member();
    const money = await funded();
    const { post: vote } = await share(as, 'vote', voteKey());
    const { post: raised } = await share(as, 'money', money.key);
    const { post: about } = await share(as, 'person', f.member.id);
    const survivor = await insertPerson(db, { name: 'Fixture Survivor' });
    // As the merge of two people does it: their seats move at once, their votes with the next load.
    await db.execute(
      sql`update officeholders set person_id = ${survivor.id}::uuid
          where person_id = ${f.member.id}::uuid`,
    );
    await db.execute(
      sql`update people set merged_into = ${survivor.id}::uuid
          where id in (${f.member.id}::uuid, ${money.person.id}::uuid)`,
    );
    for (const id of [vote.id, raised.id, about.id]) {
      const thing = await sharedOf(null, id);
      expect(thing).toMatchObject({ state: 'ok', subject: { name: 'Fixture Survivor' } });
      expect(thing?.href).toContain(`/c/${survivor.slug}`);
      expect(thing?.key).not.toContain(f.member.id);
    }
    // The same thing under the new name is the thing shared before.
    const again = await share(as, 'person', survivor.id, { status: 200 });
    expect(again).toMatchObject({ outcome: 'existing', post: { id: about.id } });
  });

  it('a thing that left the record leaves everyone but its author, who can delete it', async () => {
    const as = await member();
    const reader = await member();
    const { post: vote } = await share(as, 'vote', voteKey());
    const comment = await insertComment(db, { postId: vote.id, authorId: reader.userId });
    const lists = [`/v1/posts/${vote.id}/comments`, `/v1/comments/${comment.id}/replies`];
    for (const path of lists) {
      expect((await testApp.request.get(path, { auth: reader.auth })).status, path).toBe(200);
    }
    await db.execute(sql`delete from position_claim_evidence`);
    await db.execute(sql`delete from member_votes where person_id = ${f.member.id}::uuid`);
    expect(await postOf(reader, vote.id)).toBeNull();
    // Nor are its comments read or written by anyone but the author.
    for (const path of lists) {
      for (const auth of [null, reader.auth]) {
        await expectEnvelope(await testApp.request.get(path, { auth }), 'not_found');
      }
      expect((await testApp.request.get(path, { auth: as.auth })).status, path).toBe(200);
    }
    const written = await testApp.request.post(`/v1/posts/${vote.id}/comments`, {
      auth: reader.auth,
      body: { body: 'A fixture comment.' },
    });
    await expectEnvelope(written, 'not_found');
    expect(await sharedOf(as, vote.id)).toMatchObject({
      state: 'gone',
      href: null,
      statement: null,
    });
    const deleted = await testApp.request.delete(`/v1/posts/${vote.id}`, { auth: as.auth });
    expect(deleted.status).toBe(204);
    expect(await postOf(as, vote.id)).toBeNull();
  });
});

describe('where a share is read', () => {
  it('takes likes and comments, is on the profile, and is no repost', async () => {
    const as = await member();
    const reader = await member();
    const { post: vote } = await share(as, 'vote', voteKey());
    const { office } = await decided();
    const { post: seat } = await share(as, 'office', office.id);
    for (const { id } of [vote, seat]) {
      const liked = await testApp.request.post(`/v1/posts/${id}/like`, { auth: reader.auth });
      expect(liked.status).toBe(200);
      const comment = await testApp.request.post(`/v1/posts/${id}/comments`, {
        auth: reader.auth,
        body: { id: idAt(now()), body: 'A fixture comment.' },
      });
      expect(comment.status).toBe(201);
      expect(await postOf(reader, id)).toMatchObject({
        counts: { likes: 1, comments: 1 },
        viewer: { liked: true },
      });
    }
    const repost = await testApp.request.post(`/v1/posts/${vote.id}/repost`, {
      auth: reader.auth,
      body: {},
    });
    await expectEnvelope(repost, 'repost_not_allowed');

    const [author] = await db.execute<{ handle: string }>(
      sql`select handle from users where id = ${as.userId}::uuid`,
      'objects',
    );
    const handle = author?.handle ?? '';
    const listed = await testApp.request.get(`/v1/users/${handle}/posts`, { auth: reader.auth });
    const page = PostViewPageSchema.parse(await listed.json());
    expect(page.items.map((item) => item.id)).toEqual([seat.id, vote.id]);
    const profile = await testApp.request.get(`/v1/users/${handle}`, { auth: reader.auth });
    expect(await profile.json()).toMatchObject({ counts: { posts: 2 } });
  });

  it('is hidden between two people when one blocks the other; the record stays shareable', async () => {
    const holder = await member();
    const as = await member();
    await db.execute(
      sql`update people set claimed_by = ${holder.userId}::uuid where id = ${f.member.id}::uuid`,
    );
    await db.execute(
      sql`insert into blocks (blocker_id, blocked_id) values (${holder.userId}::uuid, ${as.userId}::uuid)`,
    );
    const { post: vote } = await share(as, 'vote', voteKey());
    expect(await postOf(holder, vote.id)).toBeNull();
    expect(await sharedOf(null, vote.id)).toMatchObject({ state: 'ok' });
  });

  it('is stored in a feed as a post and sent as a share, in a fixed number of statements', async () => {
    const as = await member();
    const reader = await member();
    const money = await funded();
    const ids: string[] = [];
    const add = async (type: ShareType, key: string): Promise<void> => {
      ids.push((await share(as, type, key)).post.id);
      testApp.deps.clock.advance(10 * SECOND_MS);
    };
    await add('vote', voteKey(0));
    await add('money', money.key);
    await add('person', f.member.id);
    const first = await decided();
    await add('result', first.result.id);

    const read = async (items: readonly string[]) => {
      testApp.deps.clock.advance(SECOND_MS);
      const snapshot = await insertFeedSnapshot(db, {
        userId: reader.userId,
        items: items.map(storedPost),
        createdAt: now(),
      });
      testApp.resetStatementCount();
      const response = await testApp.request.get('/v1/feed?limit=30', { auth: reader.auth });
      const statements = testApp.statementCount();
      const page = FeedPageSchema.parse(await response.json());
      expect(page.snapshotId).toBe(snapshot.id);
      return { page, statements };
    };
    // The first read also reads what is kept for 30 seconds.
    await read(ids);
    const few = await read(ids);
    expect(few.page.items.map((item) => item.type)).toEqual(['share', 'share', 'share', 'share']);

    // Three times as many shares, of other votes, people and results.
    for (const index of [1, 2, 3, 4]) {
      await add('vote', voteKey(index));
    }
    await add('person', f.other.id);
    await add('person', f.candidate.id);
    for (const margin of [10, 20]) {
      await add('result', (await decided(margin)).result.id);
    }
    await read(ids);
    const many = await read(ids);
    expect(many.page.items).toHaveLength(12);
    expect(many.statements).toBe(few.statements);

    // A share whose thing left the record leaves the feed.
    await db.execute(sql`delete from results`);
    const left = await read(ids);
    expect(left.page.items).toHaveLength(9);
  });

  it('reaches the followers’ feed from the follow source, stored as a post', async () => {
    const as = await member();
    const reader = await member();
    await db.execute(
      sql`insert into follows (follower_id, target_type, target_id)
          values (${reader.userId}::uuid, 'user', ${as.userId}::uuid)`,
    );
    const { post: vote } = await share(as, 'vote', voteKey());
    const response = await testApp.request.get('/v1/feed?limit=30', { auth: reader.auth });
    const page = FeedPageSchema.parse(await response.json());
    const item = page.items.find((each) => each.key === postItemKey(vote.id));
    expect(item).toMatchObject({ type: 'share', post: { shared: { state: 'ok' } } });
    const [row] = await db.execute<{ items: FeedSnapshotItem[] }>(
      sql`select items from feed_snapshots where id = ${page.snapshotId}::uuid`,
      'objects',
    );
    // A server that does not know shares reads the item as a post.
    expect(row?.items.find((each) => each.key === postItemKey(vote.id))).toMatchObject({
      type: 'post',
      ref: { post_id: vote.id },
    });
  });

  it('puts no vote and no amount in its preview picture', async () => {
    const as = await member();
    const money = await funded();
    for (const [type, key] of [
      ['vote', voteKey()],
      ['money', money.key],
    ] as const) {
      const { post: shared } = await share(as, type, key);
      const before = await imageOf(shared.id);
      expect(before).not.toBeNull();
      if (type === 'vote') {
        await db.execute(sql`update member_votes set option = 'no'`);
      } else {
        await db.execute(sql`update money_person_cycles set total_receipts_cents = 700000000`);
      }
      // Its address names what it draws, so a fact in it would change the address.
      expect(await imageOf(shared.id)).toBe(before);
    }
  });

  async function imageOf(id: string): Promise<string | null> {
    const response = await testApp.request.get(`/p/${id}`);
    return /<meta property="og:image" content="([^"]*)"/u.exec(await response.text())?.[1] ?? null;
  }
});

describe('a share of a candidate', () => {
  it('says the race, and is the same for every candidate of it', async () => {
    const as = await member();
    const office = await insertOffice(db);
    const election = await insertElection(db, { officeId: office.id, fieldMeta: READ_DAY });
    for (const name of ['Fixture One', 'Fixture Two']) {
      const person = await insertPerson(db, { name });
      await insertCandidacy(db, { personId: person.id, electionId: election.id, status: 'filed' });
      const { post: made } = await share(as, 'person', person.id);
      expect(made.shared?.statement).toEqual({
        template: 'share.person_candidate',
        values: {
          name,
          office: office.title,
          place: made.shared?.subject?.place,
          electionDate: election.electionDate,
        },
      });
      await insertLike(db, { userId: as.userId, postId: made.id });
      await insertComment(db, { postId: made.id, authorId: as.userId });
    }
  });

  it('says no day that was only worked out, and no race that is no longer in the record', async () => {
    const as = await member();
    const office = await insertOffice(db);
    const election = await insertElection(db, { officeId: office.id, fieldMeta: WORKED_OUT_DAY });
    const person = await insertPerson(db, { name: 'Fixture One' });
    await insertCandidacy(db, { personId: person.id, electionId: election.id, status: 'filed' });
    const { post: made } = await share(as, 'person', person.id);
    expect(made.shared).toMatchObject({
      statement: { template: 'share.person_candidate', values: { electionDate: null } },
      details: { person: { standing: 'candidate', electionDate: null } },
    });
    await db.execute(sql`update elections set retired_at = now() where id = ${election.id}::uuid`);
    expect(await sharedOf(null, made.id)).toMatchObject({
      statement: { template: 'share.person' },
      details: { person: { standing: 'none', office: null, electionDate: null } },
    });
  });
});
