import {
  insertDonorEntity,
  insertMoneyCategoryBreakdown,
  insertMoneyPersonCycle,
  insertMoneyReceipt,
  insertMoneyScope,
  insertPerson,
  insertRecordHold,
  insertRecordOverride,
} from '@citizenrun/db/testing';
import { PersonMoneySchema } from '@citizenrun/shared';
import type { MoneyGroup, MoneyPeriod, PersonMoney } from '@citizenrun/shared';
import { civicId } from '@citizenrun/shared';
import { FORM3L_THRESHOLD_CENTS_BY_YEAR } from '@citizenrun/shared/funding';
import { fundingNoneKey } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  fillFundingWindow,
  invalidFields,
  keysOf,
  okBody,
  UNKNOWN_ID,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import type { insertCoveredCycle } from '../../services/funding/testing/worked-examples.ts';
import {
  insertDirect,
  insertEarmarked,
  insertFiling,
  insertFundedPerson,
  insertGiver,
  insertWorkedExamples,
  turnFundingOff,
  turnFundingOn,
} from '../../services/funding/testing/worked-examples.ts';
import type { WorkedExamples } from '../../services/funding/testing/worked-examples.ts';
import {
  insertM16FundingFixture,
  stateLink,
  stateRow,
} from '../../services/funding/testing/m16-funding-fixture.ts';
import type { M16FundingFixture } from '../../services/funding/testing/m16-funding-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-FND-01: TEST-api-FND for GET /v1/people/:id/money, on the worked examples' fixture rows.

let testApp: TestApp;
let w: WorkedExamples;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  w = await insertWorkedExamples(testApp.deps.db);
});

function get(id: string, query = '', options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/people/${id}/money${query}`, options);
}

async function moneyOf(id: string, query = ''): Promise<PersonMoney> {
  return PersonMoneySchema.parse(await okBody(await get(id, query)));
}

function periodOf(money: PersonMoney, cycle = 2026): MoneyPeriod {
  const period = money.periods.find((p) => p.cycle === cycle);
  if (period === undefined) {
    throw new Error(`no period ${String(cycle)}`);
  }
  return period;
}

function groupOf(period: MoneyPeriod, name: MoneyGroup['group']): MoneyGroup | undefined {
  return period.groups.find((g) => g.group === name);
}

let giverSeq = 100;

/** A fresh rule-M committee `C99000<nnn>` with a filing of its own. */
async function newGiver(fileNumber: number) {
  giverSeq += 1;
  const fecId = `C99000${String(giverSeq).padStart(3, '0')}`;
  const giver = await insertGiver(testApp.deps.db, {
    fecId,
    name: `FIXTURE GIVER ${String(giverSeq)}`,
    type: 'Q',
  });
  await insertFiling(testApp.deps.db, fileNumber, fecId);
  return giver;
}

let personSeq = 0;

/** A covered person with one campaign committee of its own. */
async function fundedPerson(cycle: Parameters<typeof insertCoveredCycle>[2] = {}) {
  personSeq += 1;
  const n = String(personSeq).padStart(2, '0');
  return insertFundedPerson(testApp.deps.db, {
    name: `Fixture Funded${n}`,
    slug: `fixture-funded-${n}`,
    campaign: {
      fecId: `C990003${n}`,
      name: `FIXTURE CAMPAIGN ${n}`,
      candidateId: `H9ZZ003${n}`,
      group: 'house',
    },
    cycle,
  });
}

describe('GET /v1/people/:id/money', () => {
  it('ok', async () => {
    await turnFundingOn(testApp);
    const money = await moneyOf(w.people.gottheimer.person.id);
    expect(money).toMatchObject({
      personId: w.people.gottheimer.person.id,
      name: 'Josh Gottheimer',
      scope: 'federal',
      scopes: ['federal'],
      coverage: 'covered',
      coverageLine: null,
      defaultCycle: 2026,
      stateSummary: null,
      asFiled: false,
      stateSiteUrl: null,
      footer: { template: 'money.limits', values: {} },
      itemUrl: '/c/josh-gottheimer/funding',
    });
    expect(money.periods.map((p) => p.cycle)).toEqual([2026]);
    expect(periodOf(money).raised).toEqual({
      template: 'money.raised',
      values: { name: 'Josh Gottheimer', totalCents: 500_000_000, cycle: 2026 },
    });
  });

  it('rejects invalid input', async () => {
    await turnFundingOn(testApp);
    expect(await invalidFields(await get('not-a-uuid'))).toEqual(['id']);
    const id = w.people.gottheimer.person.id;
    expect(await invalidFields(await get(id, '?cycle=2025'))).toEqual(['cycle']);
    expect(await invalidFields(await get(id, '?cycle=abc'))).toEqual(['cycle']);
    expect(await invalidFields(await get(id, '?cycle=1998'))).toEqual(['cycle']);
    expect(await invalidFields(await get(id, '?scope=federalx'))).toEqual(['scope']);
  });

  it('envelope on every error', async () => {
    await turnFundingOn(testApp);
    await expectEnvelope(await get('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
    await expectEnvelope(await get(w.people.gottheimer.person.id, '?cycle=2030'), 'not_found');
  });

  it('allows logged-out reads', async () => {
    await turnFundingOn(testApp);
    const id = w.people.gottheimer.person.id;
    const loggedOut = await get(id);
    expect(loggedOut.status).toBe(200);
    const { auth } = await viewerAuth(testApp);
    const signedIn = await get(id, '', { auth });
    expect(await signedIn.text()).toBe(await loggedOut.text());
  });

  it('hides what the viewer may not see', async () => {
    await turnFundingOn(testApp);
    const unknown = await (await get(UNKNOWN_ID)).text();
    const director = await insertPerson(testApp.deps.db, { rosterOnly: true });
    const roster = await get(director.id);
    expect(roster.status).toBe(404);
    expect(await roster.text()).toBe(unknown);
  });

  it('rate-limited', async () => {
    await turnFundingOn(testApp);
    const { userId, auth } = await viewerAuth(testApp);
    const left = await fillFundingWindow(testApp, userId);
    const response = await get(w.people.gottheimer.person.id, '', { auth });
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('switch off is 404', async () => {
    await turnFundingOff(testApp);
    const off = await get(w.people.gottheimer.person.id);
    expect(off.status).toBe(404);
    const offText = await off.text();
    await turnFundingOn(testApp);
    expect(offText).toBe(await (await get(UNKNOWN_ID)).text());
    expect((await get(w.people.gottheimer.person.id)).status).toBe(200);
  });

  it('no-store', async () => {
    await turnFundingOff(testApp);
    await expectEnvelope(await get(w.people.gottheimer.person.id), 'not_found');
    await turnFundingOn(testApp);
    expect((await get(w.people.gottheimer.person.id)).headers.get('cache-control')).toBe(
      'no-store',
    );
    await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
  });

  it('no forbidden key', async () => {
    await turnFundingOn(testApp);
    for (const person of Object.values(w.people)) {
      await okBody(await get(person.person.id));
    }
  });

  it("Gottheimer's period lists the committee's own row with the multicandidate limit, the earmarked row with 602 contributions and the House median, and NORPAC's earmarked row with no count and its amount", async () => {
    await turnFundingOn(testApp);
    const period = periodOf(await moneyOf(w.people.gottheimer.person.id));
    expect(period.groups.map((g) => g.group)).toEqual(['campaign', 'earmarked', 'others']);
    const [direct] = groupOf(period, 'campaign')?.rows ?? [];
    expect(direct).toMatchObject({
      key: w.rows.gottheimerDirect.sourceKey,
      channel: 'direct',
      recipientKind: 'campaign',
      recipientCommittee: { fecId: 'C99000011', name: 'Josh for Jersey' },
      committee: { fecId: 'C99000001', name: 'AIPAC PAC', hasPage: true },
      amountCents: 1_000_000,
      line: {
        template: 'money.direct',
        values: {
          committee: 'AIPAC PAC',
          amountCents: 1_000_000,
          recipientCommittee: 'Josh for Jersey',
          cycle: 2026,
        },
      },
      sideLine: {
        template: 'money.limit_multicandidate',
        values: { committee: 'AIPAC PAC', limitCents: 500_000 },
      },
      underReview: false,
      matchedByName: false,
      reportTarget: { targetType: 'money_row', targetKey: w.rows.gottheimerDirect.sourceKey },
    });
    expect(direct?.links.map((l) => l.host)).toEqual(['docquery.fec.gov', 'www.fec.gov']);
    expect(direct?.itemUrl).toBe(
      `/c/josh-gottheimer/funding?row=${encodeURIComponent(w.rows.gottheimerDirect.sourceKey)}`,
    );
    const earmarked = groupOf(period, 'earmarked')?.rows ?? [];
    expect(earmarked.map((r) => r.committee.name)).toEqual(['AIPAC PAC', 'NORPAC']);
    expect(earmarked[0]).toMatchObject({
      amountCents: 80_711_400,
      count: 602,
      line: { template: 'money.earmarked', values: { count: 602, amountCents: 80_711_400 } },
      sideLine: {
        template: 'money.earmark_median_house',
        values: { medianCents: 3_357_700, floorCents: 100_000, cycle: 2026 },
      },
    });
    expect(earmarked[1]).toMatchObject({
      amountCents: 2_824_000,
      count: null,
      line: { template: 'money.earmarked_no_count', values: { amountCents: 2_824_000 } },
      sideLine: null,
    });
  });

  it("Collins's earmarked row carries 2,123 contributions and the 2026 Senate median, and no rank anywhere", async () => {
    await turnFundingOn(testApp);
    const money = await moneyOf(w.people.collins.person.id);
    const [row] = groupOf(periodOf(money), 'earmarked')?.rows ?? [];
    expect(row).toMatchObject({
      count: 2_123,
      amountCents: 338_257_500,
      sideLine: {
        template: 'money.earmark_median_senate_year',
        values: { year: 2026, medianCents: 23_844_800 },
      },
    });
    expect(money.seat).toEqual({
      senateClass: 2,
      upInCycle: true,
      nextElectionYear: 2026,
      line: { template: 'money.seat_window', values: { nextElectionYear: 2026 } },
    });
    const keys = keysOf(money);
    expect(keys.has('rank')).toBe(false);
    expect(keys.has('position')).toBe(false);
  });

  it("Rosen's periods are 2026 and 2024, newest first", async () => {
    await turnFundingOn(testApp);
    const money = await moneyOf(w.people.rosen.person.id);
    expect(money.periods.map((p) => p.cycle)).toEqual([2026, 2024]);
    expect(money.defaultCycle).toBe(2026);
    expect(money.seat?.nextElectionYear).toBe(2030);
    const [row] = groupOf(periodOf(money, 2024), 'earmarked')?.rows ?? [];
    expect(row).toMatchObject({ cycle: 2024, count: 1_449, amountCents: 181_256_500 });
    const only = await moneyOf(w.people.rosen.person.id, '?cycle=2024');
    expect(only.periods.map((p) => p.cycle)).toEqual([2024]);
    expect(only.defaultCycle).toBe(2026);
  });

  it("Massie's and Gallrein's spending rows use the same template", async () => {
    await turnFundingOn(testApp);
    const [massie] =
      groupOf(periodOf(await moneyOf(w.people.massie.person.id)), 'others')?.rows ?? [];
    const [gallrein] =
      groupOf(periodOf(await moneyOf(w.people.gallrein.person.id)), 'others')?.rows ?? [];
    expect(massie?.line.template).toBe('money.ie_oppose');
    expect(gallrein?.line.template).toBe('money.ie_support');
    expect(Object.keys(massie?.line.values ?? {})).toEqual(
      Object.keys(gallrein?.line.values ?? {}),
    );
    expect(massie?.line.values).toMatchObject({
      amountCents: 357_696_600,
      name: 'Thomas Massie',
      election: 'primary',
      year: 2026,
    });
    expect(gallrein?.line.values).toMatchObject({ amountCents: 57_931_600, name: 'Ed Gallrein' });
    expect(massie?.sideLine).toEqual(gallrein?.sideLine);
    expect(massie?.sideLine?.template).toBe('money.ie_context_partial');
    expect(massie?.notes).toEqual([
      { template: 'money.ie_partial', values: { committee: 'United Democracy Project' } },
    ]);
    expect(massie?.recipientCommittee).toEqual({
      fecId: 'C99000017',
      name: 'FIXTURE MASSIE CAMPAIGN',
    });
    expect(massie?.election).toBe('primary');
  });

  it("Sanders's row reads as under $1,000", async () => {
    await turnFundingOn(testApp);
    const group = groupOf(periodOf(await moneyOf(w.people.sanders.person.id)), 'earmarked');
    expect(group).toMatchObject({
      rows: [],
      rowCount: 1,
      showAll: { channels: ['earmarked_through'], recipientKind: 'campaign' },
    });
    const response = await testApp.request.get(
      `/v1/people/${w.people.sanders.person.id}/money/rows?cycle=2026&channel=earmarked_through&recipientKind=campaign`,
    );
    const page = (await okBody(response)) as { items: Array<Record<string, unknown>> };
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      amountCents: null,
      underFloor: true,
      smallGroup: false,
      line: { template: 'money.under_earmarked', values: { floorCents: 100_000 } },
    });
  });

  it('the voided member shows no row for 2026', async () => {
    await turnFundingOn(testApp);
    const period = periodOf(await moneyOf(w.people.voided.person.id));
    expect(period.groups).toEqual([
      expect.objectContaining({ group: 'others', rows: [], rowCount: 0, showAll: null }),
    ]);
  });

  it('a small group has no amount, count or filing link and one committee link', async () => {
    await turnFundingOn(testApp);
    const person = await fundedPerson();
    await insertEarmarked(
      testApp.deps.db,
      w.committees.jstreet,
      person.link.fecCommitteeId ?? '',
      null,
      null,
      {
        small: true,
      },
    );
    const [row] = groupOf(periodOf(await moneyOf(person.person.id)), 'earmarked')?.rows ?? [];
    expect(row).toMatchObject({
      smallGroup: true,
      amountCents: null,
      count: null,
      line: { template: 'money.earmarked_small' },
      sideLine: null,
    });
    expect(row?.links).toEqual([
      {
        url: 'https://www.fec.gov/data/committee/C99000004/?cycle=2026',
        host: 'www.fec.gov',
        label: { template: 'money.link_committee', values: { committee: 'JStreetPAC' } },
      },
    ]);
  });

  it('race pending, window gap, no committee link and no registration give their line and no rows', async () => {
    await turnFundingOn(testApp);
    const expected = {
      race_pending: 'money.race_pending',
      window_gap: 'money.window_gap',
      no_committee_link: 'money.no_link',
      no_registration: 'money.no_registration',
    } as const;
    for (const [coverage, template] of Object.entries(expected)) {
      const person = await fundedPerson({ coverage });
      await insertDirect(
        testApp.deps.db,
        w.committees.aipac,
        person.link.fecCommitteeId ?? '',
        2_000_000,
      );
      const money = await moneyOf(person.person.id);
      expect(money.coverage).toBe(coverage);
      expect(money.coverageLine?.template).toBe(template);
      expect(periodOf(money)).toMatchObject({
        coverage,
        coverageLine: { template },
        groups: [],
        raised: null,
        ieNone: null,
        typeBreakdownRows: [],
        noneItemUrls: { ie: null, committeeMoney: null },
        noneReportTargets: { ie: null, committeeMoney: null },
      });
    }
  });

  it('a known reason for no report is said with its page, in the period, the section and the history', async () => {
    await turnFundingOn(testApp);
    const person = await fundedPerson({
      coverage: 'no_report',
      noReportReason: 'office_exempt',
      noReportUrl: 'https://www.example.test/law/1',
    });
    const money = await moneyOf(person.person.id);
    const said = {
      coverage: 'no_report',
      coverageLine: { template: 'money.no_report_exempt', values: {} },
      coverageUrl: 'https://www.example.test/law/1',
    };
    expect(money).toMatchObject(said);
    expect(money.history).toHaveLength(1);
    expect(money.history[0]).toMatchObject({
      ...said,
      raisedCents: null,
      raisedNotKnown: null,
      gifts: null,
      smallDonors: null,
      outside: [],
      outsideNone: null,
    });
    expect(periodOf(money)).toMatchObject({
      ...said,
      groups: [],
      raised: null,
      ieNone: null,
      noCommitteeMoney: null,
    });
  });

  it('committee money at zero prints no committee money', async () => {
    await turnFundingOn(testApp);
    const person = await fundedPerson({ committeeMoneyCents: 0, typeBreakdown: [] });
    const period = periodOf(await moneyOf(person.person.id));
    expect(period.noCommitteeMoney).toEqual({
      template: 'money.no_committee_money',
      values: { cycle: 2026 },
    });
    expect(period.typeBreakdown).toBeNull();
    const key = fundingNoneKey(person.person.sourceKey, 'federal', 2026, 'no_committee_money');
    expect(period.noneReportTargets.committeeMoney).toEqual({
      targetType: 'funding_none',
      targetKey: key,
    });
    expect(period.noneItemUrls.committeeMoney).toBe(
      `/c/${person.person.slug}/funding?none=no_committee_money&cycle=2026`,
    );
  });

  it('under 5% prints no breakdown and at 5% the lead line and one row per stored kind', async () => {
    await turnFundingOn(testApp);
    const kinds = [
      { fec_kind: 'pac_labor', cents: 12_000_000 },
      { fec_kind: 'party', cents: 8_000_000 },
    ];
    const under = await fundedPerson({ committeeMoneyCents: 19_999_999, typeBreakdown: kinds });
    const at = await fundedPerson({ committeeMoneyCents: 20_000_000, typeBreakdown: kinds });
    const below = periodOf(await moneyOf(under.person.id));
    expect(below.typeBreakdown).toBeNull();
    expect(below.typeBreakdownRows).toEqual([]);
    const from = periodOf(await moneyOf(at.person.id));
    expect(from.typeBreakdown).toEqual({
      template: 'money.type_breakdown',
      values: { committeeCents: 20_000_000, cycle: 2026 },
    });
    expect(from.typeBreakdownRows).toEqual([
      {
        template: 'money.type_breakdown_row',
        values: { kind: 'pac_labor', amountCents: 12_000_000 },
      },
      { template: 'money.type_breakdown_row', values: { kind: 'party', amountCents: 8_000_000 } },
    ]);
  });

  it('a reported none line reads under review', async () => {
    await turnFundingOn(testApp);
    const person = w.people.gottheimer.person;
    const before = periodOf(await moneyOf(person.id));
    expect(before.ieNone).toEqual({
      template: 'money.ie_none',
      values: { name: 'Josh Gottheimer', through: '2026-10-14' },
    });
    const key = fundingNoneKey(person.sourceKey, 'federal', 2026, 'ie_none');
    expect(before.noneReportTargets.ie).toEqual({ targetType: 'funding_none', targetKey: key });
    expect(before.noneItemUrls.ie).toBe('/c/josh-gottheimer/funding?none=ie_none&cycle=2026');
    await insertRecordHold(testApp.deps.db, {
      targetType: 'funding_none',
      targetKey: key,
      targetId: null,
      personId: person.id,
    });
    const after = periodOf(await moneyOf(person.id));
    expect(after.ieNone).toEqual({ template: 'money.under_review', values: {} });
    expect(after.noneItemUrls.ie).toBeNull();
    expect(after.noneReportTargets.ie).toBeNull();
  });

  it('a covered period with spending not loaded is unchecked', async () => {
    await turnFundingOn(testApp);
    await testApp.deps.db.execute(
      sql`update money_scopes set periods = jsonb_set(periods, '{1,spending_through}', 'null'::jsonb)`,
    );
    const period = periodOf(await moneyOf(w.people.gottheimer.person.id));
    expect(period.ieNone).toEqual({ template: 'money.ie_unchecked', values: {} });
    expect(period.noneItemUrls.ie).toBeNull();
  });

  it('a held row reads under review in place', async () => {
    await turnFundingOn(testApp);
    const row = w.rows.gottheimerEarmarked;
    await insertRecordHold(testApp.deps.db, { targetKey: row.sourceKey, targetId: row.id });
    const earmarked =
      groupOf(periodOf(await moneyOf(w.people.gottheimer.person.id)), 'earmarked')?.rows ?? [];
    expect(earmarked.map((r) => r.key)).toEqual([row.sourceKey, w.rows.gottheimerNorpac.sourceKey]);
    expect(earmarked[0]).toMatchObject({
      underReview: true,
      amountCents: null,
      count: null,
      line: { template: 'money.under_review', values: {} },
      sideLine: null,
      notes: [],
      links: [],
      filerAsOf: null,
    });
    expect(earmarked[1]?.underReview).toBe(false);
  });

  it('a held finance link turns every row it carries under review', async () => {
    await turnFundingOn(testApp);
    const { link, person } = w.people.gottheimer;
    await insertRecordHold(testApp.deps.db, {
      targetType: 'finance_link',
      targetKey: link.sourceKey,
      targetId: link.id,
      personId: person.id,
    });
    const period = periodOf(await moneyOf(person.id));
    const rows = period.groups.flatMap((g) => g.rows);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.underReview && r.line.template === 'money.under_review')).toBe(true);
  });

  it('a withdrawn row is gone', async () => {
    await turnFundingOn(testApp);
    const row = w.rows.gottheimerNorpac;
    await insertRecordOverride(testApp.deps.db, { targetKey: row.sourceKey, targetId: row.id });
    const group = groupOf(periodOf(await moneyOf(w.people.gottheimer.person.id)), 'earmarked');
    expect(group?.rows.map((r) => r.key)).toEqual([w.rows.gottheimerEarmarked.sourceKey]);
    expect(group?.rowCount).toBe(1);
  });

  it('a person with no money rows is not covered', async () => {
    await turnFundingOn(testApp);
    const person = await insertPerson(testApp.deps.db);
    const money = await moneyOf(person.id);
    expect(money).toEqual({
      personId: person.id,
      name: person.name,
      scope: 'federal',
      scopes: ['federal'],
      scopeViews: [
        { scope: 'federal', level: 'federal', name: null, system: 'Federal Election Commission' },
      ],
      coverage: 'not_covered',
      coverageLine: { template: 'money.not_covered', values: {} },
      coverageUrl: null,
      seat: null,
      defaultCycle: null,
      periods: [],
      history: [],
      notShown: null,
      stateSummary: null,
      cash: null,
      asFiled: false,
      stateSiteUrl: null,
      lobbying: [],
      footer: { template: 'money.limits', values: {} },
      itemUrl: `/c/${person.slug}/funding`,
    });
  });

  it('a cycle outside the window is 404', async () => {
    await turnFundingOn(testApp);
    await expectEnvelope(await get(w.people.gottheimer.person.id, '?cycle=2024'), 'not_found');
    expect((await get(w.people.rosen.person.id, '?cycle=2024')).status).toBe(200);
  });

  it('a scope that is not loaded is 404', async () => {
    await turnFundingOn(testApp);
    await insertM16FundingFixture(testApp.deps.db);
    // ZY has no money_scopes row.
    await expectEnvelope(await get(w.people.gottheimer.person.id, '?scope=ZY'), 'not_found');
    await expectEnvelope(await get(w.people.gottheimer.person.id, '?scope=NJ'), 'not_found');
    expect((await get(w.people.gottheimer.person.id, '?scope=federal')).status).toBe(200);
  });

  it('one candidate pending makes the race pending for both', async () => {
    await turnFundingOn(testApp);
    expect((await moneyOf(w.people.massie.person.id)).coverage).toBe('covered');
    await testApp.deps.db.execute(
      sql`update money_person_cycles set coverage = 'race_pending'
          where id = ${w.people.gallrein.cycle.id}::uuid`,
    );
    const massie = await moneyOf(w.people.massie.person.id);
    expect(massie.coverage).toBe('race_pending');
    expect(massie.coverageLine).toEqual({ template: 'money.race_pending', values: {} });
    expect(periodOf(massie).groups).toEqual([]);
  });

  it('a merged person answers the survivor', async () => {
    await turnFundingOn(testApp);
    const merged = await insertPerson(testApp.deps.db, {
      mergedInto: w.people.gottheimer.person.id,
    });
    expect((await moneyOf(merged.id)).personId).toBe(w.people.gottheimer.person.id);
  });

  it('an unreconciled committee is counted on every page', async () => {
    await turnFundingOn(testApp);
    await testApp.deps.db.execute(
      sql`update money_filers set line23_status = 'unreconciled'
          where entity_id = ${w.committees.norpac.id}::uuid`,
    );
    for (const person of [w.people.gottheimer, w.people.wahab]) {
      expect((await moneyOf(person.person.id)).notShown).toEqual({
        template: 'money.not_shown',
        values: { count: 1 },
      });
    }
  });

  it('twenty rows load in the same number of statements as one', async () => {
    await turnFundingOn(testApp);
    const one = await fundedPerson();
    const twenty = await fundedPerson();
    for (let index = 0; index < 20; index += 1) {
      const giver = await newGiver(9_910_000 + index);
      const recipient = (index === 0 ? one : twenty).link.fecCommitteeId ?? '';
      await insertDirect(testApp.deps.db, giver, recipient, 2_000_000 + index, {
        files: [9_910_000 + index],
      });
      if (index === 0) {
        await insertDirect(testApp.deps.db, giver, twenty.link.fecCommitteeId ?? '', 2_000_000, {
          files: [9_910_000],
        });
      }
    }
    // The first request reads the record context, which the next ones take from its cache.
    await moneyOf(one.person.id);
    testApp.resetStatementCount();
    const forOne = periodOf(await moneyOf(one.person.id));
    const oneCount = testApp.statementCount();
    const forTwenty = periodOf(await moneyOf(twenty.person.id));
    expect(groupOf(forOne, 'campaign')?.rowCount).toBe(1);
    expect(groupOf(forTwenty, 'campaign')?.rowCount).toBe(20);
    expect(testApp.statementCount()).toBe(oneCount);
  });
});

describe('GET /v1/people/:id/money, state scopes, Form 3L rows and platform totals', () => {
  let m: M16FundingFixture;

  beforeEach(async () => {
    m = await insertM16FundingFixture(testApp.deps.db);
    await turnFundingOn(testApp);
  });

  function rowsOf(period: MoneyPeriod) {
    return period.groups.flatMap((g) => g.rows);
  }

  it('a person with federal and state rows lists both scopes, federal first, and answers federal by default', async () => {
    const money = await moneyOf(m.federalAndWa.id);
    expect(money.scopes).toEqual(['federal', 'WA']);
    expect(money.scope).toBe('federal');
    expect(money.stateSummary).toBeNull();
    expect(money.asFiled).toBe(false);
    expect(money.stateSiteUrl).toBeNull();
    const wa = await moneyOf(m.federalAndWa.id, '?scope=WA');
    expect(wa.scope).toBe('WA');
    expect(wa.scopes).toEqual(['federal', 'WA']);
  });

  it('state and local scopes carry level, name and system', async () => {
    const money = await moneyOf(m.federalAndWa.id);
    expect(money.scopeViews).toEqual([
      { scope: 'federal', level: 'federal', name: null, system: 'Federal Election Commission' },
      // The state's stored jurisdiction name and the publisher the WA hosts' credit names.
      { scope: 'WA', level: 'state', name: 'Fixture WA', system: m.waAgency },
    ]);
    expect(money.scopeViews.map((v) => v.scope)).toEqual(money.scopes);
  });

  it('a state legislator with only state rows answers the state scope', async () => {
    const money = await moneyOf(m.waLegislator.id);
    expect(money.scopes).toEqual(['WA']);
    expect(money.scope).toBe('WA');
    expect(money.coverage).toBe('covered');
  });

  it('a state scope sends the summary, the rows by reviewed name and the state site', async () => {
    const money = await moneyOf(m.waLegislator.id);
    expect(money.stateSummary).toEqual({
      template: 'money.state_summary',
      values: {
        from: '2025-01-01',
        to: '2026-06-30',
        name: 'Fixture WA Legislator',
        totalCents: 1_000_000,
        agency: m.waAgency,
        orgBp: 5000,
        partyBp: 1000,
        individualsBp: 3000,
        floorCents: 100_000,
      },
    });
    expect(money.stateSiteUrl).toBe('https://data.wa.gov/');
    expect(money.asFiled).toBe(false);
    expect(money.seat).toBeNull();
    expect(money.notShown).toBeNull();
    const state = groupOf(periodOf(money), 'state');
    expect(state?.heading).toBeNull();
    expect(state?.showAll).toBeNull();
    expect(state?.rowCount).toBe(2);
    expect(state?.rows.map((r) => r.key)).toEqual([m.keys.waGuild, m.keys.waBuilders]);
    // Independent spending stands with spending by others, under the same heading as a federal row.
    const others = groupOf(periodOf(money), 'others');
    expect(others?.heading).toEqual({
      template: 'money.others_heading',
      values: { name: 'Fixture WA Legislator' },
    });
    expect(others?.rowCount).toBe(1);
    expect(others?.rows.map((r) => r.key)).toEqual([m.keys.waCouncil]);
    const rows = [...(state?.rows ?? []), ...(others?.rows ?? [])];
    expect(rows.map((r) => r.line)).toEqual([
      {
        template: 'money.state_row',
        values: { entity: 'acme fixture guild', amountCents: 120_000, count: 1 },
      },
      {
        template: 'money.state_row',
        values: { entity: 'Fixture Builders Association', amountCents: 250_000, count: 3 },
      },
      {
        // The window stored is the campaign's own; the spending is kept by election year.
        template: 'money.state_ie_oppose_year',
        values: {
          entity: 'Fixture Voters Council',
          amountCents: 1_500_000,
          name: 'Fixture WA Legislator',
          year: 2026,
        },
      },
    ]);
    expect(rows.every((r) => !r.matchedByName)).toBe(true);
    expect(rows[0]?.recipientCommittee).toEqual({
      fecId: 'FIXTURE-WA-1',
      name: 'Fixture WA Campaign',
    });
    rows.forEach((row, index) => {
      const n = [2, 1, 4][index] ?? 0;
      expect(row.links).toEqual([
        {
          label: { template: 'money.link_state_report', values: { agency: m.waAgency } },
          url: `https://data.wa.gov/fixture-report/${String(n)}`,
          host: 'data.wa.gov',
        },
      ]);
    });
  });

  it('Louisiana rows are marked as matched by name and the scope as filed', async () => {
    const money = await moneyOf(m.laLegislator.id);
    expect(money.scope).toBe('LA');
    expect(money.asFiled).toBe(true);
    const rows = rowsOf(periodOf(money, 2024));
    expect(rows.map((r) => [r.key, r.matchedByName])).toEqual([[m.keys.laRow, true]]);
  });

  it('a scope whose state files no party category sends its plain total', async () => {
    const money = await moneyOf(m.laLegislator.id);
    expect(money.stateSummary).toEqual({
      template: 'money.state_total',
      values: {
        from: '2021-01-01',
        to: '2024-12-31',
        name: 'Fixture LA Legislator',
        totalCents: 800_000,
        agency: m.laAgency,
      },
    });
    expect(money.asFiled).toBe(true);
    expect(money.stateSiteUrl).toBe('https://www.ethics.la.gov/');
    const rows = groupOf(periodOf(money, 2024), 'state')?.rows ?? [];
    expect(rows[0]?.links).toEqual([
      {
        label: { template: 'money.link_state_report', values: { agency: m.laAgency } },
        url: 'https://www.ethics.la.gov/fixture-report/1',
        host: 'www.ethics.la.gov',
      },
    ]);
    const events = testApp.logs.map((l) => l.parsed['event']);
    expect(events).not.toContain('funding.state_agency_unknown');
    expect(events).not.toContain('funding.row_line_missing');
  });

  it('a filed party category of zero prints 0%', async () => {
    await testApp.deps.db.execute(
      sql`update money_person_cycles set type_breakdown = '[{"fec_kind":"party","cents":0}]'::jsonb
          where person_id = ${m.waLegislator.id}::uuid and scope = 'WA' and cycle = 2026`,
    );
    const money = await moneyOf(m.waLegislator.id);
    expect(money.stateSummary).toMatchObject({
      template: 'money.state_summary',
      values: { orgBp: 6000, partyBp: 0, individualsBp: 3000 },
    });
  });

  it('a state row under $1,000 is not listed', async () => {
    const rows = rowsOf(periodOf(await moneyOf(m.waLegislator.id)));
    expect(rows.map((r) => r.key)).not.toContain(m.keys.waSmall);
    expect(JSON.stringify(rows)).not.toContain('Fixture Small Donor');
  });

  it('a state period sends no raised, breakdown, none or not-shown line', async () => {
    const money = await moneyOf(m.waLegislator.id);
    for (const period of money.periods) {
      expect(period).toMatchObject({
        raised: null,
        noCommitteeMoney: null,
        typeBreakdown: null,
        typeBreakdownRows: [],
        registrantTotal: null,
        individualsTotal: null,
        ieNone: null,
        platformTotals: [],
        noneItemUrls: { ie: null, committeeMoney: null },
        noneReportTargets: { ie: null, committeeMoney: null },
      });
      const others = groupOf(period, 'others');
      expect(others).toMatchObject({
        group: 'others',
        heading: { template: 'money.others_heading', values: { name: 'Fixture WA Legislator' } },
        rowCount: period.cycle === 2026 ? 1 : 0,
        showAll: null,
      });
    }
    expect(money.notShown).toBeNull();
    expect(periodOf(money, 2025).groups.map((g) => g.group)).toEqual(['others']);
    expect(periodOf(money).groups.map((g) => g.group)).toEqual(['others', 'state']);
  });

  it('periods come newest first and the default is the newest the campaign reported', async () => {
    const money = await moneyOf(m.waLegislator.id);
    expect(money.periods.map((p) => p.cycle)).toEqual([2026, 2025]);
    expect(money.defaultCycle).toBe(2026);
  });

  it('an odd cycle is accepted for a state scope', async () => {
    const money = await moneyOf(m.waLegislator.id, '?scope=WA&cycle=2025');
    expect(money.periods.map((p) => p.cycle)).toEqual([2025]);
  });

  it('an odd cycle without a state scope is 400', async () => {
    expect(await invalidFields(await get(m.waLegislator.id, '?cycle=2025'))).toEqual(['cycle']);
    expect(await invalidFields(await get(m.waLegislator.id, '?scope=federal&cycle=2025'))).toEqual([
      'cycle',
    ]);
  });

  it('a loaded scope where the person has no rows reads not covered', async () => {
    const money = await moneyOf(m.laLegislator.id, '?scope=WA');
    expect(money).toMatchObject({
      scope: 'WA',
      scopes: ['LA'],
      coverage: 'not_covered',
      coverageLine: { template: 'money.not_covered', values: {} },
      periods: [],
      stateSummary: null,
      asFiled: false,
      stateSiteUrl: 'https://data.wa.gov/',
    });
  });

  it('a held state row reads under review in place', async () => {
    await insertRecordHold(testApp.deps.db, {
      targetKey: m.keys.waBuilders,
      targetId: civicId('money_receipts', m.keys.waBuilders),
    });
    const rows = groupOf(periodOf(await moneyOf(m.waLegislator.id)), 'state')?.rows ?? [];
    expect(rows.map((r) => r.key)).toEqual([m.keys.waGuild, m.keys.waBuilders]);
    expect(rows[1]).toMatchObject({
      underReview: true,
      amountCents: null,
      count: null,
      line: { template: 'money.under_review', values: {} },
      links: [],
    });
    expect(rows[0]?.underReview).toBe(false);
  });

  it('a held state finance link turns its rows under review', async () => {
    await insertRecordHold(testApp.deps.db, {
      targetType: 'finance_link',
      targetKey: m.keys.waLink,
      targetId: civicId('finance_filer_links', m.keys.waLink),
      personId: m.waLegislator.id,
    });
    const rows = rowsOf(periodOf(await moneyOf(m.waLegislator.id)));
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.underReview && r.line.template === 'money.under_review')).toBe(true);
  });

  it('a withdrawn state row is gone', async () => {
    await insertRecordOverride(testApp.deps.db, {
      targetKey: m.keys.waGuild,
      targetId: civicId('money_receipts', m.keys.waGuild),
    });
    const state = groupOf(periodOf(await moneyOf(m.waLegislator.id)), 'state');
    expect(state?.rows.map((r) => r.key)).toEqual([m.keys.waBuilders]);
    expect(state?.rowCount).toBe(1);
  });

  it('Form 3L rows stand in the bundled group with the period and threshold', async () => {
    const period = periodOf(await moneyOf(m.memberF.id));
    const names = period.groups.map((g) => g.group);
    expect(names.at(-1)).toBe('bundled');
    const bundled = groupOf(period, 'bundled');
    expect(bundled?.heading).toBeNull();
    expect(bundled?.rows.map((r) => r.key)).toEqual([m.keys.bundled]);
    expect(bundled?.rows[0]?.line).toEqual({
      template: 'money.bundled',
      values: {
        recipientCommittee: 'FIXTURE MEMBER F CAMPAIGN',
        committee: 'FIXTURE BUNDLER PAC',
        amountCents: 3_000_000,
        periodFrom: '2025-01-01',
        periodTo: '2026-06-30',
        thresholdCents: Math.min(
          FORM3L_THRESHOLD_CENTS_BY_YEAR[2025] ?? Infinity,
          FORM3L_THRESHOLD_CENTS_BY_YEAR[2026] ?? Infinity,
        ),
      },
    });
  });

  it('a Form 3L row links each of its filings', async () => {
    const row = groupOf(periodOf(await moneyOf(m.memberF.id)), 'bundled')?.rows[0];
    expect(row?.links.map((l) => [l.url, l.label.template])).toEqual([
      ['https://docquery.fec.gov/cgi-bin/forms/C99999811/90000101/', 'money.link_form3l'],
      ['https://docquery.fec.gov/cgi-bin/forms/C99999811/90000102/', 'money.link_form3l'],
    ]);
    expect(row?.links[0]?.label.values).toEqual({
      recipientCommittee: 'FIXTURE MEMBER F CAMPAIGN',
      periodFrom: '2025-01-01',
      periodTo: '2025-06-30',
    });
  });

  it("no lobbyists' line is sent although seven are stored", async () => {
    const text = JSON.stringify(await moneyOf(m.memberF.id));
    expect(text).not.toContain('money.bundled_people');
    expect(text).not.toContain('4200000');
  });

  it("a platform entry resting on five or more contributions is one money.platform_total in platformTotals and in no group, and a state period's platformTotals is []", async () => {
    const money = await moneyOf(m.memberF.id);
    const period = periodOf(money);
    expect(period.platformTotals).toEqual([
      {
        template: 'money.platform_total',
        values: {
          platform: 'Fixture Platform One',
          amountCents: 1_250_000,
          cycle: 2026,
        },
      },
      {
        template: 'money.platform_total',
        values: {
          platform: 'FIXTURE PLATFORM TWO',
          amountCents: 300_000,
          cycle: 2026,
        },
      },
    ]);
    const groups = JSON.stringify(period.groups);
    for (const marker of [
      'fec:C99999951',
      'fec:C99999952',
      'Fixture Platform One',
      'FIXTURE PLATFORM TWO',
    ]) {
      expect(groups).not.toContain(marker);
    }
    expect(JSON.stringify(money)).not.toContain('1550000');
    const wa = await moneyOf(m.waLegislator.id, '?scope=WA');
    expect(wa.periods.map((p) => p.platformTotals)).toEqual([[], []]);
  });

  it('a period not covered has no platform totals', async () => {
    await testApp.deps.db.execute(
      sql`update money_person_cycles set coverage = 'race_pending'
          where person_id = ${m.memberF.id}::uuid and scope = 'federal'`,
    );
    expect(periodOf(await moneyOf(m.memberF.id)).platformTotals).toEqual([]);
  });

  it('a person with no platform entry sends empty platform totals', async () => {
    for (const person of Object.values(w.people)) {
      const money = await moneyOf(person.person.id);
      expect(money.periods.every((p) => p.platformTotals.length === 0)).toBe(true);
    }
  });

  it('platform totals add one statement whatever the number of entries', async () => {
    await moneyOf(m.memberF.id);
    await moneyOf(m.memberF.id);
    const two = testApp.statementCount();
    await testApp.deps.db.execute(
      sql`update money_person_cycles
          set platform_totals = '[{"entity_key":"fec:C99999951","amount_cents":1250000,"contribution_count":12}]'::jsonb
          where person_id = ${m.memberF.id}::uuid and scope = 'federal'`,
    );
    const one = await moneyOf(m.memberF.id);
    expect(periodOf(one).platformTotals).toHaveLength(1);
    expect(testApp.statementCount()).toBe(two);
  });

  it('batches state donors and breakdowns across populated and empty covered periods', async () => {
    const db = testApp.deps.db;
    const person = m.waLegislator;
    const account = { state: 'WA', cycle: 2025, filerId: 'FIXTURE-WA-EARLIER' };
    await stateLink(db, person, { ...account, name: 'Fixture Earlier Campaign' });
    await insertMoneyCategoryBreakdown(db, {
      person: { id: person.id, sourceKey: person.key },
      scope: 'WA',
      cycle: 2025,
      withheld: 'few_contributors',
      baseCents: null,
      lines: [],
      smallerCents: null,
      notClassifiedCents: null,
    });
    await moneyOf(person.id);
    await moneyOf(person.id, '?scope=WA&cycle=2026');
    const oneCount = testApp.statementCount();
    const empty = await moneyOf(person.id);
    expect(testApp.statementCount()).toBe(oneCount);
    expect(rowsOf(periodOf(empty, 2025))).toEqual([]);
    expect(periodOf(empty, 2025).sources?.individualsWithheld).toBe('few_contributors');
    expect(periodOf(empty, 2026).sources).toBeNull();

    const key = await stateRow(db, {
      ...account,
      entity: await insertStateDonor(db, 'WA', 'fixture-earlier-donor'),
      channel: 'state_direct',
      cents: 150_000,
      count: 1,
      url: 'https://data.wa.gov/fixture-report/25',
    });
    const both = await moneyOf(person.id);
    expect(testApp.statementCount()).toBe(oneCount);
    expect(rowsOf(periodOf(both, 2025)).map((r) => r.key)).toEqual([key]);
    expect(periodOf(both, 2026)).toEqual(periodOf(empty, 2026));
  });

  it('twenty state rows load in the same number of statements as one', async () => {
    const db = testApp.deps.db;
    // One row: the LA legislator. Twenty: the same LA period with nineteen more donors.
    await moneyOf(m.laLegislator.id);
    await moneyOf(m.laLegislator.id);
    const oneCount = testApp.statementCount();
    for (let index = 0; index < 19; index += 1) {
      const slug = `fixture-la-donor-${String(index)}`;
      const entity = await insertStateDonor(db, 'LA', slug);
      await insertStateRow(
        db,
        entity,
        `https://www.ethics.la.gov/fixture-report/${String(10 + index)}`,
      );
    }
    const money = await moneyOf(m.laLegislator.id);
    expect(groupOf(periodOf(money, 2024), 'state')?.rowCount).toBe(20);
    expect(testApp.statementCount()).toBe(oneCount);
  });
});

async function insertStateDonor(db: TestApp['deps']['db'], state: string, slug: string) {
  return insertDonorEntity(db, {
    sourceKey: `state:${state}:${slug}`,
    kind: 'organisation',
    entityType: 'state_donor',
    scope: state,
    fecCommitteeId: null,
    nameAsFiled: `FIXTURE ${slug.toUpperCase()}`,
  });
}

/** A name-matched LA state_direct row of $1,500 through the LA legislator's link. */
async function insertStateRow(
  db: TestApp['deps']['db'],
  entity: { id: string; sourceKey: string },
  url: string,
) {
  await insertMoneyReceipt(db, {
    entity: { id: entity.id, sourceKey: entity.sourceKey, fecCommitteeId: null },
    sourceKey: `LA:2024:FIXTURE-LA-1:${entity.sourceKey}:state_direct`,
    scope: 'LA',
    cycle: 2024,
    channel: 'state_direct',
    committeeId: null,
    recipientCommitteeId: null,
    stateFilerId: 'FIXTURE-LA-1',
    recipientKind: 'campaign',
    amountNetCents: 150_000,
    grossCents: 150_000,
    builtFrom: 'state_file',
    sourceFiles: null,
    sourceUrl: url,
    matchedByName: true,
  });
}

describe('GET /v1/people/:id/money, local scopes', () => {
  let m: M16FundingFixture;

  /** A local money scope of one window year, on the fixture host. */
  async function localScope(scope: string): Promise<void> {
    await insertMoneyScope(testApp.deps.db, {
      scope,
      windowRule: 'latest_campaign',
      ruleM: null,
      topicLinesLive: false,
      topicsMatchedOn: null,
      officialHosts: ['fixture.example'],
      stateSiteUrl: 'https://fixture.example/search',
      totalsAsFiled: false,
      cycles: [2025],
      currentCycle: 2025,
      periods: [{ cycle: 2025, summary_through: null, spending_through: null }],
    });
  }

  /** A person's period of a state or local scope, with no committee link. */
  async function scopeCycle(
    person: { id: string; sourceKey: string },
    scope: string,
    cycle: number,
  ): Promise<void> {
    await insertMoneyPersonCycle(testApp.deps.db, {
      person,
      scope,
      cycle,
      windowFirstCycle: cycle,
      windowFrom: `${String(cycle - 1)}-01-01`,
      windowTo: `${String(cycle)}-12-31`,
      candidateIdsChecked: true,
    });
  }

  beforeEach(async () => {
    m = await insertM16FundingFixture(testApp.deps.db);
    await turnFundingOn(testApp);
    // WA-SEA sorts between WA and ZZ by code, so the order proves states come before locals.
    await localScope('ZZ-TOWN');
    await localScope('WA-SEA');
  });

  it('scope=ZZ-TOWN is answered and listed after the state scopes', async () => {
    const person = { id: m.federalAndWa.id, sourceKey: m.federalAndWa.key };
    await scopeCycle(person, 'ZZ', 2024);
    await scopeCycle(person, 'ZZ-TOWN', 2025);
    await scopeCycle(person, 'WA-SEA', 2025);
    const money = await moneyOf(m.federalAndWa.id);
    expect(money.scopes).toEqual(['federal', 'WA', 'ZZ', 'WA-SEA', 'ZZ-TOWN']);
    expect(money.scope).toBe('federal');
    // A local scope stores no name, so none is sent; a host no credit covers names no system.
    expect(money.scopeViews.slice(2)).toEqual([
      { scope: 'ZZ', level: 'state', name: 'Fixture ZZ', system: null },
      { scope: 'WA-SEA', level: 'local', name: null, system: null },
      { scope: 'ZZ-TOWN', level: 'local', name: null, system: null },
    ]);
    const local = await moneyOf(m.federalAndWa.id, '?scope=ZZ-TOWN');
    expect(local.scope).toBe('ZZ-TOWN');
    expect(local.scopes).toEqual(money.scopes);
    expect(local.stateSiteUrl).toBe('https://fixture.example/search');
    // A local scope's period year may be odd, as a state's may.
    const odd = await moneyOf(m.federalAndWa.id, '?scope=ZZ-TOWN&cycle=2025');
    expect(odd.scope).toBe('ZZ-TOWN');
  });

  it('a person with only local periods answers the first local scope by default', async () => {
    const row = await insertPerson(testApp.deps.db, {
      name: 'Fixture Local Person',
      slug: 'fixture-local-person',
    });
    const person = { id: row.id, sourceKey: row.sourceKey };
    await scopeCycle(person, 'ZZ-TOWN', 2025);
    await scopeCycle(person, 'WA-SEA', 2025);
    const money = await moneyOf(row.id);
    expect(money.scopes).toEqual(['WA-SEA', 'ZZ-TOWN']);
    expect(money.scope).toBe('WA-SEA');
  });

  it('scope=zz-town is 400', async () => {
    for (const scope of ['zz-town', 'ZZ-', 'ZZ-T', 'ZZ-TOWNSHIPS', 'ZZ_TOWN']) {
      expect(await invalidFields(await get(m.federalAndWa.id, `?scope=${scope}`))).toEqual([
        'scope',
      ]);
    }
  });
});
