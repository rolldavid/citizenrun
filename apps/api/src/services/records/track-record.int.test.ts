import type { Db } from '@citizenrun/db';
import {
  insertCandidacy,
  insertElection,
  insertMoneyPersonCycle,
  insertMoneyScope,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRecordBody,
  insertRecordBodyMember,
  setRecordScopeRule,
} from '@citizenrun/db/testing';
import type { TrackRecord } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from './context.ts';
import { recordStandingsOf } from './section-gate.ts';
import { insertRecordFixture, turnRecordSwitches } from './testing/record-fixture.ts';
import type { RecordFixture } from './testing/record-fixture.ts';
import { loadTrackRecords } from './track-record.ts';

// What a person's track record says of votes and money that are held and not shown, and of an office
// that casts no votes: `off`, which says nothing, never `not_known` (INV-76). Every name is invented.

let testApp: TestApp;
let db: Db;
let f: RecordFixture;

const OFF = { status: 'off', bodies: [] };
const NOT_KNOWN = { status: 'not_known', bodies: [] };

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
  f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
  await turnRecordSwitches(db, testApp.deps.clock, {
    records: true,
    lists: { US: 'on', SC: 'on' },
  });
});

async function trackOf(personId: string, rosterOnly = false): Promise<TrackRecord> {
  resetRecordContextCache();
  const ctx = await resolveRecordContext(testApp.deps, testApp.deps.clock.now());
  const standings = await recordStandingsOf(db, ctx, [personId]);
  const read = await loadTrackRecords(db, ctx, { people: [{ personId, rosterOnly }], standings });
  const record = read.get(personId);
  if (record === undefined) {
    throw new Error('Every person given has a track record.');
  }
  return record;
}

const votesOf = async (personId: string, rosterOnly = false) =>
  (await trackOf(personId, rosterOnly)).votes;

async function holderOf(...officeTypeIds: string[]): Promise<string> {
  const person = await insertPerson(db, { name: 'Fixture Holder' });
  for (const officeTypeId of officeTypeIds) {
    const office = await insertOffice(db, { state: 'SC', officeTypeId });
    await insertOfficeholder(db, { officeId: office.id, personId: person.id });
  }
  return person.id;
}

describe('votes that are held and not shown', () => {
  it('are off for a member of a body that is not shown, and never not known', async () => {
    expect((await votesOf(f.member.id)).status).toBe('known');
    await db.execute(sql`update record_bodies set stage = 'off' where id = ${f.bodyId}::uuid`);
    expect(await votesOf(f.member.id)).toEqual(OFF);
  });

  it('are off for a member of a scope whose lists are off', async () => {
    await setRecordScopeRule(db, 'US', { lists: 'off', directions: 'off' });
    expect(await votesOf(f.member.id)).toEqual(OFF);
  });

  it('are off in a scope that is not shown, whatever is on file of the body', async () => {
    const holder = await holderOf('state-senate');
    await insertRecordBody(db, {
      sourceKey: 'sc-senate',
      scope: 'SC',
      state: 'SC',
      officeTypeIds: ['state-senate'],
      coverage: 'documents_only',
      stage: 'off',
      asOf: '2026-10-01',
    });
    expect(await votesOf(holder)).toEqual(NOT_KNOWN);
    await setRecordScopeRule(db, 'SC', { lists: 'off', directions: 'off' });
    expect(await votesOf(holder)).toEqual(OFF);
  });

  it('are off for everyone in the race for a seat whose votes are not shown', async () => {
    expect(await votesOf(f.candidate.id)).toEqual(NOT_KNOWN);
    await db.execute(sql`update record_bodies set stage = 'off' where id = ${f.bodyId}::uuid`);
    expect(await votesOf(f.candidate.id)).toEqual(OFF);
  });

  it('are off for an earlier office that is not shown, whatever the person does now', async () => {
    const person = await insertPerson(db, { name: 'Fixture Former' });
    const senate = await insertRecordBody(db, {
      sourceKey: 'sc-senate',
      scope: 'SC',
      state: 'SC',
      officeTypeIds: ['state-senate'],
      stage: 'off',
      asOf: '2026-10-01',
    });
    await insertRecordBodyMember(db, {
      body: { id: senate.id, sourceKey: senate.sourceKey },
      person: { id: person.id, sourceKey: person.sourceKey },
      firstDay: '2019-01-14',
      lastDay: '2022-12-31',
      isCurrent: false,
    });
    expect(await votesOf(person.id)).toEqual(OFF);
  });

  it('are off for a roster-only member whose votes are on file, not known where none are', async () => {
    await db.execute(sql`update people set roster_only = true`);
    expect(await votesOf(f.member.id, true)).toEqual(OFF);
    await db.execute(sql`delete from position_claim_evidence`);
    await db.execute(sql`delete from member_votes`);
    await db.execute(sql`delete from record_body_members`);
    expect(await votesOf(f.member.id, true)).toEqual(NOT_KNOWN);
  });
});

describe('an office that casts no recorded votes', () => {
  it('has no votes to know', async () => {
    expect(await votesOf(await holderOf('county-treasurer'))).toEqual(OFF);
    expect(await votesOf(await holderOf('county-treasurer', 'sheriff'))).toEqual(OFF);
  });

  it('is not the whole of a person who also sits where votes are cast', async () => {
    expect(await votesOf(await holderOf('county-treasurer', 'city-council'))).toEqual(NOT_KNOWN);
    // A mayor may vote or not: nothing on file says which.
    expect(await votesOf(await holderOf('county-treasurer', 'mayor'))).toEqual(NOT_KNOWN);
    expect(await votesOf(await holderOf('city-council'))).toEqual(NOT_KNOWN);
    expect(await votesOf(await holderOf('mayor'))).toEqual(NOT_KNOWN);
  });

  it('that a body covers is read by the body', async () => {
    const holder = await holderOf('county-treasurer');
    await insertRecordBody(db, {
      sourceKey: 'sc-treasurers',
      scope: 'SC',
      state: 'SC',
      officeTypeIds: ['county-treasurer'],
      stage: 'listed',
      listedOn: '2026-06-01',
      asOf: '2026-10-01',
    });
    expect(await votesOf(holder)).toEqual(NOT_KNOWN);
  });

  it('says nothing of a person who only runs for it', async () => {
    const person = await insertPerson(db, { name: 'Fixture Runner' });
    const office = await insertOffice(db, { state: 'SC', officeTypeId: 'county-treasurer' });
    const election = await insertElection(db, { officeId: office.id });
    await insertCandidacy(db, { personId: person.id, electionId: election.id });
    expect(await votesOf(person.id)).toEqual(NOT_KNOWN);
  });
});

describe('money that is held and not shown', () => {
  it('is off where the periods on file are all of a source that is not switched on', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, {
      records: true,
      funding: true,
      lists: { US: 'on' },
    });
    // Funding shows for nobody until the federal source is loaded.
    await insertMoneyScope(db, {
      scope: 'WA',
      officialHosts: ['money.example.test'],
      stateSiteUrl: 'https://money.example.test/',
      windowRule: 'latest_campaign',
      ruleM: null,
      cycles: [2026],
      currentCycle: 2026,
    });
    const person = await insertPerson(db, { name: 'Fixture Filer' });
    const seat = await insertOffice(db, { state: 'WA', officeTypeId: 'state-senate' });
    const nobody = await insertPerson(db, { name: 'Fixture Newcomer' });
    await insertMoneyPersonCycle(db, {
      person: { id: person.id, sourceKey: person.sourceKey },
      scope: 'WA',
      cycle: 2026,
      officeId: seat.id,
      coverage: 'covered',
      campaignReportFiled: true,
      windowFrom: '2023-01-01',
      windowTo: '2026-12-31',
      totalReceiptsCents: 420_000,
    });
    expect((await trackOf(person.id)).funding).toEqual({ status: 'off', period: null });
    expect((await trackOf(nobody.id)).funding).toEqual({ status: 'not_known', period: null });
    await insertMoneyScope(db, { scope: 'federal', cycles: [2026], currentCycle: 2026 });
    expect((await trackOf(person.id)).funding.status).toBe('known');
  });
});
