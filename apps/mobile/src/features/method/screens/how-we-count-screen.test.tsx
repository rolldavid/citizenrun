import { createI18n, formatMoney, formatNumber } from '@citizenrun/shared';
import { MONEY_CHANNELS } from '@citizenrun/shared/funding';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { publicPageVisitor, reportFlowStates } from '@/features/record/fixtures';
import type { RecordReportFlow, ReportSheetTarget } from '@/features/record';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { setScreenFocused } from '@/test/router';
import { Text } from '@/ui/components/text';
import { color, size, space } from '@/ui/tokens';

import { METHOD_ANCHORS } from '../view-models/constants';
import * as fixtures from '../view-models/how-we-count.fixtures';
import type { HowWeCountViewModel, TopicListState } from '../view-models/how-we-count.types';

import { HowWeCountScreenView } from './how-we-count-screen';
import { loadMethodPage } from '../components/method-page-loader';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

// The page is long, and each test draws it whole more than once.
vi.setConfig({ testTimeout: 30_000 });

const FIXTURES: Readonly<Record<string, HowWeCountViewModel>> = fixtures;
const NOW = new Date('2026-11-02T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

const UNKNOWN = 'not known yet';
const STATUS_NAMES = [
  'Reconciled',
  'Complete',
  'Lagging',
  'Over-itemized',
  'No report',
  'Not yet due',
  'Not shown',
  'Held',
  'Partial',
];
const STATUS_ORDER = [
  'reconciled',
  'complete',
  'lagging',
  'over_itemised',
  'no_report',
  'not_yet_due',
  'unreconciled',
  'held',
  'partial',
] as const;
/** Every section of the page, in the page's order: the anchors an address may name. */
const PAGE_ANCHORS = [
  'money',
  'places',
  'kinds',
  'numbers',
  'order',
  'pages',
  'platforms',
  'sources',
  'status',
  'not-shown',
  'cannot-show',
  'topics',
  'record',
  'counting',
  'rubric',
  'motions',
  'executive',
  'coverage',
  'corrections',
] as const;
/** The heading of each section, by its anchor. */
const TITLES: Readonly<Record<(typeof PAGE_ANCHORS)[number], string>> = {
  money: 'What Funding shows',
  places: 'Where campaign money is covered',
  kinds: 'The kinds of row',
  numbers: 'The numbers',
  order: 'Order and comparison',
  pages: 'Which committees have a page',
  platforms: 'Payment platforms',
  sources: 'How we group donors',
  executive: 'Where executive actions come from',
  status: "How complete each committee's rows are",
  'not-shown': 'Committees whose rows are not shown',
  'cannot-show': 'What public records do not show',
  topics: 'Topic lists',
  record: 'What the Record shows',
  counting: 'What counts as one vote',
  rubric: 'The rubric',
  motions: 'Motion rules',
  coverage: 'Coverage by body',
  corrections: 'Corrections',
};
const MONEY_SECTIONS = [
  'money',
  'places',
  'kinds',
  'numbers',
  'order',
  'pages',
  'platforms',
  'sources',
  'status',
  'not-shown',
  'cannot-show',
] as const;
const RUBRIC_SECTIONS = ['record', 'counting', 'rubric', 'motions'] as const;
/** The sections that stand while the record part is switched on, whatever its own state. */
const RECORD_SECTIONS = [...RUBRIC_SECTIONS, 'executive'] as const;
/** The sections of the page when only its money part is switched on. */
const MONEY_PAGE = [...MONEY_SECTIONS, 'corrections'] as const;

/** The issue of the fixtures' opened list, and the topic with no listed committee. */
const TOPIC = 'climate';
const EMPTY_TOPIC = 'healthcare';
const REPORT_FORM = 'Report a problem with the correction form';

type ReadyModel = Extract<HowWeCountViewModel, { status: 'ready' }>;
type ReadyData = ReadyModel['data'];
type Money = Extract<NonNullable<ReadyData['money']>, { status: 'ready' }>['data'];

function frame(vm: HowWeCountViewModel, now = NOW): JSX.Element {
  return (
    <NowOverrideContext.Provider value={now}>
      <HowWeCountScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(
  vm: HowWeCountViewModel,
  options: RenderWithProvidersOptions = {},
  now = NOW,
): HTMLElement {
  cleanup();
  renderWithProviders(frame(vm, now), options);
  return screen.getByTestId('method.screen');
}

function readyOf(vm: HowWeCountViewModel): ReadyModel {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

function moneyOf(vm: HowWeCountViewModel): Money {
  const { money } = readyOf(vm).data;
  if (money?.status !== 'ready') {
    throw new Error('the fixture has no money part');
  }
  return money.data;
}

function withData(vm: HowWeCountViewModel, over: Partial<ReadyData>): ReadyModel {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...over } };
}

/** The sections a ready page draws, in the page's order: a part that is switched off has none. */
function sectionsOf(vm: ReadyModel): (typeof PAGE_ANCHORS)[number][] {
  const { money, rubric, coverage } = vm.data;
  const topics = money?.status === 'ready' && money.data.topics !== null;
  return [
    ...(money === null ? [] : MONEY_SECTIONS),
    ...(topics ? (['topics'] as const) : []),
    ...(rubric === null ? [] : RECORD_SECTIONS),
    ...(coverage === null ? [] : (['coverage'] as const)),
    'corrections',
  ];
}

/** The ids of the sections drawn inside `root`, in the order drawn. */
function drawnSections(root: HTMLElement): string[] {
  const sections: readonly string[] = PAGE_ANCHORS.map((anchor) => `method.section-${anchor}`);
  return [...root.querySelectorAll('[data-testid^="method.section-"]')]
    .map((part) => part.getAttribute('data-testid') ?? '')
    .filter((id) => sections.includes(id));
}

/** The same page with the opened topic's list in another state. */
function withList(vm: HowWeCountViewModel, over: Partial<TopicListState>): ReadyModel {
  const ready = readyOf(vm);
  const state = ready.data.topicLists[TOPIC];
  if (state === undefined) {
    throw new Error('the fixture has no opened list');
  }
  return withData(ready, { topicLists: { [TOPIC]: { ...state, ...over } } });
}

/** A report flow that records what it is asked to open. */
function signedIn(onOpen: (target: ReportSheetTarget) => void): RecordReportFlow {
  return { ...reportFlowStates.reportIdleSignedIn, onOpen };
}

/** The rows of the opened topic's list, in the order drawn. */
function committeeRows(): HTMLElement[] {
  return screen.queryAllByTestId(new RegExp(`^method\\.topic-${TOPIC}-committee-\\d+$`, 'u'));
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** The same page around other money rules. */
function withMoney(vm: HowWeCountViewModel, money: Money): ReadyModel {
  return withData(vm, { money: { status: 'ready', data: money, refreshing: false, stale: false } });
}

function section(anchor: string): HTMLElement {
  return screen.getByTestId(`method.section-${anchor}`);
}

/** The title over a section's table. */
function titleOf(anchor: string): string {
  return within(section(anchor)).getByRole('heading', { level: 3 }).textContent;
}

/** The rows of a section's table, in the order drawn: table rows when wide, blocks on a phone. */
function tableRows(anchor: string): HTMLElement[] {
  return screen.getAllByTestId(new RegExp(`^method\\.section-${anchor}-table-\\d+$`, 'u'));
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

/** A text's style as family and size. */
function styleOf(node: HTMLElement): string {
  return `${node.style.fontFamily} ${node.style.fontSize}`;
}

/** The styles of the type roles named, as the page writes them. */
function stylesOf(roles: readonly Parameters<typeof Text>[0]['role'][]): string[] {
  cleanup();
  function Sample(): JSX.Element {
    return (
      <>
        {roles.map((role) => (
          <Text key={role} role={role} testID={`sample.${role}`}>
            {role}
          </Text>
        ))}
      </>
    );
  }
  renderWithProviders(<Sample />);
  return roles.map((role) => styleOf(screen.getByTestId(`sample.${role}`)));
}

type TypeRules = { allowed: string[]; numerals: string[]; bodyStrong: string | undefined };
let typeRules: TypeRules | null = null;

/** The type roles the page may set, and the numeral roles it never does; read once. */
function typeRulesOf(): TypeRules {
  if (typeRules === null) {
    const allowed = stylesOf([
      'heading',
      'title',
      'body',
      'bodyStrong',
      'label',
      'caption',
      'captionStrong',
      'meta',
      'eyebrow',
    ]);
    const [bodyStrong] = stylesOf(['bodyStrong']);
    const numerals = stylesOf([
      'numeralHero',
      'numeralDisplay',
      'numeralTitle',
      'numeralHeading',
      'display',
    ]).filter((style) => !allowed.includes(style));
    typeRules = { allowed, numerals, bodyStrong };
  }
  return typeRules;
}

/**
 * The page is words, tables and rules in plain type: every text has one of the plain roles and none
 * a numeral role, the strong weight stands only on headings, a table's column headings, controls
 * and the value of a fact in a named list, and nothing is drawn but the mark of a control or a
 * notice.
 */
function expectPlainType(root: HTMLElement, name: string, rules: TypeRules): void {
  for (const node of words(root)) {
    if (node.style.fontFamily === '') {
      // A link inside a line takes its line's type.
      expect(node.closest('[dir="auto"][style*="font-family"]'), name).not.toBeNull();
      continue;
    }
    const style = styleOf(node);
    expect(rules.allowed, `${name}: ${node.textContent}`).toContain(style);
    expect(rules.numerals, `${name}: ${node.textContent}`).not.toContain(style);
    // The tag of a value nobody sent is a label of its own.
    const strong =
      style === rules.bodyStrong || /-(?:Bold|ExtraBold)$/u.test(node.style.fontFamily);
    if (strong && node.textContent !== UNKNOWN) {
      expect(
        node.closest(
          '[role="heading"], [role="columnheader"], [role="button"], [role="link"], a, [role="list"][aria-label]',
        ),
        `${name}: ${node.textContent}`,
      ).not.toBeNull();
    }
  }
}

/** A ready page holds no bar, meter, ring, chart or picture: only the marks of controls and notices. */
function expectNoDrawing(root: HTMLElement, name: string): void {
  // The lines that stand for a part while it loads are no figure.
  expect(
    root.querySelector('img, [role="meter"], [role="progressbar"]:not([aria-busy="true"])'),
    name,
  ).toBeNull();
  for (const drawing of root.querySelectorAll<HTMLElement>('svg')) {
    expect(
      drawing.closest(
        'a, [role="button"], [role="combobox"], [role="link"], [role="status"], [role="alert"]',
      ),
      name,
    ).not.toBeNull();
  }
}

function money(cents: number): string {
  return formatMoney(cents, 'en');
}

function count(value: number): string {
  return formatNumber(value, 'en');
}

/** The five sentences of the numbers table, as the catalog words them around these values. */
function numberSentences(thresholds: Money['thresholds']): string[] {
  const floor = money(thresholds.rowFloorCents);
  const share = (thresholds.typeBreakdownMinBp / 100).toFixed(1);
  return [
    `A row of ${floor} or more shows its exact amount. A smaller federal amount is shown as under ${floor}. A smaller state or local contribution is not listed.`,
    `No amount or count is shown for fewer than ${count(thresholds.smallGroup)} individuals.`,
    `A median among campaigns is printed only when ${count(thresholds.medianMinCampaigns)} or more campaigns have such a row.`,
    `The short list holds the first ${count(thresholds.shortListDirectMax)} contributions of ${money(thresholds.shortListDirectMinCents)} or more from a federal committee's own account, every earmarked row, and every spending row of ${money(thresholds.shortListSpendingMinCents)} or more. Show all lists everything from ${floor}. State and local contributions are always listed in full.`,
    `Federal committee money is split by the FEC's committee types only when it is at least ${share}% of total receipts.`,
  ];
}

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadMethodPage();
}, 60_000);

describe('HowWeCountScreenView', () => {
  it('the fixtures hold the states', () => {
    expect(Object.keys(FIXTURES).sort()).toEqual([
      'howWeCountAllUnknown',
      'howWeCountAnchor',
      'howWeCountBasisUnderReview',
      'howWeCountError',
      'howWeCountFull',
      'howWeCountLoading',
      'howWeCountLoggedOut',
      'howWeCountLongLists',
      'howWeCountLongPhrases',
      'howWeCountMoney',
      'howWeCountMoneyOnly',
      'howWeCountNotFound',
      'howWeCountNotShownEmpty',
      'howWeCountOffline',
      'howWeCountRecordEmpty',
      'howWeCountRecordOnly',
      'howWeCountRecordPartError',
      'howWeCountRecordPartLoading',
      'howWeCountReportOpen',
      'howWeCountStale',
      'howWeCountTextScale',
      'howWeCountTopicLoading',
      'howWeCountTopicMoreFailed',
      'howWeCountTopicOpen',
      'howWeCountTopicsNotPublished',
    ]);
  });

  // "renders every fixture" and "plain type only", one fixture a test: each draws the whole page
  // on a phone in light and on a desktop in dark.
  it.each(Object.keys(FIXTURES))('renders %s, in plain type only', { timeout: 30_000 }, (name) => {
    const vm = FIXTURES[name];
    if (vm === undefined) {
      throw new Error('the fixture is missing');
    }
    const rules = typeRulesOf();
    expect(rules.numerals.length).toBeGreaterThan(0);
    for (const [viewport, theme] of [
      [COMPACT, 'light'],
      [EXPANDED, 'dark'],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      const root = draw(vm, { theme });
      for (const leak of ['{{', 'method:', 'funding:', 'record:', 'errors:', 'common:', 'money.']) {
        expect(document.body.textContent, leak).not.toContain(leak);
      }
      // One level 1 heading in every state: the bar's title.
      const headings = within(root).getAllByRole('heading', { level: 1 });
      expect(headings.map((heading) => heading.textContent)).toEqual(['How we count']);
      // The typed shell is gone.
      expect(document.querySelector('[data-testid$="typed-shell"]')).toBeNull();
      expectPlainType(root, `${name} ${theme}`, rules);
      if (vm.status !== 'ready') {
        expect(screen.queryByTestId('method.contents')).toBeNull();
        continue;
      }
      expectNoDrawing(root, `${name} ${theme}`);
      // The sections in the page's order, each a level 2 heading, and nothing else at that level.
      const sections = sectionsOf(vm);
      expect(
        within(root)
          .getAllByRole('heading', { level: 2 })
          .map((heading) => heading.textContent),
      ).toEqual(sections.map((anchor) => TITLES[anchor]));
      expect(drawnSections(root)).toEqual(sections.map((anchor) => `method.section-${anchor}`));
      // The contents list names the sections drawn, and no other.
      expect(
        within(within(root).getByTestId('method.contents'))
          .getAllByRole('link')
          .map((link) => link.getAttribute('href')),
      ).toEqual(sections.map((anchor) => `/how-we-count#${anchor}`));
    }
  });

  it('loading, not found, error and offline', () => {
    setViewport(...COMPACT);
    const loading = draw(fixtures.howWeCountLoading);
    expect(loading.querySelector('[aria-busy="true"]')).not.toBeNull();

    const missing = draw(fixtures.howWeCountNotFound);
    expect(within(missing).getByTestId('method.not-found').textContent).toContain(
      'That page is not available.',
    );
    const explore = within(missing).getByTestId('method.not-found-action');
    expect(explore.textContent).toBe('Explore offices');
    expect(explore.getAttribute('href')).toBe('/explore');

    const onRetry = vi.fn<() => void>();
    const failed = draw({ ...fixtures.howWeCountError, onRetry });
    expect(failed.textContent).toContain("This didn't load.");
    fireEvent.click(within(failed).getByTestId('method.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    const offline = draw({ ...fixtures.howWeCountOffline, onRetry });
    expect(offline.textContent).toContain('No connection.');
    fireEvent.click(within(offline).getByTestId('method.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);

    // Shown from the cache with no connection: the offline line stands under the bar.
    const stale = 'No connection. This may be out of date.';
    expect(draw(fixtures.howWeCountStale).textContent).toContain(stale);
    expect(draw(fixtures.howWeCountMoney).textContent).not.toContain(stale);
  });

  it('contents lead to the sections', () => {
    setViewport(...EXPANDED);
    const root = draw(fixtures.howWeCountMoney);
    const contents = within(root).getByTestId('method.contents');
    const links = within(contents).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual(
      MONEY_PAGE.map((anchor) => TITLES[anchor]),
    );
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      MONEY_PAGE.map((anchor) => `/how-we-count#${anchor}`),
    );
    expect(links.map((link) => link.getAttribute('data-testid'))).toEqual(
      MONEY_PAGE.map((anchor) => `method.contents-${anchor}`),
    );
    // Each link's anchor is the id of its section's heading, and the list stands before them all.
    for (const anchor of MONEY_PAGE) {
      const heading = section(anchor).querySelector(`[id="${anchor}"]`);
      expect(heading, anchor).not.toBeNull();
      expect(contents.compareDocumentPosition(section(anchor)), anchor).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }
    // The corrections section leads to the log and, outside the app, to the correction form.
    const { correctionsHref, supportHref } = fixtures.howWeCountMoney.data;
    const log = screen.getByTestId('method.section-corrections-log');
    expect(log.textContent).toBe('Corrections');
    expect(log.getAttribute('href')).toBe(correctionsHref);
    const form = screen.getByTestId('method.section-corrections-form');
    expect(form.textContent).toBe('Report a problem with the correction form');
    expect(form.getAttribute('href')).toBe(supportHref);
    expect(form.getAttribute('target')).toBe('_blank');
    // Every row is the link's own, 44 high, so the whole of it answers a press.
    for (const link of [...links, log, form]) {
      const row = link.querySelector<HTMLElement>('[style*="min-height"]');
      expect(row?.style.minHeight, link.textContent).toBe('44px');
    }
  });

  it('twelve kinds in order', () => {
    setViewport(...EXPANDED);
    draw(fixtures.howWeCountMoney);
    const rows = tableRows('kinds');
    expect(rows).toHaveLength(12);
    const { t } = createI18n();
    expect(
      rows.map((row) =>
        within(row)
          .getAllByRole('cell')
          .map((cell) => cell.textContent),
      ),
    ).toEqual(
      MONEY_CHANNELS.map((channel) => [
        t(`funding:ui.channel.${channel}`),
        t(`method:channel.${channel}`),
        t(`method:channelSource.${channel}`),
      ]),
    );
    expect(rows.map((row) => within(row).getAllByRole('cell')[0]?.textContent)).toEqual([
      "A committee's own contribution",
      'Earmarked through a committee',
      'Independent spending, supporting',
      'Independent spending, opposing',
      'Communication costs, supporting',
      'Communication costs, opposing',
      'Electioneering communications',
      'Through a joint fundraising committee',
      'Joint fundraising transfer',
      'Reported on Form 3L',
      'State contribution',
      'State independent spending',
    ]);
    expect(
      within(section('kinds'))
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Kind', 'What it is', 'Read from']);
    expect(rows[1]?.textContent).toContain('11 CFR 110.6');
    expect(rows[1]?.textContent).toContain("The passing committee's own filings only.");
  });

  it('the numbers come from the API', () => {
    setViewport(...COMPACT);
    const sent = moneyOf(fixtures.howWeCountMoney);
    draw(fixtures.howWeCountMoney);
    expect(tableRows('numbers').map((row) => row.textContent)).toEqual(
      numberSentences(sent.thresholds),
    );
    const pages = section('pages');
    expect(pages.textContent).toContain('2023-24 and 2025-26');
    for (const cents of [sent.ruleM.directCents, sent.ruleM.independentCents]) {
      expect(pages.textContent).toContain(money(cents));
    }
    expect(pages.textContent).toContain(
      `every federal committee's row of ${money(sent.thresholds.rowFloorCents)} or more appears in Funding.`,
    );

    // Every figure doubled, and one period in place of two: the page says what it was sent.
    const doubled: Money = {
      ...sent,
      thresholds: {
        rowFloorCents: sent.thresholds.rowFloorCents * 2,
        smallGroup: sent.thresholds.smallGroup * 2,
        medianMinCampaigns: sent.thresholds.medianMinCampaigns * 2,
        shortListDirectMinCents: sent.thresholds.shortListDirectMinCents * 2,
        shortListDirectMax: sent.thresholds.shortListDirectMax * 2,
        shortListSpendingMinCents: sent.thresholds.shortListSpendingMinCents * 2,
        typeBreakdownMinBp: sent.thresholds.typeBreakdownMinBp * 2,
      },
      ruleM: {
        directCents: sent.ruleM.directCents * 2,
        independentCents: sent.ruleM.independentCents * 2,
        earmarkedCents: sent.ruleM.earmarkedCents * 3,
        cycles: [2028],
      },
    };
    draw(withMoney(fixtures.howWeCountMoney, doubled));
    const sentences = tableRows('numbers').map((row) => row.textContent);
    expect(sentences).toEqual(numberSentences(doubled.thresholds));
    expect(sentences).not.toEqual(numberSentences(sent.thresholds));
    const after = section('pages');
    expect(after.textContent).toContain('2027-28');
    expect(after.textContent).not.toContain('2025-26');
    for (const cents of [
      doubled.ruleM.directCents,
      doubled.ruleM.independentCents,
      doubled.ruleM.earmarkedCents,
    ]) {
      expect(after.textContent).toContain(money(cents));
    }
    expect(after.textContent).not.toContain(money(sent.ruleM.directCents));
    expect(after.textContent).toContain(
      `every federal committee's row of ${money(doubled.thresholds.rowFloorCents)} or more appears in Funding.`,
    );

    // The platforms are the ones sent, in their order, with the basis as written.
    setViewport(...EXPANDED);
    draw(fixtures.howWeCountMoney);
    expect(tableRows('platforms').map((row) => row.textContent)).toEqual(
      sent.platforms.map((platform) => `${platform.name}${platform.basis}`),
    );
  });

  it('nine statuses in order', () => {
    const sent = moneyOf(fixtures.howWeCountMoney);
    const countOf = (line: 'line23' | 'spending', status: string): string => {
      const row = sent.filersByStatus.find(
        (each) => each.cycle === 2026 && each.line === line && each.status === status,
      );
      if (row === undefined) {
        throw new Error(`the fixture has no ${line} row for ${status}`);
      }
      return count(row.count);
    };

    // Five columns leave no column of the page the room a count nobody knows needs, so at every
    // width each status is a block under its name, in the same order with the same counts.
    for (const viewport of [EXPANDED, COMPACT]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.howWeCountMoney);
      const width = String(viewport[0]);
      expect(within(section('status')).queryAllByRole('columnheader'), width).toHaveLength(0);
      expect(within(section('status')).queryAllByRole('table'), width).toHaveLength(0);
      const blocks = tableRows('status');
      expect(blocks, width).toHaveLength(9);
      blocks.forEach((block, index) => {
        const status = STATUS_ORDER[index] ?? 'reconciled';
        const name = `${status} ${width}`;
        expect(block.textContent.startsWith(STATUS_NAMES[index] ?? ''), name).toBe(true);
        // Each value stands beside the name of its column.
        for (const header of [
          'Meaning',
          'Rows',
          'Committees, contributions',
          'Committees, spending',
        ]) {
          expect(within(block).getByText(header), name).toBeTruthy();
        }
        expect(block.textContent, name).toContain(countOf('line23', status));
        expect(block.textContent, name).toContain(countOf('spending', status));
      });
      // A status says how the app read a filing, in the catalog's words.
      expect(blocks[6]?.textContent, width).toContain(
        'Our reading of its filings did not match the total it reported, so its rows are not shown.',
      );
      expect(blocks[6]?.textContent, width).toContain('Rows not shown');
    }

    // The title says which period the counts are of, and that it is not over.
    expect(titleOf('status')).toBe('Committees by status, 2025-26 so far');
    expect(screen.queryByTestId('method.section-status-period')).toBeNull();
  });

  it('the status table opens on the newest period that has ended, and says which', () => {
    setViewport(...COMPACT);
    const sent = moneyOf(fixtures.howWeCountMoney);
    const countsOf = (cycle: number, first: number): Money['filersByStatus'] =>
      STATUS_ORDER.map((status, index) => ({
        cycle,
        line: 'line23' as const,
        status,
        count: first + index,
      }));
    const money: Money = {
      ...sent,
      filersByStatus: [...countsOf(2028, 0), ...countsOf(2026, 500), ...countsOf(2024, 700)],
    };
    const page = withMoney(fixtures.howWeCountMoney, money);

    // On November 2, 2026 the 2025-26 period is not over.
    draw(page);
    expect(titleOf('status')).toBe('Committees by status, 2023-24');
    expect(tableRows('status')[0]?.textContent).toContain('700');

    // On January 1, 2027 the almost empty 2027-28 period has begun: the page opens 2025-26.
    draw(page, {}, new Date('2027-01-01T00:00:00.000Z'));
    expect(titleOf('status')).toBe('Committees by status, 2025-26');
    expect(tableRows('status')[0]?.textContent).toContain('500');

    // Another period is one tap away, named in the same way.
    const periods = screen.getByTestId('method.section-status-period');
    expect(
      within(periods)
        .getAllByRole('radio')
        .map((each) => each.getAttribute('aria-label')),
    ).toEqual(['2027-28 so far', '2025-26', '2023-24']);
    fireEvent.click(within(periods).getByRole('radio', { name: '2023-24' }));
    expect(titleOf('status')).toBe('Committees by status, 2023-24');
    expect(tableRows('status')[0]?.textContent).toContain('700');
  });

  it('missing counts are not known yet', () => {
    for (const viewport of [EXPANDED, COMPACT]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.howWeCountAllUnknown);
      const rows = tableRows('status');
      expect(rows).toHaveLength(9);
      for (const row of rows) {
        const unknown = within(row).getAllByText(UNKNOWN);
        expect(unknown).toHaveLength(2);
        // No digit stands in a count's place: a count nobody sent is never zero.
        expect(row.textContent).not.toMatch(/\d/u);
      }
    }
    // The period is rule M's newest that has ended; no count of it is known.
    expect(titleOf('status')).toBe('Committees by status, 2023-24');

    // One status with no row among rows that were sent: that one alone is not known yet.
    setViewport(...EXPANDED);
    const sent = moneyOf(fixtures.howWeCountMoney);
    const partial: Money = {
      ...sent,
      filersByStatus: sent.filersByStatus.filter(
        (row) => !(row.status === 'held' && row.line === 'spending'),
      ),
    };
    draw(withMoney(fixtures.howWeCountMoney, partial));
    const rows = tableRows('status');
    expect(rows.map((row) => within(row).queryAllByText(UNKNOWN).length)).toEqual([
      0, 0, 0, 0, 0, 0, 0, 1, 0,
    ]);
    // The count that was sent stands beside its column's name, and the other is the tag alone.
    const held = rows[7] ?? document.body;
    expect(held.textContent).toContain('Committees, contributions 5');
    expect(held.textContent.endsWith(`Committees, spending ${UNKNOWN}`)).toBe(true);

    // No platform sent: the section keeps its sentence and draws no table.
    draw(fixtures.howWeCountAllUnknown);
    expect(section('platforms').textContent).toContain('A payment platform passes on');
    expect(screen.queryByTestId('method.section-platforms-table')).toBeNull();
  });

  it('not shown, empty and full', () => {
    setViewport(...COMPACT);
    draw(fixtures.howWeCountNotShownEmpty);
    expect(section('not-shown').textContent).toBe(
      'Committees whose rows are not shown' +
        'Every FEC committee read from its own filings matched its reported totals.',
    );

    draw(fixtures.howWeCountMoney);
    const [, period, ...lines] = words(section('not-shown')).map((node) => node.textContent);
    // The lines stand under the period they are about.
    expect(period).toBe('2025-26 so far');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('Fixture Committee A PAC');
    expect(lines[0]).toContain('12.4%');
    expect(lines[1]).toContain('Fixture Committee B Fund');
    expect(lines[1]).toContain('3.1%');
    // The third was sent with no ratio and reads the sentence that states none.
    expect(lines[2]).toContain('Fixture Committee C Action Fund');
    expect(lines[2]).not.toContain('%');
    expect(section('not-shown').textContent).not.toContain('Every FEC committee read from');
  });

  it('anchor focuses its heading', () => {
    setViewport(...COMPACT);
    cleanup();
    const landing = withData(fixtures.howWeCountMoney, { anchor: 'not-shown' });
    const view = renderWithProviders(frame(landing));
    const focused = (): string | null => document.activeElement?.getAttribute('id') ?? null;
    expect(focused()).toBe('not-shown');
    expect(section('not-shown').contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.textContent).toBe('Committees whose rows are not shown');

    // The same address again moves nothing; another one moves focus to its section.
    view.rerender(frame({ ...landing, refreshing: true }));
    expect(focused()).toBe('not-shown');
    view.rerender(frame(withData(landing, { anchor: 'corrections' })));
    expect(focused()).toBe('corrections');
    // A section of the record part is landed on the same way.
    view.rerender(frame(withData(fixtures.howWeCountFull, { anchor: 'coverage' })));
    expect(focused()).toBe('coverage');
    expect(document.activeElement?.textContent).toBe('Coverage by body');

    // No anchor, or one the page does not have: no section's heading takes focus.
    for (const anchor of [null, 'topics', '']) {
      draw(withData(fixtures.howWeCountMoney, { anchor }));
      expect(
        PAGE_ANCHORS.some((each) => each === focused()),
        String(anchor),
      ).toBe(false);
    }
  });

  it('nineteen sections in order', () => {
    setViewport(...EXPANDED);
    const root = draw(fixtures.howWeCountFull);
    expect(drawnSections(root)).toEqual(PAGE_ANCHORS.map((anchor) => `method.section-${anchor}`));
    expect(drawnSections(root)).toHaveLength(19);
    // Every anchor an address may name has its section.
    expect([...PAGE_ANCHORS]).toEqual([...METHOD_ANCHORS]);
    // Each section's heading carries its anchor, so the page's address can name it.
    for (const anchor of PAGE_ANCHORS) {
      const heading = section(anchor).querySelector(`[id="${anchor}"]`);
      expect(heading?.textContent, anchor).toBe(TITLES[anchor]);
    }
  });

  it('contents follow the drawn sections', () => {
    setViewport(...EXPANDED);
    const linked = (vm: HowWeCountViewModel): string[] => {
      const root = draw(vm);
      return within(within(root).getByTestId('method.contents'))
        .getAllByRole('link')
        .map((link) => (link.getAttribute('href') ?? '').replace('/how-we-count#', ''));
    };
    // The records switch off: no link to sections 10 to 15, and none of them drawn.
    expect(linked(fixtures.howWeCountMoneyOnly)).toEqual([...MONEY_PAGE]);
    for (const anchor of ['topics', ...RECORD_SECTIONS, 'coverage']) {
      expect(screen.queryByTestId(`method.section-${anchor}`), anchor).toBeNull();
    }
    expect(document.querySelector('[data-testid^="method.topic-"]')).toBeNull();
    // The funding switch off: no link to the money sections, how donors are grouped among them.
    expect(linked(fixtures.howWeCountRecordOnly)).toEqual([
      ...RECORD_SECTIONS,
      'coverage',
      'corrections',
    ]);
    expect(screen.queryByTestId('method.section-money')).toBeNull();
    expect(screen.queryByTestId('method.section-sources')).toBeNull();
    expect(screen.queryByTestId('method.section-topics')).toBeNull();
    // The topic lists not published: every section but the tenth.
    expect(linked(fixtures.howWeCountTopicsNotPublished)).toEqual(
      PAGE_ANCHORS.filter((anchor) => anchor !== 'topics'),
    );
    expect(screen.queryByTestId('method.section-topics')).toBeNull();
    expect(linked(fixtures.howWeCountFull)).toEqual([...PAGE_ANCHORS]);
  });

  it('a phone draws sentences as sentences', () => {
    setViewport(...COMPACT);
    draw(fixtures.howWeCountFull);
    // What a table or a list says in words has the weight and the edge of the page's text.
    for (const [anchor, said] of [
      ['kinds', "The spender's reports and its 24- and 48-hour notices."],
      ['status', 'Its rows are held until a check is finished.'],
      ['topics', 'Fixture subject A: committees whose stated purpose is fixture program A.'],
      ['rubric', 'expand fixture program A1'],
      ['motions', 'A yes vote is for the measure'],
    ] as const) {
      const [words] = within(section(anchor)).getAllByText(said);
      expect(words?.style.fontFamily, anchor).toBe('PlusJakartaSans-Regular');
      expect(['right', 'end'], anchor).not.toContain(words?.style.textAlign);
    }
  });

  it('a name of the contents that takes two lines keeps clear of the next', () => {
    setViewport(...COMPACT);
    draw(fixtures.howWeCountFull);
    const link = screen.getByTestId('method.contents-status');
    // The row is inside the link, so that all of it answers a press.
    const line = link.querySelector<HTMLElement>('[style*="min-height"]');
    expect(line?.style.minHeight).toBe(`${String(size.target)}px`);
    expect(line?.style.paddingTop).toBe(`${String(space.x1)}px`);
    expect(line?.style.paddingBottom).toBe(`${String(space.x1)}px`);
  });

  it('the two new sections', () => {
    setViewport(...COMPACT);
    draw(fixtures.howWeCountFull);
    // How donors are grouped stands with the money sections, after the payment platforms.
    const sources = section('sources');
    expect(within(sources).getByRole('heading', { level: 2 }).textContent).toBe(
      'How we group donors',
    );
    expect(sources.querySelector('[id="sources"]')).not.toBeNull();
    for (const said of [
      'by the employer and the occupation each contributor reported',
      'by a code they filed with the FEC where there is one, or by a reviewed decision',
      'An AI model proposes a group for the contributions the rule cannot place',
      // Different people, not contributions: one person can give many times.
      'A group of fewer than 5 different people is not shown.',
      'No individual is named',
      'The groups are updated when new filings are loaded.',
    ]) {
      expect(sources.textContent, said).toContain(said);
    }
    expect(section('platforms').compareDocumentPosition(sources)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(sources.compareDocumentPosition(section('status'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // Where executive actions are read stands with the record part, after the motion rules.
    const executive = section('executive');
    expect(within(executive).getByRole('heading', { level: 2 }).textContent).toBe(
      'Where executive actions come from',
    );
    expect(executive.querySelector('[id="executive"]')).not.toBeNull();
    for (const said of [
      "the legislature's own record of each bill's actions",
      'the official register that publishes them',
      'only when the list published by U.S. Immigration and Customs Enforcement names the agency',
    ]) {
      expect(executive.textContent, said).toContain(said);
    }
    expect(section('motions').compareDocumentPosition(executive)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(executive.compareDocumentPosition(section('coverage'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // Statements only: the section holds no table, figure or control.
    expect(executive.querySelector('[role="table"], [role="button"], a, svg, img')).toBeNull();
    // Each is named in the contents list, and each goes with its part's switch.
    expect(screen.getByTestId('method.contents-sources').getAttribute('href')).toBe(
      '/how-we-count#sources',
    );
    expect(screen.getByTestId('method.contents-executive').getAttribute('href')).toBe(
      '/how-we-count#executive',
    );
    draw(fixtures.howWeCountMoneyOnly);
    expect(screen.queryByTestId('method.section-executive')).toBeNull();
    expect(screen.getByTestId('method.section-sources')).toBeTruthy();
    draw(fixtures.howWeCountRecordOnly);
    expect(screen.queryByTestId('method.section-sources')).toBeNull();
    expect(screen.getByTestId('method.section-executive')).toBeTruthy();
    // An address that names either lands on its heading, as on any section's.
    for (const anchor of ['sources', 'executive'] as const) {
      draw(withData(fixtures.howWeCountFull, { anchor }));
      expect(document.activeElement?.getAttribute('id'), anchor).toBe(anchor);
      expect(document.activeElement?.textContent, anchor).toBe(TITLES[anchor]);
    }
  });

  it('a few sentences say what is counted, before the contents', () => {
    setViewport(...COMPACT);
    const said = (vm: HowWeCountViewModel): string => {
      draw(vm);
      return screen.getByTestId('method.summary').textContent;
    };
    const full = said(fixtures.howWeCountFull);
    expect(full).toContain('Campaign money is what campaigns and committees reported');
    expect(full).toContain('Votes are recorded floor votes.');
    expect(full).toContain('It reads "not known yet".');
    expect(
      screen
        .getByTestId('method.summary')
        .compareDocumentPosition(screen.getByTestId('method.contents')),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // A part that is switched off is not spoken of.
    expect(said(fixtures.howWeCountMoneyOnly)).not.toContain('Votes');
    expect(said(fixtures.howWeCountRecordOnly)).not.toContain('Campaign money');
  });

  it('says what holds for federal money only, and what for state and local money', () => {
    setViewport(...COMPACT);
    draw(fixtures.howWeCountMoney);
    const said = (id: string): string => section(id).textContent;
    expect(said('money')).toContain(
      'reported to the Federal Election Commission and to state and local agencies',
    );
    expect(said('order')).toContain("state and local rows the donor's name");
    expect(said('status')).toContain('This covers only committees that file with the FEC.');
    expect(said('pages')).toContain('A committee that files with the FEC has a page here when');
  });

  it('the places: counted in words, and each list one tap away, 20 rows at a time', () => {
    setViewport(...COMPACT);
    draw(fixtures.howWeCountMoney);
    const places = section('places');
    expect(places.textContent).toContain(
      'Campaign money is loaded for the federal level, 29 states, the District of Columbia, and 2 cities and counties.',
    );
    expect(places.textContent).toContain('It is not known yet for 20 states.');
    expect(places.textContent).toContain('It is not shown for North Carolina.');
    expect(places.textContent).toContain('Money data was last loaded on Nov 20, 2026.');
    expect(within(places).queryAllByRole('listitem')).toHaveLength(0);

    fireEvent.click(screen.getByTestId('method.section-places-show-loaded'));
    const loaded = screen.getByTestId('method.section-places-loaded');
    expect(within(loaded).getAllByRole('listitem')).toHaveLength(20);
    expect(screen.getByTestId('method.section-places-loaded-0').textContent).toContain(
      '2 two-year periods, 2023-24 to 2025-26. Reports through Oct 15, 2026. Last checked Nov 20, 2026.',
    );
    // Both lists are open: their controls look alike and are told apart by name.
    fireEvent.click(screen.getByTestId('method.section-places-show-missing'));
    const named = ['loaded', 'missing'].map((list) => {
      const more = screen.getByTestId(`method.section-places-${list}-more`);
      expect(more.textContent).toBe('Show more');
      return more.getAttribute('aria-label');
    });
    expect(named).toEqual([
      'Show more: Places with money data',
      'Show more: States without money data',
    ]);
    fireEvent.click(screen.getByTestId('method.section-places-loaded-more'));
    expect(within(loaded).getAllByRole('listitem')).toHaveLength(33);
    // The control is gone with the last row, and the first new row has the focus.
    expect(screen.queryByTestId('method.section-places-loaded-more')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('method.section-places-loaded-20'));

    const missing = screen.getByTestId('method.section-places-missing');
    expect(within(missing).getAllByRole('listitem')).toHaveLength(20);
    expect(screen.getByTestId('method.section-places-missing-0').textContent).toBe(
      'AlabamaNot known yet. Official site: al.example.org.',
    );
    // Each name opens the state's official page outside the app.
    const link = screen.getByTestId('method.section-places-missing-0-link');
    expect(link.getAttribute('href')).toBe('https://al.example.org/campaign-money');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('an older answer has no places: no section and no link to one', () => {
    setViewport(...COMPACT);
    const { places: _left, ...older } = moneyOf(fixtures.howWeCountMoney);
    draw(withMoney(fixtures.howWeCountMoney, older));
    expect(screen.queryByTestId('method.section-places')).toBeNull();
    expect(screen.queryByTestId('method.contents-places')).toBeNull();
    expect(screen.getByTestId('method.section-kinds')).toBeTruthy();
  });

  it('the donor groups: how much was sorted, and each group with its official basis', () => {
    setViewport(...COMPACT);
    draw(fixtures.howWeCountMoney);
    const sorted = screen.getByTestId('method.section-sources-sorted');
    expect(within(sorted).getByRole('heading', { level: 3 }).textContent).toBe(
      'How much was sorted, 2023-24',
    );
    expect(sorted.textContent).toContain('61.5%');
    expect(sorted.textContent).not.toContain('59%');
    expect(screen.queryByTestId('method.section-sources-groups')).toBeNull();
    fireEvent.click(screen.getByTestId('method.section-sources-show-groups'));
    const groups = screen.getByTestId('method.section-sources-groups');
    expect(within(groups).getAllByRole('listitem')).toHaveLength(20);
    fireEvent.click(screen.getByTestId('method.section-sources-groups-more'));
    expect(within(groups).getAllByRole('listitem')).toHaveLength(23);
    expect(groups.textContent).toContain('Industry. Basis: code 11, industry-codes.example.org.');

    // Nothing sorted yet is said, and no share is made up.
    draw(fixtures.howWeCountAllUnknown);
    expect(section('sources').textContent).toContain('How much was sorted is not known yet.');
    expect(screen.queryByTestId('method.section-sources-show-groups')).toBeNull();
  });

  it('the committees not shown stand 20 at a time under their period', () => {
    setViewport(...COMPACT);
    draw(fixtures.howWeCountLongLists);
    const notShown = section('not-shown');
    const periods = (): string[] =>
      within(notShown)
        .getAllByRole('heading', { level: 3 })
        .map((each) => each.textContent);
    const count = (): number => notShown.textContent.split('Fixture Committee').length - 1;
    expect(count()).toBe(20);
    expect(periods()).toEqual(['2025-26 so far']);
    fireEvent.click(screen.getByTestId('method.section-not-shown-more'));
    expect(count()).toBe(40);
    expect(periods()).toEqual(['2025-26 so far', '2023-24']);
    fireEvent.click(screen.getByTestId('method.section-not-shown-more'));
    expect(count()).toBe(46);
    expect(screen.queryByTestId('method.section-not-shown-more')).toBeNull();
  });

  it('the list opens on demand', () => {
    setViewport(...COMPACT);
    const onOpenTopic = vi.fn<(issueId: string) => void>();
    draw(withData(fixtures.howWeCountFull, { onOpenTopic }));
    // Each topic says what was sent about it, and no committee is listed until asked for.
    const topic = screen.getByTestId(`method.topic-${TOPIC}`);
    expect(within(topic).getByRole('heading', { level: 3 }).textContent).toBe('Fixture Topic A');
    for (const words of [
      'Fixture subject A: committees whose stated purpose is fixture program A.',
      'fixture term one, fixture term two, and fixture term three',
      'fixture exclusion one and fixture exclusion two',
      'People named, by party',
      'Democratic: 31',
      'Republican: 18',
    ]) {
      expect(topic.textContent, words).toContain(words);
    }
    expect(committeeRows()).toHaveLength(0);
    expect(screen.queryByTestId('method.basis-sheet')).toBeNull();
    const show = screen.getByTestId(`method.topic-show-${TOPIC}`);
    expect(show.textContent).toBe('Show the 12 listed committees');
    fireEvent.click(show);
    expect(onOpenTopic).toHaveBeenCalledTimes(1);
    expect(onOpenTopic).toHaveBeenCalledWith(TOPIC);
    // A topic with no listed committee has no list to show.
    expect(screen.getByTestId(`method.topic-${EMPTY_TOPIC}`)).toBeTruthy();
    expect(screen.queryByTestId(`method.topic-show-${EMPTY_TOPIC}`)).toBeNull();
  });

  it('rows open the basis sheet', () => {
    setViewport(...COMPACT);
    const sent = readyOf(fixtures.howWeCountTopicOpen).data.topicLists[TOPIC]?.list?.items ?? [];
    const onOpen = vi.fn<ReadyData['basis']['onOpen']>();
    const { basis } = fixtures.howWeCountTopicOpen.data;
    draw(withData(fixtures.howWeCountTopicOpen, { basis: { ...basis, onOpen } }));
    // The committees in the order sent, each named and nothing more, behind one press.
    const rows = committeeRows();
    expect(rows.map((row) => row.textContent)).toEqual(sent.map((item) => item.name));
    expect(sent).toHaveLength(5);
    expect(screen.queryByTestId(`method.topic-show-${TOPIC}`)).toBeNull();
    const third = rows[2];
    if (third === undefined) {
      throw new Error('a row is missing');
    }
    fireEvent.click(third);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(sent[2], TOPIC);

    // The sheet of the open item: the committee names it, with its topic, its basis and its page.
    const item = sent[1];
    if (item === undefined) {
      throw new Error('the list has no second item');
    }
    const sheet = screen.getByRole('dialog', { name: item.name });
    expect(sheet.getAttribute('data-testid')).toBe('method.basis-sheet');
    expect(sheet.textContent).toContain('Fixture Topic A');
    expect(sheet.textContent).toContain(
      "On this topic's list because its own description says: 'a committee that supports fixture program A in every fixture election' (fixture-committee-b.example, read Monday, March 1, 2027).",
    );
    expect(sheet.textContent).toContain('Reviewed Wednesday, March 3, 2027');
    const page = within(sheet).getByTestId('method.basis-sheet-committee');
    expect(page.getAttribute('href')).toBe(`/committees/${item.fecId}`);
    expect(within(sheet).getByTestId('method.basis-sheet-report').textContent).toBe(
      'Report a problem',
    );
    // One sheet: the report sheet is closed while the basis is shown.
    expect(screen.queryByTestId('record.report-sheet')).toBeNull();
  });

  it('the report closes the basis first', () => {
    setViewport(...COMPACT);
    const calls: string[] = [];
    const targets: ReportSheetTarget[] = [];
    const { basis } = fixtures.howWeCountTopicOpen.data;
    draw(
      withData(fixtures.howWeCountTopicOpen, {
        basis: {
          ...basis,
          onClose: () => {
            calls.push('close');
          },
        },
        report: signedIn((target) => {
          calls.push('open');
          targets.push(target);
        }),
      }),
    );
    fireEvent.click(screen.getByTestId('method.basis-sheet-report'));
    // Never a sheet over a sheet: the basis goes first, then the report opens for the same item.
    expect(calls).toEqual(['close', 'open']);
    expect(targets).toEqual([
      {
        targetType: 'entity_topic_link',
        targetKey: basis.item?.reportTarget.targetKey,
        subject: basis.item?.name,
      },
    ]);
  });

  it('the report sheet is drawn once, for the placement reported', () => {
    setViewport(...COMPACT);
    draw(fixtures.howWeCountReportOpen);
    const sheets = screen.getAllByTestId('record.report-sheet');
    expect(sheets).toHaveLength(1);
    const sheet = sheets[0] ?? document.body;
    expect(sheet.getAttribute('role')).toBe('dialog');
    // It names the committee, says what a report on a placement is checked against, and offers
    // no choice of reasons: a placement has one.
    expect(sheet.textContent).toContain('Report a problem');
    expect(sheet.textContent).toContain('Fixture Committee B Fund');
    expect(sheet.textContent).toContain(
      "Accepted: the committee's own published description, or its FEC registration.",
    );
    expect(within(sheet).queryByRole('radiogroup')).toBeNull();
    expect(within(sheet).queryAllByRole('radio')).toHaveLength(0);
    expect(screen.queryByTestId('method.basis-sheet')).toBeNull();
  });

  it('held placement in the sheet', () => {
    setViewport(...COMPACT);
    draw(fixtures.howWeCountBasisUnderReview);
    const held = fixtures.howWeCountBasisUnderReview.data.basis.item;
    const sheet = screen.getByTestId('method.basis-sheet');
    expect(screen.getByRole('dialog', { name: held?.name ?? '' })).toBe(sheet);
    expect(within(sheet).getByRole('status').textContent).toBe('Under review');
    // Nothing of the held placement's basis or of its review is in the tree.
    expect(document.body.textContent).not.toContain("its name includes 'fixture term two'");
    expect(sheet.textContent).not.toContain("On this topic's list");
    expect(sheet.textContent).not.toContain('Reviewed');
    // Its row keeps its place in the list, by the committee's name alone.
    expect(committeeRows()[3]?.textContent).toBe(held?.name);
  });

  it('leaving the page closes the basis sheet', () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    const { basis } = fixtures.howWeCountTopicOpen.data;
    draw(withData(fixtures.howWeCountTopicOpen, { basis: { ...basis, onClose } }));
    expect(onClose).not.toHaveBeenCalled();
    // Another screen covers this one, as following the committee's link does.
    act(() => {
      setScreenFocused(false);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    // With no sheet open, leaving closes nothing.
    onClose.mockClear();
    act(() => {
      setScreenFocused(true);
    });
    draw(withData(fixtures.howWeCountFull, { basis: { ...basis, item: null, onClose } }));
    act(() => {
      setScreenFocused(false);
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('paging states', () => {
    setViewport(...COMPACT);
    // The first page loading: rows of lines, and neither the control nor a committee.
    draw(fixtures.howWeCountTopicLoading);
    const loading = screen.getByTestId(`method.topic-${TOPIC}-loading`);
    expect(loading.querySelectorAll('[aria-busy="true"]')).toHaveLength(3);
    // A committee's row has no mark at its start, and neither has the row that stands for it.
    expect(loading.querySelectorAll('[style*="border-radius: 9999px"]')).toHaveLength(0);
    expect(committeeRows()).toHaveLength(0);
    expect(screen.queryByTestId(`method.topic-show-${TOPIC}`)).toBeNull();

    // A page that failed: the rows that loaded, then what failed with another try.
    const onMore = vi.fn<() => void>();
    draw(withList(fixtures.howWeCountTopicMoreFailed, { onMore }));
    expect(committeeRows()).toHaveLength(5);
    const failed = screen.getByTestId(`method.topic-${TOPIC}-error`);
    expect(failed.textContent).toContain('Try again');
    expect(screen.queryByTestId(`method.topic-${TOPIC}-more`)).toBeNull();
    fireEvent.click(screen.getByTestId(`method.topic-${TOPIC}-error-retry`));
    expect(onMore).toHaveBeenCalledTimes(1);

    // More to read: one control for the next page.
    draw(withList(fixtures.howWeCountTopicOpen, { status: 'ready', onMore }));
    const more = screen.getByTestId(`method.topic-${TOPIC}-more`);
    expect(more.textContent).toBe('Show more');
    expect(more.getAttribute('aria-label')).toMatch(/^Show more: ./u);
    fireEvent.click(more);
    expect(onMore).toHaveBeenCalledTimes(2);
    // The next page on its way: a row of lines under the rows, and no control.
    draw(withList(fixtures.howWeCountTopicOpen, { status: 'loadingMore' }));
    expect(committeeRows()).toHaveLength(5);
    expect(screen.queryByTestId(`method.topic-${TOPIC}-more`)).toBeNull();
    expect(
      screen.getByTestId(`method.topic-${TOPIC}`).querySelector('[aria-busy="true"]'),
    ).not.toBeNull();
    // The whole list read: the rows and nothing after them.
    draw(withList(fixtures.howWeCountTopicOpen, { status: 'end' }));
    expect(committeeRows()).toHaveLength(5);
    expect(screen.queryByTestId(`method.topic-${TOPIC}-more`)).toBeNull();
    expect(screen.queryByTestId(`method.topic-${TOPIC}-error`)).toBeNull();
    expect(
      screen.getByTestId(`method.topic-${TOPIC}`).querySelector('[aria-busy="true"]'),
    ).toBeNull();
  });

  it('topic anchor focuses its heading', () => {
    setViewport(...COMPACT);
    cleanup();
    renderWithProviders(frame(fixtures.howWeCountAnchor));
    // The address names a topic: its heading takes focus, and its list stands open under it.
    const topic = screen.getByTestId(`method.topic-${TOPIC}`);
    expect(document.activeElement?.getAttribute('id')).toBe(`topic-${TOPIC}`);
    expect(topic.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.textContent).toBe('Fixture Topic A');
    expect(committeeRows()).toHaveLength(5);
    // A topic whose block is not drawn takes no focus.
    for (const vm of [
      withData(fixtures.howWeCountTopicsNotPublished, { anchor: `topic-${TOPIC}` }),
      withData(fixtures.howWeCountFull, { anchor: 'topic-transit' }),
    ]) {
      draw(vm);
      expect(document.activeElement?.getAttribute('id') ?? '').not.toMatch(/^topic-/u);
    }
  });

  it('the record part says what was sent', () => {
    setViewport(...EXPANDED);
    draw(fixtures.howWeCountFull);
    const rubric = fixtures.howWeCountFull.data.rubric;
    if (rubric?.status !== 'ready') {
      throw new Error('the fixture has no rubric');
    }
    const { thresholds } = rubric.data;
    // The counting rule: five numbered conditions, then the thresholds and the smallest counts.
    const counting = section('counting');
    expect(within(counting).getAllByRole('listitem')).toHaveLength(5);
    expect(tableRows('counting').map((row) => row.textContent)).toEqual([
      `Direction lines from ${count(thresholds.directionLineMin)} counted votes`,
      `A category from ${count(thresholds.categoryMin)} counted votes`,
      `Contested from ${(thresholds.contestedShareBp / 100).toFixed(1)}% on the losing side`,
      `Complete vote data from ${(thresholds.completenessBp / 100).toFixed(1)}% of roll calls linked`,
    ]);
    const smallest = screen.getAllByTestId(/^method\.section-counting-smallest-\d+$/u);
    expect(smallest.map((row) => row.textContent)).toEqual(
      thresholds.smallestPassing.map((row) => `${count(row.of)}${count(row.for)}`),
    );
    expect(smallest).toHaveLength(12);
    expect(counting.textContent).toContain(`Rule version ${rubric.data.ruleVersion}`);

    // The rubric issue by issue, and each body's motion rules, under level 3 headings.
    expect(
      within(section('rubric'))
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(rubric.data.issues.map((issue) => issue.topicName));
    expect(section('rubric').textContent).toContain('expand fixture program A1');
    expect(section('rubric').textContent).toContain('Version v3');
    const motions = section('motions');
    expect(within(motions).getByRole('heading', { level: 3 }).textContent).toBe('Fixture House');
    expect(
      within(motions)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Kind', 'Examples', 'A yes vote', 'Treated as']);
    expect(motions.textContent).toContain('Counted, with the motion named');

    // Coverage: one table per scope, then the counted body's composition and its checks.
    const coverage = section('coverage');
    expect(within(coverage).getByTestId('method.coverage-0').textContent).toContain(
      'Fixture Senate',
    );
    expect(within(coverage).getByTestId('method.coverage-1').textContent).toContain(
      'Fixture State House',
    );
    expect(coverage.textContent).toContain('The fixture chamber publishes no roll calls yet.');
    expect(coverage.textContent).toContain(
      'Of the 48 measures counted in the Fixture House since 2025, 17 were backed by most Republicans and opposed by most Democrats, 14 the reverse, and 11 had majorities of both.',
    );
    expect(coverage.textContent).toContain(
      '6 measures decided only on procedural votes are listed, not counted.',
    );
    const checks = within(coverage).getByTestId('method.asymmetry-0');
    expect(
      screen
        .getAllByTestId(/^method\.asymmetry-0-\d+$/u)
        .map((row) => within(row).getAllByRole('cell')[0]?.textContent),
    ).toEqual([
      'Most Republicans',
      'Most Democrats',
      'Majorities of both',
      "Neither party's majority",
    ]);
    expect(checks.getAttribute('aria-label') ?? checks.textContent).toContain('Fixture House');
    expect(screen.queryByTestId('method.asymmetry-1')).toBeNull();

    // A day nobody sent is "not known yet", in the table and never a blank.
    draw(fixtures.howWeCountAllUnknown);
    expect(
      screen
        .getAllByTestId(/^method\.coverage-0-\d+$/u)
        .map((row) => within(row).queryAllByText(UNKNOWN).length),
    ).toEqual([1, 1]);
  });

  it("the way to a body's minutes fills a row of its own, 44 high", () => {
    const { data } = fixtures.howWeCountFull;
    if (data.coverage?.status !== 'ready') {
      throw new Error('the fixture has its coverage');
    }
    const bodies = data.coverage.data.bodies.map((body) => ({
      ...body,
      minutesUrl: 'https://example.test/minutes',
    }));
    draw(withData(fixtures.howWeCountFull, { coverage: { ...data.coverage, data: { bodies } } }));
    const links = screen.getAllByTestId(/^method\.coverage-\d+-minutes-\d+$/u);
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link.getAttribute('href')).toBe('https://example.test/minutes');
      const row = link.querySelector<HTMLElement>('[style*="min-height"]');
      expect(row?.style.minHeight).toBe('44px');
    }
  });

  it('empty record parts say so', () => {
    setViewport(...COMPACT);
    draw(fixtures.howWeCountRecordEmpty);
    expect(section('rubric').textContent).toBe('The rubric' + 'The rubric is not published yet.');
    expect(section('motions').textContent).toBe(
      'Motion rules' + "No body's motion rules are published yet.",
    );
    expect(section('coverage').textContent).toBe('Coverage by body' + 'No body is loaded yet.');
    for (const anchor of ['rubric', 'motions', 'coverage']) {
      expect(section(anchor).querySelector('[role="table"], [role="list"]'), anchor).toBeNull();
    }
  });

  it('part states', () => {
    setViewport(...COMPACT);
    // The record part on its way: every section keeps its heading, over lines where its tables
    // will stand; the first section's statements are the catalog's, and stand already.
    const loading = draw(fixtures.howWeCountRecordPartLoading);
    expect(drawnSections(loading)).toEqual(
      PAGE_ANCHORS.map((anchor) => `method.section-${anchor}`),
    );
    expect(section('record').textContent).toContain(
      'Directions are measured against effects the app chose for its 19 issues.',
    );
    for (const anchor of ['counting', 'rubric', 'motions', 'coverage']) {
      expect(section(anchor).querySelector('[aria-busy="true"]'), anchor).not.toBeNull();
      expect(section(anchor).querySelector('[role="table"]'), anchor).toBeNull();
    }
    expect(loading.querySelector('[role="alert"]')).toBeNull();

    // The rubric failed and coverage arrived: one notice under the first heading, with another
    // try, and coverage drawn.
    const onRetry = vi.fn<() => void>();
    const failed = draw(
      withData(fixtures.howWeCountRecordPartError, {
        rubric: { status: 'error', code: 'internal', onRetry },
      }),
    );
    const notices = failed.querySelectorAll('[data-testid$="-error"]');
    expect([...notices].map((notice) => notice.getAttribute('data-testid'))).toEqual([
      'method.rubric-error',
    ]);
    expect(section('record').contains(notices[0] ?? null)).toBe(true);
    fireEvent.click(screen.getByTestId('method.rubric-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    for (const anchor of ['counting', 'rubric', 'motions'] as const) {
      expect(section(anchor).textContent, anchor).toBe(TITLES[anchor]);
    }
    expect(within(section('coverage')).getByTestId('method.coverage-0')).toBeTruthy();

    // Coverage failed by itself: its own notice under its heading.
    const onCoverage = vi.fn<() => void>();
    draw(
      withData(fixtures.howWeCountFull, {
        coverage: { status: 'error', code: 'unavailable', onRetry: onCoverage },
      }),
    );
    expect(within(section('coverage')).getByTestId('method.coverage-error')).toBeTruthy();
    fireEvent.click(screen.getByTestId('method.coverage-retry'));
    expect(onCoverage).toHaveBeenCalledTimes(1);
    expect(section('counting').querySelector('[role="table"]')).not.toBeNull();
  });

  it('party only in words', () => {
    for (const [viewport, theme] of [
      [EXPANDED, 'light'],
      [COMPACT, 'dark'],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.howWeCountFull, { theme });
      const tones = [written(color[theme].text), written(color[theme].textSecondary)];
      // Every word of the two places that name a party is in a text tone: no party has a color.
      for (const part of [section('coverage'), screen.getByTestId(`method.topic-${TOPIC}`)]) {
        for (const node of words(part)) {
          if (node.style.color === '' || node.closest('[role="button"], [role="link"]') !== null) {
            continue;
          }
          expect(tones, `${theme}: ${node.textContent}`).toContain(node.style.color);
        }
        expect(part.querySelectorAll('svg, img'), theme).toHaveLength(0);
      }
      // The four majorities read alike: one type, one tone, one row after another.
      const names = screen.getAllByTestId(/^method\.asymmetry-0-\d+$/u).map((row) => words(row)[0]);
      expect(names).toHaveLength(4);
      expect(new Set(names.map((node) => node?.style.cssText)).size, theme).toBe(1);
      // And so do the parties a topic's list names.
      const parties = words(screen.getByTestId(`method.topic-${TOPIC}`)).filter((node) =>
        /^(?:Democratic|Republican): \d+$/u.test(node.textContent),
      );
      expect(parties).toHaveLength(2);
      expect(new Set(parties.map((node) => node.style.cssText)).size, theme).toBe(1);
    }
  });

  it('no table of money against votes', () => {
    setViewport(...EXPANDED);
    const votes = [
      'Most Republicans',
      'Most Democrats',
      'Majorities of both',
      'measures counted',
      'counted votes',
      'Labels checked',
      'A yes vote',
    ];
    for (const vm of [fixtures.howWeCountFull, fixtures.howWeCountTopicOpen]) {
      const root = draw(vm);
      for (const part of drawnSections(root).map((id) => screen.getByTestId(id))) {
        const id = part.getAttribute('data-testid') ?? '';
        // A section holds committees or amounts, or it holds votes and their counts: never both.
        const holdsMoney = /\$\d|Fixture Committee|Fixture Platform/u.test(part.textContent);
        const holdsVotes = votes.some((each) => part.textContent.includes(each));
        expect(holdsMoney && holdsVotes, id).toBe(false);
      }
      // The section that lists committees draws no table, and the one that counts measures names
      // no committee.
      expect(section('topics').querySelector('[role="table"]')).toBeNull();
      expect(section('coverage').textContent).not.toContain('Fixture Committee');
    }
    expect(committeeRows()).toHaveLength(5);
  });

  it('stale disables the report control', () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    const onOpen = vi.fn<(target: ReportSheetTarget) => void>();
    const { basis } = fixtures.howWeCountTopicOpen.data;
    draw({
      ...withData(fixtures.howWeCountTopicOpen, {
        basis: { ...basis, onClose },
        report: signedIn(onOpen),
      }),
      stale: true,
    });
    const control = screen.getByTestId('method.basis-sheet-report');
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(control.textContent).toBe('Needs a connection');
    fireEvent.click(control);
    expect(onClose).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('the money part loads, fails and is switched off by itself', () => {
    setViewport(...COMPACT);
    // Switched off: the corrections section alone, and the contents list names nothing else.
    const off = draw(withData(fixtures.howWeCountMoney, { money: null }));
    expect(
      within(within(off).getByTestId('method.contents'))
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Corrections']);
    expect(screen.queryByTestId('method.section-money')).toBeNull();
    expect(section('corrections')).toBeTruthy();

    // Loading: lines in the sections' place, and the corrections section drawn already.
    const loading = draw(withData(fixtures.howWeCountMoney, { money: { status: 'loading' } }));
    expect(within(loading).getByTestId('method.money-loading')).toBeTruthy();
    expect(screen.queryByTestId('method.section-status')).toBeNull();
    expect(section('corrections')).toBeTruthy();
    expect(
      within(within(loading).getByTestId('method.contents')).getAllByRole('link'),
    ).toHaveLength(12);

    // Failed: what went wrong, and another try.
    const onRetry = vi.fn<() => void>();
    const failed = draw(
      withData(fixtures.howWeCountMoney, {
        money: { status: 'error', code: 'unavailable', onRetry },
      }),
    );
    expect(within(failed).getByTestId('method.money-error').textContent).not.toBe('');
    fireEvent.click(within(failed).getByTestId('method.money-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('method.section-status')).toBeNull();
  });

  it('logged out', () => {
    setViewport(...COMPACT);
    const onReady = vi.fn<() => void>();
    const vm = withData(fixtures.howWeCountLoggedOut, {
      publicPage: { ...publicPageVisitor, onReady },
    });
    cleanup();
    const view = renderWithProviders(frame(vm));
    expect(onReady).toHaveBeenCalledTimes(1);
    view.rerender(frame({ ...vm, refreshing: true }));
    expect(onReady).toHaveBeenCalledTimes(1);
    // A visitor reads the same page, and nothing on it prompts for the app.
    const visitor = screen.getByTestId('method.screen').textContent;
    expect(document.querySelector('[data-testid^="nudge"]')).toBeNull();
    expect(draw(fixtures.howWeCountMoney).textContent).toBe(visitor);

    // A visitor's report control in the basis sheet is the correction form's link, and following
    // it opens no sheet and closes none.
    const onClose = vi.fn<() => void>();
    const { basis } = fixtures.howWeCountTopicOpen.data;
    draw(
      withData(fixtures.howWeCountTopicOpen, {
        basis: { ...basis, onClose },
        report: reportFlowStates.reportLoggedOut,
        publicPage: publicPageVisitor,
      }),
    );
    const form = screen.getByTestId('method.basis-sheet-report');
    expect(form.getAttribute('role')).toBe('link');
    expect(form.textContent).toBe(REPORT_FORM);
    expect(form.getAttribute('href')).toBe(reportFlowStates.reportLoggedOut.supportHref);
    expect(screen.queryByTestId('record.report-sheet')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});
