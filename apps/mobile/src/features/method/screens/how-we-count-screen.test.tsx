import { formatMoney, formatNumber } from '@citizenrun/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { publicPageVisitor } from '@/features/record';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { Text } from '@/ui/components/text';

import { METHOD_ANCHORS } from '../view-models/constants';
import * as fixtures from '../view-models/how-we-count.fixtures';
import type { HowWeCountViewModel } from '../view-models/how-we-count.types';

import { HowWeCountScreenView } from './how-we-count-screen';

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
const SECTION_TITLES = [
  'What Funding shows',
  'The kinds of row',
  'The numbers',
  'Order and comparison',
  'Which committees have a page',
  'Payment platforms',
  "How complete each committee's rows are",
  'Committees whose rows are not shown',
  'What public records do not show',
  'Corrections',
];

type ReadyModel = Extract<HowWeCountViewModel, { status: 'ready' }>;
type ReadyData = ReadyModel['data'];
type Money = Extract<NonNullable<ReadyData['money']>, { status: 'ready' }>['data'];

function frame(vm: HowWeCountViewModel): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <HowWeCountScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: HowWeCountViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(frame(vm), options);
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

/** The same page around other money rules. */
function withMoney(vm: HowWeCountViewModel, money: Money): ReadyModel {
  return withData(vm, { money: { status: 'ready', data: money, refreshing: false, stale: false } });
}

function section(anchor: string): HTMLElement {
  return screen.getByTestId(`method.section-${anchor}`);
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
    `A row of ${floor} or more shows its exact amount. A smaller amount is shown as under ${floor}.`,
    `No amount or count is shown for fewer than ${count(thresholds.smallGroup)} individuals.`,
    `A median among campaigns is printed only when ${count(thresholds.medianMinCampaigns)} or more campaigns have such a row.`,
    `The short list holds the first ${count(thresholds.shortListDirectMax)} own contributions of ${money(thresholds.shortListDirectMinCents)} or more, every earmarked row, and every spending row of ${money(thresholds.shortListSpendingMinCents)} or more. Show all lists everything from ${floor}.`,
    `Committee money is split by the FEC's committee types only when it is at least ${share}% of total receipts.`,
  ];
}

describe('HowWeCountScreenView', () => {
  it('renders every fixture', { timeout: 30_000 }, () => {
    expect(Object.keys(FIXTURES).sort()).toEqual([
      'howWeCountAllUnknown',
      'howWeCountAnchor',
      'howWeCountError',
      'howWeCountLoading',
      'howWeCountLoggedOut',
      'howWeCountMoney',
      'howWeCountNotFound',
      'howWeCountNotShownEmpty',
      'howWeCountOffline',
      'howWeCountStale',
    ]);
    for (const [viewport, theme] of [
      [COMPACT, 'light'],
      [EXPANDED, 'dark'],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm, { theme });
        for (const leak of [
          '{{',
          'method:',
          'funding:',
          'record:',
          'errors:',
          'common:',
          'money.',
        ]) {
          expect(document.body.textContent, `${name}: ${leak}`).not.toContain(leak);
        }
        // One level 1 heading in every state: the bar's title.
        const headings = within(root).getAllByRole('heading', { level: 1 });
        expect(
          headings.map((heading) => heading.textContent),
          name,
        ).toEqual(['How we count']);
        // The typed shell is gone.
        expect(document.querySelector('[data-testid$="typed-shell"]'), name).toBeNull();
        if (vm.status !== 'ready') {
          expect(screen.queryByTestId('method.contents'), name).toBeNull();
          continue;
        }
        // The sections in the page's order, each a level 2 heading, and nothing else at that level.
        expect(
          within(root)
            .getAllByRole('heading', { level: 2 })
            .map((heading) => heading.textContent),
          name,
        ).toEqual(SECTION_TITLES);
        expect(
          [...root.querySelectorAll('[data-testid^="method.section-"]')]
            .map((part) => part.getAttribute('data-testid') ?? '')
            .filter((id) => !/-(?:table|table-\d+|log|form)$/u.test(id)),
          name,
        ).toEqual(METHOD_ANCHORS.map((anchor) => `method.section-${anchor}`));
      }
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
    expect(links.map((link) => link.textContent)).toEqual(SECTION_TITLES);
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      METHOD_ANCHORS.map((anchor) => `/how-we-count#${anchor}`),
    );
    expect(links.map((link) => link.getAttribute('data-testid'))).toEqual(
      METHOD_ANCHORS.map((anchor) => `method.contents-${anchor}`),
    );
    // Each link's anchor is the id of its section's heading, and the list stands before them all.
    for (const anchor of METHOD_ANCHORS) {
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
  });

  it('the kinds of row, in the order Funding lists them', () => {
    setViewport(...EXPANDED);
    draw(fixtures.howWeCountMoney);
    const rows = tableRows('kinds');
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
      `every committee's row of ${money(sent.thresholds.rowFloorCents)} or more appears in Funding.`,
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
      `every committee's row of ${money(doubled.thresholds.rowFloorCents)} or more appears in Funding.`,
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
          'Committees today, contributions',
          'Committees today, spending',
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

    // The counts are those of the newest period that has any: an older period's are not drawn.
    const older: Money = {
      ...sent,
      filersByStatus: [
        ...sent.filersByStatus,
        ...STATUS_ORDER.map((status) => ({
          cycle: 2024,
          line: 'line23' as const,
          status,
          count: 987_654,
        })),
      ],
    };
    draw(withMoney(fixtures.howWeCountMoney, older));
    expect(section('status').textContent).not.toContain(count(987_654));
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
    expect(held.textContent).toContain('Committees today, contributions 5');
    expect(held.textContent.endsWith(`Committees today, spending ${UNKNOWN}`)).toBe(true);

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
        'Every committee read from its own filings matched its reported totals.',
    );

    draw(fixtures.howWeCountMoney);
    const lines = words(section('not-shown'))
      .map((node) => node.textContent)
      .slice(1);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('Fixture Committee A PAC');
    expect(lines[0]).toContain('12.4%');
    expect(lines[1]).toContain('Fixture Committee B Fund');
    expect(lines[1]).toContain('3.1%');
    // The third was sent with no ratio and reads the sentence that states none.
    expect(lines[2]).toContain('Fixture Committee C Action Fund');
    expect(lines[2]).not.toContain('%');
    expect(section('not-shown').textContent).not.toContain('Every committee read from');
  });

  it('anchor focuses its heading', () => {
    setViewport(...COMPACT);
    cleanup();
    const view = renderWithProviders(frame(fixtures.howWeCountAnchor));
    const focused = (): string | null => document.activeElement?.getAttribute('id') ?? null;
    expect(focused()).toBe('not-shown');
    expect(section('not-shown').contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.textContent).toBe('Committees whose rows are not shown');

    // The same address again moves nothing; another one moves focus to its section.
    view.rerender(frame({ ...fixtures.howWeCountAnchor, refreshing: true }));
    expect(focused()).toBe('not-shown');
    view.rerender(frame(withData(fixtures.howWeCountAnchor, { anchor: 'corrections' })));
    expect(focused()).toBe('corrections');

    // No anchor, or one the page does not have: no section's heading takes focus.
    for (const anchor of [null, 'topics', '']) {
      draw(withData(fixtures.howWeCountMoney, { anchor }));
      expect(
        METHOD_ANCHORS.some((each) => each === focused()),
        String(anchor),
      ).toBe(false);
    }
  });

  it('no milestone 15 section', () => {
    setViewport(...EXPANDED);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      for (const anchor of ['topics', 'record', 'counting', 'rubric', 'motions', 'coverage']) {
        expect(screen.queryByTestId(`method.section-${anchor}`), `${name}: ${anchor}`).toBeNull();
        expect(screen.queryByTestId(`method.contents-${anchor}`), `${name}: ${anchor}`).toBeNull();
      }
      // No part of the page opens a sheet or reports from here.
      expect(root.querySelector('[data-testid^="method.topic-"]'), name).toBeNull();
      expect(root.querySelector('[data-testid^="method.basis-sheet"]'), name).toBeNull();
    }
  });

  it('plain type only', { timeout: 30_000 }, () => {
    setViewport(...COMPACT);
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
    expect(numerals.length).toBeGreaterThan(0);
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm);
        for (const node of words(root)) {
          if (node.style.fontFamily === '') {
            // A link inside a line takes its line's type.
            expect(node.closest('[dir="auto"][style*="font-family"]'), name).not.toBeNull();
            continue;
          }
          const style = styleOf(node);
          expect(allowed, `${name}: ${node.textContent}`).toContain(style);
          expect(numerals, `${name}: ${node.textContent}`).not.toContain(style);
          // The strong weight stands on headings, a table's column headings and controls, and on a
          // phone on the value of a fact in a table's block: never on a sentence of the page.
          // The tag of a value nobody sent is a label of its own.
          const strong =
            style === bodyStrong || /-(?:Bold|ExtraBold)$/u.test(node.style.fontFamily);
          if (strong && node.textContent !== UNKNOWN) {
            expect(
              node.closest(
                '[role="heading"], [role="columnheader"], [role="button"], [role="link"], a, [role="list"][aria-label]',
              ),
              `${name}: ${node.textContent}`,
            ).not.toBeNull();
          }
        }
        if (vm.status !== 'ready') {
          continue;
        }
        // No bar, meter, ring, chart or picture: the page is words, tables and rules.
        expect(root.querySelector('img, [role="meter"], [role="progressbar"]'), name).toBeNull();
        // The only drawings are the bar's back arrow and the mark of a notice.
        for (const drawing of root.querySelectorAll<HTMLElement>('svg')) {
          expect(
            drawing.closest('a, [role="button"], [role="link"], [role="status"], [role="alert"]'),
            name,
          ).not.toBeNull();
        }
      }
    }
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
    ).toHaveLength(10);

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
  });
});
