import {
  FLAG_CACHE_MS,
  insertNotificationRows,
  newMoneyRow,
  newRegistrationRow,
  newVoteRow,
} from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import {
  idAt,
  insertCandidacy,
  insertDataBundle,
  insertElection,
  insertFinanceFilerLink,
  insertJurisdiction,
  insertMeasure,
  insertMeasureVersion,
  insertMemberVote,
  insertMoneyPersonCycle,
  insertMoneyScope,
  insertOffice,
  insertPerson,
  insertRecordBody,
  insertRecordHold,
  insertRecordOverride,
  insertRollCall,
  insertUser,
} from '@citizenrun/db/testing';
import { NotificationsPageSchema } from '@citizenrun/shared';
import type { NotificationView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth } from '../../testing/request.ts';

// E-NOTIF-01's hydration of the registration, vote and money rows (03c 3.7; D-945, D-948): each
// type hydrates with its view variant; a headline vote held since the row was written hydrates with
// `vote: null`, and a money row with `funding_on` turned off since hydrates with null values.

const PATH = '/v1/notifications';
const MINUTE_MS = 60_000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

function db() {
  return testApp.deps.db;
}

async function viewer(): Promise<{ id: string; auth: TestAuth }> {
  const row = await insertUser(db());
  return { id: row.id, auth: await signIn(db(), row, 'bearer') };
}

/** Writes one row for the viewer a minute before the clock, through the jobs' one insert. */
async function write(userId: string, row: NotificationRowInput): Promise<string> {
  const id = idAt(new Date(testApp.deps.clock.now().getTime() - MINUTE_MS));
  await db().transaction((tx) => insertNotificationRows(tx, [{ ...row, id, userId }]));
  return id;
}

async function items(auth: TestAuth): Promise<NotificationView[]> {
  const response = await testApp.request.get(PATH, { auth });
  expect(response.status).toBe(200);
  return NotificationsPageSchema.parse(await response.json()).items;
}

async function setFlag(key: 'records_on' | 'funding_on', enabled: boolean): Promise<void> {
  await db().execute(sql`update app_flags set enabled = ${enabled} where key = ${key}`);
  // The server flag helper keeps a switch for its cache time.
  testApp.deps.clock.advance(FLAG_CACHE_MS);
}

async function houseOffice() {
  const jurisdiction = await insertJurisdiction(db(), { name: 'Fixture County', state: 'ZZ' });
  return insertOffice(db(), { jurisdictionId: jurisdiction.id, officeTypeId: 'us-house' });
}

describe('hydration of registrations, votes and money', () => {
  it('a registration hydrates with its office, person and candidacy', async () => {
    const me = await viewer();
    const office = await houseOffice();
    const election = await insertElection(db(), { officeId: office.id });
    const person = await insertPerson(db(), { name: 'Fixture Registrant' });
    const candidacy = await insertCandidacy(db(), {
      personId: person.id,
      electionId: election.id,
      status: 'committee_registered',
    });
    const id = await write(
      me.id,
      newRegistrationRow({ candidacyId: candidacy.id, officeId: office.id, personId: person.id }),
    );
    const [view] = await items(me.auth);
    expect(view).toMatchObject({
      id,
      type: 'new_registration',
      office: { id: office.id, slug: office.slug, title: office.title },
      person: { id: person.id, name: 'Fixture Registrant' },
      candidacyId: candidacy.id,
    });
  });

  it('a vote hydrates with its headline vote, and with none once that vote is held', async () => {
    const me = await viewer();
    await setFlag('records_on', true);
    const office = await houseOffice();
    const holder = await insertPerson(db(), { name: 'Fixture Holder' });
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
      person: { id: holder.id, sourceKey: holder.sourceKey },
      option: 'no',
    });
    const bundle = await insertDataBundle(db(), { kind: 'records' });
    await write(
      me.id,
      newVoteRow({
        officeId: office.id,
        personId: holder.id,
        bundleId: bundle.id,
        voteDate: '2027-03-01',
        rollCallCount: 3,
        issueIds: ['rent-housing'],
        headlineRollCallId: rollCall.id,
      }),
    );
    const [view] = await items(me.auth);
    expect(view).toMatchObject({
      type: 'new_vote',
      office: { id: office.id },
      person: { id: holder.id, name: 'Fixture Holder' },
      voteDate: '2027-03-01',
      rollCallCount: 3,
      issueIds: ['rent-housing'],
      vote: {
        measureNumber: 'H.R. 7',
        measureTitle: measure.title,
        option: 'no',
        itemUrl: rollCall.sourceUrl,
      },
    });

    await insertRecordHold(db(), {
      targetType: 'member_vote',
      targetId: rollCall.id,
      personId: holder.id,
      measureId: measure.id,
      targetKey: `${rollCall.sourceKey}|${holder.sourceKey}`,
    });
    const [held] = await items(me.auth);
    expect(held).toMatchObject({ type: 'new_vote', rollCallCount: 3, vote: null });

    // With records_on off, the count stays and the vote is not shown.
    await db().execute(sql`delete from record_holds`);
    await setFlag('records_on', false);
    const [off] = await items(me.auth);
    expect(off).toMatchObject({ type: 'new_vote', vote: null });
  });

  it('a money row hydrates with its total, as-of date and filing, and nulls once funding_on is off', async () => {
    const me = await viewer();
    await setFlag('funding_on', true);
    await insertMoneyScope(db());
    const office = await houseOffice();
    const holder = await insertPerson(db(), { name: 'Fixture Moneyholder' });
    await insertMoneyPersonCycle(db(), {
      person: { id: holder.id, sourceKey: holder.sourceKey },
      cycle: 2026,
      coverage: 'covered',
      totalReceiptsCents: 4_321_000,
      through: '2026-09-30',
      candidateIds: ['H6ZZ00001'],
    });
    const bundle = await insertDataBundle(db(), { kind: 'money' });
    await write(
      me.id,
      newMoneyRow({
        officeId: office.id,
        personId: holder.id,
        bundleId: bundle.id,
        scope: 'federal',
        cycle: 2026,
      }),
    );
    const [view] = await items(me.auth);
    expect(view).toMatchObject({
      type: 'new_money',
      office: { id: office.id },
      person: { id: holder.id },
      scope: 'federal',
      cycle: 2026,
      totalReceiptsCents: 4_321_000,
      asOf: '2026-09-30',
      sourceUrl: 'https://www.fec.gov/data/candidate/H6ZZ00001/?cycle=2026',
    });

    await setFlag('funding_on', false);
    const [off] = await items(me.auth);
    expect(off).toMatchObject({
      type: 'new_money',
      scope: 'federal',
      cycle: 2026,
      totalReceiptsCents: null,
      asOf: null,
      sourceUrl: null,
    });
  });

  it('a held finance link nulls the money values; the row stays', async () => {
    const me = await viewer();
    await setFlag('funding_on', true);
    await insertMoneyScope(db());
    const office = await houseOffice();
    const holder = await insertPerson(db(), { name: 'Fixture Moneyholder' });
    await insertMoneyPersonCycle(db(), {
      person: { id: holder.id, sourceKey: holder.sourceKey },
      cycle: 2026,
      coverage: 'covered',
      totalReceiptsCents: 4_321_000,
    });
    await insertRecordHold(db(), {
      targetType: 'finance_link',
      personId: holder.id,
      targetKey: `fixture-finance-link-${holder.id}`,
    });
    const bundle = await insertDataBundle(db(), { kind: 'money' });
    await write(
      me.id,
      newMoneyRow({
        officeId: office.id,
        personId: holder.id,
        bundleId: bundle.id,
        scope: 'federal',
        cycle: 2026,
      }),
    );
    const [view] = await items(me.auth);
    expect(view).toMatchObject({ type: 'new_money', totalReceiptsCents: null, asOf: null });
  });

  it("a withdrawn finance link nulls its own period's money values, and no other", async () => {
    const me = await viewer();
    await setFlag('funding_on', true);
    await insertMoneyScope(db());
    const bundle = await insertDataBundle(db(), { kind: 'money' });
    const totals = new Map<string, number | null>();
    // One link of the period the row names, and one of an earlier period.
    for (const linkCycle of [2026, 2024]) {
      // Rows of one office are one entry, so each person has an office of their own.
      const office = await houseOffice();
      const holder = await insertPerson(db(), { name: 'Fixture Moneyholder' });
      const person = { id: holder.id, sourceKey: holder.sourceKey };
      await insertMoneyPersonCycle(db(), {
        person,
        cycle: 2026,
        coverage: 'covered',
        totalReceiptsCents: 4_321_000,
      });
      const link = await insertFinanceFilerLink(db(), {
        person,
        cycle: linkCycle,
        fecCandidateId: 'H6ZZ00001',
      });
      await insertRecordOverride(db(), {
        targetType: 'finance_link',
        targetKey: link.sourceKey,
        value: { target_type: 'finance_link', action: 'withdraw' },
      });
      await write(
        me.id,
        newMoneyRow({
          officeId: office.id,
          personId: holder.id,
          bundleId: bundle.id,
          scope: 'federal',
          cycle: 2026,
        }),
      );
      totals.set(holder.id, linkCycle === 2026 ? null : 4_321_000);
    }
    const found = (await items(me.auth)).flatMap((view) =>
      view.type === 'new_money' ? [[view.person.id, view.totalReceiptsCents] as const] : [],
    );
    expect(new Map(found)).toEqual(totals);
  });

  it('a row whose person or office is gone is left out', async () => {
    const me = await viewer();
    const office = await houseOffice();
    const person = await insertPerson(db(), { name: 'Fixture Registrant' });
    const election = await insertElection(db(), { officeId: office.id });
    const candidacy = await insertCandidacy(db(), { personId: person.id, electionId: election.id });
    await write(
      me.id,
      newRegistrationRow({ candidacyId: candidacy.id, officeId: office.id, personId: person.id }),
    );
    await db().execute(sql`update offices set retired_at = now() where id = ${office.id}::uuid`);
    expect(await items(me.auth)).toEqual([]);
  });
});
