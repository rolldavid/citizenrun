import type { Db } from '@citizenrun/db';
import { insertMoneyPersonCycle, insertPerson, insertRecordHold } from '@citizenrun/db/testing';
import { civicId, RaceOutsideMoneySchema, TrackRecordFundingSchema } from '@citizenrun/shared';
import type { RaceOutsideMoney } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from '../records/context.ts';
import { raceOutsideMoney } from './race-outside.ts';
import type { RaceCandidate } from './race-outside.ts';
import { insertM16FundingFixture } from './testing/m16-funding-fixture.ts';
import { earlyInMinute } from './testing/routes.ts';
import { insertWorkedExamples, turnFundingOn } from './testing/worked-examples.ts';
import type { WorkedExamples } from './testing/worked-examples.ts';
import { trackRecordFunding } from './track-record.ts';

// The two reads the office pages take from here, on the worked examples' race: outside spending of
// every filed candidate, and the money half of a listed person's track record.

let testApp: TestApp;
let db: Db;
let w: WorkedExamples;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
  w = await insertWorkedExamples(db);
});

async function context() {
  resetRecordContextCache();
  return resolveRecordContext(testApp.deps, testApp.deps.clock.now());
}

function listed(person: { person: { id: string; name: string } }): RaceCandidate {
  return { personId: person.person.id, name: person.person.name };
}

async function race(candidates: readonly RaceCandidate[]): Promise<RaceOutsideMoney> {
  const election = {
    id: w.offices.primary.id,
    officeId: w.offices.ky4.id,
    date: w.offices.primary.electionDate,
  };
  return RaceOutsideMoneySchema.parse(
    await raceOutsideMoney(db, await context(), { scope: 'federal', election, candidates }),
  );
}

describe('raceOutsideMoney', () => {
  it('lists every candidate in the order given, with the race for and against apart', async () => {
    await turnFundingOn(testApp);
    const { massie, gallrein } = w.people;
    const oppose = w.rows.massieOppose.amountNetCents;
    const support = w.rows.gallreinSupport.amountNetCents;
    for (const order of [
      [massie, gallrein],
      [gallrein, massie],
    ]) {
      const found = await race(order.map(listed));
      expect(found.status).toBe('known');
      expect(found.candidates.map((c) => c.personId)).toEqual(order.map((p) => p.person.id));
      expect([found.support?.cents, found.oppose?.cents]).toEqual([support, oppose]);
      expect(found.counted).toBeNull();
    }
  });

  it('a candidate with no period is not known, and the totals say they do not count them', async () => {
    await turnFundingOn(testApp);
    const unread = await insertPerson(db, { name: 'Fixture Unread', slug: 'fixture-unread' });
    const found = await race([
      listed(w.people.massie),
      { personId: unread.id, name: unread.name },
      // Listed twice, in a primary and its runoff: one candidate.
      listed(w.people.massie),
    ]);
    expect(found.candidates.map((c) => c.none?.template ?? null)).toEqual([
      null,
      'money.ie_unchecked',
    ]);
    expect(found.counted?.values).toEqual({ counted: 1, listed: 2 });
    expect(found.oppose?.cents).toBe(w.rows.massieOppose.amountNetCents);
  });

  it('a held row is in no total and leaves the candidate not known', async () => {
    await turnFundingOn(testApp);
    const key = w.rows.massieOppose.sourceKey;
    await insertRecordHold(db, { targetKey: key, targetId: civicId('money_receipts', key) });
    const found = await race([w.people.massie, w.people.gallrein].map(listed));
    expect(found.oppose).toBeNull();
    expect(found.candidates[0]?.none?.template).toBe('money.ie_unchecked');
    expect(found.counted?.values).toEqual({ counted: 1, listed: 2 });
  });

  it('is off with no statement while the switch is off', async () => {
    const ctx = await context();
    testApp.resetStatementCount();
    const found = await raceOutsideMoney(db, ctx, {
      scope: 'federal',
      election: { id: w.offices.primary.id, officeId: w.offices.ky4.id, date: '2026-05-19' },
      candidates: [listed(w.people.massie)],
    });
    expect(found).toEqual({
      status: 'off',
      candidates: [],
      support: null,
      oppose: null,
      counted: null,
    });
    expect(testApp.statementCount()).toBe(0);
  });

  it('reads any number of candidates in the same number of statements', async () => {
    await turnFundingOn(testApp);
    const ctx = await context();
    const election = {
      id: w.offices.primary.id,
      officeId: w.offices.ky4.id,
      date: w.offices.primary.electionDate,
    };
    const count = async (candidates: RaceCandidate[]) => {
      testApp.resetStatementCount();
      await raceOutsideMoney(db, ctx, { scope: 'federal', election, candidates });
      return testApp.statementCount();
    };
    const one = await count([listed(w.people.massie)]);
    expect(await count(Object.values(w.people).map(listed))).toBe(one);
    expect(one).toBeLessThanOrEqual(8);
  });
});

describe('trackRecordFunding', () => {
  it('answers everyone listed in a fixed number of statements, over every shown level', async () => {
    const m = await insertM16FundingFixture(db);
    await turnFundingOn(testApp);
    const ctx = await context();
    const none = await insertPerson(db, { name: 'Fixture Unread', slug: 'fixture-unread' });
    const ids = [w.people.gottheimer.person.id, m.waLegislator.id, m.laLegislator.id, none.id];
    testApp.resetStatementCount();
    const found = await trackRecordFunding(db, ctx, ids);
    expect(testApp.statementCount()).toBeLessThanOrEqual(2);
    expect([...found.keys()]).toEqual(ids);
    for (const value of found.values()) TrackRecordFundingSchema.parse(value);
    expect(ids.map((id) => found.get(id)?.period?.scope ?? null)).toEqual([
      'federal',
      'WA',
      'LA',
      null,
    ]);
    expect(found.get(none.id)).toEqual({ status: 'not_known', period: null });
    expect(found.get(m.waLegislator.id)?.period).toMatchObject({
      level: 'state',
      cycle: 2026,
      from: '2025-01-01',
      to: '2026-06-30',
      raisedCents: 1_000_000,
    });
  });

  it('a newer reported period with no total is not known, not the older one', async () => {
    await turnFundingOn(testApp);
    const { person, ref } = w.people.gottheimer;
    await insertMoneyPersonCycle(db, {
      person: ref,
      cycle: 2028,
      coverage: 'covered',
      campaignReportFiled: true,
      totalReceiptsCents: null,
    });
    const read = async () =>
      (await trackRecordFunding(db, await context(), [person.id])).get(person.id);
    expect(await read()).toEqual({ status: 'not_known', period: null });
    await db.execute(
      sql`update money_person_cycles set campaign_report_filed = false
          where person_id = ${person.id}::uuid and cycle = 2028`,
    );
    expect((await read())?.period?.cycle).toBe(2026);
  });

  it('is off for everyone while the switch is off, with no statement', async () => {
    const ctx = await context();
    const ids = [w.people.gottheimer.person.id, w.people.massie.person.id];
    testApp.resetStatementCount();
    const found = await trackRecordFunding(db, ctx, ids);
    expect([...found.values()]).toEqual([
      { status: 'off', period: null },
      { status: 'off', period: null },
    ]);
    expect(testApp.statementCount()).toBe(0);
  });
});
