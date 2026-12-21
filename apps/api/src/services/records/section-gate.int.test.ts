import type { Db } from '@citizenrun/db';
import {
  captureStatements,
  insertOfficeholder,
  insertPerson,
  insertRecordBody,
  insertRecordBodyMember,
  setRecordScopeRule,
} from '@citizenrun/db/testing';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from './context.ts';
import { memberCoverageOf, recordSectionsOf, resolveRecordSection } from './section-gate.ts';
import type { RecordSection } from './section-gate.ts';
import {
  insertM16RecordFixture,
  insertRecordFixture,
  turnRecordSwitches,
} from './testing/record-fixture.ts';
import type { M16RecordFixture, RecordFixture } from './testing/record-fixture.ts';

let testApp: TestApp;
let db: Db;
let f: RecordFixture;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  db = testApp.deps.db;
});

/** The shared fixture with the House body listed and not audited. */
async function listedFixture(): Promise<void> {
  f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
}

async function context(): Promise<RecordContext> {
  return resolveRecordContext(testApp.deps, testApp.deps.clock.now());
}

async function recordsOn(): Promise<RecordContext> {
  await turnRecordSwitches(db, testApp.deps.clock, { records: true, lists: { US: 'on' } });
  return context();
}

describe('memberCoverageOf', () => {
  beforeEach(listedFixture);

  it('no member row reads no_votes_yet and an incomplete row incomplete', async () => {
    const ctx = await recordsOn();
    expect(memberCoverageOf(undefined)).toBe('no_votes_yet');
    await db.execute(
      sql`update record_body_members set complete = false, roll_calls_linked = 5, votes_cast = 5
          where person_id = ${f.member.id}::uuid`,
    );
    await db.execute(sql`delete from record_body_members where person_id = ${f.other.id}::uuid`);
    const sections = await recordSectionsOf(db, ctx, [f.member.id, f.other.id]);
    expect(sections.get(f.member.id)?.coverage).toBe('incomplete');
    expect(sections.get(f.other.id)?.coverage).toBe('no_votes_yet');
    await db.execute(
      sql`update record_body_members
          set complete = true, roll_calls_in_service = 0, roll_calls_linked = 0, votes_cast = 0
          where person_id = ${f.member.id}::uuid`,
    );
    expect((await recordSectionsOf(db, ctx, [f.member.id])).get(f.member.id)?.coverage).toBe(
      'no_votes_yet',
    );
  });
});

describe('recordSectionsOf', () => {
  beforeEach(listedFixture);

  it('a sitting member of a listed body has a section', async () => {
    const ctx = await recordsOn();
    const section = await resolveRecordSection(db, ctx, f.member.slug);
    if (section === 'not_found') {
      throw new Error('expected a section');
    }
    expect(section.person).toMatchObject({
      id: f.member.id,
      key: f.member.key,
      slug: f.member.slug,
      name: 'Fixture Member A',
      claimedBy: null,
    });
    expect(section.scope).toEqual({
      scope: 'US',
      via: 'seat',
      bodyIds: [f.bodyId],
      fixedOffices: [],
    });
    expect(section.bodies.map((body) => body.id)).toEqual([f.bodyId]);
    expect(section.fixedBodies).toEqual([]);
    expect(section.members.get(f.bodyId)?.complete).toBe(true);
    expect(section.coverage).toBe('covered');
  });

  it("records off, or the scope's lists off, leaves the person out", async () => {
    const off = await context();
    testApp.resetStatementCount();
    expect(await recordSectionsOf(db, off, [f.member.id])).toEqual(new Map());
    expect(await resolveRecordSection(db, off, f.member.id)).toBe('not_found');
    expect(testApp.statementCount()).toBe(0);

    await turnRecordSwitches(db, testApp.deps.clock, { records: true, lists: { US: 'off' } });
    expect((await recordSectionsOf(db, await context(), [f.member.id])).size).toBe(0);
  });

  it('a member whose only body is off has no section', async () => {
    const ctx = await recordsOn();
    await db.execute(sql`update record_bodies set stage = 'off' where id = ${f.bodyId}::uuid`);
    expect(await resolveRecordSection(db, ctx, f.member.id)).toBe('not_found');
  });

  it('a candidate for a covered office reads no_covered_office', async () => {
    const ctx = await recordsOn();
    const section = await resolveRecordSection(db, ctx, f.candidate.slug);
    if (section === 'not_found') {
      throw new Error('expected a section');
    }
    expect(section.scope.via).toBe('candidacy');
    expect(section.bodies).toEqual([]);
    expect(section.coverage).toBe('no_covered_office');
    expect(section.person.toolsState).toBe('ZZ');
  });

  it('a merged id resolves to the survivor', async () => {
    const ctx = await recordsOn();
    const merged = await insertPerson(db, { mergedInto: f.member.id });
    const section = await resolveRecordSection(db, ctx, merged.id);
    expect(section === 'not_found' ? null : section.person.id).toBe(f.member.id);
    expect(await resolveRecordSection(db, ctx, 'no-such-person')).toBe('not_found');
  });

  it('fifty people cost a fixed number of statements', async () => {
    const ctx = await recordsOn();
    const ids = [f.member.id];
    const one = await captureStatements(() => recordSectionsOf(db, ctx, ids));
    for (let i = 0; i < 49; i += 1) {
      const person = await insertPerson(db);
      await insertOfficeholder(db, { personId: person.id, officeId: f.officeId });
      ids.push(person.id);
    }
    const fifty = await captureStatements(() => recordSectionsOf(db, ctx, ids));
    expect(fifty.statements.length).toBe(one.statements.length);
    expect(fifty.statements.length).toBeLessThanOrEqual(6);
    expect(fifty.result.size).toBe(50);
    // The new members have no member row yet.
    expect(fifty.result.get(ids[1] ?? '')?.coverage).toBe('no_votes_yet');
  });
});

describe('recordSectionsOf: earlier offices and the fixed states', () => {
  let m: M16RecordFixture;

  beforeEach(async () => {
    m = await insertM16RecordFixture(db);
  });

  async function zzOn(): Promise<RecordContext> {
    await turnRecordSwitches(db, testApp.deps.clock, {
      records: true,
      directions: ['US', 'ZZ'],
      lists: { US: 'on', ZZ: 'on' },
    });
    resetRecordContextCache();
    return context();
  }

  async function sectionOf(ctx: RecordContext, id: string): Promise<RecordSection> {
    const section = await resolveRecordSection(db, ctx, id);
    if (section === 'not_found') {
      throw new Error('expected a section');
    }
    return section;
  }

  it('an earlier office shown listed or directed is kept', async () => {
    const ctx = await zzOn();
    const section = await sectionOf(ctx, m.member.id);
    expect(section.coverage).toBe('covered');
    expect(section.bodies.map((body) => body.sourceKey)).toEqual(['us-house']);
    expect(
      section.priorBodies.map(({ body, member }) => [
        body.sourceKey,
        member.officeTypeName,
        member.firstDay,
        member.lastDay,
      ]),
    ).toEqual([['zz-senate', 'State senator', '2019-01-14', '2024-12-31']]);
    // Shown listed: the senate still at `directed` with directions off in its scope.
    await setRecordScopeRule(db, 'ZZ', { directions: 'off' });
    resetRecordContextCache();
    const listed = await sectionOf(await context(), m.member.id);
    expect(listed.priorBodies.map(({ body }) => body.sourceKey)).toEqual(['zz-senate']);
  });

  it('two earlier offices come newest first', async () => {
    const assembly = await insertRecordBody(db, {
      sourceKey: 'zz-assembly',
      officeTypeIds: ['oil-gas-land-commission'],
      stage: 'listed',
      listedOn: '2026-06-01',
      asOf: '2026-10-01',
    });
    await insertRecordBodyMember(db, {
      body: { id: assembly.id, sourceKey: assembly.sourceKey },
      person: { id: m.member.id, sourceKey: m.member.key },
      firstDay: '2015-01-12',
      lastDay: '2018-12-31',
      isCurrent: false,
    });
    const section = await sectionOf(await zzOn(), m.member.id);
    expect(
      section.priorBodies.map(({ body, member }) => [body.sourceKey, member.officeTypeName]),
    ).toEqual([
      ['zz-senate', 'State senator'],
      ['zz-assembly', 'Oil and gas regulator or land commissioner'],
    ]);
  });

  it('an earlier body shown off is left out', async () => {
    const ctx = await zzOn();
    await db.execute(sql`update record_bodies set stage = 'off' where source_key = 'zz-senate'`);
    const section = await sectionOf(ctx, m.member.id);
    expect(section.priorBodies).toEqual([]);
    expect(section.coverage).toBe('covered');
  });

  it("an earlier body whose scope's lists rule is off is left out", async () => {
    await turnRecordSwitches(db, testApp.deps.clock, {
      records: true,
      lists: { US: 'on' },
    });
    await setRecordScopeRule(db, 'ZZ', { directions: 'off', lists: 'off' });
    resetRecordContextCache();
    const section = await sectionOf(await context(), m.member.id);
    expect(section.priorBodies).toEqual([]);
    expect(section.bodies.map((body) => body.sourceKey)).toEqual(['us-house']);
  });

  it('a candidate who served before keeps that body', async () => {
    const section = await sectionOf(await zzOn(), m.formerMemberCandidate.id);
    expect(section.scope.via).toBe('candidacy');
    expect(section.coverage).toBe('no_covered_office');
    expect(section.bodies).toEqual([]);
    expect(section.priorBodies.map(({ body }) => body.sourceKey)).toEqual(['us-house']);
  });

  it('a documents-only body gives its minutes link', async () => {
    const section = await sectionOf(await zzOn(), m.tokenCouncilMember.id);
    expect(section.coverage).toBe('documents_only');
    expect(section.fixedBodies.map((body) => body.sourceKey)).toEqual(['legistar:fixture-town']);
    expect(section.fixedOffices).toEqual([]);
    expect(section.minutesUrl).toBe('https://fixture.example.test/minutes');
  });

  it('a fixed office gives no minutes link', async () => {
    const ctx = await zzOn();
    const board = await sectionOf(ctx, m.schoolBoardMember.id);
    expect(board.coverage).toBe('documents_only');
    expect(board.fixedBodies).toEqual([]);
    expect(board.fixedOffices.map((office) => [office.officeTypeId, office.coverage])).toEqual([
      ['school-board', 'documents_only'],
    ]);
    expect(board.minutesUrl).toBeNull();
    const sheriff = await sectionOf(ctx, m.sheriff.id);
    expect(sheriff.coverage).toBe('no_recorded_votes');
    expect(sheriff.scope).toMatchObject({ scope: 'ZZ', via: 'seat', bodyIds: [] });
    expect(sheriff.minutesUrl).toBeNull();
    expect(await resolveRecordSection(db, ctx, m.mayor.id)).toBe('not_found');
    expect((await sectionOf(ctx, m.clerkCandidate.id)).coverage).toBe('no_covered_office');
  });

  it('a no-vote-data body still reads its reason', async () => {
    const section = await sectionOf(await zzOn(), m.noVoteDataMember.id);
    expect(section.coverage).toBe('no_vote_data');
    expect(section.fixedBodies[0]?.coverageReason).toBe('Fixture: no roll calls are published');
    expect(section.minutesUrl).toBeNull();
  });

  it('fifty people cost a fixed number of statements', async () => {
    const ctx = await zzOn();
    const kinds = [
      m.member.id,
      m.councilMember.id,
      m.sheriff.id,
      m.schoolBoardMember.id,
      m.mayor.id,
      m.clerkCandidate.id,
      m.formerMemberCandidate.id,
      m.tokenCouncilMember.id,
      m.noVoteDataMember.id,
      m.governor.id,
    ];
    const one = await captureStatements(() => recordSectionsOf(db, ctx, kinds));
    const ids = [...kinds];
    const [sheriffSeat] = await db.execute<{ office_id: string }>(
      sql`select office_id from officeholders where person_id = ${m.sheriff.id}::uuid`,
      'objects',
    );
    for (let i = 0; i < 40; i += 1) {
      // Forty more sheriffs who served in the senate before.
      const person = await insertPerson(db);
      await insertOfficeholder(db, { personId: person.id, officeId: sheriffSeat?.office_id ?? '' });
      await insertRecordBodyMember(db, {
        body: { id: m.earlierBodyId, sourceKey: m.earlierBodyKey },
        person: { id: person.id, sourceKey: person.sourceKey },
        firstDay: '2019-01-14',
        lastDay: '2020-12-31',
        isCurrent: false,
      });
      ids.push(person.id);
    }
    const fifty = await captureStatements(() => recordSectionsOf(db, ctx, ids));
    expect(fifty.statements.length).toBe(one.statements.length);
    expect(one.result.size).toBe(9);
    expect(fifty.result.size).toBe(49);
    const added = fifty.result.get(ids[10] ?? '');
    expect(added?.coverage).toBe('no_recorded_votes');
    expect(added?.priorBodies.map(({ body }) => body.sourceKey)).toEqual(['zz-senate']);
    expect(fifty.result.get(m.governor.id)?.priorBodies.map(({ body }) => body.sourceKey)).toEqual([
      'zz-senate',
    ]);
  });
});
