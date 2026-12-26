import { ISSUE_IDS, newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  captureStatements,
  getTestDb,
  insertCandidacy,
  insertElection,
  insertIssueFamily,
  insertJurisdiction,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureVersion,
  insertMemberVote,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPositionClaim,
  insertPositionClaimEvidence,
  insertRecordBody,
  insertRecordBodyMember,
  insertRecordHold,
  insertRecordOverride,
  insertRollCall,
} from '../testing/index.ts';
import {
  activeHoldOn,
  activeHoldsFor,
  activeOverridesFor,
  bodyMembers,
  candidacyBodiesOf,
  claimsWithEvidence,
  fixedCandidacyOfficesOf,
  fixedSeatOfficesOf,
  issueFamilies,
  personExecutiveSummary,
  personLabelledVotes,
  personVotePlace,
  personVotesPage,
  peopleSeatedOutsideTypes,
  priorMembershipsOf,
  recordBodies,
  seatBodiesOf,
} from './records.ts';

const ROW_A = 'fec:2026:C99999801:C99999901:direct';
const ROW_B = 'fec:2026:C99999802:C99999901:direct';
const RELEASED_AT = new Date('2026-10-01T12:00:00.000Z');

// A Db whose `execute` calls are counted; every other member is the test database's own.
function countingDb(db: Db): { db: Db; executes(): number } {
  let count = 0;
  const counted = new Proxy(db, {
    get(target, property, receiver): unknown {
      const value: unknown = Reflect.get(target, property, receiver);
      if (property === 'execute' && typeof value === 'function') {
        return (...args: unknown[]): unknown => {
          count += 1;
          return Reflect.apply(value, target, args);
        };
      }
      return value;
    },
  });
  return { db: counted, executes: () => count };
}

describe('holds and overrides in force', () => {
  it('only active holds are returned', async () => {
    const db = getTestDb();
    const active = await insertRecordHold(db, { targetKey: ROW_A });
    await insertRecordHold(db, { targetKey: ROW_B });
    const holds = await activeHoldsFor(db, [
      { targetType: 'money_row', targetKey: ROW_A },
      { targetType: 'finance_link', targetKey: ROW_B },
    ]);
    expect(holds.map((hold) => hold.id)).toEqual([active.id]);
    expect(holds[0]).toMatchObject({
      targetType: 'money_row',
      targetKey: ROW_A,
      targetId: active.targetId,
      personId: null,
      placedBy: 'admin',
      placedByUser: null,
      reportId: null,
    });
    expect(holds[0]?.createdAt).toBeInstanceOf(Date);
    expect((await activeHoldOn(db, { targetType: 'money_row', targetKey: ROW_A }))?.id).toBe(
      active.id,
    );
    expect(await activeHoldOn(db, { targetType: 'money_row', targetKey: 'fec:none' })).toBeNull();
  });

  it('released holds and retired overrides are not', async () => {
    const db = getTestDb();
    await insertRecordHold(db, {
      targetKey: ROW_A,
      status: 'released',
      releasedAt: RELEASED_AT,
      releaseReason: 'rejected',
    });
    await insertRecordOverride(db, {
      targetKey: ROW_A,
      status: 'retired',
      retiredAt: RELEASED_AT,
      retireReason: 'withdrawn',
    });
    const kept = await insertRecordOverride(db, { targetKey: ROW_B });
    const targets = [
      { targetType: 'money_row', targetKey: ROW_A },
      { targetType: 'money_row', targetKey: ROW_B },
    ];
    expect(await activeHoldsFor(db, targets)).toEqual([]);
    expect((await activeOverridesFor(db, targets)).map((row) => row.id)).toEqual([kept.id]);
  });

  it('an empty list runs no statement', async () => {
    const counting = countingDb(getTestDb());
    expect(await activeHoldsFor(counting.db, [])).toEqual([]);
    expect(await activeOverridesFor(counting.db, [])).toEqual([]);
    expect(counting.executes()).toBe(0);
    await activeHoldsFor(counting.db, [{ targetType: 'money_row', targetKey: ROW_A }]);
    expect(counting.executes()).toBe(1);
  });

  it('the stored override comes back in the wire form', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const set = await insertRecordOverride(db, {
      targetKey: ROW_A,
      action: 'set',
      value: { target_type: 'money_row', action: 'set', amount_net_cents: 2500000, count: 41 },
      sourceUrl: 'https://docquery.fec.gov/cgi-bin/forms/C99999901/90000001/',
      createdBy: null,
    });
    const none = await insertRecordOverride(db, {
      targetType: 'funding_none',
      targetKey: `${person.sourceKey}|federal|2026|ie_none`,
      targetId: null,
      personId: person.id,
      action: 'under_review',
      value: { target_type: 'funding_none', action: 'under_review' },
    });
    const rows = await activeOverridesFor(db, [
      { targetType: 'money_row', targetKey: ROW_A },
      { targetType: 'funding_none', targetKey: none.targetKey },
      { targetType: 'entity_link', targetKey: newId() },
    ]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(set.id)).toMatchObject({
      targetType: 'money_row',
      value: { targetType: 'money_row', action: 'set', amountNetCents: 2500000, count: 41 },
      sourceUrl: 'https://docquery.fec.gov/cgi-bin/forms/C99999901/90000001/',
      exportedAt: null,
      createdBy: null,
    });
    expect(byId.get(none.id)).toMatchObject({
      targetType: 'funding_none',
      targetId: null,
      personId: person.id,
      value: { targetType: 'funding_none', action: 'under_review' },
    });
    expect(byId.get(none.id)?.createdAt).toBeInstanceOf(Date);
    expect(rows).toHaveLength(2);
  });
});

// Fixture rows only: every body, office and person here is a factory's, in state `ZZ` unless a
// case names another.

type Ref = { id: string; sourceKey: string };

function refOf(row: { id: string; sourceKey: string }): Ref {
  return { id: row.id, sourceKey: row.sourceKey };
}

/** A person seated in a new office of `officeTypeId`, in `ZZ` unless a jurisdiction is given. */
async function seated(
  db: Db,
  officeTypeId: string,
  options: { jurisdictionId?: string; until?: string | null } = {},
): Promise<{ personId: string; officeId: string }> {
  const office = await insertOffice(db, {
    officeTypeId,
    ...(options.jurisdictionId === undefined ? {} : { jurisdictionId: options.jurisdictionId }),
  });
  const person = await insertPerson(db);
  await insertOfficeholder(db, {
    officeId: office.id,
    personId: person.id,
    until: options.until ?? null,
  });
  return { personId: person.id, officeId: office.id };
}

describe('the office rule and the bodies of people', () => {
  it('the office rule matches by type, state and jurisdiction', async () => {
    const db = getTestDb();
    const house = await insertRecordBody(db, { congress: 'us-house' });
    const zzChamber = await insertRecordBody(db);
    // A state chamber of NC: the same office type, another state.
    await insertRecordBody(db, { sourceKey: 'nc-fixture', scope: 'NC', state: 'NC' });
    // A retired body takes nothing.
    await insertRecordBody(db, { retiredAt: new Date('2026-01-01T00:00:00.000Z') });
    const city = await insertJurisdiction(db);
    const otherCity = await insertJurisdiction(db);
    const council = await insertRecordBody(db, {
      tier: 'local',
      scope: 'ZZ',
      state: 'ZZ',
      jurisdictionId: city.id,
      legistarClient: 'fixture-city',
      sourceKey: 'legistar:fixture-city',
      officeTypeIds: ['city-council'],
    });

    const member = await seated(db, 'us-house');
    const legislator = await seated(db, 'state-house');
    const councillor = await seated(db, 'city-council', { jurisdictionId: city.id });
    const elsewhere = await seated(db, 'city-council', { jurisdictionId: otherCity.id });

    const links = await seatBodiesOf(db, [
      member.personId,
      legislator.personId,
      councillor.personId,
      elsewhere.personId,
    ]);
    const bodiesOf = (personId: string): string[] =>
      links.filter((link) => link.personId === personId).map((link) => link.bodyId);
    expect(bodiesOf(member.personId)).toEqual([house.id]);
    expect(bodiesOf(legislator.personId)).toEqual([zzChamber.id]);
    expect(bodiesOf(councillor.personId)).toEqual([council.id]);
    expect(bodiesOf(elsewhere.personId)).toEqual([]);
    expect(links.find((link) => link.personId === member.personId)).toEqual({
      personId: member.personId,
      bodyId: house.id,
      officeId: member.officeId,
      via: 'seat',
    });
  });

  it('a seat body comes from a current seat only', async () => {
    const db = getTestDb();
    await insertRecordBody(db, { congress: 'us-house' });
    const former = await seated(db, 'us-house', { until: '2025-01-03' });
    expect(await seatBodiesOf(db, [former.personId])).toEqual([]);
  });

  it('the newest candidacy decides even when an older one maps', async () => {
    const db = getTestDb();
    const house = await insertRecordBody(db, { congress: 'us-house' });
    const houseOffice = await insertOffice(db, { officeTypeId: 'us-house' });
    const governor = await insertOffice(db, { officeTypeId: 'governor' });
    const older = await insertElection(db, {
      officeId: houseOffice.id,
      electionDate: '2024-11-05',
    });
    const newer = await insertElection(db, { officeId: governor.id, electionDate: '2026-11-03' });

    const switched = await insertPerson(db);
    await insertCandidacy(db, { personId: switched.id, electionId: older.id });
    await insertCandidacy(db, { personId: switched.id, electionId: newer.id });

    // A newer candidacy that was withdrawn is passed over.
    const withdrew = await insertPerson(db);
    await insertCandidacy(db, { personId: withdrew.id, electionId: older.id });
    await insertCandidacy(db, { personId: withdrew.id, electionId: newer.id, status: 'withdrawn' });

    const links = await candidacyBodiesOf(db, [switched.id, withdrew.id]);
    expect(links).toEqual([
      { personId: withdrew.id, bodyId: house.id, officeId: houseOffice.id, via: 'candidacy' },
    ]);
  });

  it('bodies are read by id and scope, retired ones never', async () => {
    const db = getTestDb();
    const house = await insertRecordBody(db, { congress: 'us-house', sort: 1 });
    const senate = await insertRecordBody(db, { congress: 'us-senate', sort: 2 });
    const zz = await insertRecordBody(db);
    await insertRecordBody(db, { retiredAt: new Date('2026-01-01T00:00:00.000Z') });
    expect((await recordBodies(db, { scope: 'US' })).map((body) => body.id)).toEqual([
      house.id,
      senate.id,
    ]);
    expect((await recordBodies(db, { ids: [zz.id, house.id] })).map((body) => body.id)).toEqual([
      house.id,
      zz.id,
    ]);
    expect(await recordBodies(db, { ids: [zz.id], scope: 'US' })).toEqual([]);
    expect(await recordBodies(db, {})).toHaveLength(3);
    const [read] = await recordBodies(db, { ids: [house.id] });
    expect(read).toMatchObject({
      sourceKey: 'us-house',
      tier: 'congress',
      scope: 'US',
      state: null,
      coverage: 'votes',
      stage: 'off',
      auditStatus: 'none',
      asOf: null,
      officialHosts: ['fixture.example.test'],
      sort: 1,
    });
  });

  it('memberships are read for the people and bodies given', async () => {
    const db = getTestDb();
    const body = refOf(await insertRecordBody(db));
    const other = refOf(await insertRecordBody(db));
    const person = refOf(await insertPerson(db));
    await insertRecordBodyMember(db, { body, person, complete: false, rollCallsLinked: 90 });
    await insertRecordBodyMember(db, { body: other, person });
    const { members, withVotes } = await bodyMembers(db, [
      { personId: person.id, bodyId: body.id },
    ]);
    expect(withVotes.size).toBe(0);
    expect(members).toEqual([
      {
        bodyId: body.id,
        personId: person.id,
        firstDay: '2025-01-03',
        lastDay: null,
        isCurrent: true,
        rollCallsInService: 100,
        rollCallsLinked: 90,
        complete: false,
        votesCast: 90,
      },
    ]);
  });
});

/** A roll call in `body` on a new measure version, with `person`'s yes on it. */
async function votedRollCall(
  db: Db,
  body: Ref,
  person: Ref,
): Promise<{ rollCallId: string; version: Ref & { measureId: string } }> {
  const measure = refOf(await insertMeasure(db));
  const versionRow = await insertMeasureVersion(db, { measure });
  const version = { ...refOf(versionRow), measureId: versionRow.measureId };
  const rollCall = await insertRollCall(db, { body, measure, version });
  await insertMemberVote(db, { rollCall, person });
  return { rollCallId: rollCall.id, version };
}

describe('labelled votes', () => {
  it('labelled votes skip title-only and withdrawn labels', async () => {
    const db = getTestDb();
    const body = refOf(await insertRecordBody(db));
    const person = refOf(await insertPerson(db));
    const family = await insertIssueFamily(db);
    const familyRef = { id: family.id, sourceKey: family.sourceKey, issueId: family.issueId };

    const tagged = await votedRollCall(db, body, person);
    const label = await insertMeasureLabel(db, { version: tagged.version, family: familyRef });

    const titleOnly = await votedRollCall(db, body, person);
    await insertMeasureLabel(db, {
      version: titleOnly.version,
      family: familyRef,
      familyId: null,
      yesMeans: null,
      clean: null,
      binding: null,
      method: 'title_only',
      quoteSource: 'title',
      rubricVersion: null,
      model: null,
    });

    const withdrawn = await votedRollCall(db, body, person);
    await insertMeasureLabel(db, {
      version: withdrawn.version,
      family: familyRef,
      status: 'withdrawn',
    });

    // Another body's vote is not read.
    const otherBody = refOf(await insertRecordBody(db));
    const elsewhere = await votedRollCall(db, otherBody, person);
    await insertMeasureLabel(db, { version: elsewhere.version, family: familyRef });

    const rows = await personLabelledVotes(db, {
      personId: person.id,
      bodyIds: [body.id],
      issueId: null,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      option: 'yes',
      rollCallId: tagged.rollCallId,
      bodyId: body.id,
      kind: 'passage',
      yesRelation: 'for_measure',
      contest: 'contested',
      yesCount: 60,
      noCount: 40,
      passed: true,
      votedVersionId: tagged.version.id,
      measureId: tagged.version.measureId,
      labelId: label.id,
      labelVersionId: tagged.version.id,
      issueId: family.issueId,
      familyId: family.id,
      familyKey: family.sourceKey,
      familySort: family.sort,
      yesMeans: 'advances',
      clean: 'clean',
      method: 'two_pass',
      status: 'tagged',
      textBasis: 'whole',
      labelVersionCode: 'ih',
      labelVersionDate: null,
    });
    expect(rows[0]?.voteDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('labelled votes filter by issue', async () => {
    const db = getTestDb();
    const body = refOf(await insertRecordBody(db));
    const person = refOf(await insertPerson(db));
    const first = await insertIssueFamily(db, { issueId: ISSUE_IDS[0] });
    const second = await insertIssueFamily(db, { issueId: ISSUE_IDS[1] });
    const vote = await votedRollCall(db, body, person);
    for (const family of [first, second]) {
      await insertMeasureLabel(db, {
        version: vote.version,
        family: { id: family.id, sourceKey: family.sourceKey, issueId: family.issueId },
      });
    }
    const all = await personLabelledVotes(db, {
      personId: person.id,
      bodyIds: [body.id],
      issueId: null,
    });
    expect(all.map((row) => row.issueId).sort()).toEqual([ISSUE_IDS[0], ISSUE_IDS[1]].sort());
    const one = await personLabelledVotes(db, {
      personId: person.id,
      bodyIds: [body.id],
      issueId: ISSUE_IDS[1],
    });
    expect(one.map((row) => row.issueId)).toEqual([ISSUE_IDS[1]]);
  });
});

describe('all votes of a person', () => {
  /** A vote of the person on a new measure with no label. */
  async function plainVote(
    db: Db,
    body: Ref,
    person: Ref,
    o: { date: string; key: string; title?: string; identifier?: string },
  ): Promise<void> {
    const measure = await insertMeasure(db, {
      bodyId: body.id,
      ...(o.title === undefined ? {} : { title: o.title }),
      ...(o.identifier === undefined ? {} : { identifier: o.identifier }),
    });
    const rollCall = await insertRollCall(db, {
      body,
      measure: refOf(measure),
      measureVersionId: null,
      notCountedReason: 'no_version',
      sourceKey: o.key,
      voteDate: o.date,
    });
    await insertMemberVote(db, {
      rollCall: { id: rollCall.id, measureVersionId: null },
      person,
    });
  }

  it('pages newest first across bodies, by key on one day, with no label asked for', async () => {
    const db = getTestDb();
    const [one, two] = [refOf(await insertRecordBody(db)), refOf(await insertRecordBody(db))];
    const person = refOf(await insertPerson(db));
    await plainVote(db, one, person, { date: '2025-03-01', key: 'house:200:1:2' });
    await plainVote(db, two, person, { date: '2025-03-01', key: 'house:200:1:1' });
    await plainVote(db, one, person, { date: '2025-03-05', key: 'house:200:1:3' });
    await plainVote(db, one, person, { date: '2025-02-01', key: 'house:200:1:9' });
    const read = async (place: Partial<Parameters<typeof personVotesPage>[1]>) =>
      (
        await personVotesPage(db, {
          personId: person.id,
          bodyIds: [one.id, two.id],
          limit: 10,
          ...place,
        })
      ).map((row) => row.rollCallKey);
    const all = ['house:200:1:3', 'house:200:1:1', 'house:200:1:2', 'house:200:1:9'];
    expect(await read({})).toEqual(all);
    expect(await read({ limit: 2 })).toEqual(all.slice(0, 2));
    const placeOf = (rollCallKey: string, bodyIds = [one.id, two.id]) =>
      personVotePlace(db, { personId: person.id, bodyIds, rollCallKey });
    const place = await placeOf('house:200:1:1');
    expect(place).toEqual({ date: '2025-03-01', key: 'house:200:1:1' });
    expect(await read({ after: place })).toEqual(all.slice(2));
    expect(await read({ from: place })).toEqual(all.slice(1));
    expect(await read({ bodyIds: [two.id] })).toEqual(['house:200:1:1']);
    // A roll call the list does not hold has no place: an unknown one, or one of another body.
    expect(await placeOf('no-such-roll-call')).toBeNull();
    expect(await placeOf('house:200:1:1', [one.id])).toBeNull();
  });

  it('keeps the days of an ended membership and leaves out a measure with no title', async () => {
    const db = getTestDb();
    const body = refOf(await insertRecordBody(db));
    const person = refOf(await insertPerson(db));
    await insertRecordBodyMember(db, {
      body,
      person,
      firstDay: '2025-01-10',
      lastDay: '2025-01-20',
      isCurrent: false,
    });
    for (const [date, key] of [
      ['2025-01-09', 'house:200:1:1'],
      ['2025-01-10', 'house:200:1:2'],
      ['2025-01-20', 'house:200:1:3'],
      ['2025-01-21', 'house:200:1:4'],
    ] as const) {
      await plainVote(db, body, person, { date, key });
    }
    await plainVote(db, body, person, {
      date: '2025-01-15',
      key: 'house:200:1:5',
      title: 'H.R. 5',
      identifier: 'H.R. 5',
    });
    const rows = await personVotesPage(db, { personId: person.id, bodyIds: [body.id], limit: 10 });
    expect(rows.map((row) => row.rollCallKey)).toEqual(['house:200:1:3', 'house:200:1:2']);
    const placed: string[] = [];
    for (const n of [1, 2, 3, 4, 5]) {
      const rollCallKey = `house:200:1:${String(n)}`;
      if (
        (await personVotePlace(db, { personId: person.id, bodyIds: [body.id], rollCallKey })) !==
        null
      ) {
        placed.push(rollCallKey);
      }
    }
    expect(placed).toEqual(['house:200:1:2', 'house:200:1:3']);
  });

  it('gives a person with many votes the pages one with few gets, past the walk of a long body', async () => {
    const db = getTestDb();
    const [long, brief] = [refOf(await insertRecordBody(db)), refOf(await insertRecordBody(db))];
    const [busy, idle] = [refOf(await insertPerson(db)), refOf(await insertPerson(db))];
    const measure = await insertMeasure(db, { bodyId: long.id, title: 'A fixture measure' });
    // 2,200 roll calls in one body and 400 in the other, two on each day.
    for (const [body, session, count] of [
      [long, 200, 2_200],
      [brief, 201, 400],
    ] as const) {
      const model = await insertRollCall(db, {
        body,
        measure: refOf(measure),
        measureVersionId: null,
        notCountedReason: 'no_version',
        sourceKey: `house:${String(session)}:2:1`,
        voteDate: '2026-06-01',
      });
      await db.execute(sql`
        insert into roll_calls
        select (jsonb_populate_record(r, jsonb_build_object(
                 'id', md5(${session}::text || '-' || n)::uuid,
                 'source_key', 'house:' || ${session}::text || ':1:' || n,
                 'vote_date', date '2026-05-01' - (n / 2)))).*
        from roll_calls r, generate_series(1, ${count}::int) n
        where r.id = ${model.id}::uuid`);
    }
    // Busy: every vote of the brief body, and three of the long one, the last past the walk.
    await db.execute(sql`
      insert into member_votes (roll_call_id, person_id, option)
      select rc.id, ${busy.id}::uuid, 'yes' from roll_calls rc
      where rc.body_id = ${brief.id}::uuid
        or rc.source_key in ('house:200:1:5', 'house:200:1:1500', 'house:200:1:2150')`);
    await db.execute(sql`
      insert into member_votes (roll_call_id, person_id, option)
      select rc.id, ${idle.id}::uuid, 'no' from roll_calls rc
      where rc.source_key in ('house:200:1:5', 'house:200:1:2150')`);
    const bodyIds = [long.id, brief.id];
    const keys = async (
      personId: string,
      ids: string[],
      after: { date: string; key: string } | null,
    ) =>
      (await personVotesPage(db, { personId, bodyIds: ids, after, limit: 50 })).map((row) => ({
        date: row.voteDate,
        key: row.rollCallKey,
      }));
    expect((await keys(busy.id, [long.id], null)).map((row) => row.key)).toEqual([
      'house:200:1:5',
      'house:200:1:1500',
      'house:200:1:2150',
    ]);
    expect((await keys(idle.id, bodyIds, null)).map((row) => row.key)).toEqual([
      'house:200:1:5',
      'house:200:1:2150',
    ]);
    const expected = await db.execute<{ key: string }>(
      sql`select rc.source_key as key from member_votes mv join roll_calls rc on rc.id = mv.roll_call_id
          where mv.person_id = ${busy.id}::uuid
          order by rc.vote_date desc, rc.source_key collate "C"`,
      'objects',
    );
    const paged: string[] = [];
    let after: { date: string; key: string } | null = null;
    do {
      const page: { date: string; key: string }[] = await keys(busy.id, bodyIds, after);
      paged.push(...page.map((row) => row.key));
      after = page.at(-1) ?? null;
    } while (after !== null);
    expect(paged).toEqual(expected.map((row) => row.key));
    expect(paged.length).toBeGreaterThan(400);
  });

  it('says which pairs with no membership that counts have a vote the list shows', async () => {
    const db = getTestDb();
    const [one, two] = [refOf(await insertRecordBody(db)), refOf(await insertRecordBody(db))];
    const person = refOf(await insertPerson(db));
    await plainVote(db, one, person, { date: '2025-03-01', key: 'house:200:1:1' });
    // A vote the list leaves out, for want of a title, is not a vote the pair has.
    await plainVote(db, two, person, {
      date: '2025-03-01',
      key: 'house:200:1:2',
      title: 'H.R. 6',
      identifier: 'H.R. 6',
    });
    const pairs = [one, two].map((body) => ({ personId: person.id, bodyId: body.id }));
    expect(await bodyMembers(db, pairs)).toEqual({
      members: [],
      withVotes: new Set([`${person.id}|${one.id}`]),
    });
    // A membership that counts no roll call says as little; one that does speaks for itself.
    await insertRecordBodyMember(db, {
      body: one,
      person,
      rollCallsInService: 0,
      rollCallsLinked: 0,
      votesCast: 0,
    });
    const empty = await bodyMembers(db, pairs);
    expect(empty.members).toHaveLength(1);
    expect(empty.withVotes.size).toBe(1);
    await db.execute(
      sql`update record_body_members
          set roll_calls_in_service = 1, roll_calls_linked = 1, votes_cast = 1`,
    );
    expect((await bodyMembers(db, pairs)).withVotes.size).toBe(0);
  });
});

describe('claims and families', () => {
  it('claims come with their evidence in ordinal order', async () => {
    const db = getTestDb();
    const person = refOf(await insertPerson(db));
    const body = refOf(await insertRecordBody(db));
    const familyRow = await insertIssueFamily(db);
    const family = { id: familyRow.id, sourceKey: familyRow.sourceKey, issueId: familyRow.issueId };
    const claim = await insertPositionClaim(db, {
      person,
      body,
      family,
      notVoting: 2,
    });
    const second = await insertPositionClaimEvidence(db, {
      claimId: claim.id,
      personId: person.id,
      ordinal: 2,
      counted: false,
      vote: 'not_voting',
    });
    const first = await insertPositionClaimEvidence(db, {
      claimId: claim.id,
      personId: person.id,
      ordinal: 1,
    });
    // Another body's claim is not read.
    await insertPositionClaim(db, { person, family });

    const claims = await claimsWithEvidence(db, { personIds: [person.id], bodyIds: [body.id] });
    expect(claims).toHaveLength(1);
    expect(claims[0]).toMatchObject({
      id: claim.id,
      sourceKey: claim.sourceKey,
      personId: person.id,
      personKey: person.sourceKey,
      bodyId: body.id,
      bodyKey: body.sourceKey,
      issueId: family.issueId,
      familyId: family.id,
      familyKey: family.sourceKey,
      kind: 'votes',
      notVoting: 2,
      mCounted: 1,
      ruleVersion: 'r2',
      rubricVersion: '2026.1',
    });
    expect(claims[0]?.windowFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const evidence = claims[0]?.evidence ?? [];
    expect(evidence.map((row) => row.ordinal)).toEqual([1, 2]);
    expect(evidence[0]).toMatchObject({
      claimId: claim.id,
      type: 'roll_call',
      counted: true,
      vote: 'yes',
      yesMeans: 'advances',
      rollCallKind: 'passage',
      passed: true,
      measureLabelId: first.measureLabelId,
    });
    expect(evidence[0]?.rollCallKey).toMatch(/^house:/);
    expect(evidence[0]?.measureKey).toMatch(/^congress:/);
    expect(evidence[1]).toMatchObject({
      counted: false,
      vote: 'not_voting',
      measureLabelId: second.measureLabelId,
    });
  });

  it('an empty id list runs no statement', async () => {
    const db = getTestDb();
    const person = refOf(await insertPerson(db));
    const { statements } = await captureStatements(async () => {
      expect(await recordBodies(db, { ids: [] })).toEqual([]);
      expect(await seatBodiesOf(db, [])).toEqual([]);
      expect(await candidacyBodiesOf(db, [])).toEqual([]);
      expect((await bodyMembers(db, [])).members).toEqual([]);
      expect(
        await personLabelledVotes(db, { personId: person.id, bodyIds: [], issueId: null }),
      ).toEqual([]);
      expect(await claimsWithEvidence(db, { personIds: [], bodyIds: [newId()] })).toEqual([]);
      expect(await claimsWithEvidence(db, { personIds: [person.id], bodyIds: [] })).toEqual([]);
    });
    expect(statements).toHaveLength(0);
  });

  it("twenty people's claims load in two statements", async () => {
    const db = getTestDb();
    const body = refOf(await insertRecordBody(db));
    const familyRow = await insertIssueFamily(db);
    const family = { id: familyRow.id, sourceKey: familyRow.sourceKey, issueId: familyRow.issueId };
    const personIds: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      const person = refOf(await insertPerson(db));
      personIds.push(person.id);
      const claim = await insertPositionClaim(db, { person, body, family });
      await insertPositionClaimEvidence(db, { claimId: claim.id, personId: person.id });
    }
    const { result, statements } = await captureStatements(() =>
      claimsWithEvidence(db, { personIds, bodyIds: [body.id] }),
    );
    expect(result).toHaveLength(20);
    expect(result.every((claim) => claim.evidence.length === 1)).toBe(true);
    expect(statements).toHaveLength(2);
  });

  it('families come in issue order without retired ones', async () => {
    const db = getTestDb();
    const later = await insertIssueFamily(db, { issueId: ISSUE_IDS[1], sort: 1 });
    const firstB = await insertIssueFamily(db, { issueId: ISSUE_IDS[0], sort: 2 });
    const firstA = await insertIssueFamily(db, { issueId: ISSUE_IDS[0], sort: 1 });
    await insertIssueFamily(db, { retiredAt: new Date('2026-01-01T00:00:00.000Z') });
    const families = await issueFamilies(db);
    expect(families.map((family) => family.id)).toEqual([firstA.id, firstB.id, later.id]);
    expect(families[0]).toMatchObject({
      sourceKey: firstA.sourceKey,
      issueId: ISSUE_IDS[0],
      topicName: firstA.topicName,
      issueTopicName: 'Fixture issue topic',
      exclusions: [],
      country: null,
      version: '2026.1',
    });
    expect(typeof families[0]?.issueSort).toBe('number');
  });
});

/** The fixed types the tests pass, as the service passes the constant's non-null keys. */
const FIXED = ['county-clerk', 'governor', 'school-board', 'sheriff'];

/** A person with a filed candidacy for a new office of the type, on the date. */
async function candidacyFor(
  db: Db,
  personId: string,
  officeTypeId: string,
  electionDate: string,
): Promise<string> {
  const office = await insertOffice(db, { officeTypeId });
  const election = await insertElection(db, { officeId: office.id, electionDate });
  await insertCandidacy(db, { personId, electionId: election.id });
  return office.id;
}

describe('offices with no body and earlier offices', () => {
  it("a sheriff's seat is a fixed office", async () => {
    const db = getTestDb();
    const sheriff = await seated(db, 'sheriff');
    expect(await fixedSeatOfficesOf(db, [sheriff.personId], FIXED)).toEqual([
      {
        personId: sheriff.personId,
        officeId: sheriff.officeId,
        officeTypeId: 'sheriff',
        state: 'ZZ',
      },
    ]);
    // A type not passed is not read.
    expect(await fixedSeatOfficesOf(db, [sheriff.personId], ['governor'])).toEqual([]);
  });

  it('a seat in an office a body covers is not a fixed office', async () => {
    const db = getTestDb();
    const city = await insertJurisdiction(db, { kind: 'city' });
    await insertRecordBody(db, {
      tier: 'local',
      jurisdictionId: city.id,
      legistarClient: 'fixture-city',
      sourceKey: 'legistar:fixture-city',
      officeTypeIds: ['school-board'],
      coverage: 'documents_only',
    });
    const covered = await seated(db, 'school-board', { jurisdictionId: city.id });
    const uncovered = await seated(db, 'school-board');
    const rows = await fixedSeatOfficesOf(db, [covered.personId, uncovered.personId], FIXED);
    expect(rows.map((row) => row.personId)).toEqual([uncovered.personId]);
  });

  it('an ended seat is not a fixed office', async () => {
    const db = getTestDb();
    const former = await seated(db, 'sheriff', { until: '2024-12-31' });
    expect(await fixedSeatOfficesOf(db, [former.personId], FIXED)).toEqual([]);
  });

  it('a seat outside the fixed types that no body covers says the person sits elsewhere too', async () => {
    const db = getTestDb();
    const sheriff = await seated(db, 'sheriff');
    const mayor = await seated(db, 'mayor');
    const former = await seated(db, 'mayor', { until: '2024-12-31' });
    const city = await insertJurisdiction(db, { kind: 'city' });
    await insertRecordBody(db, {
      tier: 'local',
      jurisdictionId: city.id,
      legistarClient: 'fixture-city',
      sourceKey: 'legistar:fixture-city',
      officeTypeIds: ['city-council'],
      coverage: 'votes',
    });
    const covered = await seated(db, 'city-council', { jurisdictionId: city.id });
    const ids = [sheriff, mayor, former, covered].map((each) => each.personId);
    expect(await peopleSeatedOutsideTypes(db, ids, FIXED)).toEqual(new Set([mayor.personId]));
    const none = await captureStatements(() => peopleSeatedOutsideTypes(db, [], FIXED));
    expect(none.statements).toHaveLength(0);
  });

  it('fixed seats come by office type id, then office id', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const sheriffOffice = await insertOffice(db, { officeTypeId: 'sheriff' });
    const boardOffice = await insertOffice(db, { officeTypeId: 'school-board' });
    await insertOfficeholder(db, { personId: person.id, officeId: sheriffOffice.id });
    await insertOfficeholder(db, { personId: person.id, officeId: boardOffice.id });
    const rows = await fixedSeatOfficesOf(db, [person.id], FIXED);
    expect(rows.map((row) => row.officeTypeId)).toEqual(['school-board', 'sheriff']);
  });

  it('the newest candidacy decides the fixed office', async () => {
    const db = getTestDb();
    const switched = await insertPerson(db);
    await candidacyFor(db, switched.id, 'county-clerk', '2024-11-05');
    await candidacyFor(db, switched.id, 'mayor', '2026-11-03');
    const clerk = await insertPerson(db);
    const clerkOffice = await candidacyFor(db, clerk.id, 'county-clerk', '2026-11-03');
    expect(await fixedCandidacyOfficesOf(db, [switched.id, clerk.id], FIXED)).toEqual([
      { personId: clerk.id, officeId: clerkOffice, officeTypeId: 'county-clerk', state: 'ZZ' },
    ]);
  });

  it('ended memberships come newest first with the office type name', async () => {
    const db = getTestDb();
    const person = refOf(await insertPerson(db));
    const senate = refOf(
      await insertRecordBody(db, { sourceKey: 'zz-senate', officeTypeIds: ['state-senate'] }),
    );
    const house = refOf(await insertRecordBody(db, { sourceKey: 'zz-house' }));
    const senateOffice = await insertOffice(db, { officeTypeId: 'state-senate' });
    const houseOffice = await insertOffice(db, { officeTypeId: 'state-house' });
    await insertRecordBodyMember(db, {
      body: house,
      person,
      officeId: houseOffice.id,
      firstDay: '2013-01-09',
      lastDay: '2018-12-31',
      isCurrent: false,
    });
    await insertRecordBodyMember(db, {
      body: senate,
      person,
      officeId: senateOffice.id,
      firstDay: '2019-01-14',
      lastDay: '2024-12-31',
      isCurrent: false,
      rollCallsInService: 10,
      rollCallsLinked: 10,
      votesCast: 9,
    });
    expect(await priorMembershipsOf(db, [person.id])).toEqual([
      {
        bodyId: senate.id,
        personId: person.id,
        firstDay: '2019-01-14',
        lastDay: '2024-12-31',
        isCurrent: false,
        rollCallsInService: 10,
        rollCallsLinked: 10,
        complete: true,
        votesCast: 9,
        officeTypeName: 'State senator',
      },
      expect.objectContaining({ bodyId: house.id, lastDay: '2018-12-31' }),
    ]);
  });

  it("a membership with no office takes the body's first type's name", async () => {
    const db = getTestDb();
    const person = refOf(await insertPerson(db));
    const senate = refOf(
      await insertRecordBody(db, {
        sourceKey: 'zz-senate',
        officeTypeIds: ['state-senate', 'state-house'],
      }),
    );
    await insertRecordBodyMember(db, {
      body: senate,
      person,
      firstDay: '2019-01-14',
      lastDay: '2024-12-31',
      isCurrent: false,
    });
    const [row] = await priorMembershipsOf(db, [person.id]);
    expect(row?.officeTypeName).toBe('State senator');
  });

  it('a current membership is not an earlier one', async () => {
    const db = getTestDb();
    const person = refOf(await insertPerson(db));
    await insertRecordBodyMember(db, { body: refOf(await insertRecordBody(db)), person });
    // A retired body's membership is not read either.
    await insertRecordBodyMember(db, {
      body: refOf(await insertRecordBody(db, { retiredAt: new Date('2026-01-01T00:00:00.000Z') })),
      person,
      firstDay: '2019-01-14',
      lastDay: '2024-12-31',
      isCurrent: false,
    });
    expect(await priorMembershipsOf(db, [person.id])).toEqual([]);
  });

  it('fifty people cost one statement per function', async () => {
    const db = getTestDb();
    const body = refOf(await insertRecordBody(db, { sourceKey: 'zz-senate' }));
    const ids: string[] = [];
    for (let i = 0; i < 50; i += 1) {
      if (i % 2 === 0) {
        ids.push((await seated(db, 'sheriff')).personId);
      } else {
        const person = refOf(await insertPerson(db));
        ids.push(person.id);
        await candidacyFor(db, person.id, 'county-clerk', '2026-11-03');
        await insertRecordBodyMember(db, {
          body,
          person,
          firstDay: '2019-01-14',
          lastDay: '2024-12-31',
          isCurrent: false,
        });
      }
    }
    const seats = await captureStatements(() => fixedSeatOfficesOf(db, ids, FIXED));
    const candidacies = await captureStatements(() => fixedCandidacyOfficesOf(db, ids, FIXED));
    const earlier = await captureStatements(() => priorMembershipsOf(db, ids));
    expect(seats.result).toHaveLength(25);
    expect(candidacies.result).toHaveLength(25);
    expect(earlier.result).toHaveLength(25);
    for (const run of [seats, candidacies, earlier]) {
      expect(run.statements).toHaveLength(1);
    }
    const empty = await captureStatements(async () => {
      expect(await fixedSeatOfficesOf(db, [], FIXED)).toEqual([]);
      expect(await fixedSeatOfficesOf(db, ids, [])).toEqual([]);
      expect(await fixedCandidacyOfficesOf(db, [], FIXED)).toEqual([]);
      expect(await priorMembershipsOf(db, [])).toEqual([]);
    });
    expect(empty.statements).toHaveLength(0);
  });
});

describe('personExecutiveSummary', () => {
  async function act(
    db: Db,
    a: {
      key: string;
      kind: string;
      scope: string;
      officeId: string;
      personId: string | null;
      date: string;
    },
  ): Promise<void> {
    await db.execute(
      sql`insert into executive_actions (
            id, source_key, kind, scope, office_id, person_id, holder_basis, holder_conflict,
            measure_key, identifier, title, action_date, action_text, source_url, checked_at)
          values (
            ${newId()}::uuid, ${a.key}, ${a.kind}, ${a.scope}, ${a.officeId}::uuid,
            ${a.personId}::uuid, ${a.personId === null ? null : 'term_dates'}, false,
            ${a.kind.startsWith('bill_') ? 'congress:119:hr:9001' : null},
            'Fixture 1', 'Fixture act', ${a.date}::date, 'Fixture words',
            'https://fixture.example.gov/a', '2026-12-01T12:00:00Z'::timestamptz)`,
    );
  }

  it('counts every act and the bills signed and vetoed per year, newest first, of the scopes given', async () => {
    const db = getTestDb();
    const nc = await insertJurisdiction(db, { state: 'NC' });
    const office = await insertOffice(db, { jurisdictionId: nc.id, officeTypeId: 'governor' });
    const person = await insertPerson(db);
    const base = { scope: 'NC', officeId: office.id, personId: person.id };
    await act(db, {
      ...base,
      key: 'exec:NC:bill_signed:a',
      kind: 'bill_signed',
      date: '2025-03-01',
    });
    await act(db, {
      ...base,
      key: 'exec:NC:bill_signed:b',
      kind: 'bill_signed',
      date: '2025-04-01',
    });
    await act(db, {
      ...base,
      key: 'exec:NC:bill_vetoed:c',
      kind: 'bill_vetoed',
      date: '2025-05-01',
    });
    await act(db, {
      ...base,
      key: 'exec:NC:bill_pocket_veto:d',
      kind: 'bill_pocket_veto',
      date: '2023-05-01',
    });
    // An order counts toward the total only; a year with no bill signed or vetoed is left out.
    await act(db, {
      ...base,
      key: 'exec:NC:executive_order:e',
      kind: 'executive_order',
      date: '2024-01-02',
    });
    // Another holder's act and an act of a scope not given are never counted.
    await act(db, {
      ...base,
      personId: null,
      key: 'exec:NC:bill_signed:f',
      kind: 'bill_signed',
      date: '2025-06-01',
    });
    await act(db, {
      ...base,
      scope: 'ZZ',
      key: 'exec:ZZ:bill_signed:g',
      kind: 'bill_signed',
      date: '2025-06-01',
    });

    expect(await personExecutiveSummary(db, person.id, ['NC'])).toEqual({
      total: 5,
      years: [
        { year: 2025, signed: 2, vetoed: 1 },
        { year: 2023, signed: 0, vetoed: 1 },
      ],
    });
    expect(await personExecutiveSummary(db, person.id, [])).toEqual({ total: 0, years: [] });
  });
});
