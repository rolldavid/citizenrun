import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, test } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { amountToken, formatMoney, moneyRowId } from './helpers/funding.ts';
import { setSampleMoney } from './helpers/record.ts';

// Money with real answers, for a seed that carries none: a made-up person, a made-up committee and
// made-up amounts, which the server's own money tests use too. A row under review and one that was
// taken back never reach the page. With a money folder in the seed funding.spec.ts walks the real one.

const { committee, funding, person } = SELECTORS;

const ROOT = resolve(import.meta.dirname, '../../../..');
const MONEY_MANIFEST = resolve(ROOT, 'packages/db/src/seed/sample-bundle/money/manifest.json');
const COMMITTEE = { id: 'C99997000', name: 'Zqxmoney Fixture Committee' } as const;
/** What the committee gave, what it passed on and what it spent against the person, each. */
const CENTS = 987_654_321;
const HELD_CENTS = 2_468_013;
const TAKEN_BACK_CENTS = 1_357_913;
/** The server keeps its switches for 30 seconds. */
const SWITCHED_MS = 45_000;

function registerJourney(): void {
  let slug = '';
  test.beforeAll(() => {
    ({ slug } = setSampleMoney('on'));
  });
  test.afterAll(() => {
    setSampleMoney('off');
  });

  test('the money of a person, from their page to the committee it came from', async ({ page }) => {
    test.setTimeout(120_000);
    const money = page.getByTestId(person.part.id('money'));
    await expect(async () => {
      await page.goto(`/c/${slug}`);
      await expect(money).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: SWITCHED_MS });
    const served = await (await page.request.get(`/c/${slug}`)).text();
    expect(served).not.toContain(COMMITTEE.name);
    expect(amountToken(CENTS).test(served)).toBe(false);

    await money.click();
    const section = page.getByTestId(funding.section).first();
    const given = page.getByTestId(moneyRowId('campaign', 0));
    await expect(given).toContainText(COMMITTEE.name);
    await expect(given).toContainText(formatMoney(CENTS));
    for (const cents of [HELD_CENTS, TAKEN_BACK_CENTS]) {
      await expect(section).not.toContainText(amountToken(cents));
    }
    await expectNoA11yViolations(page);

    await given.click();
    await page.getByTestId(funding.sheetCommittee).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/committees/${COMMITTEE.id}`);
    await expect(page.getByTestId(committee.screen)).toContainText(COMMITTEE.name);
    await expectNoA11yViolations(page);
  });
}

if (!existsSync(MONEY_MANIFEST)) registerJourney();
