import { officePayYears } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { insertOffice } from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// The pay of an office by year (T-office_pay_years): every period of a year is a row of its own.

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
});

async function payYears(officeId: string) {
  const answer = await testApp.request.get(`/v1/offices/${officeId}`);
  return OfficeDetailSchema.parse(await answer.json()).payYears;
}

const STATED = {
  basis: 'statute',
  sourceUrl: 'https://code.example.test/pay',
  quote: 'The salary is set.',
  checkedAt: new Date('2026-12-01T00:00:00.000Z'),
};

describe('pay by year', () => {
  it('is sent newest first, each period as it is stated and none turned into another', async () => {
    const office = await insertOffice(db);
    const other = await insertOffice(db);
    await db.insert(officePayYears).values([
      { ...STATED, officeId: office.id, year: 2024, period: 'year', amountCents: 4_800_000 },
      { ...STATED, officeId: office.id, year: 2026, period: 'year', amountCents: 5_000_000 },
      { ...STATED, officeId: office.id, year: 2026, period: 'meeting', amountCents: 15_000 },
      { ...STATED, officeId: other.id, year: 2025, period: 'year', amountCents: 1 },
    ]);
    const said = {
      basis: 'statute',
      sourceUrl: STATED.sourceUrl,
      checkedAt: '2026-12-01T00:00:00.000Z',
    };
    expect(await payYears(office.id)).toEqual([
      { ...said, year: 2026, period: 'meeting', amountCents: 15_000 },
      { ...said, year: 2026, period: 'year', amountCents: 5_000_000 },
      { ...said, year: 2024, period: 'year', amountCents: 4_800_000 },
    ]);
  });

  it('is an empty list where no source states a year', async () => {
    expect(await payYears((await insertOffice(db)).id)).toEqual([]);
  });
});
