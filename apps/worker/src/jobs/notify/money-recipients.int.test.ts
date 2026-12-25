import {
  getTestDb,
  insertCandidacy,
  insertDataBundle,
  insertElection,
  insertFinanceFilerLink,
  insertFollow,
  insertJurisdiction,
  insertMoneyPersonCycle,
  insertMoneyScope,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRecordHold,
  insertRecordOverride,
  insertUser,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { moneyRecipients, readMoneyOffices } from './money-recipients.ts';

// The recipients of a `new_money` event (J-notify.event, `new_money`; D-948): the offices each
// person holds or is a filed candidate for in their next election, by one rule (D-414 rule 7), and
// their followers.

const CYCLE = 2026;
const NOW = new Date('2026-11-15T17:00:00.000Z');

type Person = { id: string; sourceKey: string };

async function office(): Promise<string> {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, { name: 'Fixture County', state: 'ZZ' });
  return (await insertOffice(db, { jurisdictionId: jurisdiction.id })).id;
}

async function person(name: string, total: number | null = 5_000_000): Promise<Person> {
  const db = getTestDb();
  const row = await insertPerson(db, { name });
  const ref = { id: row.id, sourceKey: row.sourceKey };
  await insertMoneyPersonCycle(db, {
    person: ref,
    cycle: CYCLE,
    coverage: 'covered',
    totalReceiptsCents: total,
    through: '2026-09-30',
  });
  return ref;
}

/** The office's next election, with `personId` a candidate of the given status. */
async function runsFor(officeId: string, personId: string, status = 'filed'): Promise<void> {
  const db = getTestDb();
  const election = await insertElection(db, { officeId });
  await db.execute(
    sql`update offices set next_election_id = ${election.id}::uuid where id = ${officeId}::uuid`,
  );
  await insertCandidacy(db, { personId, electionId: election.id, status });
}

async function follower(officeId: string): Promise<string> {
  const db = getTestDb();
  const user = await insertUser(db);
  await insertFollow(db, { followerId: user.id, targetType: 'office', targetId: officeId });
  return user.id;
}

async function bundleOf(personIds: readonly string[], scope = 'federal'): Promise<string> {
  const bundle = await insertDataBundle(getTestDb(), {
    kind: 'money',
    stats: { new_money_people: { [scope]: [...personIds] } },
  });
  return bundle.id;
}

describe('moneyRecipients', () => {
  it('a person who holds no office and runs for none yields no recipient', async () => {
    await insertMoneyScope(getTestDb());
    const seat = await office();
    await follower(seat);
    const nobody = await person('Fixture Bystander');
    const bundleId = await bundleOf([nobody.id]);
    expect(await moneyRecipients(getTestDb(), { bundleId, scope: 'federal', now: NOW })).toEqual(
      [],
    );
  });

  it('a holder and a filed challenger of the same office each yield rows by the same rule', async () => {
    const db = getTestDb();
    await insertMoneyScope(db);
    const seat = await office();
    const holder = await person('Fixture Holder');
    const challenger = await person('Fixture Challenger');
    await insertOfficeholder(db, { personId: holder.id, officeId: seat });
    await runsFor(seat, challenger.id);
    const fan = await follower(seat);
    const bundleId = await bundleOf([holder.id, challenger.id]);
    const found = await moneyRecipients(db, { bundleId, scope: 'federal', now: NOW });
    expect(
      found
        .map((each) => ({
          userId: each.userId,
          officeId: each.officeId,
          personId: each.personId,
          cycle: each.cycle,
        }))
        .sort((a, b) => a.personId.localeCompare(b.personId)),
    ).toEqual(
      [holder.id, challenger.id]
        .sort()
        .map((personId) => ({ userId: fan, officeId: seat, personId, cycle: CYCLE })),
    );
  });

  it('a withdrawn candidacy, a past seat and an election not the next one yield nothing', async () => {
    const db = getTestDb();
    await insertMoneyScope(db);
    const seat = await office();
    const withdrawn = await person('Fixture Withdrawn');
    await runsFor(seat, withdrawn.id, 'withdrawn');
    const past = await person('Fixture Past Holder');
    await insertOfficeholder(db, { personId: past.id, officeId: seat, until: '2027-01-03' });
    // A filed candidacy in an election that is not the office's next one.
    const later = await person('Fixture Later Runner');
    const otherElection = await insertElection(db, { officeId: seat, electionDate: '2030-11-05' });
    await insertCandidacy(db, {
      personId: later.id,
      electionId: otherElection.id,
      status: 'filed',
    });
    await follower(seat);
    const bundleId = await bundleOf([withdrawn.id, past.id, later.id]);
    expect(await readMoneyOffices(db, { bundleId, scope: 'federal', now: NOW })).toEqual([]);
  });

  it('a holder yields rows through the last day of their term, then none; a candidate still does', async () => {
    const db = getTestDb();
    await insertMoneyScope(db);
    const seat = await office();
    const holder = await person('Fixture Holder');
    const challenger = await person('Fixture Challenger');
    await insertOfficeholder(db, {
      personId: holder.id,
      officeId: seat,
      termEndedOn: '2026-11-15',
    });
    await runsFor(seat, challenger.id);
    const bundleId = await bundleOf([holder.id, challenger.id]);
    const peopleAt = async (at: string): Promise<string[]> =>
      (await readMoneyOffices(db, { bundleId, scope: 'federal', now: new Date(at) }))
        .map((each) => each.personId)
        .sort();
    expect(await peopleAt('2026-11-15T17:00:00.000Z')).toEqual([holder.id, challenger.id].sort());
    expect(await peopleAt('2026-11-16T17:00:00.000Z')).toEqual([challenger.id]);
  });

  it('a held finance link, an uncovered period, no total or an unloaded scope yield nothing', async () => {
    const db = getTestDb();
    const seat = await office();
    const held = await person('Fixture Held');
    const noTotal = await person('Fixture No Total', null);
    const uncovered = await insertPerson(db, { name: 'Fixture Uncovered' });
    await insertMoneyPersonCycle(db, {
      person: { id: uncovered.id, sourceKey: uncovered.sourceKey },
      cycle: CYCLE,
      coverage: 'no_committee_link',
      totalReceiptsCents: 1_000,
    });
    for (const id of [held.id, noTotal.id, uncovered.id]) {
      await insertOfficeholder(db, { personId: id, officeId: seat });
    }
    await insertRecordHold(db, {
      targetType: 'finance_link',
      personId: held.id,
      targetKey: `fixture-finance-link-${held.id}`,
    });
    await follower(seat);
    const bundleId = await bundleOf([held.id, noTotal.id, uncovered.id]);
    // No money scope row yet: nothing is loaded.
    expect(await readMoneyOffices(db, { bundleId, scope: 'federal', now: NOW })).toEqual([]);
    await insertMoneyScope(db);
    expect(await readMoneyOffices(db, { bundleId, scope: 'federal', now: NOW })).toEqual([]);
  });

  it('a withdrawn finance link yields nothing, and no older period stands in', async () => {
    const db = getTestDb();
    await insertMoneyScope(db, { cycles: [2024, CYCLE] });
    const seat = await office();
    const holder = await person('Fixture Holder');
    await insertMoneyPersonCycle(db, {
      person: { id: holder.id, sourceKey: holder.sourceKey },
      cycle: 2024,
      coverage: 'covered',
      totalReceiptsCents: 1_000,
    });
    await insertOfficeholder(db, { personId: holder.id, officeId: seat });
    await follower(seat);
    const bundleId = await bundleOf([holder.id]);
    const link = await insertFinanceFilerLink(db, {
      person: { id: holder.id, sourceKey: holder.sourceKey },
      cycle: CYCLE,
      fecCandidateId: 'H6ZZ00001',
    });
    const read = () => readMoneyOffices(db, { bundleId, scope: 'federal', now: NOW });
    expect(await read()).toEqual([{ officeId: seat, personId: holder.id, cycle: CYCLE }]);
    await insertRecordOverride(db, {
      targetType: 'finance_link',
      targetKey: link.sourceKey,
      value: { target_type: 'finance_link', action: 'withdraw' },
    });
    expect(await read()).toEqual([]);
  });

  it("another scope's list reads nothing", async () => {
    const db = getTestDb();
    await insertMoneyScope(db);
    const seat = await office();
    const holder = await person('Fixture Holder');
    await insertOfficeholder(db, { personId: holder.id, officeId: seat });
    await follower(seat);
    const bundleId = await bundleOf([holder.id], 'NC');
    expect(await readMoneyOffices(db, { bundleId, scope: 'federal', now: NOW })).toEqual([]);
    expect(await readMoneyOffices(db, { bundleId, scope: 'NC', now: NOW })).toEqual([]);
  });
});
