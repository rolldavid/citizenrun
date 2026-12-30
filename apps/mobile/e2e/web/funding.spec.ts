/// <reference lib="dom" />
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  ErrorEnvelopeSchema,
  MoneyMethodSchema,
  MoneyRowPageSchema,
  PersonMoneySchema,
  RecordReportCreatedSchema,
} from '@citizenrun/shared';
import type { MoneyRow } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, APIResponse, Locator, Page, Response } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { freezeClock } from './helpers/clock.ts';
import {
  FUNDING_USERS,
  FundingFactsSchema,
  amountToken,
  committeeLinkId,
  excludedRowKeys,
  fecLink,
  formatPercent,
  moneyRowId,
  pickFundingPerson,
  resetRunReports,
} from './helpers/funding.ts';
import type { FundingPick, PickedRow } from './helpers/funding.ts';
import { signedInState } from './helpers/session.ts';
import { shot } from './helpers/shot.ts';

// TEST-e2e-funding, steps 1 to 9 of the funding journey on the seeded stack, whose seed loads the
// sample money folder and turns Funding on (D-577 item 3, D-581). Logged out: the section inline
// on an unclaimed person's page, its plain rows, "Show all" in the published order, a committee's page,
// the method's numbers, a claimed person's entry row and an office's pointers. Signed in as the
// project's own seed user: a sourced report that holds its row at once, and a report on another
// host that is refused. Steps 10 and 11 run in the other repository's journey (D-801). Without the
// sample folder the journey is absent, never skipped (00 section 14.8).

const { funding, person, office, committee, method } = SELECTORS;

const MOBILE_DIR = resolve(import.meta.dirname, '../..');
const REPO_ROOT = resolve(MOBILE_DIR, '../..');
/** The committed sample money folder's manifest: without it the journey is not registered. */
const MONEY_MANIFEST = resolve(REPO_ROOT, 'packages/db/src/seed/sample-bundle/money/manifest.json');
/** The seeded stack's facts (TC-33), written at each start of the stack. */
const SEED_FACTS_FILE = resolve(MOBILE_DIR, 'e2e/.stack/seed-facts.json');

/** The selection is paced under funding.read's limit, so the journey's budget is generous. */
const JOURNEY_TIMEOUT_MS = 300_000;
/** The rows of E-FND-02's first page. */
const PAGE_ROWS = 25;
/** A link on a host no report may cite (L-record-hold step 1). */
const OTHER_HOST_LINK = 'https://example.com/fec/report';
/** Words about how the amounts were gathered, which no section says (D-1175). */
const NOTES = /under review|not known yet|source:|checked|how this is counted|report a/i;
/**
 * The campaign's own Donate and Volunteer links and the "I'll help" control of a person's page
 * (06b section 8.1). The journey asserts by these ids that none stands beside the section.
 */
const SOLICITING = {
  donate: 'person.donate',
  volunteer: 'person.volunteer',
  helpButton: 'person.help-button',
} as const;
const OWNER_CHECK = {
  type: 'owner-check',
  description:
    'the sample holds no candidacy (OI-local-fetches): seed step 080-candidates wrote no claim',
} as const;

/** The report ids this test's run sent, and the reads of their answers still under way. */
const runReports = new Set<string>();

/** An operation's path with its one path parameter filled in. */
function pathOf(operationId: string, value: string): string {
  return operationPath(operationId).replace(/\{[^}]+\}/, encodeURIComponent(value));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A count as the catalogs' `number` format words it, as a whole token. */
function numberToken(value: number): RegExp {
  const text = new Intl.NumberFormat('en').format(value);
  return new RegExp(`(?<![\\d,.])${escapeRegExp(text)}(?![\\d,])`);
}

/** Every row the person's answer and the first page of "Show all" hold. */
function everyRow(pick: FundingPick): MoneyRow[] {
  return [
    ...pick.money.periods.flatMap((period) => period.groups.flatMap((group) => group.rows)),
    ...pick.campaignPage,
  ];
}

/** Whether a response answers a request of `method` to the API path given. */
function answers(method: string, path: string) {
  return (response: Response): boolean =>
    response.request().method() === method && new URL(response.url()).pathname === path;
}

/** Opens the money of a person's page and waits for its rows. */
async function openFunding(page: Page, slug: string): Promise<void> {
  await page.goto(`/c/${slug}`);
  await page.getByTestId(person.part.id('money')).click();
  await sectionReady(page);
}

/** Waits until the person's Funding section has drawn its rows, not its loading blocks. */
async function sectionReady(page: Page): Promise<void> {
  await expect(page.getByTestId(funding.section).first()).toBeVisible();
  await expect(page.getByTestId(moneyRowId('campaign', 0))).toBeVisible();
}

/**
 * Opens every row of a group of the person's money on the sheet, and gives its list. A group the page
 * holds whole has no such row: its own card is the list.
 */
async function openGroup(page: Page, group: PickedRow['group']): Promise<Locator> {
  const sheet = page.getByTestId(funding.sheet);
  const onCard = group === 'campaign' || group === 'earmarked';
  const opener = page.getByTestId(
    onCard ? funding.all.id(group) : group === 'others' ? funding.who : funding.detail.id(group),
  );
  if (onCard && (await opener.count()) === 0) {
    return page.getByTestId(funding.group.id(group));
  }
  await opener.click();
  const list = sheet.getByTestId(funding.group.id(group));
  await expect(list).toBeVisible();
  return list;
}

/** Closes the sheet over the money. */
async function closeSheet(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(funding.sheet)).toBeHidden();
}

/** Sends a report of a picked row as the page's account; the app itself has no control for it. */
async function sendReport(page: Page, picked: PickedRow, link: string): Promise<APIResponse> {
  const { targetType, targetKey } = picked.row.reportTarget;
  return page.request.post(operationPath('createRecordReport'), {
    headers: await apiHeaders(page),
    data: { targetType, targetKey, reason: 'wrong_value', sourceUrl: link },
  });
}

/** The row of the person's current answer with the key given. */
async function currentRow(
  request: APIRequestContext,
  pick: FundingPick,
  key: string,
): Promise<MoneyRow | null> {
  const response = await request.get(pathOf('getPersonMoney', pick.person.id));
  expect(response.status(), 'E-FND-01 answers').toBe(200);
  const money = PersonMoneySchema.parse(await response.json());
  const rows = money.periods.flatMap((period) => period.groups.flatMap((group) => group.rows));
  return rows.find((row) => row.key === key) ?? null;
}

function registerJourney(): void {
  test.afterEach(() => {
    const ids = [...runReports];
    runReports.clear();
    resetRunReports(ids);
  });

  test('funding journey', async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(JOURNEY_TIMEOUT_MS);
    const seedUser = FUNDING_USERS[testInfo.project.name];
    if (seedUser === undefined) {
      throw new Error(`The funding journey has no user for project ${testInfo.project.name}`);
    }
    const extraHTTPHeaders = { 'x-real-ip': seedUser.address };
    const facts = FundingFactsSchema.parse(JSON.parse(readFileSync(SEED_FACTS_FILE, 'utf8')));
    const anon = await browser.newContext({ extraHTTPHeaders });
    const user = await browser.newContext({
      extraHTTPHeaders,
      storageState: await signedInState(browser, baseURL, seedUser),
    });
    try {
      const pick = await pickFundingPerson(anon.request, facts, excludedRowKeys(facts));
      const { slug } = pick.person;
      const page = await anon.newPage();
      await freezeClock(page);

      await test.step('1: the section stands behind its row, with nothing of it in the HTML', async () => {
        await openFunding(page, slug);
        for (const id of [...Object.values(SOLICITING), person.fundingEntry]) {
          await expect(page.getByTestId(id), id).toHaveCount(0);
        }
        const served = await anon.request.get(`/c/${slug}`);
        expect(served.status(), 'the page is served').toBe(200);
        const html = await served.text();
        for (const row of everyRow(pick)) {
          for (const name of [row.committee.name, row.committee.nameAsFiled]) {
            expect(html.includes(name), 'no committee name in the HTML').toBe(false);
          }
          if (row.amountCents !== null) {
            expect(amountToken(row.amountCents).test(html), 'no amount in the HTML').toBe(false);
          }
        }
        await expectNoA11yViolations(page);
        await shot(page, 'funding-inline');
      });

      await test.step('2: a row says who gave what, and nothing of where it was read', async () => {
        const section = page.getByTestId(funding.section).first();
        const [first] = pick.campaignPage;
        await expect(section).toContainText(
          first?.committee.name ?? pick.committeeRow.row.committee.name,
        );
        await expect(section).not.toContainText(NOTES);
        const hosts = await section
          .locator('a[href^="http"]')
          .evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute('href') ?? ''));
        expect(hosts, 'no link leaves the app').toEqual([]);
        await shot(page, 'funding-rows');
      });

      await test.step('3: "See all" lists 25 rows in the published order', async () => {
        const answered = page.waitForResponse(
          answers('GET', pathOf('listPersonMoneyRows', pick.person.id)),
        );
        const list = await openGroup(page, 'campaign');
        const response = await answered;
        expect(response.status(), 'E-FND-02 answers').toBe(200);
        const { items } = MoneyRowPageSchema.parse(await response.json());
        expect(items.length, 'E-FND-02 sends its first page').toBe(PAGE_ROWS);
        // A row that is held is not drawn, and the next one has its place.
        const drawn = items.filter((item) => !item.underReview);
        for (const [n, item] of drawn.entries()) {
          await expect(list.getByTestId(moneyRowId('campaign', n))).toContainText(
            item.committee.name,
          );
        }
        await expect(list.getByTestId(moneyRowId('campaign', drawn.length))).toHaveCount(0);
        await expect(list.getByTestId(funding.showMore.id('campaign'))).toBeVisible();
        await expectNoA11yViolations(page);
        await shot(page, 'funding-show-all');
        await closeSheet(page);
      });

      await test.step('4: the committee page is indexed and links no person', async () => {
        const { committeeRow } = pick;
        const { fecId } = committeeRow.row.committee;
        if (fecId === null) {
          throw new Error('The picked committee row has no FEC id');
        }
        const list = await openGroup(page, committeeRow.group);
        const link = list.getByTestId(committeeLinkId(committeeRow.group, committeeRow.index));
        if (await page.getByTestId(funding.sheet).isVisible()) {
          await link.click();
        } else {
          // The page holds the whole group: the committee's own sheet has the way to its page.
          await list.getByTestId(moneyRowId(committeeRow.group, committeeRow.index)).click();
          await page.getByTestId(funding.sheetCommittee).click();
        }
        await expect
          .poll(() => new URL(page.url()).pathname, { message: 'the committee page opens' })
          .toBe(`/committees/${fecId}`);
        const screen = page.getByTestId(committee.screen);
        await expect(screen).toBeVisible();
        // Committee pages are indexed (D-949): no robots meta says noindex, in the page or the HTML.
        await expect(page.locator('head meta[name="robots"][content*="noindex"]')).toHaveCount(0);
        const served = await anon.request.get(`/committees/${fecId}`);
        expect(served.status(), 'E-RWEB-02 answers').toBe(200);
        expect(await served.text()).not.toMatch(/<meta[^>]*name="robots"[^>]*noindex/i);
        await expect(screen.locator('a[href^="/c/"]')).toHaveCount(0);
        await expect(screen.locator('a[href^="/u/"]')).toHaveCount(0);
        await expectNoA11yViolations(page);
        await shot(page, 'funding-committee');
      });

      await test.step('5: the method page keeps its address and its numbers', async () => {
        await page.goto('/how-we-count#money');
        await expect(page.getByTestId(method.section.id('money'))).toBeVisible();
        const answered = await anon.request.get(operationPath('getMoneyMethod'));
        expect(answered.status(), 'E-FND-04 answers').toBe(200);
        const { thresholds, ruleM } = MoneyMethodSchema.parse(await answered.json());
        const numbers = page.getByTestId(method.section.id('numbers'));
        for (const cents of [
          thresholds.rowFloorCents,
          thresholds.shortListDirectMinCents,
          thresholds.shortListSpendingMinCents,
        ]) {
          await expect(numbers).toContainText(amountToken(cents));
        }
        for (const count of [
          thresholds.smallGroup,
          thresholds.medianMinCampaigns,
          thresholds.shortListDirectMax,
        ]) {
          await expect(numbers).toContainText(numberToken(count));
        }
        await expect(numbers).toContainText(formatPercent(thresholds.typeBreakdownMinBp));
        const pages = page.getByTestId(method.section.id('pages'));
        for (const cents of [ruleM.directCents, ruleM.independentCents, ruleM.earmarkedCents]) {
          await expect(pages).toContainText(amountToken(cents));
        }
        await expectNoA11yViolations(page);
        await shot(page, 'funding-method');
      });

      await test.step('6: a claimed person with "I\'ll help" keeps Funding on its own screen', async () => {
        if (facts.claimedPerson === null) {
          testInfo.annotations.push(OWNER_CHECK);
          return;
        }
        const claimed = facts.claimedPerson;
        await page.goto(`/c/${claimed}/funding`);
        await expect(page.getByTestId(funding.screen)).toBeVisible();
        await expect(page.getByTestId(funding.section).first()).toBeVisible();
        await expect(page.getByTestId(SOLICITING.helpButton)).toHaveCount(0);
        await expectNoA11yViolations(page);
        await shot(page, 'funding-claimed');

        await page.goto(`/c/${claimed}`);
        const entry = page.getByTestId(person.fundingEntry);
        await expect(entry).toBeVisible();
        await expect(page.getByTestId(SOLICITING.helpButton)).toBeVisible();
        await expect(page.locator('[data-testid^="funding."]')).toHaveCount(0);
        await expect(entry).not.toContainText(/\$\d/);
        await expectNoA11yViolations(page);
        await shot(page, 'funding-claimed-entry');
      });

      await test.step('7: an office page gives every listed person the same pointer', async () => {
        const officeSlug = facts.fundingOffice;
        expect(officeSlug, 'the seed facts name a House or Senate office').not.toBeNull();
        if (officeSlug === null) {
          return;
        }
        const answered = await anon.request.get(pathOf('getOffice', officeSlug));
        expect(answered.status(), 'E-OFF-01 answers').toBe(200);
        await page.goto(`/office/${officeSlug}`);
        await expect(page.getByTestId(office.now)).toBeVisible();
        // The people are named there; their money is on their own pages.
        await expect(page.locator(`[href$="/funding"]`)).toHaveCount(0);
        await expectNoA11yViolations(page);
        await shot(page, 'funding-office');
      });

      const userPage = await user.newPage();
      await freezeClock(userPage);

      await test.step('8: a held row leaves the page', async () => {
        const { reportRow } = pick;
        await userPage.goto(`/c/${slug}/funding`);
        await sectionReady(userPage);
        const response = await sendReport(userPage, reportRow, fecLink(reportRow.row));
        expect(response.status(), 'E-REC-05 accepts the report').toBe(201);
        const created = RecordReportCreatedSchema.parse(await response.json());
        runReports.add(created.id);
        expect(created.held, 'the row is held at once').toBe(true);
        await userPage.reload();
        await expect(userPage.getByTestId(funding.section).first()).toBeVisible();
        const list = await openGroup(userPage, reportRow.group);
        await expect(list).not.toContainText(reportRow.row.committee.name);
        await expectNoA11yViolations(userPage);
        await shot(userPage, 'funding-held');
      });

      await test.step('9: a report citing another host is refused and holds nothing', async () => {
        const { refusedRow } = pick;
        const response = await sendReport(userPage, refusedRow, OTHER_HOST_LINK);
        expect(response.status(), 'E-REC-05 refuses the report').toBe(422);
        const refused = ErrorEnvelopeSchema.parse(await response.json());
        expect(refused.error.code).toBe('source_not_official');
        await userPage.reload();
        // The row before it is held and left the list, so its place is another one.
        const group = await openGroup(userPage, refusedRow.group);
        const cents = refusedRow.row.amountCents;
        if (cents === null) {
          throw new Error('The refused row has no amount');
        }
        await expect(group).toContainText(refusedRow.row.committee.name);
        await expect(group).toContainText(amountToken(cents));
        const now = await currentRow(anon.request, pick, refusedRow.row.key);
        expect(now?.underReview, 'E-FND-01 shows the row').toBe(false);
        await expectNoA11yViolations(userPage);
      });
    } finally {
      await user.close();
      await anon.close();
    }
  });
}

if (existsSync(MONEY_MANIFEST)) {
  registerJourney();
} else {
  // One line at collection: the reason the suite holds no funding journey.
  process.stdout.write('funding journey absent: no_money_sample\n');
}
