import type { Db } from '@citizenrun/db';
import { captureStatements, insertOfficeholder, insertPerson } from '@citizenrun/db/testing';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from './context.ts';
import { memberCoverageOf, recordSectionsOf, resolveRecordSection } from './section-gate.ts';
import { insertRecordFixture, turnRecordSwitches } from './testing/record-fixture.ts';
import type { RecordFixture } from './testing/record-fixture.ts';

let testApp: TestApp;
let db: Db;
let f: RecordFixture;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  db = testApp.deps.db;
  f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
});

async function context(): Promise<RecordContext> {
  return resolveRecordContext(testApp.deps, testApp.deps.clock.now());
}

async function recordsOn(): Promise<RecordContext> {
  await turnRecordSwitches(db, testApp.deps.clock, { records: true, lists: { US: 'on' } });
  return context();
}

describe('memberCoverageOf', () => {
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
    expect(section.scope).toEqual({ scope: 'US', via: 'seat', bodyIds: [f.bodyId] });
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
