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
import type { APIRequestContext, Locator, Page, Response } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { operationPath } from './helpers/api.ts';
import { t } from './helpers/catalog.ts';
import { freezeClock } from './helpers/clock.ts';
import {
  FUNDING_USERS,
  FundingFactsSchema,
  amountToken,
  excludedRowKeys,
  fecLink,
  formatPercent,
  moneyRowId,
  pickFundingPerson,
  receiptId,
  resetRunReports,
} from './helpers/funding.ts';
import type { FundingPick, PickedRow } from './helpers/funding.ts';
import { signedInState } from './helpers/session.ts';
import { shot } from './helpers/shot.ts';

// TEST-e2e-funding, steps 1 to 9 of the funding journey on the seeded stack, whose seed loads the
// sample money folder and turns Funding on (D-577 item 3, D-581). Logged out: the section inline
// on an unclaimed person's page, a receipt, "Show all" in the published order, a committee's page,
// the method's numbers, a claimed person's entry row and an office's pointers. Signed in as the
// project's own seed user: a sourced report that holds its row at once, and a report on another
// host that is refused. Steps 10 and 11 run in the other repository's journey (D-801). Without the
// sample folder the journey is absent, never skipped (00 section 14.8).

const { funding, person, office, committee, method, record } = SELECTORS;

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
const FEC_HOSTS: ReadonlySet<string> = new Set(['docquery.fec.gov', 'www.fec.gov']);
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

/** The office page's people and their pointers, as much of E-OFF-01's answer as step 7 reads. */
const ListedSchema = z.object({
  person: z.object({ slug: z.string() }),
  fundingPointer: z.object({ cycle: z.number().nullable() }).nullable(),
});
const OfficePointersSchema = z.object({
  officeholders: z.array(ListedSchema),
  candidates: z.array(ListedSchema),
});

/** The report ids this test's run sent, and the reads of their answers still under way. */
const runReports = new Set<string>();
const pendingReads: Promise<void>[] = [];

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

/** Keeps the id of every report a page sends, so the cleanup finds it even after a failure. */
function collectReports(page: Page): void {
  const path = operationPath('createRecordReport');
  page.on('response', (response) => {
    if (!answers('POST', path)(response) || response.status() !== 201) {
      return;
    }
    pendingReads.push(
      response.json().then(
        (body: unknown) => {
          const parsed = RecordReportCreatedSchema.safeParse(body);
          if (parsed.success) {
            runReports.add(parsed.data.id);
          }
        },
        () => undefined,
      ),
    );
  });
}

/** Opens the Funding tab of a person's page and waits for its rows. */
async function openFunding(page: Page, slug: string, pick: FundingPick): Promise<void> {
  await page.goto(`/c/${slug}`);
  await page.getByTestId(person.tab.id('funding')).click();
  await sectionReady(page, pick);
}

/** Waits until the person's Funding section has drawn its rows, not its loading blocks. */
async function sectionReady(page: Page, pick: FundingPick): Promise<void> {
  await expect(page.getByTestId(funding.section).first()).toBeVisible();
  await expect(
    page.getByTestId(receiptId(pick.receiptRow.group, pick.receiptRow.index)),
  ).toBeVisible();
}

/** Opens a picked row's detail and asks to report it; resolves with the report sheet. */
async function openReport(page: Page, picked: PickedRow): Promise<Locator> {
  await page.getByTestId(receiptId(picked.group, picked.index)).click();
  const detail = page.getByTestId(funding.detail);
  await expect(detail).toBeVisible();
  await detail.getByTestId(funding.detailReport.id('report')).click();
  const sheet = page.getByTestId(record.reportSheet);
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Chooses "wrong value", types the link and sends; resolves with the API's answer. */
async function sendReport(page: Page, sheet: Locator, link: string): Promise<Response> {
  await sheet.getByTestId(record.reportSheetReason.id('wrong_value')).click();
  await sheet.getByTestId(record.reportSheetPart.id('source')).fill(link);
  const answered = page.waitForResponse(answers('POST', operationPath('createRecordReport')));
  await sheet.getByTestId(record.reportSheetPart.id('send')).click();
  return answered;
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
  test.afterEach(async () => {
    await Promise.all(pendingReads.splice(0));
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

      await test.step('1: the section stands in its tab, with nothing of it in the HTML', async () => {
        await openFunding(page, slug, pick);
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

      await test.step('2: a receipt opens its detail with nofollow links to the FEC', async () => {
        const { receiptRow } = pick;
        await page.getByTestId(receiptId(receiptRow.group, receiptRow.index)).click();
        const detail = page.getByTestId(funding.detail);
        await expect(detail).toBeVisible();
        await expect(detail).toContainText(receiptRow.row.committee.nameAsFiled);
        const links = await detail.locator('a[href]').evaluateAll((anchors) =>
          anchors.map((anchor) => ({
            href: anchor.getAttribute('href') ?? '',
            rel: anchor.getAttribute('rel') ?? '',
          })),
        );
        const fec = links.filter((link) => {
          try {
            return FEC_HOSTS.has(new URL(link.href).hostname);
          } catch {
            return false;
          }
        });
        expect(fec.length, 'the detail links the FEC').toBeGreaterThan(0);
        for (const link of fec) {
          const rel = link.rel.split(/\s+/);
          expect(rel, link.href).toContain('nofollow');
          expect(rel, link.href).toContain('noopener');
        }
        await expectNoA11yViolations(page);
        await shot(page, 'funding-receipt');
        await page.keyboard.press('Escape');
        await expect(detail).toBeHidden();
      });

      await test.step('3: "Show all" lists 25 rows in the published order', async () => {
        const answered = page.waitForResponse(
          answers('GET', pathOf('listPersonMoneyRows', pick.person.id)),
        );
        await page.getByTestId(funding.showAll.id('campaign')).click();
        const response = await answered;
        expect(response.status(), 'E-FND-02 answers').toBe(200);
        const { items } = MoneyRowPageSchema.parse(await response.json());
        expect(items.length, 'E-FND-02 sends its first page').toBe(PAGE_ROWS);
        for (const [n, item] of items.entries()) {
          await expect(page.getByTestId(moneyRowId('campaign', n))).toContainText(
            item.committee.name,
          );
        }
        await expect(page.getByTestId(moneyRowId('campaign', PAGE_ROWS))).toHaveCount(0);
        await expect(page.getByTestId(funding.showMore.id('campaign'))).toBeVisible();
        await expectNoA11yViolations(page);
        await shot(page, 'funding-show-all');
      });

      await test.step('4: the committee page is indexed and links no person', async () => {
        const { committeeRow } = pick;
        const { fecId } = committeeRow.row.committee;
        if (fecId === null) {
          throw new Error('The picked committee row has no FEC id');
        }
        await page.getByTestId(receiptId(committeeRow.group, committeeRow.index)).click();
        const detail = page.getByTestId(funding.detail);
        await expect(detail).toBeVisible();
        await detail.getByTestId(funding.detailCommittee.id('committee')).click();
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

      await test.step('5: "How this is counted" shows the method\'s numbers', async () => {
        await openFunding(page, slug, pick);
        await page.getByTestId(funding.methodLink).click();
        await expect
          .poll(() => {
            const url = new URL(page.url());
            return `${url.pathname}${url.hash}`;
          })
          .toBe('/how-we-count#money');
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
        const listed = OfficePointersSchema.parse(await answered.json());
        const expected = [...listed.officeholders, ...listed.candidates]
          .filter((each) => each.fundingPointer !== null)
          .map((each) => `/c/${each.person.slug}/funding`)
          .sort();
        expect(expected.length, 'the office lists a person with a pointer').toBeGreaterThan(0);
        await page.goto(`/office/${officeSlug}`);
        await expect(page.getByTestId(office.dealLine)).toBeVisible();
        const pointers = page.getByTestId(office.fundingPointer);
        await expect(pointers).toHaveCount(expected.length);
        const texts = await pointers.allInnerTexts();
        expect(new Set(texts).size, 'every pointer reads the same').toBe(1);
        const hrefs = await pointers.evaluateAll((elements) =>
          elements.map((element) => (element.closest('a') ?? element).getAttribute('href') ?? ''),
        );
        expect(hrefs.map((href) => new URL(href, page.url()).pathname).sort()).toEqual(expected);
        await expectNoA11yViolations(page);
        await shot(page, 'funding-office-pointers');
      });

      const userPage = await user.newPage();
      collectReports(userPage);
      await freezeClock(userPage);

      await test.step('8: a sourced report holds its row at once', async () => {
        const { reportRow } = pick;
        await userPage.goto(`/c/${slug}/funding`);
        await expect(userPage.getByTestId(funding.screen)).toBeVisible();
        await sectionReady(userPage, pick);
        const origin = await userPage.evaluate(() => performance.timeOrigin);
        const sheet = await openReport(userPage, reportRow);
        const response = await sendReport(userPage, sheet, fecLink(reportRow.row));
        expect(response.status(), 'E-REC-05 accepts the report').toBe(201);
        const created = RecordReportCreatedSchema.parse(await response.json());
        runReports.add(created.id);
        expect(created.held, 'the row is held at once').toBe(true);
        await expect(sheet.getByTestId(record.reportSheetPart.id('sent'))).toHaveText(
          t('record:ui.report.sentTitle'),
        );
        await expect(sheet).toContainText(t('record:ui.report.sentHeld'));
        await sheet.getByTestId(record.reportSheetPart.id('done')).click();
        await expect(sheet).toBeHidden();
        const row = userPage.getByTestId(moneyRowId(reportRow.group, reportRow.index));
        await expect(row.getByTestId(funding.underReview)).toBeVisible();
        const cents = reportRow.row.amountCents;
        if (cents !== null) {
          await expect(row).not.toContainText(amountToken(cents));
        }
        expect(await userPage.evaluate(() => performance.timeOrigin), 'no reload').toBe(origin);
        await expectNoA11yViolations(userPage);
        await shot(userPage, 'funding-under-review');
      });

      await test.step('9: a report citing another host is refused and holds nothing', async () => {
        const { refusedRow } = pick;
        const sheet = await openReport(userPage, refusedRow);
        const response = await sendReport(userPage, sheet, OTHER_HOST_LINK);
        expect(response.status(), 'E-REC-05 refuses the report').toBe(422);
        const refused = ErrorEnvelopeSchema.parse(await response.json());
        expect(refused.error.code).toBe('source_not_official');
        await expect(
          sheet.getByTestId(record.reportSheetPart.id('source')),
        ).toHaveAccessibleDescription(new RegExp(escapeRegExp(t('errors:source_not_official'))));
        await expectNoA11yViolations(userPage);
        await shot(userPage, 'funding-source-refused');
        await userPage.keyboard.press('Escape');
        await expect(sheet).toBeHidden();
        const row = userPage.getByTestId(moneyRowId(refusedRow.group, refusedRow.index));
        const cents = refusedRow.row.amountCents;
        if (cents === null) {
          throw new Error('The refused row has no amount');
        }
        await expect(row).toContainText(amountToken(cents));
        await expect(row.getByTestId(funding.underReview)).toHaveCount(0);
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
