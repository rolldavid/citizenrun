import type { Db, OfficeRow } from '@citizenrun/db';
import {
  insertCandidacy,
  insertElection,
  insertMoneyScope,
  insertMoneySeatCycle,
  insertOffice,
  insertPerson,
  insertRecordHold,
  insertRecordOverride,
  insertResult,
} from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from '../records/context.ts';
import { buildPersonMoney } from './person-money.ts';
import { earlyInMinute } from './testing/routes.ts';
import {
  insertCampaignLink,
  insertCandidateLink,
  insertCoveredCycle,
  insertFederalScope,
  insertOfficial,
  turnFundingOn,
} from './testing/worked-examples.ts';

// D-1169 on the office page: an amount, or a figure made from it, stands beside a person only when
// it is of this race, this seat, this period and this person.

let testApp: TestApp;
let db: Db;
let office: OfficeRow;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
  await insertFederalScope(db);
  office = await insertOffice(db, { officeTypeId: 'us-senate' });
  await turnFundingOn(testApp);
});

const day = (offset: number): string =>
  new Date(testApp.deps.clock.now().getTime() + offset * 86_400_000).toISOString().slice(0, 10);

/** An FEC candidate id of the office's own State. */
const ownId = (n: number, letter = 'S'): string =>
  `${letter}9${office.state}${String(n).padStart(5, '0')}`;

async function page(): Promise<OfficeDetail> {
  resetRecordContextCache();
  const response = await testApp.request.get(`/v1/offices/${office.id}`);
  expect(response.status).toBe(200);
  return OfficeDetailSchema.parse(await response.json());
}

type Cycle = Parameters<typeof insertCoveredCycle>[2];

async function runner(
  electionId: string,
  name: string,
  cycle: Cycle,
  status: 'filed' | 'withdrawn' | 'lost' | 'disqualified' = 'filed',
) {
  const official = await insertOfficial(db, name, name.toLowerCase().replaceAll(' ', '-'), {
    officeId: office.id,
  });
  await insertCandidacy(db, { personId: official.person.id, electionId, status });
  await insertCoveredCycle(db, official.ref, { officeId: office.id, electionId, ...cycle });
  return official;
}

const nextElection = () =>
  insertElection(db, { officeId: office.id, electionDate: day(60), kind: 'general' });

describe('the money of a race', () => {
  const of = (detail: OfficeDetail, name: string) =>
    detail.raceCampaigns.campaigns.find((each) => each.name === name);

  it('never shows two campaigns of one person as the campaign in this race', async () => {
    const election = await nextElection();
    await runner(election.id, 'Two Offices', {
      candidateIds: [ownId(1, 'H'), ownId(1)],
      totalReceiptsCents: 650_000_000,
      totalSpentCents: 400_000_000,
      cashOnHandCents: 90_000_000,
      balancesAsOf: '2026-09-30',
    });
    await runner(election.id, 'One Office', {
      candidateIds: [ownId(2)],
      totalReceiptsCents: 500_000_000,
      totalSpentCents: 100_000_000,
    });
    const detail = await page();
    expect(detail.raceCampaigns.measure).toBe('raised');
    expect(of(detail, 'Two Offices')).toMatchObject({
      basis: 'several',
      raisedCents: null,
      spentCents: null,
      cashCents: null,
      committeeShareBp: null,
      smallDonorShareBp: null,
      givenCents: null,
      lentCents: null,
      sourceUrl: `https://www.fec.gov/data/candidate/${ownId(1)}/?cycle=2026`,
    });
    // The stored total may hold one of the two campaigns alone, and nothing on file says which.
    expect(JSON.stringify(detail.raceCampaigns)).not.toContain('650000000');
    expect(of(detail, 'One Office')).toMatchObject({
      basis: 'this_race',
      raisedCents: 500_000_000,
      spentCents: 100_000_000,
    });
  });

  it('gives no amount of a campaign for another office or in another State', async () => {
    const election = await nextElection();
    await runner(election.id, 'House Only', {
      candidateIds: [ownId(1, 'H')],
      totalReceiptsCents: 650_000_000,
    });
    await runner(election.id, 'Elsewhere', {
      candidateIds: ['S9QQ00001'],
      totalReceiptsCents: 640_000_000,
    });
    await runner(election.id, 'No Id', { candidateIds: [], totalReceiptsCents: 630_000_000 });
    const detail = await page();
    for (const [name, basis] of [
      ['House Only', 'other_race'],
      ['Elsewhere', 'other_race'],
      ['No Id', null],
    ] as const) {
      expect(of(detail, name)).toMatchObject({
        basis,
        raisedCents: null,
        sourceUrl: null,
      });
    }
    expect(detail.raceCampaigns.status).toBe('not_known');
    expect(JSON.stringify(detail.raceCampaigns)).not.toMatch(/6[345]0000000/u);
  });

  it('opens neither page where both campaigns of a person are for this office', async () => {
    const election = await nextElection();
    await runner(election.id, 'Twice Filed', {
      candidateIds: [ownId(1), ownId(2)],
      totalReceiptsCents: 650_000_000,
    });
    expect(of(await page(), 'Twice Filed')).toMatchObject({
      basis: 'several',
      sourceUrl: null,
    });
  });

  it('keeps a zero, and says that cash was filed below zero without its amount', async () => {
    const election = await nextElection();
    await runner(election.id, 'Zero Unknown', {
      candidateIds: [ownId(3)],
      totalReceiptsCents: 0,
    });
    await runner(election.id, 'Zero Overdrawn', {
      candidateIds: [ownId(4)],
      totalReceiptsCents: 0,
      cashOnHandCents: -1_250_000,
      balancesAsOf: '2026-09-30',
    });
    const detail = await page();
    expect(of(detail, 'Zero Unknown')).toMatchObject({
      raisedCents: 0,
      spentCents: null,
      cashCents: null,
      cashBelowZero: false,
    });
    expect(of(detail, 'Zero Overdrawn')).toMatchObject({
      raisedCents: 0,
      cashCents: null,
      cashBelowZero: true,
    });
  });

  it('says who no longer runs, and has no day where the report has none', async () => {
    const election = await nextElection();
    const own = (n: number) => ({ candidateIds: [ownId(n)] });
    await runner(election.id, 'Gone Person', own(5), 'withdrawn');
    await runner(election.id, 'Barred Person', own(6), 'disqualified');
    await runner(election.id, 'Beaten Person', own(7), 'lost');
    await runner(election.id, 'No Day Person', { ...own(8), through: null });
    const both = await runner(election.id, 'Still In', own(9), 'withdrawn');
    const special = await insertElection(db, {
      officeId: office.id,
      electionDate: day(61),
      kind: 'special',
    });
    await insertCandidacy(db, {
      personId: both.person.id,
      electionId: special.id,
      status: 'filed',
    });
    const detail = await page();
    expect(detail.raceCampaigns.campaigns.map((each) => [each.name, each.running])).toEqual([
      ['No Day Person', true],
      ['Beaten Person', false],
      ['Gone Person', false],
      ['Still In', true],
      ['Barred Person', false],
    ]);
    expect(of(detail, 'No Day Person')?.through).toBeNull();
  });

  it('calls a state campaign’s money contributions, and two accounts a sum', async () => {
    office = await insertOffice(db, { officeTypeId: 'state-house' });
    const scope = office.state;
    await insertMoneyScope(db, {
      scope,
      windowRule: 'two_year_dated',
      ruleM: null,
      topicLinesLive: false,
      topicsMatchedOn: null,
      officialHosts: ['money.example.gov'],
      stateSiteUrl: 'https://money.example.gov/',
      periods: [2024, 2026].map((cycle) => ({
        cycle,
        summary_through: `${String(cycle)}-09-30`,
        spending_through: null,
      })),
    });
    await turnFundingOn(testApp);
    const election = await nextElection();
    const cycle = (filers: string[]): Cycle => ({
      scope,
      cycle: Number(day(60).slice(0, 4)),
      windowFrom: '2025-01-01',
      windowTo: '2026-12-31',
      candidateIds: [],
      linkedCommittees: filers.map((id) => ({ filer_id: id, link_kind: 'campaign' })),
      typeBreakdown: null,
      totalReceiptsCents: 70_000_000,
    });
    await runner(election.id, 'One Account', cycle(['A1']));
    await runner(election.id, 'Two Accounts', cycle(['B1', 'B2']));
    const detail = await page();
    expect(detail.raceCampaigns.measure).toBe('contributions');
    expect(detail.seatCampaigns.measure).toBe('contributions');
    expect(of(detail, 'One Account')).toMatchObject({
      basis: 'this_race',
      raisedCents: 70_000_000,
      sourceUrl: 'https://money.example.gov/',
    });
    expect(of(detail, 'Two Accounts')).toMatchObject({
      basis: 'several',
      raisedCents: null,
    });
  });
});

describe('the last races of a seat', () => {
  let next = 0;

  async function person(name: string) {
    const row = await insertPerson(db, { name, slug: name.toLowerCase().replaceAll(' ', '-') });
    return { id: row.id, key: row.sourceKey, name };
  }

  type Person = Awaited<ReturnType<typeof person>>;

  async function campaign(
    who: Person,
    electionDate: string,
    finish: 'winner' | 'runner_up',
    totalSpentCents = 900_000_00,
    fecCandidateId?: string,
  ): Promise<string> {
    next += 1;
    const id = fecCandidateId ?? ownId(100 + next);
    await insertMoneySeatCycle(db, {
      officeId: office.id,
      electionDate,
      finish,
      personId: who.id,
      fecCandidateId: id,
      totalSpentCents,
    });
    return id;
  }

  /** A certified contest of two candidates, 1,000 votes to 800, that names its winner's person. */
  async function result(
    winner: Person,
    over: Partial<Parameters<typeof insertResult>[1] & object> = {},
  ): Promise<void> {
    await insertResult(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      kind: 'general',
      totalVotes: 2_000,
      winnerVotes: 1_000,
      marginVotes: 200,
      certified: true,
      candidates: [
        { name: winner.name, party: null, votes: 1_000, winner: true, person_key: winner.key },
        { name: 'Second Place', party: null, votes: 800, winner: false },
      ],
      ...over,
    });
  }

  const PLAIN = { marginBp: null, tied: false };
  const UNPROVEN = { finish: null, votes: null, spentPerVoteCents: null };

  it('calls only the winner of the newest decided race the last one', async () => {
    const newest = await person('Newest Winner');
    const older = await person('Older Winner');
    await result(newest);
    await result(older, { electionDate: '2022-11-08' });
    await campaign(newest, '2024-11-05', 'winner');
    await campaign(older, '2022-11-08', 'winner');
    expect((await page()).seatCampaigns.races.map((each) => each.last)).toEqual([true, false]);
    // The newest race's money is under review: the older winner is not the last one.
    const link = await insertCampaignLink(
      db,
      { id: newest.id, sourceKey: newest.key },
      { fecId: 'C99000077', name: 'X', candidateId: ownId(77), group: 'senate_2024' },
      2024,
    );
    await insertRecordHold(db, {
      targetType: 'finance_link',
      targetKey: link.sourceKey,
      targetId: link.id,
      personId: newest.id,
    });
    const { races } = (await page()).seatCampaigns;
    expect(races).toMatchObject([
      { electionDate: '2022-11-08', last: false, campaigns: [{ finish: 'winner' }] },
    ]);
  });

  it('has no last winner while the newest race has no campaign on file, or no result', async () => {
    const newest = await person('Newest Winner');
    const older = await person('Older Winner');
    await result(older, { electionDate: '2022-11-08' });
    await campaign(older, '2022-11-08', 'winner');
    expect((await page()).seatCampaigns.races[0]?.last).toBe(true);
    const past = await insertElection(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      kind: 'general',
    });
    expect((await page()).seatCampaigns.races[0]?.last).toBe(false);
    await db.execute(sql`delete from elections where id = ${past.id}::uuid`);
    await result(newest);
    expect((await page()).seatCampaigns.races[0]?.last).toBe(false);
  });

  it('says no winner from a result that is not certified or that another person won', async () => {
    const listed = await person('Newest Winner');
    const other = await person('Certified Other');
    await campaign(listed, '2024-11-05', 'winner');
    await campaign(other, '2024-11-05', 'runner_up');
    await result(listed, { certified: false });
    const unproven = [
      {
        ...PLAIN,
        kind: 'general',
        last: false,
        campaigns: [
          { ...UNPROVEN, name: 'Newest Winner' },
          { ...UNPROVEN, name: 'Certified Other' },
        ],
      },
    ];
    expect((await page()).seatCampaigns.races).toMatchObject(unproven);
    await db.execute(sql`delete from results where office_id = ${office.id}::uuid`);
    await result(other);
    expect((await page()).seatCampaigns.races).toMatchObject(unproven);
  });

  it('does not take a result that gives a name alone for the same person', async () => {
    const winner = await person('Newest Winner');
    await campaign(winner, '2024-11-05', 'winner');
    await result(winner, {
      candidates: [
        { name: winner.name, party: null, votes: 1_000, winner: true },
        { name: 'Second Place', party: null, votes: 800, winner: false },
      ],
    });
    expect((await page()).seatCampaigns.races).toMatchObject([
      { ...PLAIN, last: false, campaigns: [UNPROVEN] },
    ]);
  });

  it('gives no lead to someone who ran alone, and says a tie as one', async () => {
    const winner = await person('Newest Winner');
    await campaign(winner, '2024-11-05', 'winner');
    await result(winner, {
      totalVotes: 1_000,
      marginVotes: 1_000,
      contested: false,
      candidates: [
        { name: winner.name, party: null, votes: 1_000, winner: true, person_key: winner.key },
      ],
    });
    expect((await page()).seatCampaigns.races).toMatchObject([
      { ...PLAIN, last: true, campaigns: [{ finish: 'winner', votes: 1_000 }] },
    ]);
    await db.execute(sql`delete from results where office_id = ${office.id}::uuid`);
    await result(winner, { marginVotes: 0 });
    expect((await page()).seatCampaigns.races).toMatchObject([
      { marginBp: null, tied: true, last: true, campaigns: [{ finish: 'winner' }] },
    ]);
  });

  /** The same contest with the second-placed person named too, of 2,100 votes. */
  const contested = (winner: Person, second: Person, third: Person) =>
    result(winner, {
      totalVotes: 2_100,
      candidates: [
        { name: winner.name, party: null, votes: 1_000, winner: true, person_key: winner.key },
        { name: third.name, party: null, votes: 300, winner: false, person_key: third.key },
        { name: second.name, party: null, votes: 800, winner: false, person_key: second.key },
      ],
    });

  it('names the runner-up only where the result and the money row name one person', async () => {
    const winner = await person('True Winner');
    const second = await person('Vote Second');
    const third = await person('Money Second');
    await contested(winner, second, third);
    await campaign(winner, '2024-11-05', 'winner');
    await campaign(second, '2024-11-05', 'runner_up', 400_000);
    expect((await page()).seatCampaigns.races).toMatchObject([
      {
        last: true,
        campaigns: [
          { finish: 'winner', votes: 1_000 },
          { finish: 'runner_up', name: 'Vote Second', votes: 800, spentPerVoteCents: 500 },
        ],
      },
    ]);
  });

  it('gives a campaign that came third its name and its money alone', async () => {
    const winner = await person('True Winner');
    const second = await person('Vote Second');
    const third = await person('Money Second');
    await contested(winner, second, third);
    await campaign(winner, '2024-11-05', 'winner');
    await campaign(third, '2024-11-05', 'runner_up');
    // It is the one contest of the day, so the campaign stands in the same race.
    expect((await page()).seatCampaigns.races).toMatchObject([
      {
        last: true,
        marginBp: 952,
        campaigns: [
          { finish: 'winner', name: 'True Winner', votes: 1_000 },
          { ...UNPROVEN, name: 'Money Second' },
        ],
      },
    ]);
  });

  it('names no runner-up where the result gives the second place no person, or two of them', async () => {
    const winner = await person('True Winner');
    const second = await person('Vote Second');
    await campaign(winner, '2024-11-05', 'winner');
    await campaign(second, '2024-11-05', 'runner_up');
    const of = (name: string, votes: number, key?: string) => ({
      name,
      party: null,
      votes,
      winner: false,
      ...(key === undefined ? {} : { person_key: key }),
    });
    const first = { ...of(winner.name, 1_000, winner.key), winner: true };
    for (const others of [
      [of(second.name, 800)],
      [of(second.name, 800, second.key), of('Level With Them', 800)],
      // The listed votes are not those of the contest's own margin.
      [of(second.name, 700, second.key)],
    ]) {
      await db.execute(sql`delete from results where office_id = ${office.id}::uuid`);
      await result(winner, { totalVotes: 3_000, candidates: [first, ...others] });
      expect((await page()).seatCampaigns.races).toMatchObject([
        { campaigns: [{ finish: 'winner' }, { ...UNPROVEN, name: 'Vote Second' }] },
      ]);
    }
  });

  it('says no winner, votes or margin of an office with several seats', async () => {
    const top = await person('Top Of Three');
    // One seat of a larger body, and the one seat a placeholder is stored with, are no single seat.
    for (const seats of [
      { seats: 3 },
      { seats: 1, seatsKnown: false },
      { seats: 1, bodySize: 5 },
      { seats: 1, placeholder: true },
    ]) {
      office = await insertOffice(db, { officeTypeId: 'us-senate', ...seats });
      await campaign(top, '2024-11-05', 'winner');
      await result(top);
      expect((await page()).seatCampaigns.races).toMatchObject([
        { ...PLAIN, last: false, campaigns: [{ ...UNPROVEN, name: 'Top Of Three' }] },
      ]);
    }
  });

  it('reads the contests of a day themselves, however many the page lists', async () => {
    const winner = await person('Seat Winner');
    await campaign(winner, '2022-11-08', 'winner');
    await result(winner, { electionDate: '2022-11-08', seat: 'a' });
    await result(await person('Other Winner'), { electionDate: '2022-11-08', seat: 'b' });
    for (let n = 0; n < 9; n += 1) {
      await result(winner, { electionDate: '2024-11-05', kind: 'primary', seat: String(n) });
    }
    const { races } = (await page()).seatCampaigns;
    // Two contests that day: the one this person won is theirs, and a runner-up would be of neither.
    expect(races).toMatchObject([{ last: true, campaigns: [{ finish: 'winner', votes: 1_000 }] }]);
    await campaign(await person('Some Second'), '2022-11-08', 'runner_up');
    expect((await page()).seatCampaigns.races).toMatchObject([
      { campaigns: [{ finish: 'winner', name: 'Seat Winner' }] },
      { ...PLAIN, last: false, campaigns: [{ ...UNPROVEN, name: 'Some Second' }] },
    ]);
  });

  it('keeps a special and a regular election of one day apart', async () => {
    const full = await person('Full Term');
    const short = await person('Short Term');
    await result(full);
    await result(short, { kind: 'special', winnerVotes: 900, marginVotes: 100 });
    await campaign(full, '2024-11-05', 'winner');
    await campaign(short, '2024-11-05', 'winner', 100_000_00);
    const { races } = (await page()).seatCampaigns;
    expect(races).toHaveLength(2);
    expect(races.find((each) => each.kind === 'general')).toMatchObject({
      last: true,
      marginBp: 1_000,
      campaigns: [{ name: 'Full Term', votes: 1_000 }],
    });
    expect(races.find((each) => each.kind === 'special')).toMatchObject({
      last: false,
      marginBp: 500,
      campaigns: [{ name: 'Short Term', votes: 900 }],
    });
  });

  it('gives the winner of both contests of a day no votes of either', async () => {
    const both = await person('Won Both');
    await result(both);
    await result(both, { kind: 'special' });
    await campaign(both, '2024-11-05', 'winner');
    expect((await page()).seatCampaigns.races).toMatchObject([
      { ...PLAIN, kind: null, last: true, campaigns: [{ finish: 'winner', votes: null }] },
    ]);
  });

  it('hides every race of a finance id in dispute, in every period', async () => {
    const holder = await person('Long Holder');
    const namesake = await person('Same Name');
    const ref = { id: holder.id, sourceKey: holder.key };
    const id = ownId(88);
    await campaign(holder, '2024-11-05', 'winner', 1, id);
    await campaign(namesake, '2018-11-06', 'winner', 1, id);
    await campaign(holder, '2012-11-06', 'winner', 1, ownId(89));
    const link = await insertCandidateLink(db, ref, id, 2024);
    const days = async () => (await page()).seatCampaigns.races.map((each) => each.electionDate);
    expect(await days()).toEqual(['2024-11-05', '2018-11-06', '2012-11-06']);
    const held = await insertRecordHold(db, {
      targetType: 'finance_link',
      targetKey: link.sourceKey,
      targetId: link.id,
      personId: holder.id,
    });
    expect(await days()).toEqual(['2012-11-06']);
    await db.execute(sql`delete from record_holds where id = ${held.id}::uuid`);
    await insertRecordOverride(db, { targetType: 'finance_link', targetKey: link.sourceKey });
    expect(await days()).toEqual(['2012-11-06']);
  });
});

async function moneyOf(personId: string) {
  resetRecordContextCache();
  const money = await buildPersonMoney(
    db,
    {
      ...(await resolveRecordContext(testApp.deps, testApp.deps.clock.now())),
      log: testApp.deps.logger,
    },
    personId,
    {},
  );
  if (money === 'not_found') throw new Error('not found');
  return money;
}

describe('the person page', () => {
  it('says that the person has several campaigns, and opens the one for the period’s office', async () => {
    const official = await insertOfficial(db, 'House Member', 'house-member', {
      officeId: office.id,
    });
    const ids = [ownId(61, 'H'), ownId(61)];
    await insertCampaignLink(db, official.ref, {
      fecId: 'C99000061',
      name: 'M FOR CONGRESS',
      candidateId: ownId(61, 'H'),
      group: 'house',
    });
    await insertCoveredCycle(db, official.ref, {
      officeId: office.id,
      candidateIds: ids,
      totalReceiptsCents: 650_000_000,
      totalSpentCents: 400_000_000,
    });
    const [period] = (await moneyOf(official.person.id)).periods;
    expect(period).toMatchObject({
      severalCampaigns: true,
      raised: { template: 'money.raised_campaigns' },
      sourceUrl: `https://www.fec.gov/data/candidate/${ownId(61)}/?cycle=2026`,
    });
  });

  it('takes the money of an id in dispute from every period', async () => {
    const official = await insertOfficial(db, 'Long Holder', 'long-holder', {
      officeId: office.id,
    });
    const link = await insertCandidateLink(db, official.ref, ownId(88), 2024);
    await insertCandidateLink(db, official.ref, ownId(88), 2026);
    for (const cycle of [2024, 2026]) {
      await insertCoveredCycle(db, official.ref, {
        cycle,
        officeId: office.id,
        candidateIds: [ownId(88)],
        totalSpentCents: 77_700_000,
        through: `${String(cycle)}-09-30`,
      });
    }
    const spent = async () =>
      (await moneyOf(official.person.id)).periods.flatMap((each) => each.totals?.spentCents ?? []);
    expect(await spent()).toContain(77_700_000);
    await insertRecordHold(db, {
      targetType: 'finance_link',
      targetKey: link.sourceKey,
      targetId: link.id,
      personId: official.person.id,
    });
    expect(await spent()).toEqual([]);
  });
});
