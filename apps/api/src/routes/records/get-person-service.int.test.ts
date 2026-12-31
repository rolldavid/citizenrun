import type { Db } from '@citizenrun/db';
import {
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRateCounter,
  insertRecordBody,
  insertRecordBodyMember,
  insertRecordOverride,
  insertUser,
} from '@citizenrun/db/testing';
import { PersonServiceSchema, RecordReportCreatedSchema, newId } from '@citizenrun/shared';
import type { PersonService } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  invalidFields,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type { RecordFixture } from '../../services/records/testing/record-fixture.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';
import { buildOpenApiDocument } from '../../openapi.ts';
import { getPersonServiceRoute } from './get-person-service.ts';

// GET /v1/people/:id/service: a person's committee seats and attendance, over the record fixture's
// House member. Made-up committees, seats and attendance rows on fixture hosts only.

const MINUTE_MS = 60_000;
/** record.read: 600 a minute per signed-in user. */
const RECORD_READS_PER_MINUTE = 600;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
const CHECKED_AT = '2026-11-01T06:43:00.000Z';
const FIXTURE_URL = 'https://fixture.example.test/source';

let testApp: TestApp;
let db: Db;
let f: RecordFixture;
let agId: string;

type CommitteeInput = {
  key: string;
  scope: string;
  chamber: string;
  name: string;
  parentId?: string | null;
};

async function committee(input: CommitteeInput): Promise<string> {
  const id = newId();
  const parentId = input.parentId ?? null;
  await db.execute(
    sql`insert into record_committees
          (id, source_key, scope, chamber, parent_id, classification, name, url, source_url, checked_at)
        values (${id}::uuid, ${input.key}, ${input.scope}, ${input.chamber}, ${parentId}::uuid,
                ${parentId === null ? 'committee' : 'subcommittee'}, ${input.name},
                ${'https://fixture.example.test/committee'}, ${FIXTURE_URL},
                ${CHECKED_AT}::timestamptz)`,
  );
  return id;
}

async function seat(
  committeeId: string,
  personId: string,
  s: { role?: string; roleAsWritten?: string | null; sources?: string[]; conflict?: boolean } = {},
): Promise<void> {
  await db.execute(
    sql`insert into committee_seats
          (committee_id, person_id, role, role_as_written, side, rank, sources, conflict, checked_at)
        values (${committeeId}::uuid, ${personId}::uuid, ${s.role ?? 'member'},
                ${s.roleAsWritten ?? null}, 'majority', 3,
                ${sql.param(s.sources ?? ['congress-committee-membership'])}::text[],
                ${s.conflict ?? false}, ${CHECKED_AT}::timestamptz)`,
  );
}

async function attendance(
  bodyId: string,
  personId: string,
  period: { key: string; kind: 'congress' | 'session' | 'term'; excused?: number | null },
): Promise<void> {
  const excused = period.excused ?? null;
  await db.execute(
    sql`insert into member_attendance
          (body_id, person_id, period_key, period_kind, period_from, period_to, roll_calls_held,
           recorded, present, missed, excused, complete, source_url, as_of)
        values (${bodyId}::uuid, ${personId}::uuid, ${period.key}, ${period.kind}, '2025-01-03',
                '2026-11-01', 200, 190, ${185 - (excused ?? 0)}, 5, ${excused}::int, true,
                ${FIXTURE_URL}, '2026-11-01')`,
  );
}

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
  f = await insertRecordFixture(db);
  const ag = await committee({
    key: 'congress-committee:HSAG',
    scope: 'US',
    chamber: 'house',
    name: 'Fixture Agriculture',
  });
  const agSub = await committee({
    key: 'congress-committee:HSAG15',
    scope: 'US',
    chamber: 'house',
    name: 'Fixture Forestry',
    parentId: ag,
  });
  await seat(ag, f.member.id, {
    role: 'ranking_member',
    roleAsWritten: 'Ranking Member',
    sources: ['congress-committee-membership', 'house-clerk-members'],
    conflict: true,
  });
  await seat(agSub, f.member.id);
  agId = ag;
  await attendance(f.bodyId, f.member.id, { key: 'term', kind: 'term' });
  await attendance(f.bodyId, f.member.id, { key: 'c119', kind: 'congress' });
});

async function on(s: { lists?: Record<string, 'on' | 'off'> } = {}): Promise<void> {
  await turnRecordSwitches(db, testApp.deps.clock, { records: true, ...s });
  resetRecordContextCache();
}

function get(id: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/people/${id}/service`, options);
}

async function service(id: string = f.member.id): Promise<PersonService> {
  return PersonServiceSchema.parse(await okBody(await get(id)));
}

describe('GET /v1/people/:id/service', () => {
  it('ok', async () => {
    await on();
    const body = await service();
    expect(body.personId).toBe(f.member.id);
    expect(body.committees.map((c) => c.committeeKey)).toEqual([
      'congress-committee:HSAG',
      'congress-committee:HSAG15',
    ]);
    expect(body.attendance.map((a) => a.period)).toEqual([
      { kind: 'term' },
      { kind: 'congress', congress: 119 },
    ]);
  });

  it('attendance per term with the excused line', async () => {
    await attendance(f.bodyId, f.member.id, { key: 's2025', kind: 'session', excused: 2 });
    await on();
    const periods = (await service()).attendance;
    const term = periods.find((p) => p.period.kind === 'term');
    // O-N: recorded votes present out of roll calls held; no excused line when none is recorded.
    expect(term?.lines).toEqual([
      {
        template: 'record.attendance',
        values: {
          present: term?.present ?? -1,
          count: 200,
          from: term?.from ?? '',
          to: '2026-11-01',
        },
      },
    ]);
    const session = periods.find((p) => p.period.kind === 'session');
    expect(session?.lines.map((l) => l.template)).toEqual([
      'record.attendance',
      'record.attendance_excused',
    ]);
    expect(session?.lines[1]?.values).toEqual({ count: 2 });
    expect(session?.lines[0]?.values['present']).toBe(session?.present);
  });

  it('committee assignments read as role and committee', async () => {
    await on();
    const [ranking, member] = (await service()).committees;
    expect(ranking?.line).toEqual({
      template: 'record.committee_ranking',
      values: { committee: 'Fixture Agriculture' },
    });
    expect(member?.line).toEqual({
      template: 'record.committee_member',
      values: { committee: 'Fixture Forestry' },
    });
  });

  it("the route's schema and rate limit", () => {
    expect(getPersonServiceRoute.operationId).toBe('getPersonService');
    expect(getPersonServiceRoute.path).toBe('/people/{id}/service');
    expect(getPersonServiceRoute['x-route']).toEqual({
      auth: 'optional',
      rateLimit: 'record.read',
      public: true,
    });
    const operation = (
      buildOpenApiDocument()['paths'] as Record<string, Record<string, Record<string, unknown>>>
    )['/v1/people/{id}/service']?.['get'];
    expect(operation?.['operationId']).toBe('getPersonService');
    expect(JSON.stringify(operation?.['responses'])).toContain(
      '#/components/schemas/PersonService',
    );
  });

  it('rejects invalid input', async () => {
    await on();
    expect(await invalidFields(await get('not-a-uuid'))).toContain('id');
  });

  it('envelope on every error', async () => {
    await on();
    await expectEnvelope(await get('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
  });

  it('allows logged-out reads: 200 with both lists', async () => {
    await on();
    const response = await get(f.member.id);
    expect(response.status).toBe(200);
    const body = PersonServiceSchema.parse(await okBody(response));
    expect(body.committees).toHaveLength(2);
    expect(body.attendance).toHaveLength(2);
  });

  it('rate-limited', async () => {
    await on();
    const { userId, auth } = await viewerAuth(testApp);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(db, {
      key: `u:${userId}:record_read:1m`,
      windowStart,
      count: RECORD_READS_PER_MINUTE,
    });
    const response = await get(f.member.id, { auth });
    await expectEnvelope(response, 'rate_limited');
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('switch off is 404: records_on off answers as an unknown id', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    resetRecordContextCache();
    const off = await expectEnvelope(await get(f.member.id), 'not_found');
    const unknown = await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
    expect(off).toEqual(unknown);
  });

  it('a scope whose lists is off is 404', async () => {
    await on({ lists: { US: 'off' } });
    await expectEnvelope(await get(f.member.id), 'not_found');
  });

  it('no-store on a 200 and on a 404', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    await expectEnvelope(await get(f.member.id), 'not_found');
    await on();
    await okBody(await get(f.member.id));
  });

  it('no forbidden key', async () => {
    await on();
    await service();
  });

  it('a seat with conflict true is returned with its two sources', async () => {
    await on();
    const [first] = (await service()).committees;
    expect(first).toMatchObject({
      committeeKey: 'congress-committee:HSAG',
      role: 'ranking_member',
      roleAsWritten: 'Ranking Member',
      conflict: true,
      parent: null,
      checkedAt: CHECKED_AT,
    });
    expect(first?.sources).toEqual([
      {
        sourceId: 'congress-committee-membership',
        url: 'https://unitedstates.github.io/congress-legislators/committee-membership-current.yaml',
      },
      { sourceId: 'house-clerk-members', url: 'https://clerk.house.gov/xml/lists/MemberData.xml' },
    ]);
  });

  it('a subcommittee seat carries its parent', async () => {
    await on();
    const sub = (await service()).committees.find(
      (c) => c.committeeKey === 'congress-committee:HSAG15',
    );
    expect(sub?.parent).toEqual({
      committeeKey: 'congress-committee:HSAG',
      name: 'Fixture Agriculture',
    });
    expect(sub?.conflict).toBe(false);
  });

  it('a period with excused null serialises null', async () => {
    await on();
    const response = await get(f.member.id);
    const text = await response.text();
    expect(response.status, text).toBe(200);
    const raw = JSON.parse(text) as { attendance: Array<Record<string, unknown>> };
    expect(raw.attendance).toHaveLength(2);
    for (const period of raw.attendance) {
      expect(Object.hasOwn(period, 'excused')).toBe(true);
      expect(period['excused']).toBeNull();
    }
  });

  it('a person with no rows gets empty lists', async () => {
    await on();
    expect(await service(f.other.id)).toEqual({
      personId: f.other.id,
      committees: [],
      attendance: [],
    });
  });

  it('a candidate with no current seat gets empty lists', async () => {
    await on();
    expect(await service(f.candidate.id)).toEqual({
      personId: f.candidate.id,
      committees: [],
      attendance: [],
    });
  });

  it('attendance of a body with coverage no_vote_data is not returned', async () => {
    // The member also sits in a state chamber with no vote data; its committees still follow.
    const nv = await insertJurisdiction(db, { state: 'NV' });
    const body = await insertRecordBody(db, {
      tier: 'state',
      scope: 'NV',
      state: 'NV',
      officeTypeIds: ['state-house'],
      sourceKey: 'nv-house',
      coverage: 'no_vote_data',
      coverageReason: 'fixture reason',
    });
    const office = await insertOffice(db, { jurisdictionId: nv.id, officeTypeId: 'state-house' });
    await insertOfficeholder(db, { personId: f.member.id, officeId: office.id });
    await attendance(body.id, f.member.id, { key: 's2025', kind: 'session', excused: 1 });
    const state = await committee({
      key: 'openstates:ocd-organization/00000000-0000-4000-8000-000000000003',
      scope: 'NV',
      chamber: 'lower',
      name: 'Fixture State Committee',
    });
    await seat(state, f.member.id, { sources: ['openstates-people'] });
    await on();
    const result = await service();
    expect(result.attendance.map((a) => a.bodyKey)).toEqual(['us-house', 'us-house']);
    expect(result.committees.map((c) => c.committeeKey)).toEqual([
      'openstates:ocd-organization/00000000-0000-4000-8000-000000000003',
      'congress-committee:HSAG',
      'congress-committee:HSAG15',
    ]);
    expect(result.committees[0]?.sources).toEqual([
      { sourceId: 'openstates-people', url: 'https://github.com/openstates/people' },
    ]);
  });

  it("committees follow the current bodies' scopes only", async () => {
    const other = await committee({
      key: 'openstates:ocd-organization/00000000-0000-4000-8000-000000000004',
      scope: 'WA',
      chamber: 'upper',
      name: 'Fixture Other State Committee',
    });
    await seat(other, f.member.id, { sources: ['openstates-people'] });
    await on();
    expect((await service()).committees.map((c) => c.scope)).toEqual(['US', 'US']);
  });

  it('a body shown off for want of labels still shows attendance', async () => {
    await db.execute(
      sql`update record_bodies set stage = 'off', directed_on = null, listed_on = null
          where id = ${f.bodyId}::uuid`,
    );
    await on();
    const body = await service();
    expect(body.attendance).toHaveLength(2);
    expect(body.committees).toHaveLength(2);
  });

  it("a Senate seat links the committee's own membership file", async () => {
    const senate = await committee({
      key: 'congress-committee:SSAF',
      scope: 'US',
      chamber: 'senate',
      name: 'Fixture Senate Appropriations',
    });
    const sub = await committee({
      key: 'congress-committee:SSAF13',
      scope: 'US',
      chamber: 'senate',
      name: 'Fixture Senate Subcommittee',
      parentId: senate,
    });
    await seat(sub, f.member.id, {
      sources: ['congress-committee-membership', 'senate-committee-membership', 'not-a-source'],
    });
    await on();
    const found = (await service()).committees.find(
      (c) => c.committeeKey === 'congress-committee:SSAF13',
    );
    expect(found?.sources).toEqual([
      {
        sourceId: 'congress-committee-membership',
        url: 'https://unitedstates.github.io/congress-legislators/committee-membership-current.yaml',
      },
      {
        sourceId: 'senate-committee-membership',
        url: 'https://www.senate.gov/general/committee_membership/committee_memberships_SSAF.xml',
      },
    ]);
  });

  it('writes nothing', async () => {
    await on();
    const count = async (): Promise<number> => {
      const [row] = await db.execute<{ n: number }>(
        sql`select ((select count(*) from committee_seats) + (select count(*) from member_attendance)
                 + (select count(*) from record_committees))::int as n`,
        'objects',
      );
      return row?.n ?? -1;
    };
    const before = await count();
    await service();
    expect(await count()).toBe(before);
  });

  it('a person outside the fixture with no record scope is 404', async () => {
    await on();
    const person = await insertPerson(db);
    await expectEnvelope(await get(person.id), 'not_found');
    // With an earlier office the Record shows, and the two current lists are empty.
    await insertRecordBodyMember(db, {
      body: { id: f.bodyId, sourceKey: f.bodyKey },
      person: { id: person.id, sourceKey: person.sourceKey },
      firstDay: '2019-01-03',
      lastDay: '2021-01-03',
      isCurrent: false,
    });
    expect(await service(person.id)).toEqual({
      personId: person.id,
      committees: [],
      attendance: [],
    });
  });
});

describe('a dispute on a committee seat (E-REC-05)', () => {
  const DAY_MS = 24 * 60 * MINUTE_MS;
  const seatKey = (): string => `congress-committee:HSAG|${f.member.key}`;

  /** A finished user a month old, signed in by bearer. */
  async function reporter(): Promise<TestAuth> {
    const createdAt = new Date(testApp.deps.clock.now().getTime() - 30 * DAY_MS);
    const row = await insertUser(db, { createdAt, onboardedAt: createdAt });
    return signIn(db, row, 'bearer');
  }

  async function dispute(sourceUrl: string, reason = 'wrong_value'): Promise<TestResponse> {
    return testApp.request.post('/v1/record-reports', {
      auth: await reporter(),
      body: { targetType: 'committee_assignment', targetKey: seatKey(), reason, sourceUrl },
    });
  }

  it('each seat is sent with its own report target, not under review', async () => {
    await on();
    const seats = (await service()).committees;
    expect(seats.map((s) => [s.reportTarget, s.underReview])).toEqual([
      [{ targetType: 'committee_assignment', targetKey: seatKey() }, false],
      [
        {
          targetType: 'committee_assignment',
          targetKey: `congress-committee:HSAG15|${f.member.key}`,
        },
        false,
      ],
    ]);
  });

  it("a report from the seat's own source holds the seat at once", async () => {
    await on();
    const response = await dispute('https://clerk.house.gov/xml/lists/MemberData.xml');
    const text = await response.text();
    expect(response.status, text).toBe(201);
    expect(RecordReportCreatedSchema.parse(JSON.parse(text)).held).toBe(true);
    const holds = await db.execute<{ target_id: string; person_id: string; status: string }>(
      sql`select target_id, person_id, status from record_holds
          where target_type = 'committee_assignment' and target_key = ${seatKey()}`,
      'objects',
    );
    expect(holds).toEqual([{ target_id: agId, person_id: f.member.id, status: 'active' }]);
    // The next read sends the seat as the under-review line; the other seat is as it was.
    const [heldSeat, other] = (await service()).committees;
    expect(heldSeat).toMatchObject({
      underReview: true,
      line: { template: 'record.under_review', values: {} },
    });
    expect(other?.underReview).toBe(false);
    expect(other?.line.template).toBe('record.committee_member');
  });

  it('a seat whose person key holds a pipe is reported and held by its key', async () => {
    const piped = 'filing:ZZ|fixture|2026-11-03|fixture office|Fixture Member A';
    await db.execute(sql`update people set source_key = ${piped} where id = ${f.member.id}::uuid`);
    await on();
    const targetKey = `congress-committee:HSAG|${piped}`;
    expect((await service()).committees[0]?.reportTarget).toEqual({
      targetType: 'committee_assignment',
      targetKey,
    });
    const response = await testApp.request.post('/v1/record-reports', {
      auth: await reporter(),
      body: {
        targetType: 'committee_assignment',
        targetKey,
        reason: 'wrong_value',
        sourceUrl: 'https://clerk.house.gov/xml/lists/MemberData.xml',
      },
    });
    const text = await response.text();
    expect(response.status, text).toBe(201);
    expect(RecordReportCreatedSchema.parse(JSON.parse(text)).held).toBe(true);
    const [heldSeat] = (await service()).committees;
    expect(heldSeat).toMatchObject({ committeeKey: 'congress-committee:HSAG', underReview: true });
  });

  it("a link off the seat's own hosts is 422 source_not_official", async () => {
    await on();
    await expectEnvelope(
      await dispute('https://news.example.org/fixture-story'),
      'source_not_official',
    );
  });

  it('a withdraw override leaves the seat out', async () => {
    await insertRecordOverride(db, {
      targetType: 'committee_assignment',
      targetKey: seatKey(),
      targetId: agId,
      personId: f.member.id,
      action: 'withdraw',
      value: { target_type: 'committee_assignment', action: 'withdraw' },
    });
    await on();
    expect((await service()).committees.map((s) => s.committeeKey)).toEqual([
      'congress-committee:HSAG15',
    ]);
  });
});
