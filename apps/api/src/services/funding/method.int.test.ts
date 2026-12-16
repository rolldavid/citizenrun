import { insertDonorCategory } from '@citizenrun/db/testing';
import { MoneyMethodSchema } from '@citizenrun/shared';
import type { MoneyMethod } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { earlyInMinute, okBody } from './testing/routes.ts';
import { insertFederalScope, turnFundingOn } from './testing/worked-examples.ts';

// E-FND-04's `donorCategories` (D-946): the published scheme and each scope's split. Fixture
// categories `Fixture category <n>` and fixture shares only.

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  await insertFederalScope(testApp.deps.db);
});

async function methodOf(): Promise<MoneyMethod> {
  return MoneyMethodSchema.parse(await okBody(await testApp.request.get('/v1/money/method')));
}

describe("the method page's donor categories", () => {
  it('the scheme comes in sort order with the federal split', async () => {
    const db = testApp.deps.db;
    await insertDonorCategory(db, { code: 'st-retired', kind: 'status', sort: 900 });
    const first = await insertDonorCategory(db, { code: 'naics-11', sort: 10 });
    await insertDonorCategory(db, { code: 'ig-labor', kind: 'interest_group', sort: 500 });
    const split = [
      {
        cycle: 2026,
        givers: 'individuals',
        rule_bp: 6_000,
        model_bp: 1_000,
        review_bp: 0,
        filed_code_bp: 0,
        not_classified_bp: 3_000,
      },
      {
        cycle: 2026,
        givers: 'committees',
        rule_bp: 0,
        model_bp: 0,
        review_bp: 500,
        filed_code_bp: 7_500,
        not_classified_bp: 2_000,
      },
    ];
    await db.execute(
      sql`update money_scopes set category_split = ${JSON.stringify(split)}::jsonb where scope = 'federal'`,
    );
    await turnFundingOn(testApp);

    const method = await methodOf();
    expect(method.donorCategories?.schemeVersion).toBe('fixture-1');
    expect(method.donorCategories?.categories.map((c) => c.code)).toEqual([
      'naics-11',
      'ig-labor',
      'st-retired',
    ]);
    expect(method.donorCategories?.categories[0]).toEqual({
      code: 'naics-11',
      kind: 'industry',
      name: first.name,
      basisCode: '11',
      basisUrl: 'https://www.census.gov/naics/',
    });
    expect(method.donorCategories?.split).toEqual([
      {
        scope: 'federal',
        cycle: 2026,
        givers: 'individuals',
        ruleBp: 6_000,
        modelBp: 1_000,
        reviewBp: 0,
        filedCodeBp: 0,
        notClassifiedBp: 3_000,
      },
      {
        scope: 'federal',
        cycle: 2026,
        givers: 'committees',
        ruleBp: 0,
        modelBp: 0,
        reviewBp: 500,
        filedCodeBp: 7_500,
        notClassifiedBp: 2_000,
      },
    ]);
  });

  it('no scheme gives null', async () => {
    await turnFundingOn(testApp);
    expect((await methodOf()).donorCategories).toBeNull();
  });
});
