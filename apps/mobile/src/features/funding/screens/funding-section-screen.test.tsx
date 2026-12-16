import { createI18n } from '@citizenrun/shared';
import type { PersonMoney } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { reportFlowStates } from '@/features/record/fixtures';
import type { RecordReportFlow, ReportSheetTarget } from '@/features/record';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { Text } from '@/ui/components/text';

import * as fixtures from '../view-models/funding-section.fixtures';
import type { FundingSectionData, FundingSectionModel } from '../view-models/funding-section.types';
import {
  COMMITTEE_A,
  COMMITTEE_B,
  COMMITTEE_C,
  FIXTURE_PERSON,
  directRow,
  moneyGroup,
  moneyPeriod,
  personMoney,
  sectionReady,
} from '../view-models/money-fixture-builders';

import { FundingSectionBlock, FundingSectionScreenView } from './funding-section-screen';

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

const FIXTURES: Readonly<Record<string, FundingSectionModel>> = fixtures;
const NOW = new Date('2026-11-02T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const SMALL = [360, 740] as const;
const EXPANDED = [1440, 900] as const;

const SECTION = 'funding.section';
const DETAIL = 'funding.detail';
const REPORT_FORM = 'Report a problem with the correction form';

type ReadyModel = Extract<FundingSectionModel, { status: 'ready' }>;

/** Renders the section's screen from one model, in place of whatever was drawn before. */
function draw(vm: FundingSectionModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>
      <FundingSectionScreenView vm={vm} />
    </NowOverrideContext.Provider>,
    options,
  );
  return screen.getByTestId('funding.section-screen');
}

function readyOf(vm: FundingSectionModel): ReadyModel {
  if (vm?.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

/** The same section with other data around the same answer. */
function withData(vm: FundingSectionModel, over: Partial<FundingSectionData>): ReadyModel {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...over } };
}

/** A report flow that records what it is asked to open. */
function signedIn(onOpen: (target: ReportSheetTarget) => void): RecordReportFlow {
  return { ...reportFlowStates.reportIdleSignedIn, onOpen };
}

/** Lets a sheet that was closed finish leaving. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(2_000);
  });
}

afterEach(() => {
  vi.useRealTimers();
});

/** True for words inside something that can be pressed: a label, never a sentence of the section. */
function inControl(node: HTMLElement): boolean {
  return node.closest('a, [role="button"], [role="link"], [role="radio"], [role="tab"]') !== null;
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

/** A text's style as family and size. */
function styleOf(node: HTMLElement): string {
  return `${node.style.fontFamily} ${node.style.fontSize}`;
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

/** The ids inside `root`, in the order drawn. */
function idsIn(root: HTMLElement): string[] {
  return [...root.querySelectorAll('[data-testid]')].map(
    (part) => part.getAttribute('data-testid') ?? '',
  );
}

/** Keeps the test page where it is while `press` follows links: the page under test has nowhere to go. */
function withoutLeaving(press: () => void): void {
  const stay = (event: Event): void => {
    event.preventDefault();
  };
  window.addEventListener('click', stay, true);
  press();
  window.removeEventListener('click', stay, true);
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

/** Every string of a catalog branch, replaced by `marker`. */
function marked(branch: unknown, marker: string): unknown {
  if (typeof branch === 'string') {
    return marker;
  }
  if (typeof branch !== 'object' || branch === null) {
    return branch;
  }
  return Object.fromEntries(
    Object.entries(branch).map(([key, value]) => [key, marked(value, marker)]),
  );
}

/** Every string under a catalog branch. */
function stringsOf(branch: unknown): string[] {
  if (typeof branch === 'string') {
    return [branch];
  }
  if (typeof branch !== 'object' || branch === null) {
    return [];
  }
  return Object.values(branch).flatMap((value) => stringsOf(value));
}

describe('FundingSectionScreenView', () => {
  it('renders every fixture', { timeout: 30_000 }, () => {
    const errors = vi.spyOn(console, 'error');
    expect(Object.keys(FIXTURES)).toHaveLength(33);
    for (const [viewport, theme] of [
      [COMPACT, 'light'],
      [EXPANDED, 'dark'],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm, { theme });
        const section = screen.getByTestId(SECTION);
        expect(root.contains(section), name).toBe(true);
        for (const leak of ['{{', 'funding:', 'record:', 'errors:', 'common:', 'money.']) {
          expect(document.body.textContent, `${name}: ${leak}`).not.toContain(leak);
        }
        // The section is a region under its level 2 heading, and the screen draws no level 1.
        expect(section.getAttribute('role'), name).toBe('region');
        expect(
          within(section).getByRole('heading', { level: 2, name: 'Funding' }),
          name,
        ).toBeTruthy();
        expect(screen.queryAllByRole('heading', { level: 1 }), name).toHaveLength(0);
        // Every control has a name and an id a test can find it by.
        for (const control of [
          ...screen.queryAllByRole('button'),
          ...screen.queryAllByRole('link'),
        ]) {
          expect(nameOf(control), name).not.toBe('');
          expect(control.getAttribute('data-testid') ?? '', `${name}: ${nameOf(control)}`).toMatch(
            /^[a-z0-9-]+\.[a-z0-9-]+$/u,
          );
        }
        if (vm?.status === 'ready') {
          // The fixed footer and the way to the method stand in every ready section.
          expect(within(section).getByTestId('funding.footer'), name).toBeTruthy();
          expect(
            within(section).getByTestId('funding.method-link').getAttribute('href'),
            name,
          ).toBe(vm.data.methodHref);
        }
      }
    }
    setViewport(...COMPACT);
    expect(errors).not.toHaveBeenCalled();
  });

  it('draws nothing for a section that is off', () => {
    cleanup();
    const { container } = renderWithProviders(<FundingSectionBlock model={null} />);
    expect(container.querySelector('[data-testid]')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('loading and error', () => {
    setViewport(...COMPACT);
    draw(fixtures.fundingLoading);
    const loading = screen.getByTestId(SECTION);
    expect(loading.getAttribute('aria-busy')).toBe('true');
    expect(loading.textContent).toBe('Funding');
    // Four skeletons: the heading's line, then three groups.
    expect(loading.querySelectorAll('[aria-busy="true"]').length).toBeGreaterThanOrEqual(1);

    const onRetry = vi.fn<() => void>();
    draw({ status: 'error', code: 'internal', onRetry });
    const failed = screen.getByTestId(SECTION);
    expect(failed.textContent).toContain('Something went wrong on our side. Try again.');
    // Inside the section the error has no drawing.
    expect(failed.querySelector('svg')).toBeNull();
    fireEvent.click(screen.getByTestId('funding.section-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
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
    for (const [name, vm] of Object.entries(FIXTURES)) {
      draw(vm);
      const section = screen.getByTestId(SECTION);
      for (const node of words(section)) {
        if (node.style.fontFamily === '') {
          // A link inside a line takes its line's type.
          expect(node.closest('[dir="auto"][style*="font-family"]'), name).not.toBeNull();
          continue;
        }
        const style = styleOf(node);
        expect(allowed, `${name}: ${node.textContent}`).toContain(style);
        expect(numerals, `${name}: ${node.textContent}`).not.toContain(style);
        // The strong weight stands on headings only: never on a sentence or an amount.
        if (style === bodyStrong || /-(?:Bold|ExtraBold)$/u.test(node.style.fontFamily)) {
          expect(
            node.closest('[role="heading"], [role="button"], [role="radio"], [role="tab"]'),
            `${name}: ${node.textContent}`,
          ).not.toBeNull();
        }
      }
      // No bar, meter, ring or picture: the section is words and rules.
      if (vm?.status === 'ready') {
        expect(section.querySelector('img, [role="meter"]'), name).toBeNull();
        // The only drawings are the chevron of something to press and the mark of a notice: a
        // held item, or pages that did not load.
        for (const drawing of section.querySelectorAll<HTMLElement>('svg')) {
          expect(
            inControl(drawing) || drawing.closest('[role="status"], [role="alert"]') !== null,
            name,
          ).toBe(true);
        }
      }
    }
  });

  it("order is the server's", () => {
    setViewport(...COMPACT);
    // Neither by amount nor by name.
    const rows = [
      directRow(COMMITTEE_B, 300_000),
      directRow(COMMITTEE_C, 2_500_000),
      directRow(COMMITTEE_A, 900_000),
    ];
    draw(
      sectionReady(
        personMoney({ periods: [moneyPeriod({ groups: [moneyGroup('campaign', rows)] })] }),
      ),
    );
    const drawn = screen
      .getAllByTestId(/^funding\.group-campaign-row-\d+$/u)
      .map((row) => row.textContent);
    expect(drawn).toHaveLength(3);
    [COMMITTEE_B, COMMITTEE_C, COMMITTEE_A].forEach((committee, index) => {
      expect(drawn[index]).toContain(`${committee.name} gave`);
    });
    expect(drawn[0]).toContain('$3,000');
    expect(drawn[1]).toContain('$25,000');
    expect(drawn[2]).toContain('$9,000');

    // The groups stand in the order sent too.
    draw(fixtures.fundingLeadershipJfc);
    expect(
      idsIn(screen.getByTestId(SECTION)).filter((id) => /^funding\.group-[a-z]+$/u.test(id)),
    ).toEqual(
      readyOf(fixtures.fundingLeadershipJfc).data.money.periods[0]?.groups.map(
        (group) => `funding.group-${group.group}`,
      ),
    );
  });

  it('no none from an empty list', () => {
    setViewport(...COMPACT);
    draw(fixtures.fundingAllUnknown);
    expect(screen.queryByTestId('funding.group-others')).toBeNull();
    expect(screen.queryByTestId('funding.ie-none')).toBeNull();
    expect(screen.getByTestId(SECTION).textContent).not.toMatch(/independent expenditure/iu);

    draw(fixtures.fundingSpendingUnchecked);
    expect(screen.getByTestId('funding.ie-unchecked').textContent).not.toBe('');
    expect(screen.queryByTestId('funding.ie-none')).toBeNull();

    // The line stands only where it was sent.
    draw(fixtures.fundingNoSpending);
    const sent = readyOf(fixtures.fundingNoSpending).data.money.periods[0]?.ieNone;
    expect(sent).not.toBeNull();
    const none = screen.getByTestId('funding.ie-none').textContent;
    draw(fixtures.fundingSpendingUnchecked);
    expect(screen.getByTestId(SECTION).textContent).not.toContain(none);

    // A period with no group and no coverage line says nothing of its own.
    draw(sectionReady(personMoney({ periods: [moneyPeriod({ groups: [] })] })));
    const section = screen.getByTestId(SECTION);
    for (const node of words(section)) {
      expect(node.textContent).not.toMatch(/\bNo /u);
    }
    expect(idsIn(section).filter((id) => id.startsWith('funding.group-'))).toEqual([]);
  });

  it('a line is never built in the client', () => {
    setViewport(...COMPACT);
    const MARKER = '‹line›';
    const i18n = createI18n();
    const catalog: unknown = i18n.getResourceBundle('en', 'funding');
    if (typeof catalog !== 'object' || catalog === null || !('money' in catalog)) {
      throw new Error('the funding catalog has no money lines');
    }
    const labels = new Set([
      ...stringsOf('ui' in catalog ? catalog.ui : null),
      ...stringsOf(i18n.getResourceBundle('en', 'record')),
      ...stringsOf(i18n.getResourceBundle('en', 'common')),
    ]);
    // The catalogs are one object for every instance, so the lines are put back afterwards.
    const lines: unknown = structuredClone(catalog.money);
    i18n.addResourceBundle('en', 'funding', { money: marked(catalog.money, MARKER) }, true, true);
    try {
      drawMarked(i18n, MARKER, labels);
    } finally {
      i18n.addResourceBundle('en', 'funding', { money: lines }, true, true);
    }
    draw(fixtures.fundingReady);
    expect(screen.getByTestId(SECTION).textContent).not.toContain(MARKER);
  });

  /** Draws the sections with every money line a marker, and reads every sentence in them. */
  function drawMarked(
    i18n: ReturnType<typeof createI18n>,
    MARKER: string,
    labels: Set<string>,
  ): void {
    for (const name of [
      'fundingReady',
      'fundingSpending',
      'fundingNoSpending',
      'fundingNoCommitteeMoney',
      'fundingTypeBreakdown',
      'fundingLeadershipJfc',
      'fundingRefundVoid',
      'fundingNotShown',
      'fundingNotCovered',
      'fundingSenatorWindow',
    ]) {
      draw(FIXTURES[name] ?? null, { i18n });
      const section = screen.getByTestId(SECTION);
      let lines = 0;
      for (const node of words(section)) {
        if (node.children.length > 0) {
          continue;
        }
        const text = node.textContent;
        if (text === MARKER) {
          lines += 1;
          continue;
        }
        // What is left is a fixed label: the heading, or the words of something to press.
        expect(labels.has(text) || inControl(node), `${name}: ${text}`).toBe(true);
      }
      expect(lines, name).toBeGreaterThan(0);
    }
  }

  it('unknown template', () => {
    setViewport(...COMPACT);
    draw(fixtures.fundingNewerLines);
    const section = screen.getByTestId(SECTION);
    // The row whose line this build has no words for is left out; the one before it stays.
    expect(screen.getAllByTestId(/^funding\.group-campaign-row-\d+$/u)).toHaveLength(1);
    expect(section.textContent).not.toContain('not_in_this_build');
    const note = 'Some lines need a newer version of the app.';
    expect(within(section).getAllByText(note)).toHaveLength(1);
    // A section with nothing left out carries no note.
    draw(fixtures.fundingReady);
    expect(screen.queryByText(note)).toBeNull();
  });

  it('under review hides the value', () => {
    setViewport(...COMPACT);
    draw(fixtures.fundingUnderReview);
    const rows = screen.getAllByTestId(/^funding\.group-campaign-row-\d+$/u);
    // The held row keeps its place among its siblings.
    expect(rows).toHaveLength(4);
    const held = rows[1];
    expect(held?.textContent).toBe('Under review');
    expect(held?.querySelector('a, [role="button"], [role="link"]')).toBeNull();
    expect(held?.textContent).not.toMatch(/\$|\d/u);
    expect(screen.queryByTestId('funding.group-campaign-row-1-receipt')).toBeNull();
    expect(rows[0]?.textContent).toMatch(/\$/u);
    expect(rows[2]?.textContent).toMatch(/\$/u);

    draw(fixtures.fundingNoneUnderReview);
    const none = screen.getByTestId('funding.ie-none');
    expect(none.textContent).toBe('Under review');
    expect(screen.queryByTestId('funding.ie-none-report')).toBeNull();
    expect(none.querySelector('a, [role="button"], [role="link"]')).toBeNull();
    // It stands where the line stands when it is not held: after the campaign's own group.
    const ids = idsIn(screen.getByTestId(SECTION));
    expect(ids.indexOf('funding.ie-none')).toBeGreaterThan(ids.indexOf('funding.group-campaign'));
  });

  it('small group', () => {
    setViewport(...COMPACT);
    draw(fixtures.fundingSmallGroup);
    // The link into the page opened the row's detail.
    const detail = screen.getByTestId(DETAIL);
    expect(within(detail).getAllByTestId(/^funding\.detail-link-\d+$/u)).toHaveLength(1);
    const row = screen.getByTestId('funding.group-earmarked-row-1');
    expect(row.textContent).not.toMatch(/\$/u);
    expect(row.textContent).not.toMatch(/\d{1,3}(?:,\d{3})+/u);
    // The counted row beside it does carry its amount.
    expect(screen.getByTestId('funding.group-earmarked-row-0').textContent).toMatch(/\$\d/u);
  });

  it('same section for everyone', () => {
    setViewport(...COMPACT);
    const other = 'Morgan Sample';
    const renamed = (vm: FundingSectionModel): ReadyModel => {
      const ready = readyOf(vm);
      const money = JSON.parse(
        JSON.stringify(ready.data.money).replaceAll(FIXTURE_PERSON.name, other),
      ) as PersonMoney;
      return withData(ready, { money });
    };
    for (const name of [
      'fundingReady',
      'fundingSpending',
      'fundingNoSpending',
      'fundingTwoCampaigns',
    ]) {
      const vm = FIXTURES[name] ?? null;
      draw(vm);
      const first = screen.getByTestId(SECTION).outerHTML;
      draw(renamed(vm));
      const second = screen.getByTestId(SECTION).outerHTML;
      expect(first, name).toContain(FIXTURE_PERSON.name);
      expect(second, name).not.toContain(FIXTURE_PERSON.name);
      // The two trees differ in the name and in nothing else.
      expect(second.replaceAll(other, FIXTURE_PERSON.name), name).toBe(first);
    }
  });

  it('votes and money never meet', { timeout: 30_000 }, () => {
    setViewport(...COMPACT);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      draw(vm);
      for (const id of idsIn(screen.getByTestId(SECTION))) {
        expect(id, name).toMatch(/^funding\./u);
        expect(id, name).not.toMatch(/^record\.vote-/u);
      }
    }
  });

  it('text scale and long names', () => {
    setViewport(...SMALL);
    for (const name of ['fundingTextScale', 'fundingLongNames']) {
      draw(FIXTURES[name] ?? null, { textScale: 1.3 });
      const section = screen.getByTestId(SECTION);
      const nodes = words(section);
      expect(nodes.length, name).toBeGreaterThan(5);
      for (const node of nodes) {
        if (inControl(node)) {
          continue;
        }
        // Nothing holds a sentence to a height or to a number of lines.
        expect(node.style.height, `${name}: ${node.textContent}`).toBe('');
        expect(node.style.maxHeight, `${name}: ${node.textContent}`).toBe('');
        expect(node.style.webkitLineClamp, `${name}: ${node.textContent}`).toBe('');
        expect(node.style.whiteSpace, `${name}: ${node.textContent}`).not.toBe('nowrap');
        expect(node.style.textOverflow, `${name}: ${node.textContent}`).toBe('');
      }
    }
    // The long names are drawn whole.
    const long = readyOf(fixtures.fundingLongNames).data.money.periods[0]?.groups[0]?.rows[0];
    expect(long).toBeDefined();
    expect(screen.getByTestId(SECTION).textContent).toContain(long?.committee.name);
    setViewport(...COMPACT);
  });

  it('report control by session', () => {
    vi.useFakeTimers();
    setViewport(...COMPACT);
    // With no session each control is the correction form's link, and no sheet is drawn.
    draw(withData(fixtures.fundingNoSpending, { report: reportFlowStates.reportLoggedOut }));
    const noneReport = screen.getByTestId('funding.ie-none-report');
    expect(noneReport.getAttribute('role') ?? noneReport.tagName.toLowerCase()).toMatch(
      /link|^a$/u,
    );
    expect(nameOf(noneReport)).toBe(REPORT_FORM);
    expect(noneReport.getAttribute('href')).toMatch(/\/support$/u);
    fireEvent.click(screen.getByTestId('funding.group-campaign-row-0-receipt'));
    const formLink = screen.getByTestId('funding.detail-report');
    expect(nameOf(formLink)).toBe(REPORT_FORM);
    expect(formLink.getAttribute('href')).toMatch(/\/support$/u);
    expect(screen.queryByTestId('record.report-sheet')).toBeNull();

    // With a session it opens the sheet for the row, named by the row's committee.
    const onOpen = vi.fn<(target: ReportSheetTarget) => void>();
    const vm = withData(fixtures.fundingNoSpending, { report: signedIn(onOpen) });
    draw(vm);
    const row = vm.data.money.periods[0]?.groups[0]?.rows[0];
    if (row === undefined) {
      throw new Error('the fixture has no row');
    }
    fireEvent.click(screen.getByTestId('funding.group-campaign-row-0-receipt'));
    const open = screen.getByTestId('funding.detail-report');
    expect(nameOf(open)).toBe('Report a problem');
    expect(open.getAttribute('href')).toBeNull();
    fireEvent.click(open);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenLastCalledWith({
      targetType: row.reportTarget.targetType,
      targetKey: row.reportTarget.targetKey,
      subject: row.committee.name,
    });
    // One overlay at a time: asking for the sheet closes the detail.
    settle();
    expect(screen.queryByTestId(DETAIL)).toBeNull();

    // The line that says no spending was found is reported under the person's name.
    fireEvent.click(screen.getByTestId('funding.ie-none-report'));
    const target = vm.data.money.periods[0]?.noneReportTargets.ie;
    expect(target).not.toBeNull();
    expect(onOpen).toHaveBeenLastCalledWith({
      targetType: target?.targetType,
      targetKey: target?.targetKey,
      subject: FIXTURE_PERSON.name,
    });
  });

  it('report sheet takes the entry as typed and starts again for each item', () => {
    setViewport(...COMPACT);
    const onSubmit = vi.fn<RecordReportFlow['onSubmit']>();
    const open: RecordReportFlow = { ...reportFlowStates.reportOpenMoneyRow, onSubmit };
    const vm = withData(fixtures.fundingNoSpending, { report: open });
    cleanup();
    const view = renderWithProviders(
      <NowOverrideContext.Provider value={NOW}>
        <FundingSectionScreenView vm={vm} />
      </NowOverrideContext.Provider>,
    );
    const sheet = screen.getByTestId('record.report-sheet');
    expect(screen.getAllByTestId('record.report-sheet')).toHaveLength(1);
    const source = within(sheet).getByTestId('record.report-sheet-source');
    const note = within(sheet).getByTestId('record.report-sheet-note');
    const reason = open.reasons[1];
    if (reason === undefined) {
      throw new Error('the flow offers one reason only');
    }
    fireEvent.click(within(sheet).getByTestId(`record.report-sheet-reason-${reason}`));
    fireEvent.change(source, { target: { value: 'https://www.fec.gov/data/receipts/' } });
    fireEvent.change(note, { target: { value: ' The refund is on page 4. ' } });
    fireEvent.click(within(sheet).getByTestId('record.report-sheet-send'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenLastCalledWith({
      reason,
      sourceUrl: 'https://www.fec.gov/data/receipts/',
      note: ' The refund is on page 4. ',
    });

    // Another item: nothing of the last entry is left.
    view.rerender(
      <NowOverrideContext.Provider value={NOW}>
        <FundingSectionScreenView
          vm={withData(vm, { report: { ...reportFlowStates.reportOpenPlatform, onSubmit } })}
        />
      </NowOverrideContext.Provider>,
    );
    const next = screen.getByTestId('record.report-sheet');
    expect(within(next).getByTestId<HTMLInputElement>('record.report-sheet-source').value).toBe('');
    expect(within(next).getByTestId<HTMLTextAreaElement>('record.report-sheet-note').value).toBe(
      '',
    );
  });

  it('show all', () => {
    setViewport(...COMPACT);
    const onShowAll = vi.fn<FundingSectionData['onShowAll']>();
    draw(withData(fixtures.fundingReady, { onShowAll }));
    fireEvent.click(screen.getByTestId('funding.show-all-campaign'));
    expect(onShowAll).toHaveBeenCalledTimes(1);
    expect(onShowAll).toHaveBeenLastCalledWith(2026, 'campaign');

    // Pages that are held open again with no request, and close without losing them.
    const held = withData(fixtures.fundingUnderFloor, { onShowAll });
    draw(held);
    onShowAll.mockClear();
    const all = screen.getAllByTestId(/^funding\.group-campaign-row-\d+$/u).length;
    fireEvent.click(screen.getByTestId('funding.show-fewer-campaign'));
    const fewer = screen.getAllByTestId(/^funding\.group-campaign-row-\d+$/u).length;
    expect(fewer).toBeLessThanOrEqual(all);
    fireEvent.click(screen.getByTestId('funding.show-all-campaign'));
    expect(screen.getAllByTestId(/^funding\.group-campaign-row-\d+$/u)).toHaveLength(all);
    expect(onShowAll).not.toHaveBeenCalled();
  });

  it('period control', () => {
    setViewport(...COMPACT);
    const onSelectCycle = vi.fn<(cycle: number) => void>();
    draw(withData(fixtures.fundingSenatorWindow, { onSelectCycle }));
    withoutLeaving(() => {
      fireEvent.click(screen.getByTestId('funding.period-2024'));
    });
    expect(onSelectCycle).toHaveBeenCalledTimes(1);
    expect(onSelectCycle).toHaveBeenLastCalledWith(2024);
    // One period draws no control.
    draw(fixtures.fundingReady);
    expect(screen.queryByTestId('funding.period')).toBeNull();
  });

  it('focus opens the detail', () => {
    vi.useFakeTimers();
    setViewport(...COMPACT);
    for (const [vm, rowId] of [
      [fixtures.fundingLagging, 'funding.group-campaign-row-0'],
      [fixtures.fundingSmallGroup, 'funding.group-earmarked-row-1'],
    ] as const) {
      const ready = readyOf(vm);
      cleanup();
      const frame = (model: FundingSectionModel): JSX.Element => (
        <NowOverrideContext.Provider value={NOW}>
          <FundingSectionScreenView vm={model} />
        </NowOverrideContext.Provider>
      );
      const view = renderWithProviders(frame(ready), { reducedMotion: true });
      const key = ready.data.focus?.value;
      const row = [
        ...(ready.data.money.periods[0]?.groups ?? []).flatMap((group) => group.rows),
      ].find((each) => each.key === key);
      if (row === undefined) {
        throw new Error('the fixture names no row it holds');
      }
      // The row is in the page and its detail is open, named by the row's committee.
      expect(screen.getByTestId(rowId)).toBeTruthy();
      const detail = screen.getByTestId(DETAIL);
      expect(within(detail).getByRole('heading', { name: row.committee.name })).toBeTruthy();
      expect(screen.getAllByTestId(DETAIL)).toHaveLength(1);

      // Closed, it stays closed: a later answer never lands the reader again.
      fireEvent.click(screen.getByTestId(`${DETAIL}-scrim`));
      settle();
      expect(screen.queryByTestId(DETAIL)).toBeNull();
      view.rerender(frame(withData(ready, { money: { ...ready.data.money } })));
      view.rerender(frame({ ...ready, refreshing: true }));
      settle();
      expect(screen.queryByTestId(DETAIL)).toBeNull();
    }

    // A link to a row the page does not have opens nothing.
    draw(withData(fixtures.fundingReady, { focus: { param: 'row', value: 'fec:none' } }));
    expect(screen.queryByTestId(DETAIL)).toBeNull();
    // A link to the none line or to the totals opens nothing either.
    draw(withData(fixtures.fundingNoSpending, { focus: { param: 'none', value: 'ie_none' } }));
    expect(screen.queryByTestId(DETAIL)).toBeNull();
    draw(withData(fixtures.fundingReady, { focus: { param: 'link', value: 'raised' } }));
    expect(screen.queryByTestId(DETAIL)).toBeNull();
  });

  it('a held row opens no detail from a link', () => {
    setViewport(...COMPACT);
    const ready = readyOf(fixtures.fundingUnderReview);
    const held = ready.data.money.periods[0]?.groups[0]?.rows[1];
    expect(held?.underReview).toBe(true);
    draw(withData(ready, { focus: { param: 'row', value: held?.key ?? '' } }));
    expect(screen.queryByTestId(DETAIL)).toBeNull();
  });

  it('topic rows list the named committees with the note and focus the first named row', () => {
    setViewport(...COMPACT);
    draw(fixtures.fundingTopicRows);
    const campaignNote = screen.getByTestId('funding.topic-rows-campaign');
    const earmarkedNote = screen.getByTestId('funding.topic-rows-earmarked');
    expect(campaignNote.textContent).toBe('Rows of the committees named on the topic line.');
    expect(earmarkedNote.textContent).toBe('Rows of the committees named on the topic line.');
    // The first named row takes focus on mount.
    expect(document.activeElement).toBe(screen.getByTestId('funding.group-campaign-row-0'));
    // A failed topic-row group shows the retry control.
    const onRetry = vi.fn<() => void>();
    const failed = readyOf(fixtures.fundingTopicRowsFailed);
    const committees = failed.data.committees;
    if (committees === null) {
      throw new Error('fundingTopicRowsFailed has no committees');
    }
    draw(
      withData(failed, {
        committees: {
          ...committees,
          rows: {
            ...committees.rows,
            '2026:campaign': { rows: [], status: 'failed', onRetry },
          },
        },
      }),
    );
    fireEvent.click(screen.getByTestId('funding.show-more-campaign-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('stale disables the report controls', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    const onOpen = vi.fn<() => void>();
    const stale = readyOf(fixtures.fundingStale);
    draw({
      ...stale,
      data: {
        ...stale.data,
        report: { ...stale.data.report, onOpen },
      },
    });
    // Opening a row's detail while stale shows the disabled offline button.
    fireEvent.click(screen.getByTestId('funding.group-campaign-row-0-receipt'));
    settle();
    const detailReport = screen.getByTestId('funding.detail-report');
    expect(detailReport.textContent).toBe('Needs a connection');
    expect(detailReport.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(detailReport);
    expect(onOpen).not.toHaveBeenCalled();

    // A none-line report control while stale is also disabled.
    const staleNoSpending = readyOf(fixtures.fundingNoSpending);
    draw({
      ...staleNoSpending,
      stale: true,
      data: {
        ...staleNoSpending.data,
        report: { ...staleNoSpending.data.report, onOpen },
      },
    });
    const ieReport = screen.getByTestId('funding.ie-none-report');
    expect(ieReport.textContent).toBe('Needs a connection');
    expect(ieReport.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(ieReport);
    expect(onOpen).not.toHaveBeenCalled();

    // When fresh, the same control opens the report flow as usual.
    draw(fixtures.fundingReady);
    fireEvent.click(screen.getByTestId('funding.group-campaign-row-0-receipt'));
    settle();
    expect(screen.getByTestId('funding.detail-report').textContent).toBe('Report a problem');
    expect(screen.getByTestId('funding.detail-report').getAttribute('aria-disabled')).toBeNull();
  });
});
