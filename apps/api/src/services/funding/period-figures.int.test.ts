import type { Db, Tx } from '@citizenrun/db';
import {
  insertMoneyPersonCycle,
  insertMoneyReceipt,
  insertRecordHold,
  insertRecordOverride,
} from '@citizenrun/db/testing';
import { civicId, PersonMoneySchema } from '@citizenrun/shared';
import type { MoneyPeriod, PersonMoney } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from '../records/context.ts';
import { loadOutsideSpending } from './outside.ts';
import { buildPersonMoney } from './person-money.ts';
import type { FundingReadContext } from './rows.ts';
import { insertM16FundingFixture, stateDonor, stateRow } from './testing/m16-funding-fixture.ts';
import type { M16FundingFixture } from './testing/m16-funding-fixture.ts';
import { earlyInMinute } from './testing/routes.ts';
import {
  insertCandidateLink,
  insertFiling,
  insertFundedPerson,
  insertGiver,
  insertSpending,
  turnFundingOn,
} from './testing/worked-examples.ts';

// The gift figures, small-donor money, outside totals and history of E-FND-01 (D-1117), read from
// stored fixture rows. Every name, id and amount is a fixture value.

const CANDIDATE = 'H9ZZ88001';
const GIFTS = {
  giftDonorCount: 6,
  giftCount: 9,
  giftCents: 900_004,
  giftMedianCents: 75_000,
  giftThrough: '2026-06-30',
} as const;

let testApp: TestApp;
let db: Db;
let m: M16FundingFixture;
let fileNumber = 9_880_000;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
  m = await insertM16FundingFixture(db);
  await turnFundingOn(testApp);
});

async function readContext(): Promise<FundingReadContext> {
  resetRecordContextCache();
  const record = await resolveRecordContext(testApp.deps, testApp.deps.clock.now());
  return { ...record, log: testApp.deps.logger };
}

async function moneyOf(
  personId: string,
  query: { scope?: string; cycle?: number } = {},
  tx: Db | Tx = db,
  context?: FundingReadContext,
): Promise<PersonMoney> {
  const built = await buildPersonMoney(tx, context ?? (await readContext()), personId, query, {
    credits: m.credits,
  });
  if (built === 'not_found') {
    throw new Error('not found');
  }
  return PersonMoneySchema.parse(built);
}

function periodOf(money: PersonMoney, cycle: number): MoneyPeriod {
  const period = money.periods.find((p) => p.cycle === cycle);
  if (period === undefined) {
    throw new Error(`no period ${String(cycle)}`);
  }
  return period;
}

/** A federal candidate with the person-cycle given, a candidate link and no rows. */
async function candidate(cycle: Parameters<typeof insertFundedPerson>[1]['cycle'] = {}) {
  const person = await insertFundedPerson(db, {
    name: 'Fixture Depth',
    slug: 'fixture-depth',
    campaign: {
      fecId: 'C99088001',
      name: 'FIXTURE DEPTH CAMPAIGN',
      candidateId: CANDIDATE,
      group: 'house',
    },
    cycle,
  });
  await insertCandidateLink(db, person.ref, CANDIDATE);
  return person;
}

let spenders = 0;

async function spend(
  channel: 'ie_support' | 'ie_oppose' | 'comm_cost_support' | 'ec',
  cents: number,
): Promise<string> {
  spenders += 1;
  fileNumber += 1;
  const fecId = `C9908${String(8100 + spenders)}`;
  const spender = await insertGiver(db, {
    fecId,
    name: `FIXTURE SPENDER ${String(spenders)}`,
    type: 'O',
  });
  await insertFiling(db, fileNumber, fecId);
  if (channel === 'ie_support' || channel === 'ie_oppose') {
    const row = await insertSpending(db, spender, CANDIDATE, channel, cents, {
      files: [fileNumber],
    });
    return row.sourceKey;
  }
  const sourceKey = `fec:2026:${CANDIDATE}:${fecId}:${channel}:general`;
  await insertMoneyReceipt(db, {
    entity: { id: spender.id, sourceKey: spender.sourceKey, fecCommitteeId: fecId },
    cycle: 2026,
    channel,
    recipientCommitteeId: null,
    recipientKind: null,
    candidateId: CANDIDATE,
    election: 'general',
    electionYear: 2026,
    amountNetCents: cents,
    grossCents: cents,
    count: null,
    countKind: 'none',
    builtFrom: channel === 'ec' ? 'ec_file' : 'comm_cost_file',
    sourceFiles: [fileNumber],
    sourceKey,
  });
  return sourceKey;
}

const short = (outside: readonly { channel: string; position: string | null; cents: number }[]) =>
  outside.map((t) => [t.channel, t.position, t.cents]);

describe('gift figures', () => {
  it('a period says about how many donors, the average and median, and which gifts they cover', async () => {
    const person = await candidate({ ...GIFTS, itemisationThresholdCents: 20_000 });
    const period = periodOf(await moneyOf(person.person.id), 2026);
    expect(period.gifts).toEqual({
      donorCount: 6,
      giftCount: 9,
      averageCents: 100_000,
      medianCents: 75_000,
      through: '2026-06-30',
      thresholdCents: 20_000,
      thresholdUrl: null,
      lines: {
        donors: {
          template: 'money.gifts_donors',
          values: { donorCount: 6, giftCount: 9, through: '2026-06-30' },
        },
        average: {
          template: 'money.gifts_average',
          values: { averageCents: 100_000, medianCents: 75_000 },
        },
        covered: { template: 'money.gifts_covered_over', values: { thresholdCents: 20_000 } },
      },
    });
  });

  it('one donor with five gifts: no count, average or median leaves the API', async () => {
    const person = await candidate();
    const context = await readContext();
    // The stored rule refuses the row; it is taken away here, so the rule at read time stands alone.
    const rollback = new Error('rollback');
    let money: PersonMoney | null = null;
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(
          sql`alter table money_person_cycles drop constraint money_person_cycles_gifts_check`,
        );
        await tx.execute(
          sql`update money_person_cycles set gift_donor_count = 1, gift_count = 5,
                gift_cents = 500015, gift_median_cents = 99991, gift_through = '2026-06-30'
              where person_id = ${person.person.id}::uuid`,
        );
        money = await moneyOf(person.person.id, {}, tx, context);
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    const sent = money as PersonMoney | null;
    if (sent === null) throw new Error('nothing read');
    expect(periodOf(sent, 2026).gifts).toBeNull();
    expect(sent.history.map((entry) => entry.gifts)).toEqual([null]);
    const text = JSON.stringify(sent);
    for (const trace of ['money.gifts_', '100003', '99991', '500015']) {
      expect(text).not.toContain(trace);
    }
  });
});

describe('small-donor money', () => {
  it('federal is the unitemised figure as reported, with its share of money from individuals', async () => {
    const person = await candidate({
      individualItemisedCents: 60_000_000,
      individualUnitemisedCents: 20_000_000,
    });
    const money = await moneyOf(person.person.id);
    expect(periodOf(money, 2026).smallDonors).toEqual({
      cents: 20_000_000,
      baseCents: 80_000_000,
      shareBp: 2_500,
      line: {
        template: 'money.small_donors_share',
        values: {
          amountCents: 20_000_000,
          limitCents: 20_000,
          shareBp: 2_500,
          baseCents: 80_000_000,
        },
      },
    });
    expect(money.history[0]?.smallDonors).toEqual({
      cents: 20_000_000,
      baseCents: 80_000_000,
      shareBp: 2_500,
    });
  });

  it('a state is its own figure, with a share only where every gift is itemised', async () => {
    const set = async (threshold: number | null) => {
      await db.execute(
        sql`update money_person_cycles set small_donor_cents = 60000,
              itemisation_threshold_cents = ${threshold}
            where person_id = ${m.waLegislator.id}::uuid and cycle = 2026`,
      );
      return periodOf(await moneyOf(m.waLegislator.id), 2026).smallDonors;
    };
    expect(await set(0)).toMatchObject({ cents: 60_000, baseCents: 300_000, shareBp: 2_000 });
    expect(await set(10_000)).toMatchObject({ cents: 60_000, baseCents: null, shareBp: null });
    expect(await set(null)).toMatchObject({ cents: 60_000, baseCents: null, shareBp: null });
  });
});

describe('outside totals', () => {
  it('each kind and side is its own total in the period and the history, and none is in what was raised', async () => {
    const person = await candidate({ totalReceiptsCents: 70_000_000 });
    await spend('ie_support', 2_000_000);
    await spend('ie_support', 50_000);
    await spend('ie_oppose', 3_000_000);
    await spend('comm_cost_support', 4_000_000);
    await spend('ec', 5_000_000);
    const money = await moneyOf(person.person.id);
    const expected = [
      // The $500 row has no line of its own and is in the total.
      ['ie_support', 'support', 2_050_000],
      ['ie_oppose', 'oppose', 3_000_000],
      ['comm_cost_support', 'support', 4_000_000],
      ['ec', null, 5_000_000],
    ];
    const period = periodOf(money, 2026);
    expect(short(period.outside)).toEqual(expected);
    expect(short(money.history[0]?.outside ?? [])).toEqual(expected);
    expect(period.raised?.values['totalCents']).toBe(70_000_000);
    expect(money.history[0]?.raisedCents).toBe(70_000_000);
    expect(period.ieNone).toBeNull();
    expect(money.history[0]?.outsideNone).toBeNull();
  });

  it('a held row leaves the total and a corrected row counts as corrected', async () => {
    const person = await candidate();
    const held = await spend('ie_support', 2_000_000);
    const corrected = await spend('ie_support', 3_000_000);
    await insertRecordHold(db, { targetKey: held, targetId: civicId('money_receipts', held) });
    await insertRecordOverride(db, {
      targetKey: corrected,
      targetId: civicId('money_receipts', corrected),
      action: 'set',
      value: { target_type: 'money_row', action: 'set', amount_net_cents: 1_100_000, count: null },
    });
    const money = await moneyOf(person.person.id);
    expect(short(periodOf(money, 2026).outside)).toEqual([['ie_support', 'support', 1_100_000]]);
    expect(short(money.history[0]?.outside ?? [])).toEqual([['ie_support', 'support', 1_100_000]]);
  });

  it('spending under the row floor never stands beside a line that says there is none', async () => {
    const person = await candidate();
    const before = periodOf(await moneyOf(person.person.id), 2026);
    expect(before.outside).toEqual([]);
    expect(before.ieNone?.template).toBe('money.ie_none');
    await spend('ie_oppose', 60_000);
    const after = periodOf(await moneyOf(person.person.id), 2026);
    expect(short(after.outside)).toEqual([['ie_oppose', 'oppose', 60_000]]);
    expect(after.ieNone).toBeNull();
  });

  it('a campaign with no report of its own still shows what others spent about it', async () => {
    const person = await candidate({
      coverage: 'no_report',
      noReportReason: 'none_on_file',
      noReportThresholdCents: 500_000,
      noReportUrl: 'https://law.example.test/1',
    });
    await spend('ie_oppose', 2_000_000);
    const money = await moneyOf(person.person.id);
    const expected = [['ie_oppose', 'oppose', 2_000_000]];
    expect(short(periodOf(money, 2026).outside)).toEqual(expected);
    expect(short(money.history[0]?.outside ?? [])).toEqual(expected);
    expect(money.coverageLine).toEqual({
      template: 'money.no_report_none_on_file',
      values: { thresholdCents: 500_000 },
    });
  });

  it("a state's independent spending is totalled for and against", async () => {
    const entity = await stateDonor(db, 'WA', 'fixture-depth-council', 'Fixture Depth Council');
    await stateRow(db, {
      state: 'WA',
      cycle: 2026,
      filerId: 'FIXTURE-WA-1',
      entity,
      channel: 'state_ie',
      cents: 700_000,
      count: null,
      position: 'support',
      url: 'https://data.wa.gov/fixture-report/90',
    });
    const money = await moneyOf(m.waLegislator.id);
    const expected = [
      ['state_ie', 'support', 700_000],
      ['state_ie', 'oppose', 1_500_000],
    ];
    expect(short(periodOf(money, 2026).outside)).toEqual(expected);
    expect(short(money.history[0]?.outside ?? [])).toEqual(expected);
  });

  it('a state period says none only when its spending file was read', async () => {
    const none = async () =>
      (await moneyOf(m.waLegislator.id)).history.find((entry) => entry.cycle === 2025)?.outsideNone;
    expect(await none()).toEqual({ template: 'money.ie_unchecked', values: {} });
    await db.execute(
      sql`update money_scopes set periods =
            '[{"cycle":2025,"summary_through":"2024-12-31","spending_through":"2024-12-31"},
              {"cycle":2026,"summary_through":"2026-06-30","spending_through":null}]'::jsonb
          where scope = 'WA'`,
    );
    expect(await none()).toEqual({
      template: 'money.outside_state_none',
      values: { name: 'Fixture WA Legislator', floorCents: 100_000, through: '2024-12-31' },
    });
  });
});

describe('history', () => {
  async function period(
    scope: string,
    cycle: number,
    over: Partial<Parameters<typeof insertMoneyPersonCycle>[1]> = {},
  ): Promise<void> {
    await insertMoneyPersonCycle(db, {
      person: { id: m.federalAndWa.id, sourceKey: m.federalAndWa.key },
      scope,
      cycle,
      coverage: 'covered',
      campaignReportFiled: true,
      candidateIdsChecked: true,
      windowFirstCycle: cycle,
      ...(scope === 'federal'
        ? {}
        : {
            windowFrom: `${String(cycle - 1)}-01-01`,
            windowTo: `${String(cycle)}-12-31`,
          }),
      ...over,
    });
  }

  it('one entry per period over every shown level, newest first, the same whatever scope is asked for', async () => {
    await period('federal', 2024, { totalReceiptsCents: 11_000_000, through: '2024-12-31' });
    await period('WA', 2025, {
      officeId: m.waOfficeId,
      windowFrom: '2023-07-01',
      windowTo: '2024-12-31',
      totalReceiptsCents: null,
    });
    await db.execute(
      sql`update money_person_cycles set total_receipts_cents = 222000
          where person_id = ${m.federalAndWa.id}::uuid and scope = 'WA' and cycle = 2026`,
    );
    const federal = await moneyOf(m.federalAndWa.id);
    expect(federal.history.map((e) => [e.cycle, e.scope, e.level, e.scopeName])).toEqual([
      [2026, 'federal', 'federal', null],
      [2026, 'WA', 'state', 'Fixture WA'],
      [2025, 'WA', 'state', 'Fixture WA'],
      [2024, 'federal', 'federal', null],
    ]);
    // Each from its own row: nothing is summed over periods.
    expect(federal.history.map((e) => e.raisedCents)).toEqual([
      400_000_000,
      222_000,
      null,
      11_000_000,
    ]);
    expect(federal.history.map((e) => e.raisedNotKnown?.template ?? null)).toEqual([
      null,
      null,
      'money.total_not_known',
      null,
    ]);
    expect(federal.history[2]).toMatchObject({
      from: '2023-07-01',
      to: '2024-12-31',
      office: { id: m.waOfficeId },
    });
    const state = await moneyOf(m.federalAndWa.id, { scope: 'WA', cycle: 2026 });
    expect(state.periods.map((p) => p.cycle)).toEqual([2026]);
    expect(state.history).toEqual(federal.history);
  });

  it('a period with no data says why and claims no figure', async () => {
    await period('federal', 2024, { coverage: 'window_gap', totalReceiptsCents: 5_000 });
    const entry = (await moneyOf(m.federalAndWa.id)).history.find((e) => e.cycle === 2024);
    expect(entry).toMatchObject({
      coverage: 'window_gap',
      coverageLine: { template: 'money.window_gap', values: { cycle: 2024 } },
      raisedCents: null,
      raisedNotKnown: null,
      gifts: null,
      smallDonors: null,
      outside: [],
      outsideNone: null,
    });
  });

  it('a person asked about in a loaded scope they have no row in still has their history', async () => {
    const money = await moneyOf(m.laLegislator.id, { scope: 'WA' });
    expect(money.coverage).toBe('not_covered');
    expect(money.periods).toEqual([]);
    expect(money.history.map((e) => [e.cycle, e.scope])).toEqual([[2024, 'LA']]);
  });

  it('is read in the same number of statements whatever the number of periods and levels', async () => {
    const context = await readContext();
    const count = async () => {
      testApp.resetStatementCount();
      const money = await moneyOf(
        m.federalAndWa.id,
        { scope: 'federal', cycle: 2026 },
        db,
        context,
      );
      return { statements: testApp.statementCount(), entries: money.history.length };
    };
    const two = await count();
    expect(two.entries).toBe(2);
    for (const cycle of [2010, 2012, 2014, 2016, 2018, 2020, 2022, 2024]) {
      await period('federal', cycle);
      await period('WA', cycle + 1, { officeId: m.waOfficeId });
    }
    const many = await count();
    expect(many.entries).toBe(18);
    expect(many.statements).toBe(two.statements);
  });
});

it('the outside totals of many people and scopes are one read, each to its own person and period', async () => {
  const person = await candidate();
  await spend('ie_support', 2_000_000);
  testApp.resetStatementCount();
  const spending = await loadOutsideSpending(db, {
    personIds: [person.person.id, m.waLegislator.id, m.laLegislator.id],
    scopes: ['federal', 'WA', 'LA'],
  });
  expect(testApp.statementCount()).toBeLessThanOrEqual(3);
  const of = (personId: string, scope: string, cycle: number) =>
    short(spending.of({ personId, scope, cycle }).totals);
  expect(of(person.person.id, 'federal', 2026)).toEqual([['ie_support', 'support', 2_000_000]]);
  expect(of(m.waLegislator.id, 'WA', 2026)).toEqual([['state_ie', 'oppose', 1_500_000]]);
  expect(of(m.waLegislator.id, 'federal', 2026)).toEqual([]);
  expect(of(m.laLegislator.id, 'LA', 2024)).toEqual([]);
});
