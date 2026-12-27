import type { Db } from '@citizenrun/db';
import { moneySpendingLines, moneySpendingPayees, personLinks } from '@citizenrun/db/records';
import {
  insertDonorCategory,
  insertDonorEntity,
  insertMoneyCategoryBreakdown,
  insertMoneyFiler,
  insertMoneyPersonCycle,
  insertMoneyReceipt,
  insertMoneyScope,
  insertOffice,
  insertPerson,
  insertRecordHold,
} from '@citizenrun/db/testing';
import { CommitteeDetailSchema, newId } from '@citizenrun/shared';
import type { PersonMoney } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { amountsInPage, waysToWorkOut } from '../../testing/few-people.ts';
import { buildWinLineMoney, buildWinPathMoney } from '../offices/win-path-money.ts';
import { resetRecordContextCache, resolveRecordContext } from '../records/context.ts';
import { insertM16FundingFixture } from './testing/m16-funding-fixture.ts';
import { earlyInMinute, okBody } from './testing/routes.ts';
import {
  WORKED_CYCLE,
  insertCampaignLink,
  insertFundedPerson,
  insertGiver,
  insertWorkedExamples,
  turnFundingOn,
} from './testing/worked-examples.ts';
import { trackRecordFunding } from './track-record.ts';

// INV-75 on whole answers: every money answer and page keeps to the five rule. Every name, id and
// amount is a fixture value.

const PRINCIPAL = 'C99077001';
const AUTHORISED = 'C99077002';

/** What fewer than five people were paid in one purpose, beside an organisation. */
const FEW_PAID = 11_701;
/** What fewer than five people gave as itemised gifts, and small-donor money of too few. */
const FEW_GAVE = 1_234_567;
const FEW_SMALL = 40_013;

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
});

type Line = {
  purpose: string;
  cents: number;
  payees?: ReadonlyArray<{ name: string; cents: number }>;
  people?: number | 'few';
};

/** The stored spending lines and payees of one filer in the worked cycle. */
async function insertSpent(
  filer: { committee: string } | { state: string; filerId: string },
  lines: readonly Line[],
  summaryCents: number | null = null,
): Promise<void> {
  const federal = 'committee' in filer;
  const scope = federal ? 'federal' : filer.state;
  const id = federal ? filer.committee : filer.filerId;
  const sourceUrl = federal
    ? `https://www.fec.gov/data/disbursements/?committee_id=${id}`
    : 'https://www.pdc.wa.gov/fixture-report';
  const itemised = lines.reduce((sum, l) => sum + l.cents, 0);
  const checkedAt = new Date('2026-10-01T00:00:00.000Z');
  for (const l of lines) {
    const lineKey = `${scope}:${String(WORKED_CYCLE)}:${id}:spend:${l.purpose}`;
    await db.insert(moneySpendingLines).values({
      id: newId(),
      sourceKey: lineKey,
      scope,
      cycle: WORKED_CYCLE,
      filerKind: federal ? 'fec_committee' : 'state_filer',
      fecCommitteeId: federal ? id : null,
      stateFilerId: federal ? null : id,
      purpose: l.purpose,
      basis: 'filed_code',
      amountCents: l.cents,
      count: 7,
      filerItemisedCents: itemised,
      secondSourceCents: summaryCents,
      secondSourceUrl: summaryCents === null ? null : sourceUrl,
      totalsAgreement: summaryCents === null ? 'no_second_source' : 'agrees',
      builtFrom: federal ? 'bulk_oppexp' : 'state_file',
      through: '2026-06-30',
      sourceUrl,
      sourceFiles: federal ? [] : null,
      checkedAt,
      individualPayeesCents: typeof l.people === 'number' ? l.people : null,
      individualPayeesFew: l.people === 'few',
    });
    for (const payee of l.payees ?? []) {
      await db.insert(moneySpendingPayees).values({
        id: newId(),
        sourceKey: `${lineKey}:payee:${payee.name}`,
        lineSourceKey: lineKey,
        scope,
        cycle: WORKED_CYCLE,
        purpose: l.purpose,
        payeeName: payee.name,
        payeeEntity: 'ORG',
        amountCents: payee.cents,
        count: 1,
        latestDate: '2026-06-01',
        sourceUrl,
        checkedAt,
      });
    }
  }
}

const TRAVEL: Line = {
  purpose: 'travel',
  cents: 50_003 + FEW_PAID,
  payees: [{ name: 'Fixture Air Lines', cents: 50_003 }],
  people: 'few',
};
const EVENTS: Line = {
  purpose: 'events',
  cents: 90_019,
  payees: [{ name: 'Fixture Hall', cents: 20_021 }],
  people: 69_998,
};
const STAFF: Line = {
  purpose: 'administrative',
  cents: 700_109,
  payees: [{ name: 'Fixture Offices', cents: 100_207 }],
  people: 599_902,
};
const MAIL: Line = {
  purpose: 'materials',
  cents: 149_333,
  payees: [{ name: 'Fixture Print Shop', cents: 149_333 }],
};

type Funded = Awaited<ReturnType<typeof insertFundedPerson>>;

/** What the officeholder gave and lent the campaign. */
const OWN = { given: 3_000_017, lent: 1_100_033 };

/** A federal officeholder whose total is the sum of its parts, each part given or left out. */
async function funded(
  gave: {
    itemised: number;
    small: number;
    committees: number;
    few: boolean;
    own?: typeof OWN;
  },
  slug = 'fixture-funded',
): Promise<Funded> {
  const person = await insertFundedPerson(db, {
    name: 'Fixture Funded',
    slug,
    campaign: {
      fecId: PRINCIPAL,
      name: 'FIXTURE FOR HOUSE',
      candidateId: 'H9ZZ07701',
      group: 'house',
    },
    cycle: {
      totalReceiptsCents:
        gave.itemised +
        gave.small +
        gave.committees +
        (gave.own?.given ?? 0) +
        (gave.own?.lent ?? 0),
      committeeMoneyCents: gave.committees,
      typeBreakdown: [{ fec_kind: 'pac_corporation', cents: gave.committees }],
      individualItemisedCents: gave.itemised,
      individualUnitemisedCents: gave.small,
      candidateContributionsCents: gave.own?.given ?? 0,
      candidateLoansCents: gave.own?.lent ?? 0,
      candidateIds: ['H9ZZ07701'],
    },
  });
  if (gave.few) {
    await insertMoneyCategoryBreakdown(db, {
      person: person.ref,
      withheld: 'few_contributors',
      baseCents: null,
      lines: [],
      smallerCents: null,
      notClassifiedCents: null,
    });
  }
  return person;
}

/** Every answer and page that shows a federal officeholder's money, by name. */
async function answersOf(p: Funded): Promise<Record<string, unknown>> {
  const now = testApp.deps.clock.now();
  resetRecordContextCache();
  const ctx = await resolveRecordContext(testApp.deps, now);
  const holder = {
    personId: p.person.id,
    slug: p.person.slug,
    name: p.person.name,
    cashOnHandCents: null,
    cashAsOf: null,
  };
  const office = {
    officeId: p.officeId,
    state: 'ZZ',
    officeTypeId: 'us-house',
    level: 'federal' as const,
    moneyScope: 'federal',
    publicPage: false,
    now,
  };
  const page = async (path: string) => {
    const response = await testApp.request.get(path, { client: null });
    expect(response.status, path).toBe(200);
    return amountsInPage(await response.text());
  };
  const answers = {
    person: await okBody(await testApp.request.get(`/v1/people/${p.person.id}/money`)),
    office: await buildWinPathMoney(testApp.deps, { ...office, holdersUpNext: [holder] }),
    officeList: [
      ...(
        await buildWinLineMoney(testApp.deps, {
          offices: [{ ...office, group: 'us-house', holder }],
          publicPage: false,
          now,
        } as unknown as Parameters<typeof buildWinLineMoney>[1])
      ).values(),
    ],
    comparison: [...(await trackRecordFunding(db, ctx, [p.person.id])).values()],
    fundingPage: await page(`/c/${p.person.slug}/funding`),
    personPage: await page(`/c/${p.person.slug}`),
  };
  // Each shows the money at all: the test would pass on an answer that says nothing.
  expect(JSON.stringify(answers.office)).toContain('"status":"known"');
  expect(JSON.stringify(answers.officeList)).toContain('totalReceiptsCents');
  expect(JSON.stringify(answers.comparison)).toContain('"status":"known"');
  return answers;
}

function expectNothingToWorkOut(
  answers: Record<string, unknown>,
  secrets: Record<string, number>,
): void {
  for (const [name, answer] of Object.entries(answers)) {
    expect(waysToWorkOut(answer, secrets), name).toEqual([]);
  }
  expect(waysToWorkOut(Object.values(answers), secrets), 'all answers together').toEqual([]);
}

describe('what fewer than five people were paid', () => {
  beforeEach(async () => {
    await insertWorkedExamples(db);
    await turnFundingOn(testApp);
  });

  it("is in no federal answer, and money moved to the person's own committee is not spent", async () => {
    const p = await funded({
      itemised: 90_000_001,
      small: 9_000_007,
      committees: 7_000_003,
      few: false,
    });
    await insertCampaignLink(db, p.ref, {
      fecId: AUTHORISED,
      name: 'Fixture Victory, Inc.',
      candidateId: 'H9ZZ07701',
      group: 'house',
      designation: 'A',
    });
    await insertSpent(
      { committee: PRINCIPAL },
      [
        TRAVEL,
        EVENTS,
        STAFF,
        MAIL,
        {
          // Filed under the category of transfers: only one payee is a committee of the person.
          purpose: 'transfers',
          cents: 459_093,
          payees: [
            { name: 'FIXTURE VICTORY INC', cents: 300_029 },
            { name: 'Fixture State Party', cents: 159_064 },
          ],
        },
        {
          // The paying committee names itself as the payee: the money left all the same.
          purpose: 'donations',
          cents: 37_143,
          payees: [
            { name: 'Fixture for House', cents: 7_101 },
            { name: 'Fixture Food Bank', cents: 30_042 },
          ],
        },
      ],
      3_300_000,
    );
    const answers = await answersOf(p);
    expectNothingToWorkOut(answers, { 'people paid for travel': FEW_PAID });

    const [period] = (answers.person as { periods: unknown[] }).periods as Array<{
      ownSpending: {
        totalCents: number;
        lines: Array<{ purpose: string; cents: number }>;
        joined: { purposes: string[]; cents: number };
        notItemised: { values: { cents: number } };
      };
      spending: {
        purposes: Array<{ purpose: string }>;
        people: { values: { amountCents: number } } | null;
      };
    }>;
    const spent = TRAVEL.cents + EVENTS.cents + STAFF.cents + MAIL.cents + 159_064 + 37_143;
    expect(period?.ownSpending.totalCents).toBe(spent);
    expect(period?.ownSpending.lines.map((l) => [l.purpose, l.cents])).toEqual([
      ['administrative', 700_109],
      ['transfers', 159_064],
      ['materials', 149_333],
      ['donations', 37_143],
    ]);
    expect(period?.ownSpending.joined).toMatchObject({
      purposes: ['events', 'travel'],
      cents: TRAVEL.cents + EVENTS.cents,
    });
    // What the filer reports without an entry is as filed, moved money included.
    expect(period?.ownSpending.notItemised.values.cents).toBe(3_300_000 - spent - 300_029);
    // Everyone paid together: what the total leaves beside the organisations (D-1146).
    expect(period?.spending.people?.values.amountCents).toBe(69_998 + 599_902 + FEW_PAID);
    const paid = JSON.stringify(period?.spending);
    expect(paid).not.toContain('VICTORY');
    expect(paid).toContain('Fixture State Party');
    expect(paid).toContain('Fixture for House');
  });

  it.each([
    // 5,003 cents of the staff's line went to a payee the stored rows do not name.
    ['a payee was left out', [TRAVEL, EVENTS, { ...STAFF, cents: STAFF.cents + 5_003 }]],
    // The line with few people names no organisation: it may be one whose names were left out.
    ['a line names nobody', [{ ...TRAVEL, payees: [] }, EVENTS, STAFF]],
    [
      'a payee is stored without its sum',
      [
        {
          ...TRAVEL,
          payees: [
            { name: 'Fixture Air Lines', cents: 50_003 },
            { name: 'Fixture Rail', cents: 0 },
          ],
        },
        EVENTS,
        STAFF,
      ],
    ],
  ])('no sum of the people is given where %s', async (_case, lines) => {
    const p = await funded({
      itemised: 90_000_001,
      small: 9_000_007,
      committees: 7_000_003,
      few: false,
    });
    await insertSpent({ committee: PRINCIPAL }, lines);
    const { person } = await answersOf(p);
    const [period] = (
      person as { periods: Array<{ ownSpending: unknown; spending: { people: unknown } }> }
    ).periods;
    expect(period?.ownSpending).not.toBeNull();
    expect(period?.spending.people).toBeNull();
  });

  it('is in no answer where no purpose paid five people', async () => {
    const p = await funded({
      itemised: 90_000_001,
      small: 9_000_007,
      committees: 7_000_003,
      few: false,
    });
    await insertSpent({ committee: PRINCIPAL }, [TRAVEL, MAIL]);
    const answers = await answersOf(p);
    expectNothingToWorkOut(answers, { 'people paid for travel': FEW_PAID });
    const [period] = (
      answers.person as { periods: Array<{ ownSpending: unknown; spending: unknown }> }
    ).periods;
    expect(period?.ownSpending).toBeNull();
    expect(JSON.stringify(period?.spending)).toContain('Fixture Air Lines');
  });
});

describe('what fewer than five people gave', () => {
  beforeEach(async () => {
    await insertWorkedExamples(db);
    await turnFundingOn(testApp);
  });

  it('is in no answer when it is the itemised gifts', async () => {
    const p = await funded({
      itemised: FEW_GAVE,
      small: 2_222_333,
      committees: 5_000_011,
      few: true,
    });
    expectNothingToWorkOut(await answersOf(p), {
      'itemised gifts': FEW_GAVE,
    });
  });

  it("is not told apart when the small-donor money is a few people's too", async () => {
    const p = await funded({
      itemised: FEW_GAVE,
      small: FEW_SMALL,
      committees: 5_000_011,
      few: true,
    });
    const answers = await answersOf(p);
    expectNothingToWorkOut(answers, {
      'itemised gifts': FEW_GAVE,
      'small gifts': FEW_SMALL,
    });
    // The committees' money stays: the listed committees give the same (D-1146).
    expect(JSON.stringify(answers.office)).toContain('5000011');
  });

  it("is in no answer beside the person's own money and the campaign's cash", async () => {
    // With small donors enough to be five people, the two together stand and neither alone.
    for (const [small, ownShown] of [
      [2_222_333, true],
      [FEW_SMALL, false],
    ] as const) {
      const p = await funded(
        { itemised: FEW_GAVE, small, committees: 5_000_011, few: true, own: OWN },
        `fixture-own-${String(small)}`,
      );
      await db.execute(
        sql`update officeholders set cash_on_hand_cents = 4400057, cash_as_of = '2026-06-30',
              cash_source_url = 'https://www.fec.gov/data/candidate/H9ZZ07701/'
            where person_id = ${p.person.id}::uuid`,
      );
      const answers = await answersOf(p);
      const said = JSON.stringify(answers.person);
      expect(said).toContain('"cents":4400057');
      expect(said.includes(`"givenCents":${String(OWN.given)}`)).toBe(ownShown);
      expectNothingToWorkOut(answers, {
        'itemised gifts': FEW_GAVE,
        ...(ownShown ? {} : { 'small gifts': FEW_SMALL }),
      });
    }
  });

  it('is in no answer beside a little interest', async () => {
    const p = await funded({
      itemised: FEW_GAVE,
      small: 2_222_333,
      committees: 5_000_011,
      few: true,
    });
    await db.execute(
      sql`update money_person_cycles set total_receipts_cents = total_receipts_cents + 1200
          where person_id = ${p.person.id}::uuid`,
    );
    const answers = await answersOf(p);
    // Not to the cent, and not to the $12 of interest either.
    expectNothingToWorkOut(answers, {
      'itemised gifts': FEW_GAVE,
      'itemised gifts and the interest': FEW_GAVE + 1200,
    });
  });

  it('is in no answer when it is the small-donor money alone', async () => {
    const p = await funded({
      itemised: 90_000_001,
      small: FEW_SMALL,
      committees: 5_000_011,
      few: false,
    });
    expectNothingToWorkOut(await answersOf(p), { 'small gifts': FEW_SMALL });
  });

  it('is not between the same gifts summed to two days', async () => {
    const p = await funded({
      itemised: 5_000_107,
      small: 2_222_333,
      committees: 7_000_003,
      few: false,
    });
    await db.execute(
      sql`update money_person_cycles
          set gift_donor_count = 10, gift_count = 10, gift_cents = ${5_000_100 - FEW_PAID * 10 + 7},
              gift_median_cents = 300000, gift_through = '2026-06-30', through = '2026-09-30'
          where person_id = ${p.person.id}::uuid`,
    );
    const answers = await answersOf(p);
    const text = JSON.stringify(answers);
    expect(text).toContain('5000107');
    expect(text).not.toContain('averageCents');
    expect(text).not.toContain('"averageGiftCents":4');
  });
});

describe('what two people gave after the summary', () => {
  /** Two late donors' gifts: in the sum of the listed gifts, and not yet in the campaign's summary. */
  const LATE = 660_013;
  const ITEMISED = 12_000_019;
  const HEALTH = 5_000_111;

  beforeEach(async () => {
    await insertWorkedExamples(db);
    await turnFundingOn(testApp);
    await insertDonorCategory(db, { code: 'naics-62', sort: 10 });
  });

  /** Sixty people's gifts by industry, more than five in each: nothing is withheld. */
  async function grouped(
    slug: string,
    o: { base: number; second?: number | null; itemised?: number | null; giftCents?: number },
  ) {
    const p = await funded(
      { itemised: ITEMISED, small: 9_000_007, committees: 5_000_011, few: false },
      slug,
    );
    if (o.itemised === null) {
      await db.execute(
        sql`update money_person_cycles set individual_itemised_cents = null
            where person_id = ${p.person.id}::uuid`,
      );
    }
    if (o.giftCents !== undefined) {
      await db.execute(
        sql`update money_person_cycles
            set gift_donor_count = 60, gift_count = 100, gift_cents = ${o.giftCents}::bigint,
                gift_median_cents = 100000, gift_through = through
            where person_id = ${p.person.id}::uuid`,
      );
    }
    const second = o.second === undefined ? ITEMISED : o.second;
    await insertMoneyCategoryBreakdown(db, {
      person: p.ref,
      baseCents: o.base,
      lines: [{ code: 'naics-62', cents: HEALTH }],
      smallerCents: 1_000_003,
      notClassifiedCents: o.base - HEALTH - 1_000_003,
      agreement: second === null ? 'no_second_source' : 'conflict',
      secondSourceCents: second,
    });
    return { p, answers: await answersOf(p) };
  }

  const sourcesIn = (answers: Record<string, unknown>) =>
    (answers['person'] as PersonMoney).periods[0];

  it.each([
    ["the campaign's own summary", 'summary', { base: ITEMISED + LATE }],
    ['a summary that says more', 'more', { base: ITEMISED - LATE }],
    [
      'the gift figures alone',
      'gifts',
      { base: ITEMISED + 90_000_000 + LATE, giftCents: ITEMISED + 90_000_000, second: null },
    ],
    [
      'the second source alone',
      'second',
      { base: ITEMISED + 90_000_000 + LATE, second: ITEMISED + 90_000_000 },
    ],
    ['what the total leaves', 'rest', { base: ITEMISED + LATE, second: null, itemised: null }],
  ])('is not between the listed gifts and %s', async (_other, slug, o) => {
    const { answers } = await grouped(`fixture-late-${slug}`, o);
    expectNothingToWorkOut(answers, { "the late donors' gifts": LATE });
    const period = sourcesIn(answers);
    const individuals = period?.sources?.individuals;
    // Shares only: with an amount, a share of the same group would give the sum back.
    expect(individuals).toMatchObject({
      baseCents: null,
      lines: [{ cents: null }],
      smallerCents: null,
      notClassifiedCents: null,
      secondSourceCents: null,
    });
    expect(individuals?.lines[0]?.shareBp).toBe(Math.round((HEALTH / o.base) * 10_000));
    expect(JSON.stringify(period?.sourceLines)).not.toMatch(/cents/i);
    expect(period?.sourceLines?.groups.map((g) => g.code)).toEqual([
      'naics-62',
      'smaller',
      'not_classified',
    ]);
    const said = JSON.stringify(answers);
    for (const cents of [o.base, HEALTH, 1_000_003, o.base - HEALTH - 1_000_003]) {
      expect(said).not.toContain(String(cents));
    }
  });

  it('both sums stand where more than a few people must be between them, or nobody is', async () => {
    const far = sourcesIn((await grouped('fixture-far', { base: ITEMISED + 9_000_000 })).answers);
    expect(far?.sources?.individuals?.baseCents).toBe(ITEMISED + 9_000_000);
    expect(far?.sourceLines?.basis).toEqual({
      template: 'money.sources_two_sums',
      values: { listedCents: ITEMISED + 9_000_000, reportedCents: ITEMISED },
    });
    const same = sourcesIn((await grouped('fixture-same', { base: ITEMISED })).answers);
    expect(same?.sources?.individuals?.baseCents).toBe(ITEMISED);
    expect(same?.sourceLines?.basis).toBeNull();
    expect(same?.sourceLines?.lines.map((l) => l.template)).toEqual(['money.sources_classified']);
  });

  it('keeps the shares, and says no amount, where the small-donor money is of too few', async () => {
    const p = await funded({
      itemised: ITEMISED,
      small: FEW_SMALL,
      committees: 5_000_011,
      few: false,
    });
    await insertMoneyCategoryBreakdown(db, {
      person: p.ref,
      baseCents: ITEMISED,
      lines: [{ code: 'naics-62', cents: HEALTH }],
      smallerCents: null,
      notClassifiedCents: ITEMISED - HEALTH,
    });
    const answers = await answersOf(p);
    expectNothingToWorkOut(answers, { 'small gifts': FEW_SMALL });
    const period = sourcesIn(answers);
    expect(period?.sources?.individuals).toMatchObject({ baseCents: null });
    expect(period?.sourceLines).not.toBeNull();
  });

  describe('what was passed on to the campaign', () => {
    /** Two people's gifts straight to the campaign, beside a platform and a committee. */
    const DIRECT = 910_007;
    const PLATFORM = 30_000_077;
    const EARMARKED = 4_000_129;

    async function passedOn(
      slug: string,
      o: { direct: number; platform: number; earmarked: number; giftsLess?: number },
    ) {
      const itemised = o.direct + o.platform + o.earmarked;
      const p = await funded(
        // The gift figures may stand alone: then the summary is of far more.
        {
          itemised: itemised + (o.giftsLess ?? 0),
          small: 9_000_007,
          committees: 5_000_011,
          few: false,
        },
        slug,
      );
      const platform = await insertDonorEntity(db, {
        fecCommitteeId: `C9907710${String(nextPlatform)}`,
        nameAsFiled: 'FIXTURE PAY',
        displayName: 'Fixture Pay',
        displayNameOn: '2026-10-01',
        isPlatform: true,
        platformBasis: 'recipient_count',
      });
      nextPlatform += 1;
      const conduit = await insertGiver(db, {
        fecId: `C9907720${String(nextPlatform)}`,
        name: 'Fixture Pass PAC',
        type: 'Q',
      });
      const totals = JSON.stringify([
        { entity_key: platform.sourceKey, amount_cents: o.platform, contribution_count: 1_000 },
      ]);
      await db.execute(
        sql`update money_person_cycles
            set platform_totals = case when ${o.platform}::bigint = 0 then '[]'::jsonb
                                       else ${totals}::jsonb end,
                gift_donor_count = 60, gift_count = 100, gift_cents = ${itemised}::bigint,
                gift_median_cents = 100000, gift_through = through
            where person_id = ${p.person.id}::uuid`,
      );
      if (o.earmarked > 0) {
        await insertMoneyReceipt(db, {
          entity: {
            id: conduit.id,
            sourceKey: conduit.sourceKey,
            fecCommitteeId: conduit.fecCommitteeId,
          },
          recipientCommitteeId: PRINCIPAL,
          recipientKind: 'campaign',
          cycle: WORKED_CYCLE,
          channel: 'earmarked_through',
          amountNetCents: o.earmarked,
          grossCents: o.earmarked,
          count: 40,
          countKind: 'contributions',
          builtFrom: 'raw_filing',
          earmarkText: true,
        });
      }
      const rows = await okBody(
        await testApp.request.get(
          `/v1/people/${p.person.id}/money/rows?cycle=${String(WORKED_CYCLE)}&channel=earmarked_through&recipientKind=campaign`,
        ),
      );
      const answers = { ...(await answersOf(p)), rows };
      const period = sourcesIn(answers);
      const committee = CommitteeDetailSchema.parse(
        await okBody(await testApp.request.get(`/v1/committees/${conduit.fecCommitteeId ?? ''}`)),
      );
      return {
        answers,
        committee,
        said: JSON.stringify(answers),
        platforms: period?.platformTotals.length,
        row: period?.groups.find((g) => g.group === 'earmarked')?.rows[0],
        listed: (rows as { items: unknown[] }).items[0],
      };
    }
    let nextPlatform = 1;

    it('leaves the platform out where two people gave directly', async () => {
      const { answers, said, platforms, row } = await passedOn('fixture-through-platform', {
        direct: DIRECT,
        platform: PLATFORM,
        earmarked: EARMARKED,
      });
      expect(platforms).toBe(0);
      expect(said).not.toContain(String(PLATFORM));
      expect(said).not.toContain('platform_total');
      // The committee's own row leaves the platform's gifts with the two people's.
      expect(row?.amountCents).toBe(EARMARKED);
      expectNothingToWorkOut(answers, { 'the direct gifts': DIRECT });
    });

    it('gives the platform and the committee where many people gave directly', async () => {
      const { said, platforms, row, listed } = await passedOn('fixture-many-direct', {
        direct: 40_000_003,
        platform: PLATFORM,
        earmarked: EARMARKED,
      });
      expect(platforms).toBe(1);
      expect(said).toContain('money.platform_total_gifts');
      expect(row?.amountCents).toBe(EARMARKED);
      expect(listed).toEqual(row);
    });

    it('gives a passed-on row without its amount where that alone leaves the two', async () => {
      const { answers, committee, said, row, listed } = await passedOn(
        'fixture-through-committee',
        { direct: DIRECT, platform: 0, earmarked: 14_000_129 },
      );
      // Nor does the page of the committee that passed them on add them up.
      expect(committee.shownTotals).toEqual([]);
      expect(JSON.stringify(committee)).not.toContain('14000129');
      expect(row).toMatchObject({
        amountCents: null,
        count: null,
        smallGroup: false,
        sideLine: null,
        line: { template: 'money.earmarked_withheld' },
        links: [{ host: 'www.fec.gov' }],
      });
      // The list of every row says no more than the period.
      expect(listed).toEqual(row);
      expect(said).not.toContain('14000129');
      expectNothingToWorkOut(answers, { 'the direct gifts': DIRECT });
    });

    it('reads the sum behind the gift figures as well as the summary', async () => {
      const { platforms, said } = await passedOn('fixture-gifts-alone', {
        direct: DIRECT,
        platform: PLATFORM,
        earmarked: 0,
        giftsLess: 90_000_000,
      });
      expect(said).toContain('averageCents');
      expect(platforms).toBe(0);
    });
  });

  it("is not between a person's page and the page of one of their two committees", async () => {
    const p = await funded({
      itemised: ITEMISED,
      small: 9_000_007,
      committees: 5_000_011,
      few: false,
    });
    await insertCampaignLink(db, p.ref, {
      fecId: AUTHORISED,
      name: 'Fixture Victory, Inc.',
      candidateId: 'H9ZZ07701',
      group: 'house',
      designation: 'A',
    });
    const entity = await insertGiver(db, {
      fecId: PRINCIPAL,
      name: 'Fixture for House',
      type: 'Q', // a kind that has a page by its size; one of type H has it by a topic
    });
    const amounts = (base: number) => ({
      baseCents: base,
      lines: [{ code: 'naics-62', cents: HEALTH }],
      smallerCents: null,
      notClassifiedCents: base - HEALTH,
    });
    await insertMoneyCategoryBreakdown(db, { person: p.ref, ...amounts(ITEMISED) });
    // The late donors gave to the other committee.
    await insertMoneyCategoryBreakdown(db, {
      entity: { id: entity.id, sourceKey: entity.sourceKey, fecCommitteeId: PRINCIPAL },
      ...amounts(ITEMISED - LATE),
    });
    const committee = CommitteeDetailSchema.parse(
      await okBody(await testApp.request.get(`/v1/committees/${PRINCIPAL}`)),
    );
    expect(committee.sources).toEqual([]);
    expect(committee.sourceLines).toEqual([]);
    // The page says whose campaign committee it is, so that nothing seems to be missing.
    expect(committee.campaignOf).toEqual({ name: p.person.name, slug: p.person.slug });
    const answers = { ...(await answersOf(p)), committee };
    expect(sourcesIn(answers)?.sources?.individuals?.baseCents).toBe(ITEMISED);
    expectNothingToWorkOut(answers, { "the late donors' gifts": LATE });
    // A link that is looked into names no one, and brings no source back.
    const [link] = await personLinks(db, p.person.id, 'federal', [WORKED_CYCLE]).then((links) =>
      links.filter((each) => each.fecCommitteeId === PRINCIPAL && each.linkKind === 'campaign'),
    );
    if (link === undefined) {
      throw new Error('the campaign link is missing');
    }
    await insertRecordHold(db, {
      targetType: 'finance_link',
      targetKey: link.sourceKey,
      personId: p.person.id,
    });
    const held = CommitteeDetailSchema.parse(
      await okBody(await testApp.request.get(`/v1/committees/${PRINCIPAL}`)),
    );
    expect(held.campaignOf).toBeNull();
    expect(held.sources).toEqual([]);
  });

  it("is not between a super PAC's listed gifts and its receipts from individuals", async () => {
    const entity = await insertGiver(db, {
      fecId: 'C99077009',
      name: 'Fixture Forward Fund',
      type: 'O',
    });
    await insertMoneyFiler(db, {
      entity: { id: entity.id, sourceKey: entity.sourceKey, fecCommitteeId: 'C99077009' },
      receiptsCents: 40_000_037,
      receiptsIndividualsCents: ITEMISED,
      receiptsOrgsCents: 28_000_018,
      receiptsIndividualContributors: 5,
    });
    await insertMoneyCategoryBreakdown(db, {
      entity: { id: entity.id, sourceKey: entity.sourceKey, fecCommitteeId: 'C99077009' },
      // No limit holds these gifts: two people may be behind any difference.
      baseCents: ITEMISED + 90_000_000,
      lines: [{ code: 'naics-62', cents: HEALTH }],
      smallerCents: null,
      notClassifiedCents: ITEMISED + 90_000_000 - HEALTH,
    });
    const page = CommitteeDetailSchema.parse(
      await okBody(await testApp.request.get('/v1/committees/C99077009')),
    );
    expect(page.facts.map((f) => f.line.template)).toContain('money.receipts_mix');
    expect(page.sources[0]?.individuals).toMatchObject({
      baseCents: null,
      lines: [{ cents: null }],
    });
    expect(JSON.stringify(page.sourceLines)).not.toMatch(/cents/i);
    expect(page.sourceLines?.[0]?.individuals?.groups).toHaveLength(2);
  });
});

describe("what a list says of a person's money", () => {
  const FEW = { itemised: FEW_GAVE, small: 2_222_333, committees: 5_000_011, few: true };

  beforeEach(async () => {
    await insertWorkedExamples(db);
    await turnFundingOn(testApp);
  });

  /** The money half of the person's track record, and the status of the office's own block. */
  async function saidOf(personId: string, officeId = newId(), slug = 'fixture') {
    resetRecordContextCache();
    const now = testApp.deps.clock.now();
    const ctx = await resolveRecordContext(testApp.deps, now);
    const block = await buildWinPathMoney(testApp.deps, {
      officeId,
      state: 'ZZ',
      officeTypeId: 'us-house',
      level: 'federal',
      moneyScope: 'federal',
      publicPage: false,
      now,
      holdersUpNext: [{ personId, slug, name: 'Fixture', cashOnHandCents: null, cashAsOf: null }],
    });
    const track = (await trackRecordFunding(db, ctx, [personId])).get(personId);
    return { status: track?.status, period: track?.period, block: block.status };
  }

  it('gifts of too few people: the total stands, and only what they gave is left out', async () => {
    const p = await funded(FEW);
    const said = await saidOf(p.person.id, p.officeId);
    expect([said.status, said.block]).toEqual(['known', 'known']);
    expect(said.period).toMatchObject({
      raisedCents: FEW.itemised + FEW.small + FEW.committees,
      smallDonorShareBp: null,
      giftCount: null,
      averageGiftCents: null,
    });
  });

  it('figures held while a report is looked into: nothing is said, too few givers or not', async () => {
    for (const few of [false, true]) {
      const p = await funded({ ...FEW, few }, `fixture-held-${String(few)}`);
      await insertRecordHold(db, {
        targetType: 'finance_link',
        targetKey: p.link.sourceKey,
        personId: p.person.id,
      });
      expect(await saidOf(p.person.id, p.officeId), String(few)).toEqual({
        status: 'off',
        period: null,
        block: 'not_shown',
      });
    }
  });

  it('a source that is switched off: nothing is said, too few givers or not', async () => {
    const row = await insertPerson(db, { name: 'Fixture Filer' });
    const person = { id: row.id, sourceKey: row.sourceKey };
    const seat = await insertOffice(db, { state: 'WA', officeTypeId: 'state-senate' });
    // Funding shows for nobody until the federal source is loaded: only a state's is on file here.
    await insertMoneyScope(db, {
      scope: 'WA',
      officialHosts: ['money.example.test'],
      stateSiteUrl: 'https://money.example.test/',
      windowRule: 'latest_campaign',
      ruleM: null,
      cycles: [WORKED_CYCLE],
      currentCycle: WORKED_CYCLE,
    });
    await insertMoneyPersonCycle(db, {
      person,
      scope: 'WA',
      cycle: WORKED_CYCLE,
      officeId: seat.id,
      coverage: 'covered',
      campaignReportFiled: true,
      windowFrom: '2023-01-01',
      windowTo: '2026-12-31',
      totalReceiptsCents: FEW_GAVE,
      individualItemisedCents: FEW_GAVE,
    });
    await insertMoneyCategoryBreakdown(db, {
      person,
      scope: 'WA',
      withheld: 'few_contributors',
      baseCents: null,
      lines: [],
      smallerCents: null,
      notClassifiedCents: null,
    });
    expect((await saidOf(person.id)).status).toBe('known');
    await db.execute(sql`delete from money_scopes where scope = 'federal'`);
    expect(await saidOf(person.id)).toMatchObject({ status: 'off', period: null });
  });

  it('nothing on file: not known', async () => {
    const nobody = await insertPerson(db, { name: 'Fixture Newcomer' });
    expect(await saidOf(nobody.id)).toEqual({
      status: 'not_known',
      period: null,
      block: 'not_known',
    });
  });
});

describe('a state campaign and a committee', () => {
  it('a state period whose givers nobody counted keeps a small sum to itself', async () => {
    const m = await insertM16FundingFixture(db);
    await turnFundingOn(testApp);
    await insertMoneyCategoryBreakdown(db, {
      person: { id: m.waLegislator.id, sourceKey: m.waLegislator.key },
      scope: 'WA',
      cycle: WORKED_CYCLE,
      withheld: 'no_count',
      baseCents: null,
      lines: [],
      smallerCents: null,
      notClassifiedCents: null,
    });
    const itemisedAt = async (cents: number, donors: number | null) => {
      await db.execute(
        sql`update money_person_cycles
            set total_receipts_cents = 9000011 + ${cents}::bigint, committee_money_cents = 5000011,
                individual_itemised_cents = ${cents}::bigint, individual_unitemised_cents = null,
                small_donor_cents = null,
                gift_donor_count = ${donors}::int, gift_count = ${donors}::int,
                gift_cents = ${donors === null ? null : cents}::bigint,
                gift_median_cents = ${donors === null ? null : 1000}::bigint,
                gift_through = ${donors === null ? null : '2026-06-30'}::date
            where person_id = ${m.waLegislator.id}::uuid and cycle = ${WORKED_CYCLE}`,
      );
      return JSON.stringify(
        await okBody(await testApp.request.get(`/v1/people/${m.waLegislator.id}/money?scope=WA`)),
      );
    };
    // A state answer gives the individuals' part of the total as a share.
    const few = await itemisedAt(FEW_GAVE, null);
    expect(few).toContain(String(9_000_011 + FEW_GAVE));
    expect(few).not.toContain('individualsBp');
    expect(few).not.toContain(String(FEW_GAVE));
    expect(await itemisedAt(FEW_GAVE, 5)).toContain('individualsBp');
    expect(await itemisedAt(2_800_001, null)).toContain('individualsBp');
  });

  it("a state's two sums of the same gifts are not both given where a few people may part them", async () => {
    const m = await insertM16FundingFixture(db);
    await turnFundingOn(testApp);
    const checkAt = async (second: number) => {
      await db.execute(
        sql`update money_person_cycles
            set total_receipts_cents = 90000001, second_source_cents = ${second}::bigint,
                second_source_url = 'https://www.pdc.wa.gov/fixture-summary',
                totals_agreement = 'conflict'
            where person_id = ${m.waLegislator.id}::uuid and cycle = ${WORKED_CYCLE}`,
      );
      const money = (await okBody(
        await testApp.request.get(`/v1/people/${m.waLegislator.id}/money?scope=WA`),
      )) as PersonMoney;
      return money.periods.find((each) => each.cycle === WORKED_CYCLE)?.totalsCheck;
    };
    const near = await checkAt(90_000_001 + FEW_GAVE);
    expect(near).toMatchObject({
      agreement: 'conflict',
      secondSourceCents: null,
      line: { template: 'money.totals_conflict_small' },
    });
    expect(JSON.stringify(near)).not.toContain(String(90_000_001 + FEW_GAVE));
    expect(await checkAt(99_000_001)).toMatchObject({
      secondSourceCents: 99_000_001,
      line: { template: 'money.totals_conflict' },
    });
  });

  it("a state answer gives nothing of a few people's away", async () => {
    const m = await insertM16FundingFixture(db);
    await turnFundingOn(testApp);
    await insertSpent({ state: 'WA', filerId: 'FIXTURE-WA-1' }, [TRAVEL, EVENTS, STAFF, MAIL]);
    await insertMoneyCategoryBreakdown(db, {
      person: { id: m.waLegislator.id, sourceKey: m.waLegislator.key },
      scope: 'WA',
      cycle: WORKED_CYCLE,
      withheld: 'few_contributors',
      baseCents: null,
      lines: [],
      smallerCents: null,
      notClassifiedCents: null,
    });
    await db.execute(
      sql`update money_person_cycles
          set total_receipts_cents = 5000011 + ${FEW_GAVE}::bigint, committee_money_cents = 5000011,
              type_breakdown = '[{"fec_kind":"party","cents":1000003}]'::jsonb,
              individual_itemised_cents = ${FEW_GAVE}::bigint
          where person_id = ${m.waLegislator.id}::uuid and cycle = ${WORKED_CYCLE}`,
    );
    const money = await okBody(
      await testApp.request.get(`/v1/people/${m.waLegislator.id}/money?scope=WA`),
    );
    expect(JSON.stringify(money)).toContain('"joined":{');
    expect(
      waysToWorkOut(money, { 'people paid for travel': FEW_PAID, 'itemised gifts': FEW_GAVE }),
    ).toEqual([]);
  });

  it("a committee's page gives no share of a total that a few people's gifts are the rest of", async () => {
    const w = await insertWorkedExamples(db);
    await turnFundingOn(testApp);
    const factOf = async () => {
      const body = (await okBody(await testApp.request.get('/v1/committees/C99000003'))) as {
        facts: Array<{ line: { template: string; values: Record<string, unknown> } }>;
      };
      return body.facts.map((f) => f.line).find((l) => l.template.startsWith('money.funded'));
    };
    expect((await factOf())?.values).toHaveProperty('shareBp');
    // Fewer than five contributors are stored as no count and no amount.
    const givers = (cents: number | null, count: number | null) =>
      db.execute(
        sql`update money_filers
            set receipts_orgs_cents = 5000000000, receipts_individuals_cents = ${cents}::bigint,
                receipts_individual_contributors = ${count}::int
            where entity_id = ${w.committees.udp.id}::uuid`,
      );
    await givers(null, null);
    const few = await factOf();
    expect(few?.template).toBe('money.funded_amount');
    expect(few?.values).not.toHaveProperty('shareBp');
    const page = await testApp.request.get('/committees/C99000003', { client: null });
    expect(page.status).toBe(200);
    expect(await page.text()).not.toMatch(/of its receipts|shareBp/);
    await givers(1_000_000_000, 5);
    expect((await factOf())?.template).toBe('money.funded');
  });
});
