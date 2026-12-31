import type { Db } from '@citizenrun/db';
import {
  insertJurisdiction,
  insertMoneyPersonCycle,
  insertMoneyScope,
  insertOffice,
  insertPerson,
  insertRecordHold,
  insertRecordOverride,
} from '@citizenrun/db/testing';
import { civicId, RaceOutsideMoneySchema, TrackRecordFundingSchema } from '@citizenrun/shared';
import type { RaceOutsideMoney } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from '../records/context.ts';
import { buildPersonMoney } from './person-money.ts';
import { raceMoney } from './race-outside.ts';
import type { RaceRunner } from './race-outside.ts';
import {
  insertM16FundingFixture,
  stateDonor,
  stateLink,
  stateRow,
} from './testing/m16-funding-fixture.ts';
import { earlyInMinute } from './testing/routes.ts';
import {
  insertCandidateLink,
  insertFiling,
  insertGiver,
  insertSpending,
  insertWorkedExamples,
  turnFundingOff,
  turnFundingOn,
} from './testing/worked-examples.ts';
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

function listed(person: { person: { id: string; name: string; slug: string } }): RaceRunner {
  return {
    personId: person.person.id,
    name: person.person.name,
    slug: person.person.slug,
    running: true,
  };
}

async function race(candidates: readonly RaceRunner[]): Promise<RaceOutsideMoney> {
  const election = {
    id: w.offices.primary.id,
    officeId: w.offices.ky4.id,
    officeTypeId: 'us-house',
    state: 'KY',
    date: '2026-05-19',
  };
  return RaceOutsideMoneySchema.parse(
    (
      await raceMoney(db, await context(), {
        scope: 'federal',
        election,
        candidates,
        unread: 0,
      })
    ).outside,
  );
}

describe('raceMoney', () => {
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
      { personId: unread.id, name: unread.name, slug: unread.slug, running: true },
      // Listed twice, in a primary and its runoff: one candidate.
      listed(w.people.massie),
    ]);
    expect(found.candidates.map((c) => c.none?.template ?? null)).toEqual([
      null,
      'money.ie_unchecked',
    ]);
    expect(found.counted?.values).toEqual({ counted: 1, listed: 2, year: 2026 });
    expect(found.oppose?.cents).toBe(w.rows.massieOppose.amountNetCents);
  });

  it('a held row is in no total and leaves the candidate not known', async () => {
    await turnFundingOn(testApp);
    const key = w.rows.massieOppose.sourceKey;
    await insertRecordHold(db, { targetKey: key, targetId: civicId('money_receipts', key) });
    const found = await race([w.people.massie, w.people.gallrein].map(listed));
    expect(found.oppose).toBeNull();
    expect(found.candidates[0]?.none?.template).toBe('money.ie_unchecked');
    expect(found.counted?.values).toEqual({ counted: 1, listed: 2, year: 2026 });
  });

  it("spending on the candidate's other race is not in this race's total", async () => {
    await turnFundingOn(testApp);
    const { person, ref } = w.people.massie;
    const other = 'S9ZZ00077';
    await insertCandidateLink(db, ref, other);
    const spender = await insertGiver(db, {
      fecId: 'C99007701',
      name: 'FIXTURE OTHER RACE PAC',
      type: 'O',
    });
    await insertFiling(db, 9_977_001, 'C99007701');
    await insertSpending(db, spender, other, 'ie_oppose', 9_900_000, { files: [9_977_001] });
    const [massie, gallrein] = (await race([w.people.massie, w.people.gallrein].map(listed)))
      .candidates;
    const found = await race([listed(w.people.massie)]);
    expect(found.oppose?.cents).toBe(w.rows.massieOppose.amountNetCents);
    expect(massie?.totals.map((t) => t.cents)).toEqual([w.rows.massieOppose.amountNetCents]);
    expect(gallrein?.personId).toBe(w.people.gallrein.person.id);
    // His own Funding section still holds both.
    const both = await buildPersonMoney(
      db,
      { ...(await context()), log: testApp.deps.logger },
      person.id,
      {},
    );
    if (both === 'not_found') throw new Error('not found');
    expect(both.history[0]?.outside.find((t) => t.channel === 'ie_oppose')?.cents).toBe(
      (w.rows.massieOppose.amountNetCents ?? 0) + 9_900_000,
    );
  });

  it("adds a state's candidates whose campaigns have their own dates, and names the year", async () => {
    await turnFundingOn(testApp);
    const m = await insertM16FundingFixture(db);
    resetRecordContextCache();
    const rival = await insertPerson(db, { name: 'Fixture WA Rival', slug: 'fixture-wa-rival' });
    const person = { id: rival.id, sourceKey: rival.sourceKey };
    await stateLink(
      db,
      { id: rival.id, key: rival.sourceKey, slug: rival.slug },
      {
        state: 'WA',
        filerId: 'FIXTURE-WA-9',
        name: 'Fixture WA Rival Campaign',
        cycle: 2026,
      },
    );
    await insertMoneyPersonCycle(db, {
      person,
      scope: 'WA',
      cycle: 2026,
      officeId: m.waOfficeId,
      coverage: 'covered',
      campaignReportFiled: true,
      windowFrom: '2025-07-14',
      windowTo: '2026-05-02',
    });
    const spender = await stateDonor(db, 'WA', 'fixture-rival-council', 'Fixture Rival Council');
    await stateRow(db, {
      state: 'WA',
      cycle: 2026,
      filerId: 'FIXTURE-WA-9',
      entity: spender,
      channel: 'state_ie',
      cents: 90_000_000,
      count: null,
      position: 'oppose',
      url: 'https://data.wa.gov/fixture-report/91',
    });
    const found = RaceOutsideMoneySchema.parse(
      (
        await raceMoney(db, await context(), {
          scope: 'WA',
          // After the last gift of either campaign.
          election: {
            id: w.offices.primary.id,
            officeId: m.waOfficeId,
            officeTypeId: 'state-house',
            state: 'WA',
            date: '2026-11-03',
          },
          candidates: [
            {
              personId: m.waLegislator.id,
              name: 'Fixture WA Legislator',
              slug: null,
              running: true,
            },
            { personId: rival.id, name: rival.name, slug: rival.slug, running: true },
          ],
          unread: 0,
        })
      ).outside,
    );
    expect(found.oppose).toEqual({
      cents: 91_500_000,
      line: {
        template: 'money.race_outside_state_oppose_year',
        values: { amountCents: 91_500_000, year: 2026 },
      },
    });
    expect(found.counted).toBeNull();
    // The site the state's spending is searched on.
    const [scope] = await db.execute<{ url: string }>(
      sql`select state_site_url as url from money_scopes where scope = 'WA'`,
      'objects',
    );
    expect(scope?.url).toMatch(/^https:/u);
    expect(found.sourceUrl).toBe(scope?.url);
    // Their Funding section names the year on the total and on the row.
    const money = await buildPersonMoney(
      db,
      { ...(await context()), log: testApp.deps.logger },
      rival.id,
      { scope: 'WA' },
    );
    if (money === 'not_found') throw new Error('not found');
    const period = money.periods.find((each) => each.cycle === 2026);
    expect(period?.outside.map((total) => total.line.template)).toEqual([
      'money.outside_state_oppose_year',
    ]);
    expect(period?.groups.flatMap((group) => group.rows.map((row) => row.line.template))).toEqual([
      'money.state_ie_oppose_year',
    ]);
  });

  it('is off with no statement while the switch is off', async () => {
    await turnFundingOff(testApp);
    const ctx = await context();
    testApp.resetStatementCount();
    const { outside: found, campaigns } = await raceMoney(db, ctx, {
      scope: 'federal',
      election: {
        id: w.offices.primary.id,
        officeId: w.offices.ky4.id,
        officeTypeId: 'us-house',
        state: 'KY',
        date: '2026-05-19',
      },
      candidates: [listed(w.people.massie)],
      unread: 0,
    });
    expect(found).toEqual({
      status: 'off',
      candidates: [],
      support: null,
      oppose: null,
      counted: null,
      sourceUrl: null,
    });
    expect(campaigns).toEqual({ status: 'off', measure: 'raised', campaigns: [], unread: 0 });
    expect(testApp.statementCount()).toBe(0);
  });

  it('reads any number of candidates in the same number of statements', async () => {
    await turnFundingOn(testApp);
    const ctx = await context();
    const election = {
      id: w.offices.primary.id,
      officeId: w.offices.ky4.id,
      officeTypeId: 'us-house',
      state: 'KY',
      date: '2026-05-19',
    };
    const count = async (candidates: RaceRunner[]) => {
      testApp.resetStatementCount();
      await raceMoney(db, ctx, { scope: 'federal', election, candidates, unread: 0 });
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
    expect(testApp.statementCount()).toBeLessThanOrEqual(3);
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

  it('a local campaign has the name of the place its office is of', async () => {
    await turnFundingOn(testApp);
    const county = await insertJurisdiction(db, {
      state: 'WA',
      kind: 'county',
      name: 'Fixture County',
    });
    const seat = await insertOffice(db, {
      jurisdictionId: county.id,
      officeTypeId: 'county-commission',
    });
    await insertMoneyScope(db, {
      scope: 'WA-FIXCO',
      windowRule: 'latest_campaign',
      ruleM: null,
      officialHosts: ['elections.fixturecounty.example.test'],
      stateSiteUrl: 'https://elections.fixturecounty.example.test/',
      cycles: [2025],
      currentCycle: 2025,
    });
    const row = await insertPerson(db, { name: 'Fixture Commissioner' });
    await insertMoneyPersonCycle(db, {
      person: { id: row.id, sourceKey: row.sourceKey },
      scope: 'WA-FIXCO',
      cycle: 2025,
      officeId: seat.id,
      coverage: 'covered',
      campaignReportFiled: true,
      windowFrom: '2022-01-01',
      windowTo: '2025-12-31',
      totalReceiptsCents: 420_000,
    });
    const ids = [row.id, w.people.gottheimer.person.id];
    const ctx = await context();
    testApp.resetStatementCount();
    const found = await trackRecordFunding(db, ctx, ids);
    expect(testApp.statementCount()).toBeLessThanOrEqual(4);
    expect(found.get(row.id)?.period).toMatchObject({
      level: 'local',
      scopeName: 'Fixture County',
      cycle: 2025,
    });
    expect(found.get(w.people.gottheimer.person.id)?.period?.scopeName).toBeNull();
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

  it('a campaign link held says nothing of the person, one withdrawn leaves them not known', async () => {
    await turnFundingOn(testApp);
    const { gottheimer, massie } = w.people;
    const read = async () =>
      (await trackRecordFunding(db, await context(), [gottheimer.person.id, massie.person.id])).get(
        gottheimer.person.id,
      );
    expect((await read())?.status).toBe('known');
    const target = {
      targetType: 'finance_link',
      targetKey: gottheimer.link.sourceKey,
      personId: gottheimer.person.id,
    } as const;
    const hold = await insertRecordHold(db, target);
    // The figures are on file and kept back, so "not known" would be untrue.
    expect(await read()).toEqual({ status: 'off', period: null });
    await db.execute(
      sql`update record_holds set status = 'released', released_at = now(), release_reason = 'rejected'
          where id = ${hold.id}::uuid`,
    );
    expect((await read())?.status).toBe('known');
    await insertRecordOverride(db, {
      ...target,
      value: { target_type: 'finance_link', action: 'withdraw' },
    });
    expect(await read()).toEqual({ status: 'not_known', period: null });
  });

  it('is off for everyone while the switch is off, with no statement', async () => {
    await turnFundingOff(testApp);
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
