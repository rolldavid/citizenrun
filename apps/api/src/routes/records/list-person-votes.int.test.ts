import type { Db } from '@citizenrun/db';
import {
  insertMeasure,
  insertMemberVote,
  insertOfficeholder,
  insertPerson,
  insertRecordBodyMember,
  insertRecordHold,
  insertRecordOverride,
  insertRollCall,
  setRecordScopeRule,
} from '@citizenrun/db/testing';
import type { NewRollCallRow } from '@citizenrun/db/records';
import { PersonRecordSchema, PersonVoteRowPageSchema } from '@citizenrun/shared';
import type { MemberVoteOption, PersonVoteRow, PersonVoteRowPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  invalidFields,
  okBody,
} from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import {
  insertM16RecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type { M16RecordFixture } from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestResponse } from '../../testing/request.ts';

// E-REC-16: TEST-api-REC for GET /v1/people/:id/record/votes.

type Person = { id: string; key: string; slug: string };

const BOTH_ON = { directions: ['US', 'ZZ'], lists: { US: 'on', ZZ: 'on' } } as const;

let testApp: TestApp;
let db: Db;
let m: M16RecordFixture;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
  m = await insertM16RecordFixture(db);
});

async function on(
  s: { directions?: readonly string[]; lists?: Record<string, 'on' | 'off'> } = BOTH_ON,
): Promise<void> {
  await turnRecordSwitches(db, testApp.deps.clock, { records: true, ...s });
  resetRecordContextCache();
}

function get(personId: string, query = ''): Promise<TestResponse> {
  return testApp.request.get(`/v1/people/${personId}/record/votes${query}`);
}

async function page(personId: string, query = ''): Promise<PersonVoteRowPage> {
  return PersonVoteRowPageSchema.parse(await okBody(await get(personId, query)));
}

async function record(personId: string) {
  return PersonRecordSchema.parse(
    await okBody(await testApp.request.get(`/v1/people/${personId}/record`)),
  );
}

function rowOf(rows: readonly PersonVoteRow[], rollCallKey: string): PersonVoteRow {
  const row = rows.find((item) => item.rollCallKey === rollCallKey);
  if (row === undefined) {
    throw new Error(`no row ${rollCallKey}`);
  }
  return row;
}

const HOUSE = () => ({ id: m.bodyId, sourceKey: m.bodyKey });
const SENATE = () => ({ id: m.earlierBodyId, sourceKey: m.earlierBodyKey });
const COUNCIL = () => ({ id: m.localBodyId, sourceKey: m.localBodyKey });

/** A vote on a new measure of the body that has no label. */
async function plainVote(
  body: { id: string; sourceKey: string },
  person: Person,
  options: {
    title?: string;
    identifier?: string;
    option?: MemberVoteOption;
    rollCall?: Partial<NewRollCallRow>;
  } = {},
) {
  const measure = await insertMeasure(db, {
    bodyId: body.id,
    title: options.title ?? 'Accept the minutes of the last meeting',
    ...(options.identifier === undefined ? {} : { identifier: options.identifier }),
  });
  const rollCall = await insertRollCall(db, {
    body,
    measure: { id: measure.id, sourceKey: measure.sourceKey },
    measureVersionId: null,
    notCountedReason: 'no_version',
    voteDate: '2025-07-01',
    ...options.rollCall,
  });
  await insertMemberVote(db, {
    rollCall: { id: rollCall.id, measureVersionId: null },
    person: { id: person.id, sourceKey: person.key },
    option: options.option ?? 'yes',
  });
  return { measure, rollCall };
}

/** A sitting member of the fixture council whose votes all lack a topic. */
async function councilMemberWithoutTopics(): Promise<Person> {
  const row = await insertPerson(db, {
    name: 'Fixture Plain Member',
    firstName: 'Fixture',
    lastName: 'Plain Member',
  });
  const person = { id: row.id, key: row.sourceKey, slug: row.slug };
  const [seat] = await db.execute<{ office_id: string }>(
    sql`select office_id from officeholders where person_id = ${m.councilMember.id}`,
    'objects',
  );
  await insertOfficeholder(db, { personId: person.id, officeId: seat?.office_id ?? '' });
  await insertRecordBodyMember(db, {
    body: COUNCIL(),
    person: { id: person.id, sourceKey: person.key },
    firstDay: '2023-01-03',
    rollCallsInService: 2,
    rollCallsLinked: 2,
    complete: true,
    votesCast: 2,
  });
  return person;
}

describe('GET /v1/people/:id/record/votes', () => {
  it('lists the votes of a council member who has none with a topic', async () => {
    const person = await councilMemberWithoutTopics();
    const approved = await plainVote(COUNCIL(), person, {
      rollCall: {
        kind: 'passage',
        contest: 'unanimous',
        yesCount: 7,
        noCount: 0,
        passed: true,
        notCountedReason: 'not_contested',
      },
    });
    const split = await plainVote(COUNCIL(), person, {
      option: 'no',
      rollCall: { voteDate: '2025-06-01', yesCount: 5, noCount: 2 },
    });
    await on();

    const { items, nextCursor } = await page(person.id);
    expect(items.map((row) => row.rollCallKey)).toEqual([
      approved.rollCall.sourceKey,
      split.rollCall.sourceKey,
    ]);
    expect(nextCursor).toBeNull();
    expect(items[0]).toMatchObject({
      bodyKey: m.localBodyKey,
      option: 'yes',
      topic: null,
      label: null,
      counted: null,
      notCountedReason: null,
      group: 'votes',
      underReview: false,
      localLine: { template: 'record.approved_unanimous', values: { yes: 7, no: 0 } },
      reportTargets: [
        { targetType: 'member_vote', targetKey: `${approved.rollCall.sourceKey}|${person.key}` },
      ],
      itemUrl: `/c/${person.slug}/record/votes?vote=${encodeURIComponent(approved.rollCall.sourceKey)}`,
    });
    expect(items[1]).toMatchObject({ option: 'no', topic: null, localLine: null });

    // A motion to deny that passed unanimously approves nothing.
    const denied = await plainVote(COUNCIL(), person, {
      rollCall: {
        kind: 'killing',
        yesRelation: 'stopped_measure',
        contest: 'unanimous',
        yesCount: 7,
        noCount: 0,
        passed: true,
        notCountedReason: 'motion_kind',
      },
    });
    expect(rowOf((await page(person.id)).items, denied.rollCall.sourceKey)).toMatchObject({
      contest: 'unanimous',
      localLine: null,
    });

    // The person has a record section, with the body and no topic.
    const body = await record(person.id);
    expect(body.topics).toEqual([]);
    expect(body.bodies.map((entry) => entry.bodyKey)).toEqual([m.localBodyKey]);
  });

  it('lists both kinds for a member of Congress, a vote with a topic as its topic shows it', async () => {
    const plain = await plainVote(HOUSE(), m.member);
    await on();
    const { items } = await page(m.member.id, '?limit=50');
    const dates = items.map((row) => row.date);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(new Set(items.map((row) => row.rollCallKey)).size).toBe(items.length);
    expect(rowOf(items, plain.rollCall.sourceKey)).toMatchObject({ topic: null, label: null });

    const first = m.measures[0];
    const labelled = rowOf(items, first?.rollCallKey ?? '');
    const topicRows = PersonVoteRowPageSchema.shape.items.element
      .omit({ topic: true })
      .array()
      .parse(
        (
          (await okBody(
            await testApp.request.get(
              `/v1/people/${m.member.id}/record/${m.issueId}/votes?limit=50`,
            ),
          )) as { items: unknown[] }
        ).items,
      );
    const { topic, ...row } = labelled;
    expect(topic).toMatchObject({ issueId: m.issueId });
    expect(topicRows).toContainEqual(row);
  });

  it('keeps the days of an earlier office', async () => {
    const days = { first: '2021-03-11', last: '2021-03-12' };
    await db.execute(
      sql`update record_body_members set first_day = ${days.first}, last_day = ${days.last}
          where body_id = ${m.earlierBodyId} and person_id = ${m.member.id}`,
    );
    const at = (voteDate: string) => plainVote(SENATE(), m.member, { rollCall: { voteDate } });
    const inside = [await at(days.first), await at(days.last)];
    const outside = [await at('2021-03-10'), await at('2021-03-13')];
    await on();
    const keys = (await page(m.member.id, '?limit=50')).items.map((row) => row.rollCallKey);
    for (const { rollCall } of inside) {
      expect(keys).toContain(rollCall.sourceKey);
    }
    for (const { rollCall } of outside) {
      expect(keys).not.toContain(rollCall.sourceKey);
    }
  });

  it('leaves out a body whose lists are off, and is 404 when none is left', async () => {
    const council = await councilMemberWithoutTopics();
    await plainVote(COUNCIL(), council);
    const senate = await plainVote(SENATE(), m.member, { rollCall: { voteDate: '2021-04-01' } });
    const house = await plainVote(HOUSE(), m.member);
    await setRecordScopeRule(db, 'ZZ', { lists: 'off', directions: 'off' });
    await on({ lists: { US: 'on' } });
    const keys = (await page(m.member.id, '?limit=50')).items.map((row) => row.rollCallKey);
    expect(keys).toContain(house.rollCall.sourceKey);
    expect(keys).not.toContain(senate.rollCall.sourceKey);
    await expectEnvelope(await get(council.id), 'not_found');
  });

  it('shows a held vote under review and applies a correction of the vote', async () => {
    const held = await plainVote(HOUSE(), m.member);
    const corrected = await plainVote(HOUSE(), m.member, { rollCall: { voteDate: '2025-06-30' } });
    const keyOf = (vote: typeof held) => `${vote.rollCall.sourceKey}|${m.member.key}`;
    await insertRecordHold(db, {
      targetType: 'member_vote',
      targetKey: keyOf(held),
      targetId: held.rollCall.id,
      personId: m.member.id,
      measureId: held.measure.id,
    });
    await insertRecordOverride(db, {
      targetType: 'member_vote',
      targetKey: keyOf(corrected),
      targetId: corrected.rollCall.id,
      personId: m.member.id,
      measureId: corrected.measure.id,
      action: 'set',
      value: { target_type: 'member_vote', action: 'set', option: 'present' },
    });
    await on();
    const { items } = await page(m.member.id, '?limit=50');
    expect(rowOf(items, held.rollCall.sourceKey)).toMatchObject({
      option: null,
      underReview: true,
      topic: null,
      label: null,
    });
    expect(rowOf(items, corrected.rollCall.sourceKey)).toMatchObject({
      option: 'present',
      underReview: false,
    });
  });

  it('leaves out a vote whose measure has no title of its own', async () => {
    const untitled = await plainVote(HOUSE(), m.member, { title: 'H 900', identifier: 'H 900' });
    const blank = await plainVote(HOUSE(), m.member, { title: '  ' });
    const titled = await plainVote(HOUSE(), m.member);
    await on();
    const keys = (await page(m.member.id, '?limit=50')).items.map((row) => row.rollCallKey);
    expect(keys).toContain(titled.rollCall.sourceKey);
    expect(keys).not.toContain(untitled.rollCall.sourceKey);
    expect(keys).not.toContain(blank.rollCall.sourceKey);
  });

  it('pages through every vote once, across bodies and equal dates', async () => {
    for (let index = 0; index < 5; index += 1) {
      await plainVote(index % 2 === 0 ? HOUSE() : SENATE(), m.member, {
        rollCall: { voteDate: '2021-05-03' },
      });
    }
    await on();
    const all = (await page(m.member.id, '?limit=50')).items.map((row) => row.rollCallKey);
    const paged: string[] = [];
    let cursor: string | null = null;
    do {
      const next: PersonVoteRowPage = await page(
        m.member.id,
        `?limit=2${cursor === null ? '' : `&cursor=${cursor}`}`,
      );
      paged.push(...next.items.map((row) => row.rollCallKey));
      cursor = next.nextCursor;
    } while (cursor !== null);
    expect(paged).toEqual(all);
    expect(all.length).toBeGreaterThan(14);
  });

  it('says on its last page, and only there, whether older votes are not listed', async () => {
    const person = await councilMemberWithoutTopics();
    await plainVote(COUNCIL(), person);
    await plainVote(COUNCIL(), person, { rollCall: { voteDate: '2025-06-01' } });
    await on();
    // Two votes on file, two listed.
    expect((await page(person.id)).olderUnlisted).toBe(false);

    await db.execute(
      sql`update record_body_members set roll_calls_in_service = 40, roll_calls_linked = 40
          where person_id = ${person.id}`,
    );
    const first = await page(person.id, '?limit=1');
    expect(first.nextCursor).not.toBeNull();
    expect(first).not.toHaveProperty('olderUnlisted');
    const last = await page(person.id, `?limit=1&cursor=${first.nextCursor ?? ''}`);
    expect(last.nextCursor).toBeNull();
    expect(last.olderUnlisted).toBe(true);
  });

  it('starts at a vote it holds, and at the newest for one it does not', async () => {
    const older = await plainVote(HOUSE(), m.member, { rollCall: { voteDate: '2024-02-01' } });
    await plainVote(HOUSE(), m.member);
    await on();
    const newest = (await page(m.member.id)).items[0]?.rollCallKey;
    const at = `?vote=${encodeURIComponent(older.rollCall.sourceKey)}`;
    expect((await page(m.member.id, at)).items[0]?.rollCallKey).toBe(older.rollCall.sourceKey);
    expect((await page(m.member.id, '?vote=no-such-vote')).items[0]?.rollCallKey).toBe(newest);
    const others = `?vote=${encodeURIComponent(m.localSplitRollCallKey)}`;
    expect((await page(m.member.id, others)).items[0]?.rollCallKey).toBe(newest);
  });

  it('ends a statement that takes too long as unavailable', { timeout: 30_000 }, async () => {
    await on();
    await page(m.member.id);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const lock = db.transaction(async (tx) => {
      await tx.execute(sql`lock table member_votes in access exclusive mode`);
      locked();
      await held;
    });
    await ready;
    try {
      await expectEnvelope(await get(m.member.id), 'unavailable');
    } finally {
      release();
      await lock;
    }
    await page(m.member.id);
  });

  it('rejects invalid input and is 404 while records is off', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    await expectEnvelope(await get(m.member.id), 'not_found');
    await on();
    expect(await invalidFields(await get('not-a-uuid'))).toContain('id');
    expect(await invalidFields(await get(m.member.id, '?limit=51'))).toContain('limit');
    await expectEnvelope(await get(m.member.id, '?cursor=nonsense'), 'invalid_cursor');
    await expectEnvelope(await get('00000000-0000-7000-8000-00000000ffff'), 'not_found');

    // Parts the database refuses: a NUL character, and a date before its calendar's first year.
    expect(await invalidFields(await get(m.member.id, '?vote=house%00x'))).toContain('vote');
    for (const forged of [
      { d: '0000-01-01', k: 'house:119:1:1' },
      { d: '2025-02-30', k: 'house:119:1:1' },
      { d: '2025-01-01', k: 'house\u0000x' },
    ]) {
      const cursor = Buffer.from(JSON.stringify(forged)).toString('base64url');
      for (const path of ['record/votes', `record/${m.issueId}/votes`]) {
        await expectEnvelope(
          await testApp.request.get(`/v1/people/${m.member.id}/${path}?cursor=${cursor}`),
          'invalid_cursor',
        );
      }
    }
  });
});

/** Everything else the API says of the fixture's people: their records, topics, counts and pages. */
async function recordReads(): Promise<Record<string, unknown>> {
  resetRecordContextCache();
  const out: Record<string, unknown> = {};
  for (const person of [m.member, m.councilMember, m.other]) {
    const paths = [
      `/v1/people/${person.id}/record`,
      `/v1/people/${person.id}/record/${m.issueId}/votes?limit=50`,
      `/v1/people/${person.id}/issues`,
    ];
    for (const path of paths) {
      out[path] = await okBody(await testApp.request.get(path));
    }
    // The public page: its count of the votes listed by topic, and its description.
    const html = await (
      await testApp.request.get(`/c/${person.slug}/record`, {
        headers: { accept: 'text/html' },
      })
    ).text();
    out[person.slug] = /<meta name="description"[^>]*>/u.exec(html)?.[0] ?? null;
  }
  out['coverage'] = await okBody(await testApp.request.get('/v1/records/coverage'));
  return out;
}

describe('a vote without a topic', () => {
  it('changes nothing else that is read of a record', async () => {
    await on();
    await turnRecordSwitches(db, testApp.deps.clock, { topicLines: true });
    resetRecordContextCache();
    const people = [m.member, m.councilMember, m.other];
    const before = await recordReads();
    for (const [index, person] of people.entries()) {
      const body = person === m.councilMember ? COUNCIL() : HOUSE();
      await plainVote(body, person, { option: index === 0 ? 'no' : 'yes' });
    }
    const listed = await page(m.member.id, '?limit=50');
    expect(listed.items.some((row) => row.topic === null)).toBe(true);
    expect(await recordReads()).toEqual(before);
    expect(before[m.member.slug]).toMatch(/\d/u);
  });

  it('is what a vote worked out from the result is, whatever label its measure has', async () => {
    await on();
    await turnRecordSwitches(db, testApp.deps.clock, { topicLines: true });
    const other = await councilMemberWithoutTopics();
    const before = await recordReads();
    // The same measure as a vote its topic lists, on a later roll call that gives only the result.
    const [labelled] = await db.execute<{ id: string; source_key: string }>(
      sql`select m.id, m.source_key from measures m join roll_calls rc on rc.measure_id = m.id
          where rc.source_key = ${m.localSplitRollCallKey}`,
      'objects',
    );
    const rollCall = await insertRollCall(db, {
      body: COUNCIL(),
      measure: { id: labelled?.id ?? '', sourceKey: labelled?.source_key ?? '' },
      measureVersionId: null,
      notCountedReason: 'no_version',
      voteDate: '2025-07-01',
      kind: 'passage',
      contest: 'unanimous',
      passed: true,
      yesCount: 7,
      noCount: 0,
      result: 'Motion carried unanimously',
      partyTallies: [{ party: 'democratic', yes: 7, no: 0, other: 0 }],
      voteBasis: 'tally_derived',
    });
    const cast = (person: Person, voteBasis: 'named' | 'tally_derived' | null) =>
      insertMemberVote(db, {
        rollCall: { id: rollCall.id, measureVersionId: null },
        person: { id: person.id, sourceKey: person.key },
        voteBasis,
      });
    await cast(m.councilMember, null);
    const read = async (person: Person) =>
      rowOf((await page(person.id, '?limit=50')).items, rollCall.sourceKey);
    expect(await read(m.councilMember)).toMatchObject({
      option: 'yes',
      voteBasis: 'tally_derived',
      // The counts are our arithmetic: marked so, with no "Approved 7-0" and no party's count.
      tallyBasis: 'tally_derived',
      localLine: null,
      partyTallies: null,
      result: 'Motion carried unanimously',
      topic: null,
      label: null,
      counted: null,
      itemUrl: `/c/${m.councilMember.slug}/record/votes?vote=${encodeURIComponent(rollCall.sourceKey)}`,
    });
    expect(await recordReads()).toEqual(before);
    // The one vote the same record names is named, and stands under its topic.
    await cast(other, 'named');
    expect(await read(other)).toMatchObject({
      voteBasis: 'named',
      tallyBasis: 'tally_derived',
      localLine: null,
      topic: { issueId: m.issueId },
    });

    // An option set from a source is no longer worked out.
    const target = {
      targetType: 'member_vote' as const,
      targetKey: `${rollCall.sourceKey}|${m.councilMember.key}`,
      targetId: rollCall.id,
      personId: m.councilMember.id,
      measureId: labelled?.id ?? '',
    };
    await insertRecordOverride(db, {
      ...target,
      action: 'set',
      value: { target_type: 'member_vote', action: 'set', option: 'no' },
    });
    expect(await read(m.councilMember)).toMatchObject({
      option: 'no',
      voteBasis: 'named',
      tallyBasis: 'tally_derived',
    });
  });
});
