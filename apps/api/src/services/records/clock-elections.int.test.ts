import {
  insertCandidacy,
  insertDonorEntity,
  insertElection,
  insertFinanceFilerLink,
  insertJurisdiction,
  insertMoneyReceipt,
  insertMoneyScope,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRecordBody,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import {
  spendingPeopleOfEntity,
  upcomingElectionsForBody,
  upcomingElectionsForPeople,
} from './clock-elections.ts';

// 22:00 on 1 October 2026 in Los Angeles: already 2 October in UTC, still 1 October in Pago Pago.
const NOW = new Date('2026-10-02T05:00:00.000Z');

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function officeIn(timezone: string | null) {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { timezone });
  return insertOffice(db, { jurisdictionId: jurisdiction.id });
}

describe('upcomingElectionsForPeople', () => {
  it("an officeholder's next election counts", async () => {
    const { db } = testApp.deps;
    const office = await officeIn('America/Los_Angeles');
    const person = await insertPerson(db);
    await insertOfficeholder(db, { personId: person.id, officeId: office.id });
    await insertElection(db, { officeId: office.id, electionDate: '2026-11-03' });
    // A seat the person left does not count.
    const left = await officeIn(null);
    await insertOfficeholder(db, { personId: person.id, officeId: left.id, until: '2025-01-03' });
    await insertElection(db, { officeId: left.id, electionDate: '2026-11-03', kind: 'primary' });
    expect(await upcomingElectionsForPeople(db, [person.id], NOW)).toEqual([
      { date: '2026-11-03', zone: 'America/Los_Angeles' },
    ]);
  });

  it("a candidate's election counts and a withdrawn candidacy's does not", async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    const running = await insertElection(db, {
      officeId: (await officeIn(null)).id,
      electionDate: '2026-11-03',
    });
    await insertCandidacy(db, { personId: person.id, electionId: running.id });
    const withdrawnFrom = await insertElection(db, {
      officeId: (await officeIn(null)).id,
      electionDate: '2026-11-10',
    });
    await insertCandidacy(db, {
      personId: person.id,
      electionId: withdrawnFrom.id,
      status: 'withdrawn',
    });
    expect(await upcomingElectionsForPeople(db, [person.id], NOW)).toEqual([
      { date: '2026-11-03', zone: null },
    ]);
  });

  it('a past election does not count', async () => {
    const { db } = testApp.deps;
    const office = await officeIn('America/Los_Angeles');
    const person = await insertPerson(db);
    await insertOfficeholder(db, { personId: person.id, officeId: office.id });
    await insertElection(db, { officeId: office.id, electionDate: '2026-09-30' });
    // Today in Los Angeles: still upcoming, though UTC has moved on a day.
    await insertElection(db, { officeId: office.id, electionDate: '2026-10-01', kind: 'primary' });
    expect(await upcomingElectionsForPeople(db, [person.id], NOW)).toEqual([
      { date: '2026-10-01', zone: 'America/Los_Angeles' },
    ]);
  });

  it('an empty list runs no statement', async () => {
    testApp.resetStatementCount();
    expect(await upcomingElectionsForPeople(testApp.deps.db, [], NOW)).toEqual([]);
    expect(testApp.statementCount()).toBe(0);
  });
});

describe('spendingPeopleOfEntity', () => {
  it("a spender's people come from its spending rows of the current period", async () => {
    const { db } = testApp.deps;
    await insertMoneyScope(db, { cycles: [2024, 2026], currentCycle: 2026 });
    const spender = await insertDonorEntity(db);
    const supported = await insertPerson(db);
    const opposed = await insertPerson(db);
    const earlier = await insertPerson(db);
    const given = await insertPerson(db);
    const supportedLink = await insertFinanceFilerLink(db, { person: supported, cycle: 2026 });
    const opposedLink = await insertFinanceFilerLink(db, { person: opposed, cycle: 2026 });
    const earlierLink = await insertFinanceFilerLink(db, { person: earlier, cycle: 2024 });
    const givenLink = await insertFinanceFilerLink(db, {
      person: given,
      cycle: 2026,
      filerKind: 'fec_committee',
      fecCommitteeId: 'C99999870',
      committeeName: 'FIXTURE CAMPAIGN',
      fecCommitteeType: 'H',
      fecDesignation: 'P',
      linkKind: 'campaign',
    });
    const spending = (candidateId: string | null, channel: string, cycle: number) => ({
      entity: spender,
      cycle,
      channel,
      candidateId,
      recipientCommitteeId: null,
      recipientKind: null,
      election: 'general',
      electionYear: cycle,
      count: null,
      countKind: 'none',
      builtFrom: 'ie_file',
      sourceKey: `fec:${String(cycle)}:${candidateId ?? ''}:${spender.fecCommitteeId ?? ''}:${channel}:general`,
    });
    await insertMoneyReceipt(db, spending(supportedLink.fecCandidateId, 'ie_support', 2026));
    await insertMoneyReceipt(db, spending(opposedLink.fecCandidateId, 'ie_oppose', 2026));
    await insertMoneyReceipt(db, spending(earlierLink.fecCandidateId, 'ie_support', 2024));
    // A direct contribution names no candidate and ties no one to the spender.
    await insertMoneyReceipt(db, {
      entity: spender,
      cycle: 2026,
      recipientCommitteeId: givenLink.fecCommitteeId,
    });
    const people = await spendingPeopleOfEntity(db, spender.id);
    expect([...people].sort()).toEqual([supported.id, opposed.id].sort());
  });
});

describe('upcomingElectionsForBody', () => {
  async function houseBodyWithOffice(timezone: string | null) {
    const { db } = testApp.deps;
    const body = await insertRecordBody(db, { congress: 'us-house' });
    const jurisdiction = await insertJurisdiction(db, { timezone });
    const office = await insertOffice(db, {
      jurisdictionId: jurisdiction.id,
      officeTypeId: 'us-house',
    });
    return { body, office };
  }

  it("a measure's clock uses the elections of its body's offices", async () => {
    const { db } = testApp.deps;
    const { body, office } = await houseBodyWithOffice('America/New_York');
    await insertElection(db, { officeId: office.id, electionDate: '2026-11-03' });
    const second = await insertOffice(db, {
      jurisdictionId: office.jurisdictionId,
      officeTypeId: 'us-house',
    });
    // The same date on a second office of the body counts once.
    await insertElection(db, { officeId: second.id, electionDate: '2026-11-03' });
    await insertElection(db, { officeId: second.id, electionDate: '2026-12-01', kind: 'special' });
    // An office of a type the body does not cover does not count.
    const governor = await insertOffice(db, {
      jurisdictionId: office.jurisdictionId,
      officeTypeId: 'governor',
    });
    await insertElection(db, { officeId: governor.id, electionDate: '2026-10-20' });
    expect(await upcomingElectionsForBody(db, body.id, NOW)).toEqual([
      { date: '2026-11-03', zone: 'America/New_York' },
      { date: '2026-12-01', zone: 'America/New_York' },
    ]);
  });

  it('a past election does not count', async () => {
    const { db } = testApp.deps;
    const { body, office } = await houseBodyWithOffice('America/Los_Angeles');
    await insertElection(db, { officeId: office.id, electionDate: '2026-09-30' });
    // Today in Pago Pago: still upcoming, though UTC has moved on a day.
    await insertElection(db, { officeId: office.id, electionDate: '2026-10-01', kind: 'primary' });
    expect(await upcomingElectionsForBody(db, body.id, NOW)).toEqual([
      { date: '2026-10-01', zone: 'America/Los_Angeles' },
    ]);
    // A retired office's elections do not count.
    await db.execute(sql`update offices set retired_at = now() where id = ${office.id}::uuid`);
    expect(await upcomingElectionsForBody(db, body.id, NOW)).toEqual([]);
  });
});
