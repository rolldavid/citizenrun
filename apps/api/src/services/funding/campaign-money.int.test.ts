import type { Db } from '@citizenrun/db';
import {
  insertMoneySeatCycle,
  insertPerson,
  insertRecordHold,
  insertResult,
} from '@citizenrun/db/testing';
import {
  OfficeDetailSchema,
  PersonMoneySchema,
  RaceCampaignsSchema,
  SeatCampaignsSchema,
} from '@citizenrun/shared';
import type { RaceCampaigns } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from '../records/context.ts';
import { buildPersonMoney } from './person-money.ts';
import { raceMoney } from './race-outside.ts';
import type { RaceRunner } from './race-outside.ts';
import { loadSeatCampaigns } from './seat-campaigns.ts';
import { earlyInMinute } from './testing/routes.ts';
import { insertWorkedExamples, turnFundingOn } from './testing/worked-examples.ts';
import type { WorkedExamples } from './testing/worked-examples.ts';

// What a campaign spent, held and owed: on the person's own funding, beside everyone in the race,
// and in the last races of the seat.

let testApp: TestApp;
let db: Db;
let w: WorkedExamples;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
  w = await insertWorkedExamples(db);
  await turnFundingOn(testApp);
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

async function race(candidates: readonly RaceRunner[], unread = 0): Promise<RaceCampaigns> {
  const { campaigns } = await raceMoney(db, await context(), {
    scope: 'federal',
    election: {
      id: w.offices.primary.id,
      officeId: w.offices.ky4.id,
      officeTypeId: 'us-house',
      state: 'ZZ',
      date: '2026-05-19',
    },
    candidates,
    unread,
  });
  return RaceCampaignsSchema.parse(campaigns);
}

async function period(personId: string) {
  const money = await buildPersonMoney(
    db,
    { ...(await context()), log: testApp.deps.logger },
    personId,
    {},
  );
  if (money === 'not_found') throw new Error('not found');
  return PersonMoneySchema.parse(money).periods.find((each) => each.cycle === 2026);
}

/** The person's 2026 period with a summary: a reported zero, money owed and a day of its own. */
async function summary(personId: string, cash = 1_078_382_00): Promise<void> {
  await db.execute(
    sql`update money_person_cycles
        set total_receipts_cents = 428250000, committee_money_cents = 91230000,
            type_breakdown = '[]'::jsonb, total_spent_cents = 320411800,
            candidate_contributions_cents = 0, candidate_loans_cents = 0,
            candidate_loans_repaid_cents = 0, cash_on_hand_cents = ${cash}, debts_cents = 12000000,
            candidate_ids = array['H9ZZ00001'],
            balances_as_of = '2026-06-30', covered_from = '2025-01-01', through = '2026-06-30'
        where person_id = ${personId}::uuid and cycle = 2026 and scope = 'federal'`,
  );
}

const hold = async (personId: string): Promise<void> => {
  const [link] = await db.execute<{ id: string; key: string }>(
    sql`select id, source_key as key from finance_filer_links
        where person_id = ${personId}::uuid and cycle = 2026 and link_kind = 'campaign' limit 1`,
    'objects',
  );
  if (link === undefined) throw new Error('no campaign link');
  await insertRecordHold(db, {
    targetType: 'finance_link',
    targetKey: link.key,
    targetId: link.id,
    personId,
  });
};

describe('the totals of a period', () => {
  it('says what was spent, held and owed, and null for a period with none of it', async () => {
    const { massie, gallrein } = w.people;
    await summary(massie.person.id);
    expect((await period(massie.person.id))?.totals).toEqual({
      spentCents: 320_411_800,
      cashCents: 107_838_200,
      cashBelowZero: false,
      debtsCents: 12_000_000,
      balancesAsOf: '2026-06-30',
      loansRepaidCents: 0,
      homeStateShareBp: null,
      homeDistrictShareBp: null,
      districtUnsureShareBp: null,
      coveredFrom: '2025-01-01',
    });
    expect((await period(gallrein.person.id))?.totals).toBeNull();
  });

  it('cash filed below zero has no amount and is not unknown, and nothing of a period under review is said', async () => {
    const { massie } = w.people;
    await summary(massie.person.id, -500);
    expect((await period(massie.person.id))?.totals).toMatchObject({
      cashCents: null,
      cashBelowZero: true,
      debtsCents: 12_000_000,
      balancesAsOf: '2026-06-30',
    });
    await hold(massie.person.id);
    expect((await period(massie.person.id))?.totals).toBeNull();
  });

  it('gives the home shares of the named gifts, and never their sums', async () => {
    const { massie } = w.people;
    await summary(massie.person.id);
    await db.execute(
      sql`update money_person_cycles
          set individual_itemised_cents = 200000000, individual_unitemised_cents = 100000000,
              gift_donor_count = 900, gift_count = 1200, gift_cents = 200000000,
              gift_median_cents = 100000, gift_through = '2026-06-30',
              place_base_cents = 200000000, home_state_cents = 128000000,
              home_district_cents = 76000000, district_unsure_cents = 4000000,
              place_gift_count = 1200, place_min_donors = 40
          where person_id = ${massie.person.id}::uuid and cycle = 2026`,
    );
    const totals = (await period(massie.person.id))?.totals;
    expect(totals).toMatchObject({
      homeStateShareBp: 6_400,
      homeDistrictShareBp: 3_800,
      districtUnsureShareBp: 200,
    });
    expect(JSON.stringify(totals)).not.toContain('128000000');
  });
});

describe('everyone in a race', () => {
  it('stands in the order given, with the money and the day of their own campaign', async () => {
    const { massie, gallrein } = w.people;
    await summary(massie.person.id);
    const unread = await insertPerson(db, { name: 'Fixture Unread', slug: 'fixture-unread' });
    const found = await race(
      [
        listed(gallrein),
        { personId: unread.id, name: unread.name, slug: unread.slug, running: true },
        listed(massie),
      ],
      3,
    );
    expect(found.status).toBe('known');
    expect(found.unread).toBe(3);
    expect(found.campaigns.map((each) => each.name)).toEqual([
      gallrein.person.name,
      'Fixture Unread',
      massie.person.name,
    ]);
    expect(found.campaigns[1]).toMatchObject({
      cycle: null,
      coverage: 'not_covered',
      raisedCents: null,
      sourceUrl: null,
    });
    expect(found.campaigns[2]).toMatchObject({
      cycle: 2026,
      coverage: 'covered',
      through: '2026-06-30',
      raisedCents: 428_250_000,
      spentCents: 320_411_800,
      cashCents: 107_838_200,
      committeeShareBp: 2_130,
      givenCents: 0,
      lentCents: 0,
      sourceUrl: 'https://www.fec.gov/data/candidate/H9ZZ00001/?cycle=2026',
    });
  });

  it('says no amount of a person whose campaign link is under review', async () => {
    const { massie } = w.people;
    await summary(massie.person.id);
    await hold(massie.person.id);
    const found = await race([listed(massie)]);
    expect(found.status).toBe('not_known');
    expect(found.campaigns[0]).toMatchObject({
      raisedCents: null,
      spentCents: null,
      cashCents: null,
      debtsCents: null,
      committeeShareBp: null,
    });
  });
});

describe('the last races of a seat', () => {
  const seat = async () =>
    SeatCampaignsSchema.parse(
      await loadSeatCampaigns(db, await context(), {
        officeId: w.offices.ky4.id,
        moneyScope: 'federal',
        today: '2026-10-15',
      }),
    );

  it('is empty with none stored', async () => {
    expect(await seat()).toEqual({ measure: 'raised', races: [] });
  });

  it('gives the winner first, with the margin and the spending for each vote', async () => {
    const { massie, gallrein } = w.people;
    const officeId = w.offices.ky4.id;
    await insertResult(db, {
      officeId,
      electionDate: '2024-11-05',
      totalVotes: 300_000,
      winnerVotes: 160_000,
      marginVotes: 24_000,
      certified: true,
      candidates: [
        {
          name: massie.person.name,
          party: null,
          votes: 160_000,
          winner: true,
          person_key: massie.person.sourceKey,
        },
        {
          name: gallrein.person.name,
          party: null,
          votes: 136_000,
          winner: false,
          person_key: gallrein.person.sourceKey,
        },
      ],
    });
    await insertMoneySeatCycle(db, {
      officeId,
      electionDate: '2024-11-05',
      finish: 'runner_up',
      personId: gallrein.person.id,
      fecCandidateId: 'H9ZZ00092',
      totalSpentCents: 27_200_000,
    });
    await insertMoneySeatCycle(db, {
      officeId,
      electionDate: '2024-11-05',
      finish: 'winner',
      personId: massie.person.id,
      totalSpentCents: 320_000_000,
      through: '2024-12-31',
    });
    await insertMoneySeatCycle(db, {
      officeId,
      electionDate: '2022-11-08',
      finish: 'winner',
      personId: massie.person.id,
    });
    const { races } = await seat();
    expect(races).toMatchObject([
      {
        electionDate: '2024-11-05',
        kind: 'general',
        last: true,
        marginBp: 800,
        tied: false,
        campaigns: [
          {
            finish: 'winner',
            name: massie.person.name,
            votes: 160_000,
            spentPerVoteCents: 2_000,
            through: '2024-12-31',
          },
          {
            finish: 'runner_up',
            name: gallrein.person.name,
            votes: 136_000,
            spentPerVoteCents: 200,
          },
        ],
      },
      // No result of that day says who won.
      {
        electionDate: '2022-11-08',
        kind: null,
        last: false,
        marginBp: null,
        campaigns: [{ finish: null, name: massie.person.name, votes: null }],
      },
    ]);
    // A campaign whose person is not known has neither a name nor a place to say.
    await db.execute(sql`update money_seat_cycles set person_id = null where finish = 'runner_up'`);
    expect((await seat()).races[0]?.campaigns.map((each) => each.finish)).toEqual(['winner']);
  });

  it('leaves out a campaign under review, and the office answer is never kept by a cache', async () => {
    const { gallrein } = w.people;
    await insertMoneySeatCycle(db, {
      officeId: w.offices.ky4.id,
      electionDate: '2026-05-19',
      cycle: 2026,
      finish: 'winner',
      personId: gallrein.person.id,
    });
    const response = await testApp.request.get(`/v1/offices/${w.offices.ky4.id}`);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const detail = OfficeDetailSchema.parse(await response.json());
    expect(detail.seatCampaigns.races).toHaveLength(1);
    expect(detail.raceCampaigns.campaigns.map((each) => each.personId)).toEqual(
      detail.raceOutside.candidates.map((each) => each.personId),
    );
    await hold(gallrein.person.id);
    expect((await seat()).races).toEqual([]);
  });
});
