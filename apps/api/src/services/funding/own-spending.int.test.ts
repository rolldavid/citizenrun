import type { Db } from '@citizenrun/db';
import { moneySpendingLines } from '@citizenrun/db/records';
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
