import {
  FLAG_CACHE_MS,
  candidacyChangedRow,
  insertNotificationRows,
  newFilingRow,
  newMoneyRow,
  newRegistrationRow,
  newVoteRow,
  resultCertifiedRow,
} from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import {
  idAt,
  insertCandidacy,
  insertDataBundle,
  insertElection,
  insertFinanceFilerLink,
  insertFollow,
  insertJurisdiction,
  insertMeasure,
  insertMeasureVersion,
  insertMemberVote,
  insertMoneyLoads,
  insertMoneyPersonCycle,
  insertMoneyReport,
  insertMoneyScope,
  insertOffice,
  insertPerson,
  insertRecordBody,
  insertRecordHold,
  insertRecordOverride,
  insertResult,
  insertRollCall,
  insertUser,
  insertVoteLoads,
} from '@citizenrun/db/testing';
import {
  NotificationsPageSchema,
  createI18n,
  newId,
  newMoneySentence,
  newVoteNote,
} from '@citizenrun/shared';
import type { NotificationView, TFunction } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth } from '../../testing/request.ts';

// E-NOTIF-01's hydration of the registration, vote and money rows (03c 3.7; D-945, D-948): each
// type hydrates with its view variant; a row whose headline vote or total is held, withdrawn or
// switched off since it was written is left out (listed.int.test.ts holds the count to the same).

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

async function items(auth: TestAuth, client?: string): Promise<NotificationView[]> {
  const response = await testApp.request.get(PATH, { auth, ...(client && { client }) });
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
    const election = await insertElection(db(), {
      officeId: office.id,
      electionDate: '2027-11-02',
    });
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
      electionDate: '2027-11-02',
    });
  });

  it('a filing and a change of a candidacy say when the election is', async () => {
    testApp.deps.chatsClientMin = { ios: '1.4.0', android: '1.4.0', web: '1.4.0' };
    const me = await viewer();
    const office = await houseOffice();
    const election = await insertElection(db(), {
      officeId: office.id,
      electionDate: '2027-11-02',
    });
    const person = await insertPerson(db(), { name: 'Fixture Candidate' });
    const candidacy = await insertCandidacy(db(), {
      personId: person.id,
      electionId: election.id,
      status: 'withdrawn',
    });
    const about = { candidacyId: candidacy.id, officeId: office.id, personId: person.id };
    await write(me.id, newFilingRow(about));
    await write(
      me.id,
      candidacyChangedRow({ ...about, contestId: candidacy.id, news: 'withdrawn', step: 1 }),
    );
    const views = await items(me.auth, 'ios/1.4.0');
    const named = {
      office: { id: office.id },
      person: { id: person.id },
      candidacyId: candidacy.id,
    };
    expect(views).toHaveLength(2);
    expect(views).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'new_filing', electionDate: '2027-11-02' }),
        expect.objectContaining({
          type: 'candidacy_changed',
          news: 'withdrawn',
          electionDate: '2027-11-02',
        }),
      ]),
    );
    for (const view of views) {
      expect(view).toMatchObject(named);
    }
  });

  it('a result names somebody the viewer follows who was in that race, a winner first', async () => {
    const me = await viewer();
    const office = await houseOffice();
    const day = '2027-01-12';
    const election = await insertElection(db(), { officeId: office.id, electionDate: day });
    const result = await insertResult(db(), {
      officeId: office.id,
      electionId: election.id,
      electionDate: day,
      certified: true,
      sourceUrl: 'https://results.example.test/2027',
    });
    const racer = async (name: string, status: string) => {
      const person = await insertPerson(db(), { name });
      await insertCandidacy(db(), { personId: person.id, electionId: election.id, status });
      return person.id;
    };
    const loser = await racer('Fixture Loser', 'lost');
    const winner = await racer('Fixture Winner', 'won');
    const withdrawn = await racer('Fixture Withdrawn', 'withdrawn');
    // Somebody else follows the winner: it says nothing to this viewer.
    const other = await insertUser(db());
    await insertFollow(db(), { followerId: other.id, targetType: 'person', targetId: winner });
    await write(
      me.id,
      resultCertifiedRow({ officeId: office.id, electionDate: day, bundleId: newId() }),
    );
    const named = async () => {
      const views = await items(me.auth);
      expect(views).toHaveLength(1);
      const [view] = views;
      return view?.type === 'result_certified' ? (view.person?.name ?? null) : 'no result';
    };
    const follow = (targetId: string) =>
      insertFollow(db(), { followerId: me.id, targetType: 'person', targetId });
    expect(await named()).toBeNull();
    await follow(withdrawn);
    expect(await named()).toBeNull();
    await follow(loser);
    expect(await named()).toBe('Fixture Loser');
    // A follow of a person merged into the winner is one of the winner.
    const merged = await insertPerson(db(), { name: 'Fixture Winner Before' });
    await db().execute(
      sql`update people set merged_into = ${winner}::uuid where id = ${merged.id}::uuid`,
    );
    await follow(merged.id);
    expect(await named()).toBe('Fixture Winner');
    // A result of another contest of the day that is certified says nothing about this one.
    await db().execute(sql`update results set certified = false where id = ${result.id}::uuid`);
    await insertResult(db(), {
      officeId: office.id,
      electionDate: day,
      kind: 'special',
      certified: true,
    });
    expect(await named()).toBeNull();
  });

  it('a vote hydrates with its headline vote, and is left out once that vote is held', async () => {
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
        voteBasis: 'named',
        itemUrl: rollCall.sourceUrl,
      },
    });

    // A later load only works the vote out from the result: it is no notice, for as long as that is so.
    await db().execute(sql`update roll_calls set vote_basis = 'tally_derived'`);
    expect(await items(me.auth)).toEqual([]);
    await db().execute(sql`update roll_calls set vote_basis = null`);
    expect(await items(me.auth)).toHaveLength(1);

    await insertRecordHold(db(), {
      targetType: 'member_vote',
      targetId: rollCall.id,
      personId: holder.id,
      measureId: measure.id,
      targetKey: `${rollCall.sourceKey}|${holder.sourceKey}`,
    });
    expect(await items(me.auth)).toEqual([]);

    await db().execute(sql`delete from record_holds`);
    expect(await items(me.auth)).toHaveLength(1);
    await setFlag('records_on', false);
    expect(await items(me.auth)).toEqual([]);
  });

  it('a money row hydrates with its total, as-of date and filing, and is left out once funding_on is off', async () => {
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
      before: null,
      sourceUrl: 'https://www.fec.gov/data/candidate/H6ZZ00001/?cycle=2026',
    });

    await setFlag('funding_on', false);
    expect(await items(me.auth)).toEqual([]);
  });

  it('a money row says no day where the report states none, never the day it was read', async () => {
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
      through: null,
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
    expect(await items(me.auth)).toMatchObject([
      { type: 'new_money', totalReceiptsCents: 4_321_000, asOf: null },
    ]);
  });

  it('a money row has the total before the newest report where the reports add up to the total', async () => {
    const me = await viewer();
    await setFlag('funding_on', true);
    await insertMoneyScope(db());
    const office = await houseOffice();
    const holder = await insertPerson(db(), { name: 'Fixture Moneyholder' });
    const person = { id: holder.id, sourceKey: holder.sourceKey };
    await insertMoneyPersonCycle(db(), {
      person,
      cycle: 2026,
      coverage: 'covered',
      totalReceiptsCents: 4_321_000,
      through: '2026-09-30',
      candidateIds: ['H6ZZ00001'],
    });
    await insertFinanceFilerLink(db(), {
      person,
      cycle: 2026,
      filerKind: 'fec_committee',
      fecCandidateId: 'H6ZZ00001',
      fecCommitteeId: 'C00000901',
      committeeName: 'Fixture for Congress',
      fecCommitteeType: 'H',
      fecDesignation: 'P',
      linkKind: 'campaign',
      campaignGroup: 'house',
      method: 'linked_committee_match',
      reviewedOn: '2026-10-01',
    });
    for (const [coverageFrom, coverageThrough, receiptsCents] of [
      ['2025-01-01', '2026-03-31', 1_000_000],
      ['2026-04-01', '2026-06-30', 2_000_000],
      ['2026-07-01', '2026-09-30', 1_321_000],
    ] as const) {
      await insertMoneyReport(db(), { coverageFrom, coverageThrough, receiptsCents });
    }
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
    expect(await items(me.auth)).toMatchObject([
      { asOf: '2026-09-30', before: { totalReceiptsCents: 3_000_000, asOf: '2026-06-30' } },
    ]);

    // A report that is missing, or one that is not of the total's own day, leaves it out.
    await db().execute(sql`delete from money_reports where coverage_through = '2026-03-31'`);
    expect(await items(me.auth)).toMatchObject([{ totalReceiptsCents: 4_321_000, before: null }]);
  });

  describe('the total before the newest report of several filings', () => {
    type Report = readonly [filer: string, from: string, through: string, cents: number];
    const A = 'C00000901';
    const B = 'C00000902';

    /** The money row of a person of these committees and reports, in dollars. */
    async function row(
      reports: readonly Report[],
      dollars: number,
      candidateIds: readonly string[] = ['H6ZZ00001'],
    ) {
      const me = await viewer();
      await setFlag('funding_on', true);
      await insertMoneyScope(db());
      const office = await houseOffice();
      const holder = await insertPerson(db(), { name: 'Fixture Moneyholder' });
      const person = { id: holder.id, sourceKey: holder.sourceKey };
      await insertMoneyPersonCycle(db(), {
        person,
        cycle: 2026,
        coverage: 'covered',
        totalReceiptsCents: dollars * 100,
        through: '2026-06-30',
        candidateIds: [...candidateIds],
      });
      for (const fecCommitteeId of new Set(reports.map(([filer]) => filer))) {
        await insertFinanceFilerLink(db(), {
          person,
          cycle: 2026,
          filerKind: 'fec_committee',
          fecCandidateId: 'H6ZZ00001',
          fecCommitteeId,
          sourceKey: `fixture-link-${holder.id}-${fecCommitteeId}`,
          committeeName: 'Fixture for Congress',
          fecCommitteeType: 'H',
          fecDesignation: 'P',
          linkKind: 'campaign',
          campaignGroup: 'house',
          method: 'linked_committee_match',
          reviewedOn: '2026-10-01',
        });
      }
      for (const [
        at,
        [fecCommitteeId, coverageFrom, coverageThrough, cents],
      ] of reports.entries()) {
        await insertMoneyReport(db(), {
          fecCommitteeId,
          coverageFrom,
          coverageThrough,
          receiptsCents: cents * 100,
          sourceKey: `fixture-report-${String(at)}`,
        });
      }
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
      return view;
    }

    it.each<
      [string, readonly Report[], number, { totalReceiptsCents: number; asOf: string } | null]
    >([
      [
        'two committees with earlier reports to one day',
        [
          [A, '2026-01-01', '2026-03-31', 20_000],
          [A, '2026-04-01', '2026-06-30', 70_000],
          [B, '2026-01-01', '2026-03-31', 10_000],
          [B, '2026-04-01', '2026-06-30', 5_000],
        ],
        105_000,
        { totalReceiptsCents: 3_000_000, asOf: '2026-03-31' },
      ],
      [
        'two committees whose earlier reports end on different days',
        [
          [A, '2026-01-01', '2026-03-31', 20_000],
          [A, '2026-04-01', '2026-06-30', 70_000],
          [B, '2026-05-01', '2026-05-31', 10_000],
        ],
        100_000,
        null,
      ],
      [
        'a committee with no earlier report',
        [
          [A, '2026-01-01', '2026-03-31', 20_000],
          [A, '2026-04-01', '2026-06-30', 70_000],
          [B, '2026-04-01', '2026-06-30', 10_000],
        ],
        100_000,
        null,
      ],
      [
        'an amended report that stands beside the first one',
        [
          [A, '2026-01-01', '2026-03-31', 20_000],
          [A, '2026-01-01', '2026-03-31', 25_000],
          [A, '2026-04-01', '2026-06-30', 70_000],
        ],
        115_000,
        null,
      ],
      [
        'reports that share some days',
        [
          [A, '2026-01-01', '2026-03-31', 20_000],
          [A, '2026-03-15', '2026-06-30', 70_000],
        ],
        90_000,
        null,
      ],
      [
        'a report in which more was paid back than came in',
        [
          [A, '2026-01-01', '2026-03-31', 20_000],
          [A, '2026-04-01', '2026-06-30', -5_000],
        ],
        15_000,
        null,
      ],
      [
        'a newest report of nothing, which leaves the total as it was',
        [
          [A, '2026-01-01', '2026-03-31', 20_000],
          [A, '2026-04-01', '2026-06-30', 0],
        ],
        20_000,
        null,
      ],
      [
        'earlier reports that come to less than nothing',
        [
          [A, '2026-01-01', '2026-03-31', -5_000],
          [A, '2026-04-01', '2026-06-30', 20_000],
        ],
        15_000,
        null,
      ],
      [
        'money moved between two committees of the person, counted once in the total',
        [
          [A, '2026-01-01', '2026-03-31', 20_000],
          [A, '2026-04-01', '2026-06-30', 70_000],
          [B, '2026-01-01', '2026-03-31', 10_000],
          [B, '2026-04-01', '2026-06-30', 5_000],
        ],
        95_000,
        null,
      ],
    ])('%s', async (_, reports, dollars, before) => {
      const view = await row(reports, dollars);
      if (view?.type !== 'new_money') throw new Error('no money row');
      expect(view.before).toEqual(before);
      // The words of the row say the earlier total only with it.
      const total = {
        ...view,
        person: view.person.name,
        totalReceiptsCents: view.totalReceiptsCents ?? 0,
      };
      const t = createI18n().t as unknown as TFunction;
      const words = newMoneySentence(total, t, 'en');
      expect(words).toContain(`$${dollars.toLocaleString('en-US')}`);
      expect(words.includes('Mar 31, 2026')).toBe(before !== null);
    });

    it('leaves out the row of a person with several campaigns in the period', async () => {
      expect(await row([], 6_500_000, ['S6ZZ00001', 'H6ZZ00001'])).toBeUndefined();
    });

    it('keeps the row where one campaign is listed twice', async () => {
      expect(await row([], 6_500_000, ['H6ZZ00001', 'H6ZZ00001'])).toBeDefined();
    });
  });

  it('a held finance link leaves the money row out', async () => {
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
    expect(await items(me.auth)).toEqual([]);
  });

  it("a withdrawn finance link leaves out its own period's money row, and no other", async () => {
    const me = await viewer();
    await setFlag('funding_on', true);
    await insertMoneyScope(db());
    const bundle = await insertDataBundle(db(), { kind: 'money' });
    const totals = new Map<string, number>();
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
      if (linkCycle !== 2026) {
        totals.set(holder.id, 4_321_000);
      }
    }
    const found = (await items(me.auth)).flatMap((view) =>
      view.type === 'new_money' ? [[view.person.id, view.totalReceiptsCents] as const] : [],
    );
    expect(new Map(found)).toEqual(totals);
  });

  // The push says the same of the same rows (push-listed.int.test.ts, the same scenes).
  it.each([
    [[1, 1], 2, '1 more new vote.'],
    [[3, 1], 4, '3 more new votes.'],
    [[2, 4, 3], 9, '8 more new votes.'],
  ])(
    'loads of %j votes of one holder on one day are one row of %i',
    async (counts, votes, words) => {
      const me = await viewer();
      await setFlag('records_on', true);
      await insertVoteLoads(db(), { userId: me.id, now: testApp.deps.clock.now(), counts });
      // Each holder of the office has a row of their own: neither hides nor counts the other's votes.
      const [view, ...rest] = await items(me.auth);
      expect(rest).toMatchObject([
        { type: 'new_vote', person: { name: 'Fixture Other' }, rollCallCount: 5 },
      ]);
      // The load whose vote is held is not counted.
      expect(view).toMatchObject({
        type: 'new_vote',
        person: { name: 'Fixture Holder' },
        rollCallCount: votes,
      });
      if (view?.type === 'new_vote') {
        const t = createI18n().t as unknown as TFunction; // the formatters pass each key as a string
        const note = newVoteNote(
          { office: view.office.title, voteDate: view.voteDate, votes: view.rollCallCount },
          t,
          'en',
        );
        expect(note).toContain(words);
      }
    },
  );

  it('one load on a day keeps its own number', async () => {
    const me = await viewer();
    await setFlag('records_on', true);
    await insertVoteLoads(db(), { userId: me.id, now: testApp.deps.clock.now(), counts: [1] });
    expect(await items(me.auth)).toMatchObject([
      { person: { name: 'Fixture Holder' }, rollCallCount: 1 },
      { person: { name: 'Fixture Other' }, rollCallCount: 5 },
    ]);
  });

  it.each([
    [['Fixture One', 'Fixture One'], 1],
    [['Fixture One', 'Fixture Two', 'Fixture One'], 2],
    [['Fixture One', 'Fixture Two', 'Fixture Three'], 3],
  ])('money loads of %j are one row of %i people', async (names, count) => {
    const me = await viewer();
    await setFlag('funding_on', true);
    await insertMoneyLoads(db(), { userId: me.id, now: testApp.deps.clock.now(), people: names });
    // The person whose link is held is not counted.
    expect(await items(me.auth)).toMatchObject([
      { type: 'new_money', person: { name: names.at(-1) }, count },
    ]);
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
