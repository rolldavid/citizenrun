import type { Db } from '@citizenrun/db';
import {
  captureStatements,
  insertCandidacy,
  insertElection,
  insertJurisdiction,
  insertOffice,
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
import {
  claimInSection,
  currentOfficeShown,
  memberCoverageOf,
  ownScopeOf,
  recordSectionsOf,
  resolveRecordSection,
} from './section-gate.ts';
import type { RecordSection } from './section-gate.ts';
import {
  insertFormerSenator,
  insertM16RecordFixture,
  insertRecordFixture,
  runFor,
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

it('a committee for a later year does not take away the section of the race stood in now', async () => {
  await listedFixture();
  const ctx = await recordsOn();
  const person = await insertPerson(db);
  const house = await insertOffice(db, { officeTypeId: 'us-house' });
  // No body covers a mayor's office, and its type has no fixed state.
  const elsewhere = await insertJurisdiction(db, { state: 'ZX' });
  const mayor = await insertOffice(db, {
    officeTypeId: 'mayor',
    jurisdictionId: elsewhere.id,
  });
  const year = testApp.deps.clock.now().getUTCFullYear();
  const race = await insertElection(db, {
    officeId: house.id,
    electionDate: `${String(year + 1)}-11-02`,
  });
  const later = await insertElection(db, {
    officeId: mayor.id,
    electionDate: `${String(year + 3)}-11-05`,
  });
  await insertCandidacy(db, { personId: person.id, electionId: race.id, status: 'filed' });
  await insertCandidacy(db, {
    personId: person.id,
    electionId: later.id,
    status: 'committee_registered',
  });
  const sections = await recordSectionsOf(db, ctx, [person.id]);
  expect(sections.get(person.id)?.coverage).toBe('no_covered_office');
  // Nor the state whose tools apply.
  expect(sections.get(person.id)?.person.toolsState).toBe(house.state);
});

describe('memberCoverageOf', () => {
  beforeEach(listedFixture);

  it('no votes stored reads no_votes_yet, stored ones no row counts and an incomplete row incomplete', async () => {
    const ctx = await recordsOn();
    expect(memberCoverageOf(undefined)).toBe('no_votes_yet');
    await db.execute(
      sql`update record_body_members set complete = false, roll_calls_linked = 5, votes_cast = 5
          where person_id = ${f.member.id}::uuid`,
    );
    await db.execute(sql`delete from record_body_members where person_id = ${f.other.id}::uuid`);
    const sections = await recordSectionsOf(db, ctx, [f.member.id, f.other.id]);
    expect(sections.get(f.member.id)?.coverage).toBe('incomplete');
    await db.execute(
      sql`update record_body_members
          set complete = true, roll_calls_in_service = 0, roll_calls_linked = 0, votes_cast = 0
          where person_id = ${f.member.id}::uuid`,
    );
    const coverages = async () => {
      const read = await recordSectionsOf(db, ctx, [f.member.id, f.other.id]);
      return [f.member.id, f.other.id].map((id) => [
        read.get(id)?.coverage,
        read.get(id)?.memberCoverage.get(f.bodyId),
      ]);
    };
    // Their votes are listed, so "no votes yet" would be untrue.
    expect(await coverages()).toEqual([
      ['incomplete', 'incomplete'],
      ['incomplete', 'incomplete'],
    ]);
    // With no measure that has a title the list is empty, so nothing is said to be incomplete.
    const titles = await db.execute<{ id: string; title: string }>(
      sql`select id, title from measures`,
      'objects',
    );
    await db.execute(sql`update measures set title = identifier`);
    expect(await coverages()).toEqual([
      ['no_votes_yet', 'no_votes_yet'],
      ['no_votes_yet', 'no_votes_yet'],
    ]);
    for (const { id, title } of titles) {
      await db.execute(sql`update measures set title = ${title} where id = ${id}::uuid`);
    }
    expect((await coverages())[0]).toEqual(['incomplete', 'incomplete']);
    await db.execute(sql`delete from position_claim_evidence`);
    await db.execute(sql`delete from member_votes`);
    expect(await coverages()).toEqual([
      ['no_votes_yet', 'no_votes_yet'],
      ['no_votes_yet', 'no_votes_yet'],
    ]);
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
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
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
    expect(section.scope?.via).toBe('candidacy');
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

  async function personKeyOf(id: string): Promise<string> {
    const [row] = await db.execute<{ source_key: string }>(
      sql`select source_key from people where id = ${id}::uuid`,
      'objects',
    );
    return row?.source_key ?? '';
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
    expect(section.scope?.via).toBe('candidacy');
    // The person has votes in an office the app covers, so the line names the earlier office.
    expect(section.coverage).toBe('prior_office_only');
    expect(section.currentWithheld).toBe(false);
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

  it('a former senator running for an office with no body has a section', async () => {
    const former = await insertFormerSenator(db, m, 'Former Senator');
    await runFor(db, former.id, 'mayor');
    const section = await sectionOf(await zzOn(), former.id);
    expect(section.priorBodies.map(({ body }) => body.sourceKey)).toEqual(['zz-senate']);
    expect(section.bodies).toEqual([]);
    expect(section.fixedBodies).toEqual([]);
    // The earlier office is no scope of the person's own: nothing but its votes shows by it.
    expect(section.scope).toBeNull();
    expect(ownScopeOf(section)).toBeNull();
    expect(currentOfficeShown(section)).toBe(false);
    expect(section.coverage).toBe('prior_office_only');
    expect(section.minutesUrl).toBeNull();
    expect(section.currentWithheld).toBe(false);
  });

  it('a former senator with no race, a withdrawn one or an uncovered seat has a section', async () => {
    const idle = await insertFormerSenator(db, m, 'Former Idle');
    const withdrawn = await insertFormerSenator(db, m, 'Former Withdrawn');
    await runFor(db, withdrawn.id, 'state-senate', { status: 'withdrawn' });
    const mayor = await insertFormerSenator(db, m, 'Former Now Mayor');
    const { officeId } = await runFor(db, idle.id, 'mayor', { status: 'withdrawn' });
    await insertOfficeholder(db, { personId: mayor.id, officeId });
    const sections = await recordSectionsOf(db, await zzOn(), [idle.id, withdrawn.id, mayor.id]);
    expect(sections.size).toBe(3);
    for (const section of sections.values()) {
      expect(section.coverage).toBe('prior_office_only');
      expect(section.scope).toBeNull();
      expect(section.bodies).toEqual([]);
      expect(section.priorBodies.map(({ body }) => body.sourceKey)).toEqual(['zz-senate']);
    }
  });

  it('an earlier office alone shows only by its own scope and stage', async () => {
    const former = await insertFormerSenator(db, m, 'Former Senator');
    const on = await zzOn();
    const recordsOff: RecordContext = { ...on, switches: { ...on.switches, recordsOn: false } };
    expect((await recordSectionsOf(db, recordsOff, [former.id])).size).toBe(0);
    const listsOff: RecordContext = {
      ...on,
      scopeRules: new Map([
        ['US', { lists: 'on', directions: 'on' }],
        ['ZZ', { lists: 'off', directions: 'on' }],
      ]),
    };
    expect(await resolveRecordSection(db, listsOff, former.id)).toBe('not_found');
    await db.execute(sql`update record_bodies set stage = 'off' where source_key = 'zz-senate'`);
    expect(await resolveRecordSection(db, on, former.id)).toBe('not_found');
  });

  it('an ended membership in a body that publishes no votes gives no section', async () => {
    const person = await insertPerson(db);
    const [house] = await db.execute<{ id: string }>(
      sql`select id from record_bodies where source_key = 'zz-house'`,
      'objects',
    );
    await insertRecordBodyMember(db, {
      body: { id: house?.id ?? '', sourceKey: 'zz-house' },
      person: { id: person.id, sourceKey: person.sourceKey },
      firstDay: '2019-01-14',
      lastDay: '2020-12-31',
      isCurrent: false,
    });
    expect(await resolveRecordSection(db, await zzOn(), person.id)).toBe('not_found');
  });

  it("a sitting member whose own scope's lists are off keeps the earlier office alone", async () => {
    const on = await zzOn();
    const ctx: RecordContext = {
      ...on,
      scopeRules: new Map([
        ['US', { lists: 'off', directions: 'on' }],
        ['ZZ', { lists: 'on', directions: 'on' }],
      ]),
    };
    const section = await sectionOf(ctx, m.member.id);
    expect(section.coverage).toBe('prior_office_only');
    expect(section.currentWithheld).toBe(true);
    // The seat's scope stays known, and no part follows it while the seat does not show.
    expect(section.scope).toMatchObject({ scope: 'US', via: 'seat' });
    expect(ownScopeOf(section)).toBeNull();
    expect(section.bodies).toEqual([]);
    expect(section.members.size).toBe(0);
    expect(section.priorBodies.map(({ body }) => body.sourceKey)).toEqual(['zz-senate']);
  });

  it('a sitting member whose only body is off keeps the earlier office alone', async () => {
    const ctx = await zzOn();
    await db.execute(sql`update record_bodies set stage = 'off' where id = ${m.bodyId}::uuid`);
    const section = await sectionOf(ctx, m.member.id);
    expect(section.coverage).toBe('prior_office_only');
    expect(section.currentWithheld).toBe(true);
    expect(section.bodies).toEqual([]);
    // The seat's own lists are on: its body is what does not show, and nothing follows the seat.
    expect(currentOfficeShown(section)).toBe(false);
    expect(ownScopeOf(section)).toBeNull();
  });

  it('a claim is in the section by its body, and one on sponsored measures by a present body', async () => {
    const ctx = await zzOn();
    const shown = async () => {
      const section = await sectionOf(ctx, m.member.id);
      return [m.bodyKey, m.earlierBodyKey].flatMap((bodyKey) =>
        (['votes', 'prior_office_votes', 'sponsorship'] as const)
          .filter((kind) => claimInSection(section, { bodyKey, kind }))
          .map((kind) => `${bodyKey} ${kind}`),
      );
    };
    const house = ['us-house votes', 'us-house prior_office_votes', 'us-house sponsorship'];
    expect(await shown()).toEqual([...house, 'zz-senate votes', 'zz-senate prior_office_votes']);
    // An earlier body shown off holds none, though the present office shows.
    await db.execute(
      sql`update record_bodies set stage = 'off' where id = ${m.earlierBodyId}::uuid`,
    );
    expect(await shown()).toEqual(house);
  });

  it('a roster-only person has no section, by a seat or by an earlier office', async () => {
    const ctx = await zzOn();
    const former = await insertFormerSenator(db, m, 'Former Senator');
    expect((await recordSectionsOf(db, ctx, [m.member.id, former.id])).size).toBe(2);
    await db.execute(
      sql`update people set roster_only = true where id in (${m.member.id}::uuid, ${former.id}::uuid)`,
    );
    expect((await recordSectionsOf(db, ctx, [m.member.id, former.id])).size).toBe(0);
    expect(await resolveRecordSection(db, ctx, m.member.id)).toBe('not_found');
  });

  it("a fixed state is not told where its scope's lists are off", async () => {
    const on = await zzOn();
    await insertRecordBodyMember(db, {
      body: { id: m.bodyId, sourceKey: m.bodyKey },
      person: { id: m.sheriff.id, sourceKey: await personKeyOf(m.sheriff.id) },
      firstDay: '2019-01-03',
      lastDay: '2021-01-03',
      isCurrent: false,
    });
    const ctx: RecordContext = {
      ...on,
      scopeRules: new Map([['US', { lists: 'on', directions: 'on' }]]),
    };
    const section = await sectionOf(ctx, m.sheriff.id);
    expect(section.coverage).toBe('prior_office_only');
    expect(section.fixedOffices).toEqual([]);
    expect(section.currentWithheld).toBe(true);
    // With both scopes shown the seat's fixed state is the coverage, as before.
    const both = await sectionOf(on, m.sheriff.id);
    expect(both.coverage).toBe('no_recorded_votes');
    expect(both.currentWithheld).toBe(false);
  });

  it('people with an earlier office alone cost the statements of one', async () => {
    const ctx = await zzOn();
    const ids = [(await insertFormerSenator(db, m, 'Former One')).id];
    const one = await captureStatements(() => recordSectionsOf(db, ctx, ids));
    for (let i = 0; i < 9; i += 1) {
      ids.push((await insertFormerSenator(db, m, `Former ${String(i)}`)).id);
    }
    const ten = await captureStatements(() => recordSectionsOf(db, ctx, ids));
    expect(ten.result.size).toBe(10);
    expect(ten.statements.length).toBe(one.statements.length);
    // A list with no Record at all costs the scope reads and the one look for earlier offices.
    const none = await captureStatements(() => recordSectionsOf(db, ctx, [m.mayor.id]));
    expect(none.result.size).toBe(0);
    expect(none.statements.length).toBeLessThanOrEqual(5);
  });
});
