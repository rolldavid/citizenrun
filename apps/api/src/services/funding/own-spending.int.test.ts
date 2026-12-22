import type { Db } from '@citizenrun/db';
import { moneySpendingLines, moneySpendingPayees } from '@citizenrun/db/records';
import type { NewMoneySpendingLineRow } from '@citizenrun/db/records';
import { PersonMoneySchema, newId } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { earlyInMinute, okBody } from './testing/routes.ts';
import {
  WORKED_CYCLE,
  insertCampaignLink,
  insertFederalScope,
  insertFundedPerson,
  turnFundingOn,
} from './testing/worked-examples.ts';

// E-FND-01's `ownSpending` (D-942 O-O): what a person's own campaign committees spent in a period,
// from fixture spending lines of made-up committees C990300nn; no real filing.

const PRINCIPAL = 'C99030001';
const AUTHORISED = 'C99030002';
const LEADERSHIP = 'C99030003';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  await insertFederalScope(testApp.deps.db);
  await turnFundingOn(testApp);
});

function disbursements(committee: string): string {
  return `https://www.fec.gov/data/disbursements/?committee_id=${committee}&two_year_transaction_period=${String(WORKED_CYCLE)}`;
}

async function insertLine(
  db: Db,
  committee: string,
  purpose: string,
  overrides: Partial<NewMoneySpendingLineRow>,
): Promise<void> {
  await db.insert(moneySpendingLines).values({
    id: newId(),
    sourceKey: `fec:${String(WORKED_CYCLE)}:${committee}:spend:${purpose}`,
    scope: 'federal',
    cycle: WORKED_CYCLE,
    filerKind: 'fec_committee',
    fecCommitteeId: committee,
    stateFilerId: null,
    purpose,
    basis: purpose === 'not_categorised' ? 'none' : 'filed_code',
    amountCents: 0,
    count: 1,
    filerItemisedCents: 0,
    secondSourceCents: null,
    secondSourceUrl: null,
    totalsAgreement: 'no_second_source',
    builtFrom: 'bulk_oppexp',
    through: '2026-09-30',
    sourceUrl: disbursements(committee),
    sourceFiles: [9_903_001],
    checkedAt: new Date('2026-10-01T00:00:00.000Z'),
    individualPayeesCents: null,
    individualPayeesFew: false,
    ...overrides,
  });
}

/** An organisation payee of one stored spending line; every name here is a fixture name. */
async function insertPayee(
  db: Db,
  committee: string,
  purpose: string,
  payee: { name: string; cents: number; count: number; latest: string },
): Promise<void> {
  await db.insert(moneySpendingPayees).values({
    id: newId(),
    sourceKey: `fec:${String(WORKED_CYCLE)}:${committee}:payee:${purpose}:${payee.name}`,
    lineSourceKey: `fec:${String(WORKED_CYCLE)}:${committee}:spend:${purpose}`,
    scope: 'federal',
    cycle: WORKED_CYCLE,
    purpose,
    payeeName: payee.name,
    payeeEntity: 'ORG',
    amountCents: payee.cents,
    count: payee.count,
    latestDate: payee.latest,
    sourceUrl: disbursements(committee),
    checkedAt: new Date('2026-10-01T00:00:00.000Z'),
  });
}

async function fundedPerson(slug: string, fecId: string) {
  return insertFundedPerson(testApp.deps.db, {
    name: `Fixture ${slug}`,
    slug,
    campaign: { fecId, name: 'FIXTURE CAMPAIGN', candidateId: 'H9ZZ03001', group: 'house' },
  });
}

async function moneyOf(personId: string) {
  return PersonMoneySchema.parse(
    await okBody(await testApp.request.get(`/v1/people/${personId}/money`)),
  );
}

describe("a period's own spending", () => {
  it("ownSpending sums a period's two campaign committees and is null for a person with no line", async () => {
    const db = testApp.deps.db;
    const funded = await fundedPerson('fixture-spender', PRINCIPAL);
    await insertCampaignLink(db, funded.ref, {
      fecId: AUTHORISED,
      name: 'FIXTURE AUTHORISED COMMITTEE',
      candidateId: 'H9ZZ03001',
      group: 'house',
      designation: 'A',
    });
    const other = await fundedPerson('fixture-quiet', 'C99030009');
    // The principal committee: 1,250,000 itemised against a summary of 1,500,000.
    const principal = {
      filerItemisedCents: 1_250_000,
      secondSourceCents: 1_500_000,
      secondSourceUrl: `https://www.fec.gov/data/committee/${PRINCIPAL}/?cycle=2026`,
      totalsAgreement: 'agrees',
    };
    await insertLine(db, PRINCIPAL, 'advertising', {
      ...principal,
      amountCents: 1_200_000,
      count: 3,
    });
    await insertLine(db, PRINCIPAL, 'travel', { ...principal, amountCents: 50_000, count: 2 });
    // The authorised committee: no summary figure.
    await insertLine(db, AUTHORISED, 'advertising', {
      amountCents: 300_000,
      count: 1,
      filerItemisedCents: 300_000,
      through: '2026-10-10',
    });
    // A committee the person has no campaign link to is never read.
    await insertLine(db, LEADERSHIP, 'polling', {
      amountCents: 9_000_000,
      filerItemisedCents: 9_000_000,
    });

    const money = await moneyOf(funded.person.id);
    const own = money.periods[0]?.ownSpending;
    expect(own?.totalCents).toBe(1_550_000);
    expect(own?.secondSourceCents).toBeNull();
    expect(own?.agreement).toBe('no_second_source');
    expect(own?.notItemised).toBeNull();
    expect(own?.conflict).toBeNull();
    expect(own?.heading).toEqual({
      template: 'money.own_spending_heading',
      values: { name: 'Fixture fixture-spender', cycle: WORKED_CYCLE, totalCents: 1_550_000 },
    });
    expect(own?.lines.map((l) => [l.purpose, l.cents, l.count, l.basis])).toEqual([
      ['advertising', 1_500_000, 4, 'filed_code'],
      ['travel', 50_000, 2, 'filed_code'],
    ]);
    expect(own?.through).toBe('2026-10-10');
    expect(own?.links.map((l) => l.url)).toEqual([
      disbursements(PRINCIPAL),
      disbursements(AUTHORISED),
    ]);
    expect(own?.links.every((l) => l.host === 'www.fec.gov')).toBe(true);
    // Spending is its own field, in no group (L-29).
    const groupTemplates = money.periods.flatMap((p) => p.groups.flatMap((g) => g.rows));
    expect(JSON.stringify(groupTemplates)).not.toContain('own_spending');

    const quiet = await moneyOf(other.person.id);
    expect(quiet.periods.length).toBeGreaterThan(0);
    expect(quiet.periods.every((p) => p.ownSpending === null)).toBe(true);
  });

  it('spending is never added to raised', async () => {
    const db = testApp.deps.db;
    const funded = await fundedPerson('fixture-raiser', PRINCIPAL);
    const before = await moneyOf(funded.person.id);
    await insertLine(db, PRINCIPAL, 'advertising', {
      amountCents: 2_000_000,
      filerItemisedCents: 2_000_000,
    });
    const after = await moneyOf(funded.person.id);
    const [was] = before.periods;
    const [now] = after.periods;
    expect(was?.ownSpending).toBeNull();
    expect(now?.ownSpending?.totalCents).toBe(2_000_000);
    expect(now?.raised).toEqual(was?.raised);
    expect(now?.raised?.values.totalCents).toBe(funded.cycle.totalReceiptsCents);
    expect(now?.groups).toEqual(was?.groups);
    expect(now?.individualsTotal).toEqual(was?.individualsTotal);
  });
});

describe("a period's payees", () => {
  it('spending rows name organisations only, people as one total', async () => {
    const db = testApp.deps.db;
    const funded = await fundedPerson('fixture-payer', PRINCIPAL);
    await insertCampaignLink(db, funded.ref, {
      fecId: AUTHORISED,
      name: 'FIXTURE AUTHORISED COMMITTEE',
      candidateId: 'H9ZZ03001',
      group: 'house',
      designation: 'A',
    });
    await insertLine(db, PRINCIPAL, 'advertising', {
      amountCents: 900_000,
      count: 4,
      filerItemisedCents: 1_000_000,
      individualPayeesCents: 100_000,
    });
    await insertLine(db, PRINCIPAL, 'travel', {
      amountCents: 60_000,
      count: 2,
      filerItemisedCents: 1_000_000,
      // Under five people paid: stored as few, so no amount (D-414 rule 6).
      individualPayeesFew: true,
    });
    await insertLine(db, AUTHORISED, 'advertising', {
      amountCents: 300_000,
      count: 1,
      filerItemisedCents: 300_000,
      individualPayeesCents: 25_000,
    });
    await insertPayee(db, PRINCIPAL, 'advertising', {
      name: 'Fixture Media Group',
      cents: 500_000,
      count: 2,
      latest: '2026-08-01',
    });
    await insertPayee(db, PRINCIPAL, 'advertising', {
      name: 'Fixture Print Shop',
      cents: 300_000,
      count: 1,
      latest: '2026-07-01',
    });
    // The same organisation paid by the second committee joins its row of the same purpose.
    await insertPayee(db, AUTHORISED, 'advertising', {
      name: 'Fixture Print Shop',
      cents: 300_000,
      count: 1,
      latest: '2026-09-15',
    });
    await insertPayee(db, PRINCIPAL, 'travel', {
      name: 'Fixture Air Lines',
      cents: 60_000,
      count: 2,
      latest: '2026-06-01',
    });
    // A payee of a committee the person has no link to is never read.
    await insertLine(db, LEADERSHIP, 'polling', {
      amountCents: 70_000,
      filerItemisedCents: 70_000,
    });
    await insertPayee(db, LEADERSHIP, 'polling', {
      name: 'Fixture Pollster',
      cents: 70_000,
      count: 1,
      latest: '2026-05-01',
    });

    const spending = (await moneyOf(funded.person.id)).periods[0]?.spending;
    expect(spending?.heading).toEqual({ template: 'money.spend_heading', values: {} });
    expect(spending?.purposes.map((p) => p.purpose)).toEqual(['advertising', 'travel']);
    const [advertising, travel] = spending?.purposes ?? [];
    expect(advertising?.total).toEqual({
      template: 'money.spend_purpose_total',
      values: { purpose: 'advertising', amountCents: 1_100_000 },
    });
    expect(advertising?.rows.map((r) => r.line)).toEqual([
      {
        template: 'money.spend_row',
        values: {
          payee: 'Fixture Print Shop',
          amountCents: 600_000,
          purpose: 'advertising',
          date: '2026-09-15',
        },
      },
      {
        template: 'money.spend_row',
        values: {
          payee: 'Fixture Media Group',
          amountCents: 500_000,
          purpose: 'advertising',
          date: '2026-08-01',
        },
      },
    ]);
    expect(advertising?.rows[0]?.links.map((l) => [l.label.template, l.url])).toEqual([
      ['money.link_spend_report', disbursements(PRINCIPAL)],
      ['money.link_spend_report', disbursements(AUTHORISED)],
    ]);
    expect(travel?.rows).toHaveLength(1);
    // The people paid are one total of the stored amounts; a line stored as few adds nothing.
    expect(spending?.people).toEqual({
      template: 'money.spend_people',
      values: { amountCents: 125_000 },
    });
    expect(JSON.stringify(spending)).not.toContain('Fixture Pollster');
  });

  it('no payee and no stored people total sends no spending block', async () => {
    const db = testApp.deps.db;
    const funded = await fundedPerson('fixture-no-payees', PRINCIPAL);
    await insertLine(db, PRINCIPAL, 'advertising', {
      amountCents: 900_000,
      filerItemisedCents: 900_000,
    });
    const period = (await moneyOf(funded.person.id)).periods[0];
    expect(period?.ownSpending?.totalCents).toBe(900_000);
    expect(period?.spending).toBeNull();
  });
});
