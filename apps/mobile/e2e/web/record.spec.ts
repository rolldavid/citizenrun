/// <reference lib="dom" />
import { resolve } from 'node:path';

import {
  MeasureDetailSchema,
  PersonRecordSchema,
  RecordReportCreatedSchema,
  RecordVoteRowPageSchema,
  RubricSchema,
  measurePageMeta,
} from '@citizenrun/shared';
import type { PersonRecord, RecordVoteRow, RecordVoteRowPage } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type {
  APIRequestContext,
  Browser,
  BrowserContext,
  Locator,
  Page,
  Response,
  TestInfo,
} from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { freezeClock } from './helpers/clock.ts';
import {
  OWNER_HANDLE,
  OWNER_USER,
  RECORD_USERS,
  apiPath,
  closeReport,
  lineText,
  pickReportedMeasure,
  pickTopicLinePair,
  readRecordFacts,
  recordJourneyParts,
  recordText,
  scopeRule,
  setDirections,
  waitForStage,
} from './helpers/record.ts';
import type { RecordFacts } from './helpers/record.ts';
import { signedInState } from './helpers/session.ts';
import type { SeedUser } from './helpers/session.ts';
import { shot } from './helpers/shot.ts';

// TEST-e2e-record on the seeded stack, whose seed loads the sample records and money folders and
// turns records, topic lines and directions on for US, NC and WA (D-577 item 3, D-581). Logged
// out: a directed member's Record, a topic's votes, a receipt, a measure, and a listed member.
// Signed in as the project's own seed user: a sourced report on a measure's label holds every row
// of it at once. Then a topic line leads to Funding, a filed candidate in the same race shows the
// same topic headings, the owner of the seed's claimed profile saves a reply, and turning a scope's
// directions off shows step one. The public API has no admin route (D-801): the scope rules and the
// cleanup of the run's reports go through scripts/e2e-record-state.ts on the seeded database.
// Without the sample folders a part is absent, never skipped (00 section 14.8).

const { record, measure, funding } = SELECTORS;

const MOBILE_DIR = resolve(import.meta.dirname, '../..');
const SAMPLE_ROOT = resolve(MOBILE_DIR, '../../packages/db/src/seed/sample-bundle');

/** Each test's budget: the stage waits poll the flag cache and the picks are paced. */
const TEST_TIMEOUT_MS = 240_000;
/** A reply's limit (E-REC-09). */
const REPLY_MAX = 500;
const REPLY_WORDS = 'A fixture reply from the end-to-end journey. ';
/**
 * The campaign's own Donate and Volunteer links and the "I'll help" control of a person's page
 * (06b section 8.1). The web build draws none of them on these screens, so the registry cannot
 * hold them; the journey asserts by these ids that none stands beside the Record.
 */
const SOLICITING = ['person.donate', 'person.volunteer', 'person.help-button'] as const;
const OWNER_CHECK = {
  type: 'owner-check',
  description:
    'the sample holds no candidacy (OI-local-fetches): seed step 080-candidates wrote no claim',
} as const;
const PAGE_DATA = /<script type="application\/json" id="os-page-data">([\s\S]*?)<\/script>/;
const DESCRIPTION = /<meta name="description" content="([^"]*)">/;
const NOINDEX = /<meta[^>]*name="robots"[^>]*noindex/i;
const FAMILY_ID = /-family-\d+$/;
const ANY_AMOUNT = /\$\s?\d/;

const PersonHeadSchema = z.object({ id: z.uuid(), record: z.unknown().nullable().optional() });
const PageDataSchema = z.object({ route: z.string(), data: z.unknown() });

type Directed = NonNullable<RecordFacts['recordDirected']>;
type Listed = NonNullable<RecordFacts['recordListed']>;
type TextStyle = { color: string; fontWeight: string; fontSize: string; fontFamily: string };

/** A topic's part by the topic's position: `record.topic-<n>-<part>` (12d 1.10). */
function topicPartId(n: number, part: 'votes' | 'money-line' | 'reply'): string {
  return `${record.topic.id(String(n))}-${part}`;
}

/** A measure family of a topic, both by position: `record.topic-<n>-family-<m>`. */
function familyId(n: number, m: number): string {
  return `${record.topic.id(String(n))}-family-${String(m)}`;
}

/** The journey's user of the running project. */
function userOf(testInfo: TestInfo): SeedUser {
  const user = RECORD_USERS[testInfo.project.name];
  if (user === undefined) {
    throw new Error(`The record journey has no user for project ${testInfo.project.name}`);
  }
  return user;
}

function required<T>(value: T | null, key: string): T {
  if (value === null) {
    throw new Error(`the seed facts give no ${key}, though the sample records folder is committed`);
  }
  return value;
}

/** Whether a response answers a request of `method` to the API path given. */
function answers(method: string, path: string) {
  return (response: Response): boolean =>
    response.request().method() === method && new URL(response.url()).pathname === path;
}

/** The answer of the votes request the app makes for the topic's Votes tab. */
function votesAnswer(path: string) {
  return (response: Response): boolean => {
    const url = new URL(response.url());
    const group = url.searchParams.get('group');
    return (
      response.request().method() === 'GET' &&
      url.pathname === path &&
      (group === null || group === 'votes')
    );
  };
}

/** A count as the catalogs' `number` format words it. */
function formatNumber(value: number): string {
  return new Intl.NumberFormat('en').format(value);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The text of an HTML attribute value, its entities read back. */
function unescapeHtml(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}

/** The description of a served page's head. */
function descriptionOf(html: string): string {
  const head = html.slice(0, html.indexOf('</head>'));
  const match = DESCRIPTION.exec(head);
  if (match === null) {
    throw new Error('the served page has no description');
  }
  return unescapeHtml(match[1] ?? '');
}

/** The page-data block of a served page. */
function pageDataOf(html: string): z.infer<typeof PageDataSchema> {
  const match = PAGE_DATA.exec(html);
  if (match === null) {
    throw new Error('the served page has no page-data block');
  }
  return PageDataSchema.parse(JSON.parse(match[1] ?? 'null'));
}

/** Whether a person record page's description is its record line or the plain word. */
function isRecordDescription(text: string): boolean {
  if (text === recordText('record:publicPage.description')) {
    return true;
  }
  return [1, 2].some((count) => {
    const form = escapeRegExp(recordText('record:publicPage.personRecord', { count })).replace(
      String(count),
      '\\d[\\d,]*',
    );
    return new RegExp(`^${form}$`).test(text);
  });
}

async function getJson(request: APIRequestContext, path: string, what: string): Promise<unknown> {
  const response = await request.get(path);
  expect(response.status(), `${what} answers`).toBe(200);
  return response.json();
}

async function readRecord(request: APIRequestContext, id: string): Promise<PersonRecord> {
  return PersonRecordSchema.parse(
    await getJson(request, apiPath('getPersonRecord', { id }), 'E-REC-01'),
  );
}

/**
 * The computed style of the first element under `root` that holds text of its own (or whose own
 * text contains `needle`, when given).
 */
async function ownTextStyle(root: Locator, needle?: string): Promise<TextStyle> {
  const style = await root.evaluate((element, search) => {
    const own = (node: Element): string =>
      [...node.childNodes]
        .filter((child) => child.nodeType === Node.TEXT_NODE)
        .map((child) => child.textContent ?? '')
        .join('')
        .trim();
    const all = [element, ...element.querySelectorAll('*')];
    const found = all.find((node) => {
      const text = own(node);
      return search === null ? text !== '' : text.includes(search);
    });
    if (found === undefined) {
      return null;
    }
    const computed = getComputedStyle(found);
    return {
      color: computed.color,
      fontWeight: computed.fontWeight,
      fontSize: computed.fontSize,
      fontFamily: computed.fontFamily,
    };
  }, needle ?? null);
  if (style === null) {
    throw new Error(
      `no text${needle === undefined ? '' : ` holding "${needle}"`} under the element`,
    );
  }
  return style;
}

/** The computed style of every element on the page whose own text equals one of `texts`. */
async function stylesOfTexts(
  page: Page,
  texts: readonly string[],
): Promise<{ text: string; style: TextStyle }[]> {
  return page.evaluate((wanted) => {
    const normal = (text: string): string => text.replace(/\s+/g, ' ').trim();
    const set = new Set(wanted.map(normal));
    const out: { text: string; style: TextStyle }[] = [];
    for (const node of document.body.querySelectorAll('*')) {
      const own = normal(
        [...node.childNodes]
          .filter((child) => child.nodeType === Node.TEXT_NODE)
          .map((child) => child.textContent ?? '')
          .join(''),
      );
      if (set.has(own)) {
        const computed = getComputedStyle(node);
        out.push({
          text: own,
          style: {
            color: computed.color,
            fontWeight: computed.fontWeight,
            fontSize: computed.fontSize,
            fontFamily: computed.fontFamily,
          },
        });
      }
    }
    return out;
  }, texts);
}

/** The data-testid of every element on the page that ends in `-family-<m>`. */
async function familyIds(page: Page): Promise<string[]> {
  const ids = await page
    .locator('[data-testid]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid') ?? ''));
  return ids.filter((id) => FAMILY_ID.test(id));
}

/** The first sentence of a topic's first family, to find it past the counts that lead. */
function firstSentence(sent: Parameters<typeof firstFamilyTopic>[0], topic: number): string {
  const [line] = sent.topics[topic]?.families[0]?.lines ?? [];
  if (line === undefined) {
    throw new Error('the topic has no sentence');
  }
  return lineText(line);
}

/** The first topic that has a measure family, as its index. */
function firstFamilyTopic(person: PersonRecord): number {
  const index = person.topics.findIndex((topic) => topic.families.length > 0);
  if (index < 0) {
    throw new Error('the directed member has no topic with a measure family');
  }
  return index;
}

/** The step-one asserts: a listed body draws no direction. */
async function expectStepOne(page: Page): Promise<void> {
  await expect(page.getByTestId(record.section).first()).toBeVisible();
  expect(await familyIds(page), 'no family line').toEqual([]);
  await expect(page.getByTestId(record.summary)).toHaveCount(0);
  await expect(page.getByTestId(record.composition)).toHaveCount(0);
}

/** The English words of a vote option. */
function optionText(option: NonNullable<RecordVoteRow['option']>): string {
  return recordText(`record:ui.option.${option}`);
}

/** The asserts of a held row: the vote kept, "Under review", and none of the label's words. */
async function expectHeldRow(row: Locator, held: RecordVoteRow): Promise<void> {
  const { option } = held;
  if (option === null) {
    throw new Error(`the held row of ${held.measure.key} lost its vote`);
  }
  await expect(row).toContainText(optionText(option));
  await expect(row).toContainText(recordText('record:record.under_review'));
  if (held.label !== null) {
    await expect(row).not.toContainText(held.label.quote);
  }
  await expect(row).not.toContainText(recordText('record:ui.label.tagged'));
  await expect(row).not.toContainText(recordText('record:ui.label.audited'));
}

async function contextFor(
  browser: Browser,
  baseURL: string | undefined,
  user: SeedUser,
  signedIn: boolean,
): Promise<BrowserContext> {
  const extraHTTPHeaders = { 'x-real-ip': user.address };
  if (!signedIn) {
    return browser.newContext({ ...(baseURL === undefined ? {} : { baseURL }), extraHTTPHeaders });
  }
  return browser.newContext({
    ...(baseURL === undefined ? {} : { baseURL }),
    extraHTTPHeaders,
    storageState: await signedInState(browser, baseURL, user),
  });
}

function registerJourney(topicSteps: boolean): void {
  test.describe('record journey', () => {
    /** Each scope whose directions this run turned from on to off, in the order turned. */
    const turnedOff = new Set<string>();
    /** The reports this run sent, and the reads of their answers still under way. */
    const runReports = new Set<string>();
    const pendingReads: Promise<void>[] = [];
    /** The reply step 9 saved, removed by the owner afterwards. */
    let savedReply: { personId: string; issueId: string } | null = null;
    let facts: RecordFacts;
    let directed: Directed;
    let listed: Listed;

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

    test.beforeAll(async ({ browser }, testInfo) => {
      test.setTimeout(TEST_TIMEOUT_MS);
      facts = readRecordFacts();
      directed = required(facts.recordDirected, 'recordDirected');
      listed = required(facts.recordListed, 'recordListed');
      if (scopeRule('WA').directions === 'on') {
        if (setDirections('WA', 'off').directions === 'off') {
          turnedOff.add('WA');
        }
      }
      // The previous project's restore may still be in the flag cache.
      const anon = await contextFor(browser, testInfo.project.use.baseURL, userOf(testInfo), false);
      try {
        await waitForStage(anon.request, listed.id, 'listed');
        await waitForStage(anon.request, directed.id, 'directed');
      } finally {
        await anon.close();
      }
    });

    test.afterAll(async ({ browser }, testInfo) => {
      test.setTimeout(TEST_TIMEOUT_MS);
      const problems: string[] = [];
      await Promise.all(pendingReads.splice(0));
      for (const id of runReports) {
        try {
          closeReport(id);
        } catch (error) {
          problems.push(String(error));
        }
      }
      runReports.clear();
      if (savedReply !== null) {
        const { personId, issueId } = savedReply;
        const owner = await contextFor(browser, testInfo.project.use.baseURL, OWNER_USER, true);
        try {
          const page = await owner.newPage();
          const removed = await owner.request.delete(
            apiPath('deletePersonReply', { id: personId, issueId }),
            { headers: await apiHeaders(page) },
          );
          if (removed.status() !== 204) {
            problems.push(`E-REC-10 answered ${String(removed.status())}`);
          }
        } finally {
          await owner.close();
        }
        savedReply = null;
      }
      // Only what this run turned off is turned on again; a rule it found off stays off.
      for (const scope of turnedOff) {
        try {
          setDirections(scope, 'on');
        } catch (error) {
          problems.push(String(error));
        }
      }
      turnedOff.clear();
      if (problems.length > 0) {
        throw new Error(`the record journey's cleanup failed: ${problems.join('; ')}`);
      }
    });

    test('steps 1 to 5 and 8', async ({ browser, baseURL }, testInfo) => {
      test.setTimeout(TEST_TIMEOUT_MS);
      const seedUser = userOf(testInfo);
      const anon = await contextFor(browser, baseURL, seedUser, false);
      const user = await contextFor(browser, baseURL, seedUser, true);
      try {
        const page = await anon.newPage();
        await freezeClock(page);
        const R = await readRecord(anon.request, directed.id);

        await test.step("1: a directed member's Record, in the fixed order, with no approval colour", async () => {
          await page.goto(`/c/${directed.slug}/record`);
          await expect(page.getByTestId(record.screen)).toBeVisible();
          await expect(page.getByTestId(record.section).first()).toBeVisible();
          await expect(page.getByTestId(record.summary)).toBeVisible();
          await expect(page.getByTestId(record.composition)).toBeVisible();
          const footers = page.getByTestId(record.footers);
          await expect(footers).toBeVisible();
          for (const line of R.footers) {
            await expect(footers).toContainText(lineText(line));
          }
          for (const [n, topic] of R.topics.entries()) {
            await expect(page.getByTestId(record.topic.id(String(n)))).toContainText(
              topic.topicName,
            );
            for (const m of topic.families.keys()) {
              await expect(page.getByTestId(familyId(n, m))).toBeVisible();
            }
          }
          for (const id of SOLICITING) {
            await expect(page.getByTestId(id), id).toHaveCount(0);
          }

          // Case 17: a category sentence looks like every other family line.
          const first = firstFamilyTopic(R);
          const familyStyle = await ownTextStyle(
            page.getByTestId(familyId(first, 0)),
            firstSentence(R, first),
          );
          const categoryTexts = R.topics
            .flatMap((topic) => topic.families.flatMap((family) => family.lines))
            .filter(
              (line) =>
                line.template === 'record.category_for' ||
                line.template === 'record.category_against',
            )
            .map((line) => lineText(line));
          const categories = await stylesOfTexts(page, categoryTexts);
          for (const text of categoryTexts) {
            expect(
              categories.some((each) => each.text === text.replace(/\s+/g, ' ').trim()),
              `the category sentence "${text}" is drawn`,
            ).toBe(true);
          }
          for (const { text, style } of categories) {
            expect(
              { color: style.color, fontWeight: style.fontWeight, fontSize: style.fontSize },
              text,
            ).toEqual({
              color: familyStyle.color,
              fontWeight: familyStyle.fontWeight,
              fontSize: familyStyle.fontSize,
            });
          }

          // The page is indexed, with its record line and its data block (D-949).
          const served = await anon.request.get(`/c/${directed.slug}/record`);
          expect(served.status(), 'the record page is served').toBe(200);
          const html = await served.text();
          expect(html).not.toMatch(NOINDEX);
          const description = descriptionOf(html);
          expect(isRecordDescription(description), description).toBe(true);
          const data = pageDataOf(html);
          expect(data.route).toBe('person_record');
          expect(PersonRecordSchema.parse(data.data)).toEqual(R);

          await expectNoA11yViolations(page);
          await shot(page, 'record-directed');
        });

        const t = R.topics.findIndex(
          (topic) => topic.families.length > 0 && topic.listedCount >= 1,
        );
        const topic = R.topics[t];
        if (topic === undefined) {
          throw new Error('the directed member has no topic with a family and a listed vote');
        }
        const { issueId } = topic;
        let V: RecordVoteRowPage | null = null;

        await test.step("2: a topic's votes, newest first, each with its motion, vote and tallies", async () => {
          const path = apiPath('listPersonRecordVotes', { id: directed.id, issueId });
          const answered = page.waitForResponse(votesAnswer(path));
          await page.getByTestId(topicPartId(t, 'votes')).click();
          const response = await answered;
          expect(response.status(), 'E-REC-02 answers').toBe(200);
          const votes = RecordVoteRowPageSchema.parse(await response.json());
          V = votes;
          await expect
            .poll(() => new URL(page.url()).pathname, { message: 'the topic screen opens' })
            .toBe(`/c/${directed.slug}/record/${issueId}`);
          await expect(page.getByTestId(record.issueScreen)).toBeVisible();
          expect(votes.items.length, 'the topic lists votes').toBeGreaterThan(0);
          for (const [i, item] of votes.items.entries()) {
            const row = page.getByTestId(record.vote.id(String(i)));
            await expect(row).toContainText(item.measure.identifier);
            await expect(row).toContainText(
              recordText('record:ui.vote.motion', { motion: item.motion }),
            );
            if (item.option !== null) {
              await expect(row).toContainText(optionText(item.option));
            }
            await expect(row).toContainText(formatNumber(item.tallies.yes));
            await expect(row).toContainText(formatNumber(item.tallies.no));
            for (const party of item.partyTallies ?? []) {
              await expect(row).toContainText(party.party);
            }
          }
          for (const [i, item] of votes.items.entries()) {
            const next = votes.items[i + 1];
            if (next !== undefined) {
              expect(item.date >= next.date, `row ${String(i)} is not older than the next`).toBe(
                true,
              );
            }
          }
          await expectNoA11yViolations(page);
          await shot(page, 'record-votes');
        });

        const votes = (): RecordVoteRowPage => {
          if (V === null) {
            throw new Error('step 2 read no votes');
          }
          return V;
        };
        const k = votes().items.findIndex((row) => row.label !== null && !row.underReview);
        const receiptRow = votes().items[k];
        if (receiptRow === undefined) {
          throw new Error('no vote row of the topic has a label that is not under review');
        }

        await test.step('3: a receipt shows the quote, the confidence and the official link', async () => {
          const { label } = receiptRow;
          if (label === null) {
            throw new Error('the receipt row has no label');
          }
          await page.getByTestId(record.voteReceipt.id(String(k))).click();
          const detail = page.getByTestId(record.voteDetail);
          await expect(detail).toBeVisible();
          await expect(detail).toContainText(label.quote);
          await expect(detail).toContainText(recordText('common:ui.confidence.medium'));
          await expect(detail).toContainText(recordText('record:record.tagged_by_model'));
          const rollCall = receiptRow.links.find((link) => link.kind === 'roll_call');
          if (rollCall === undefined) {
            throw new Error('the receipt row has no roll-call link');
          }
          const source = await detail
            .getByTestId(record.voteDetailPart.id('source'))
            .evaluate((element) => {
              const anchor = element.closest('a[href]') ?? element.querySelector('a[href]');
              return anchor === null
                ? null
                : {
                    href: anchor.getAttribute('href') ?? '',
                    rel: anchor.getAttribute('rel') ?? '',
                  };
            });
          expect(source, 'the source is a link').not.toBeNull();
          expect(new URL(source?.href ?? '').host).toBe(new URL(rollCall.url).host);
          const rel = (source?.rel ?? '').split(/\s+/);
          expect(rel).toContain('nofollow');
          expect(rel).toContain('noopener');
          await expectNoA11yViolations(page);
          await shot(page, 'record-receipt');
          await page.keyboard.press('Escape');
          await expect(detail).toBeHidden();
        });

        await test.step('4: the measure page lists versions, labels and roll calls, and no member', async () => {
          const { slug } = receiptRow.measure;
          const M = MeasureDetailSchema.parse(
            await getJson(anon.request, apiPath('getMeasure', { idOrSlug: slug }), 'E-REC-03'),
          );
          await page.getByTestId(record.voteReceipt.id(String(k))).click();
          const detail = page.getByTestId(record.voteDetail);
          await expect(detail).toBeVisible();
          await detail.getByTestId(record.voteDetailPart.id('measure')).click();
          await expect
            .poll(() => new URL(page.url()).pathname, { message: 'the measure page opens' })
            .toBe(`/measures/${slug}`);
          const screen = page.getByTestId(measure.screen);
          await expect(screen).toBeVisible();
          const versions = page.getByTestId(measure.versions);
          await expect(versions).toBeVisible();
          for (const version of M.versions) {
            await expect(page.getByTestId(`${measure.versions}-${version.code}`)).toBeVisible();
          }
          for (const j of M.labels.keys()) {
            await expect(page.getByTestId(measure.label.id(String(j)))).toBeVisible();
          }
          for (const j of M.rollCalls.keys()) {
            await expect(page.getByTestId(measure.rollCall.id(String(j)))).toBeVisible();
          }
          await expect(screen.locator('a[href^="/c/"]')).toHaveCount(0);
          await expect(screen.locator('a[href^="/u/"]')).toHaveCount(0);
          await expect(page.locator('head meta[name="robots"][content*="noindex"]')).toHaveCount(0);
          const served = await anon.request.get(`/measures/${slug}`);
          expect(served.status(), 'the measure page is served').toBe(200);
          const html = await served.text();
          expect(html).not.toMatch(NOINDEX);
          const votedOn = M.rollCalls.reduce<string | null>(
            (newest, roll) => (newest === null || roll.date > newest ? roll.date : newest),
            null,
          );
          const expected = measurePageMeta(
            { identifier: M.identifier, path: `/measures/${slug}`, title: M.title, votedOn },
            (key, vars) => recordText(key, vars),
            new URL(page.url()).origin,
          );
          expect(descriptionOf(html)).toBe(expected.description);
          await expectNoA11yViolations(page);
          await shot(page, 'record-measure');
        });

        await test.step("5: a listed member's Record has no family line and no direction", async () => {
          await page.goto(`/c/${listed.slug}/record`);
          await expectStepOne(page);
          const counted = await stylesOfTexts(page, [recordText('record:ui.counted.yes')]);
          expect(counted, 'no vote reads as counted').toEqual([]);
          await expectNoA11yViolations(page);
          await shot(page, 'record-listed');
        });

        const P = await pickReportedMeasure(anon.request, facts, issueId, votes().items);
        const userPage = await user.newPage();
        collectReports(userPage);
        await freezeClock(userPage);

        await test.step('8: a sourced report on a label holds every row of its measure at once', async () => {
          await userPage.goto(`/c/${directed.slug}/record/${issueId}`);
          const row = userPage.getByTestId(record.vote.id(String(P.rowIndex)));
          await expect(row).toBeVisible();
          const origin = await userPage.evaluate(() => performance.timeOrigin);
          await userPage.getByTestId(record.voteReceipt.id(String(P.rowIndex))).click();
          const detail = userPage.getByTestId(record.voteDetail);
          await expect(detail).toBeVisible();
          await detail.getByTestId(record.voteDetailPart.id('report-label')).click();
          const sheet = userPage.getByTestId(record.reportSheet);
          await expect(sheet).toBeVisible();
          await sheet.getByTestId(record.reportSheetReason.id('wrong_placement')).click();
          const rollCall = P.row.links.find((link) => link.kind === 'roll_call');
          if (rollCall === undefined) {
            throw new Error('the reported row has no roll-call link');
          }
          await sheet.getByTestId(record.reportSheetPart.id('source')).fill(rollCall.url);
          const answered = userPage.waitForResponse(
            answers('POST', operationPath('createRecordReport')),
          );
          await sheet.getByTestId(record.reportSheetPart.id('send')).click();
          const response = await answered;
          expect(response.status(), 'E-REC-05 accepts the report').toBe(201);
          const created = RecordReportCreatedSchema.parse(await response.json());
          runReports.add(created.id);
          expect(created.held, 'the measure is held at once').toBe(true);
          await expect(sheet.getByTestId(record.reportSheetPart.id('sent'))).toHaveText(
            recordText('record:ui.report.sentTitle'),
          );
          await expect(sheet).toContainText(recordText('record:ui.report.sentHeld'));
          await sheet.getByTestId(record.reportSheetPart.id('done')).click();
          await expect(sheet).toBeHidden();
          await expectHeldRow(row, P.row);
          expect(await userPage.evaluate(() => performance.timeOrigin), 'no reload').toBe(origin);
          await expectNoA11yViolations(userPage);
          await shot(userPage, 'record-under-review');

          // The same measure on a second member's page.
          const query = new URLSearchParams({ group: 'votes', limit: '20' });
          const secondPage = RecordVoteRowPageSchema.parse(
            await getJson(
              anon.request,
              `${apiPath('listPersonRecordVotes', { id: P.second.id, issueId })}?${query.toString()}`,
              'E-REC-02',
            ),
          );
          const secondRow = secondPage.items[P.second.rowIndex];
          expect(secondRow?.measure.key, 'the second member keeps the row').toBe(P.row.measure.key);
          expect(secondRow?.underReview, "the second member's row is held").toBe(true);
          await userPage.goto(`/c/${P.second.slug}/record/${issueId}`);
          if (secondRow !== undefined) {
            await expectHeldRow(
              userPage.getByTestId(record.vote.id(String(P.second.rowIndex))),
              secondRow,
            );
          }
          await expectNoA11yViolations(userPage);

          // The measure page reads "Under review" on every label.
          const held = MeasureDetailSchema.parse(
            await getJson(
              anon.request,
              apiPath('getMeasure', { idOrSlug: P.row.measure.slug }),
              'E-REC-03',
            ),
          );
          await userPage.goto(`/measures/${P.row.measure.slug}`);
          await expect(userPage.getByTestId(measure.screen)).toBeVisible();
          expect(held.labels.length, 'the measure has labels').toBeGreaterThan(0);
          for (const j of held.labels.keys()) {
            await expect(userPage.getByTestId(measure.label.id(String(j)))).toContainText(
              recordText('record:record.under_review'),
            );
          }
          await expectNoA11yViolations(userPage);
        });
      } finally {
        await user.close();
        await anon.close();
      }
    });

    if (topicSteps) {
      test('steps 6 and 7', async ({ browser, baseURL }, testInfo) => {
        test.setTimeout(TEST_TIMEOUT_MS);
        const anon = await contextFor(browser, baseURL, userOf(testInfo), false);
        try {
          const T = await pickTopicLinePair(anon.request, facts);
          const page = await anon.newPage();
          await freezeClock(page);

          await test.step('6: a topic line names committees and leads to their rows in Funding', async () => {
            const memberTopic = T.member.topics[T.topicIndex];
            const window = memberTopic?.moneyLine.window ?? null;
            if (memberTopic === undefined || window === null) {
              throw new Error('the picked topic line has no window');
            }
            await page.goto(`/c/${T.memberSlug}/record`);
            const line = page.getByTestId(topicPartId(T.topicIndex, 'money-line'));
            await expect(line).toBeVisible();
            expect(await line.innerText(), 'the line holds no amount').not.toMatch(ANY_AMOUNT);
            await line.click();
            await expect
              .poll(() => new URL(page.url()).pathname, { message: 'Funding opens' })
              .toBe(`/c/${T.memberSlug}/funding`);
            const url = new URL(page.url());
            expect(url.searchParams.get('cycle')).toBe(String(window.toCycle));
            expect(url.searchParams.get('committees')).toBe(
              memberTopic.moneyLine.committees.map((committee) => committee.key).join(','),
            );
            await expect(page.getByTestId(funding.screen)).toBeVisible();
            await expect(
              page.locator('[data-testid^="funding.topic-rows-"]').first(),
            ).toBeVisible();
            await expectNoA11yViolations(page);
            await shot(page, 'record-topic-line');
          });

          await test.step('7: a filed candidate in the same race shows the same topic lines', async () => {
            await page.goto(`/c/${T.candidateSlug}/record`);
            await expect(page.getByTestId(record.section).first()).toBeVisible();
            const kinds: ReadonlySet<string> = new Set(['names', 'none']);
            const limits = recordText('funding:money.limits_topic');
            for (const memberTopic of T.member.topics) {
              if (!kinds.has(memberTopic.moneyLine.status)) {
                continue;
              }
              const j = T.candidate.topics.findIndex(
                (each) => each.issueId === memberTopic.issueId,
              );
              const candidateTopic = T.candidate.topics[j];
              expect(
                candidateTopic,
                `the candidate has the topic ${memberTopic.issueId}`,
              ).toBeDefined();
              expect(kinds.has(candidateTopic?.moneyLine.status ?? ''), memberTopic.issueId).toBe(
                true,
              );
              const topicBlock = page.getByTestId(record.topic.id(String(j)));
              const lineId = topicPartId(j, 'money-line');
              await expect(page.getByTestId(lineId)).toBeVisible();
              await expect(topicBlock).toContainText(limits);
              const follows = await topicBlock.evaluate(
                (element, { id, text }) => {
                  const line = element.querySelector(`[data-testid="${id}"]`);
                  const after = [...element.querySelectorAll('*')].find((node) =>
                    [...node.childNodes].some(
                      (child) =>
                        child.nodeType === Node.TEXT_NODE &&
                        (child.textContent ?? '').includes(text),
                    ),
                  );
                  return (
                    line !== null &&
                    after !== undefined &&
                    (line.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
                  );
                },
                { id: lineId, text: limits },
              );
              expect(
                follows,
                `the limits line follows the topic line of ${memberTopic.issueId}`,
              ).toBe(true);
            }
            await expectNoA11yViolations(page);
            await shot(page, 'record-candidate');
          });
        } finally {
          await anon.close();
        }
      });
    }

    test('step 9', async ({ browser, baseURL }, testInfo) => {
      test.setTimeout(TEST_TIMEOUT_MS);
      const claimed = facts.claimedPerson;
      if (claimed === null) {
        testInfo.annotations.push(OWNER_CHECK);
        return;
      }
      const anon = await contextFor(browser, baseURL, userOf(testInfo), false);
      const owner = await contextFor(browser, baseURL, OWNER_USER, true);
      try {
        await test.step(`9: ${OWNER_HANDLE} saves a 500-character reply on an unlisted topic`, async () => {
          const person = PersonHeadSchema.parse(
            await getJson(owner.request, apiPath('getPerson', { idOrSlug: claimed }), 'E-PPL-01'),
          );
          if (person.record === null || person.record === undefined) {
            throw new Error(
              'step 9 needs a claimed profile with a Record section; the seed has none',
            );
          }
          const before = await readRecord(anon.request, person.id);
          const rubric = RubricSchema.parse(
            await getJson(anon.request, operationPath('getRubric'), 'E-REC-04'),
          );
          const shown = new Set(before.topics.map((each) => each.issueId));
          const other = rubric.issues.find((issue) => !shown.has(issue.issueId));
          if (other === undefined) {
            throw new Error('every topic of the rubric is already on the claimed profile');
          }
          const X = other.issueId;
          const text = REPLY_WORDS.repeat(Math.ceil(REPLY_MAX / REPLY_WORDS.length)).slice(
            0,
            REPLY_MAX,
          );

          const page = await owner.newPage();
          await freezeClock(page);
          await page.goto(`/c/${claimed}/record`);
          await page.getByTestId(record.otherTopic).click();
          await page
            .getByTestId(`${record.otherTopic}-${X}`)
            .or(page.getByTestId(`${record.otherTopic}-options-${X}`))
            .click();
          const field = page.getByTestId(record.replyEditorPart.id('field'));
          await expect(field).toBeVisible();
          await field.fill(text);
          await field.pressSequentially('y');
          expect((await field.inputValue()).length, 'the field stops at 500').toBe(REPLY_MAX);
          const replyPath = apiPath('putPersonReply', { id: person.id, issueId: X });
          const answered = page.waitForResponse(answers('PUT', replyPath));
          await page.getByTestId(record.replyEditorPart.id('save')).click();
          const saved = await answered;
          expect(saved.status(), 'E-REC-09 saves the reply').toBe(200);
          savedReply = { personId: person.id, issueId: X };
          const tooLong = await owner.request.put(replyPath, {
            headers: await apiHeaders(page),
            data: { text: `${text}y` },
          });
          expect(tooLong.status(), '501 characters are refused').toBe(400);

          const after = await readRecord(anon.request, person.id);
          const index = after.topics.findIndex((each) => each.issueId === X);
          expect(index, "the reply's topic is on the Record").toBeGreaterThanOrEqual(0);
          const replyId = topicPartId(index, 'reply');
          await page.reload();
          await expect(page.getByTestId(replyId)).toContainText(text);
          await expectNoA11yViolations(page);

          const reader = await anon.newPage();
          await freezeClock(reader);
          await reader.goto(`/c/${claimed}/record`);
          const reply = reader.getByTestId(replyId);
          await expect(reply).toContainText(text);
          const replyStyle = await ownTextStyle(reply, text.slice(0, 40));
          await expectNoA11yViolations(reader);
          await shot(reader, 'record-reply');

          const D = await readRecord(anon.request, directed.id);
          const familyPage = await anon.newPage();
          await freezeClock(familyPage);
          await familyPage.goto(`/c/${directed.slug}/record`);
          const familyStyle = await ownTextStyle(
            familyPage.getByTestId(familyId(firstFamilyTopic(D), 0)),
            firstSentence(D, firstFamilyTopic(D)),
          );
          // A family's sentences are the caption under their counts; the reply is text to be read:
          // the same face and weight, and never smaller.
          expect({
            fontWeight: replyStyle.fontWeight,
            fontFamily: replyStyle.fontFamily,
          }).toEqual({
            fontWeight: familyStyle.fontWeight,
            fontFamily: familyStyle.fontFamily,
          });
          expect(parseFloat(replyStyle.fontSize)).toBeGreaterThanOrEqual(
            parseFloat(familyStyle.fontSize),
          );
          await expectNoA11yViolations(familyPage);
        });
      } finally {
        await owner.close();
        await anon.close();
      }
    });

    test('step 10', async ({ browser, baseURL }, testInfo) => {
      test.setTimeout(TEST_TIMEOUT_MS);
      const anon = await contextFor(browser, baseURL, userOf(testInfo), false);
      try {
        await test.step("10: turning the scope's directions off shows step one", async () => {
          expect(scopeRule(directed.scope).directions, 'directions are on before step 10').toBe(
            'on',
          );
          if (setDirections(directed.scope, 'off').directions === 'off') {
            turnedOff.add(directed.scope);
          }
          await waitForStage(anon.request, directed.id, 'listed');
          const page = await anon.newPage();
          await freezeClock(page);
          await page.goto(`/c/${directed.slug}/record`);
          await expectStepOne(page);
          await expectNoA11yViolations(page);
          await shot(page, 'record-step-one');
        });
      } finally {
        await anon.close();
      }
    });
  });
}

const parts = recordJourneyParts(SAMPLE_ROOT);
if (!parts.journey) {
  // One line at collection: the reason the suite holds no record journey.
  process.stdout.write('record journey absent: no_records_sample\n');
} else {
  if (!parts.topicSteps) {
    process.stdout.write('record journey steps 6 and 7 absent: no_topic_lists\n');
  }
  registerJourney(parts.topicSteps);
}
