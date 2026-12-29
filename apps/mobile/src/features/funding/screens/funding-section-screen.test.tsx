import { createI18n, moneyShareKey } from '@citizenrun/shared';
import type { PersonMoney } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { reportFlowStates } from '@/features/record/fixtures';
import type { RecordReportFlow, ReportSheetTarget } from '@/features/record';
import { NowOverrideContext } from '@/lib/now';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { renderHookWithClient } from '@/test/render-hook';
import { openSharing, takeShared } from '@/test/shares';
import { Text } from '@/ui/components/text';
import { color } from '@/ui/tokens';

import { canShareMoney } from '../components/money-share';
import * as fixtures from '../view-models/funding-section.fixtures';
import type { FundingSectionData, FundingSectionModel } from '../view-models/funding-section.types';
import {
  COMMITTEE_A,
  COMMITTEE_B,
  COMMITTEE_C,
  FIXTURE_LEE,
  FIXTURE_PERSON,
  directRow,
  moneyGroup,
  moneyPeriod,
  personMoney,
  sectionReady,
} from '../view-models/money-fixture-builders';
import { useFundingSection } from '../view-models/use-funding-section';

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
const SCOPE_FIXTURES = [
  'fundingState',
  'fundingStateAsFiled',
  'fundingStateAsFiledNoSummary',
  'fundingBundled',
  'fundingPlatformTotal',
] as const;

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
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** True for words inside something that can be pressed: a label, never a sentence of the section. */
function inControl(node: HTMLElement): boolean {
  return (
    node.closest(
      'a, [role="button"], [role="link"], [role="radio"], [role="combobox"], [role="tab"]',
    ) !== null
  );
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  // The space that keeps two boxes' words apart in the page's text draws nothing.
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')].filter(
    (node) => node.textContent.trim() !== '',
  );
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** The sentence a row says: what a screen reader is told of it. */
function saidBy(item: HTMLElement): string | null | undefined {
  return item.querySelector('[role="group"]')?.getAttribute('aria-label');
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

/** Opens what is behind the campaign's amounts. */
function openAmounts(): void {
  fireEvent.click(screen.getByTestId('funding.raised-more'));
}

describe('FundingSectionScreenView', () => {
  it('renders every fixture', { timeout: 30_000 }, () => {
    const errors = vi.spyOn(console, 'error');
    expect(Object.keys(FIXTURES)).toHaveLength(59);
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
          ...screen.queryAllByRole('radio'),
          ...screen.queryAllByRole('combobox'),
        ]) {
          expect(nameOf(control), name).not.toBe('');
          expect(control.getAttribute('data-testid') ?? '', `${name}: ${nameOf(control)}`).toMatch(
            /^(?:[a-z0-9-]+\.[a-z0-9-]+|funding\.scope-WA(?:-FIXCO)?)$/u,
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

  it('renders every new fixture', () => {
    for (const name of SCOPE_FIXTURES) {
      draw(FIXTURES[name] ?? null);
      const section = screen.getByTestId(SECTION);
      expect(within(section).getByTestId('funding.section-period'), name).toBeTruthy();
      expect(within(section).getByTestId('funding.footer').textContent, name).not.toBe('');
    }
  });

  it('scopes under the names sent, with the system each is filed with', () => {
    // A county beside its state: each under the name sent for it, in the order sent.
    draw(fixtures.fundingLocalScope);
    const scope = screen.getByTestId('funding.scope');
    expect(within(scope).getAllByRole('radio').map(nameOf)).toEqual([
      'Washington',
      'Fixture County',
    ]);
    expect(within(scope).getByRole('radio', { name: 'Fixture County', checked: true })).toBe(
      screen.getByTestId('funding.scope-WA-FIXCO'),
    );
    // Under the control, the system the selected scope is filed with, as sent.
    const system = screen.getByTestId('funding.scope-system');
    expect(system.textContent).toBe('Filed with Fixture County Elections Office');
    expect(scope.compareDocumentPosition(system)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(system.compareDocumentPosition(screen.getByTestId('funding.section-period'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // The county's rows as filed, with the county's own site after them.
    const rows = within(screen.getByTestId('funding.group-state')).getAllByRole('listitem');
    expect(
      rows.map((row) =>
        words(row)
          .slice(0, 2)
          .map((node) => node.textContent),
      ),
    ).toEqual([
      ['Fixture Neighborhood Alliance', '$4,200'],
      ['Fixture Small Business Council', '$2,600'],
    ]);
    expect(rows.map(saidBy)).toEqual([
      'Fixture Neighborhood Alliance $4,200 (7 contributions)',
      'Fixture Small Business Council $2,600 (5 contributions)',
    ]);
    expect(screen.getByTestId('funding.state-see-all').getAttribute('href')).toBe(
      'https://elections.fixturecounty.example.org/search',
    );

    // A statewide scope beside the federal one.
    draw(fixtures.fundingStatewideScope);
    expect(within(screen.getByTestId('funding.scope')).getAllByRole('radio').map(nameOf)).toEqual([
      'Federal',
      'Washington',
    ]);
    expect(screen.getByTestId('funding.scope-system').textContent).toBe(
      'Filed with Fixture Disclosure Commission',
    );
    // A scope sent with no system: no line, and no word in its place.
    draw(fixtures.fundingState);
    expect(screen.queryByTestId('funding.scope-system')).toBeNull();
    expect(screen.getByTestId(SECTION).textContent).not.toContain('Filed with');
    // One scope: no control and no line.
    draw(fixtures.fundingReady);
    expect(screen.queryByTestId('funding.scope')).toBeNull();
    expect(screen.queryByTestId('funding.scope-system')).toBeNull();
  });

  it('new groups under their headings', () => {
    setViewport(...COMPACT);
    draw(fixtures.fundingCampaignSpending);
    const section = screen.getByTestId(SECTION);
    // How the campaign spent stands after every group of receipts, under the heading sent; what
    // others spent is last.
    const groups = idsIn(section).filter((id) => /^funding\.group-[a-z]+$/u.test(id));
    expect(groups).toEqual([
      'funding.group-campaign',
      'funding.group-earmarked',
      'funding.group-spending',
      'funding.group-others',
    ]);
    const spending = within(section).getByTestId('funding.group-spending');
    expect(within(spending).getByRole('heading', { level: 3 }).textContent).toBe(
      'How the campaign spent, as filed',
    );
    // Each purpose's subtotal is the first row of its payments, in the order sent; the people paid
    // are one total at the end, with no name.
    const rows = within(spending).getAllByRole('listitem');
    expect(rows.map(saidBy)).toEqual([
      'Advertising: $15,620 in total.',
      'Fixture Media Group: $12,500 for Advertising, Monday, September 14, 2026.',
      'Fixture Print Shop: $3,120 for Advertising, Sunday, August 30, 2026.',
      'Staff, salaries and overhead: $960 in total.',
      'Fixture Office Leasing: $960 for Staff, salaries and overhead, Tuesday, September 1, 2026.',
      'Payments to people: $18,400.',
    ]);
    // A payment keeps its filing one tap away; a subtotal and the people's total open nothing.
    expect(rows.map((row) => within(row).queryAllByRole('button').length)).toEqual([
      0, 1, 1, 0, 1, 0,
    ]);
    // Every row with a name is drawn the same, whatever its purpose and whoever was paid.
    const styles = rows.slice(0, -1).map((row) => {
      const line = words(row)[0];
      return line === undefined ? '' : `${styleOf(line)} ${line.style.color}`;
    });
    expect(new Set(styles).size).toBe(1);
    expect(spending.querySelector('img, svg:not([role="button"] svg), [role="meter"]')).toBeNull();

    // One tap behind a payment: its sentence again and the filing, with its host.
    fireEvent.click(screen.getByTestId('funding.group-spending-row-1-receipt'));
    const detail = screen.getByTestId(DETAIL);
    expect(within(detail).getByRole('heading').textContent).toBe(
      'How the campaign spent, as filed',
    );
    expect(detail.textContent).toContain(
      'Fixture Media Group: $12,500 for Advertising, Monday, September 14, 2026.',
    );
    const filing = screen.getByTestId('funding.detail-link-0');
    expect(filing.textContent).toBe('The payments as filed');
    expect(filing.getAttribute('href')).toBe('https://disclosure.example.org/filings/spend-1');
    expect(filing.getAttribute('target')).toBe('_blank');
    expect(detail.textContent).toContain('disclosure.example.org');

    // People only: the heading and the one total, which names no one.
    draw(fixtures.fundingSpendingPeopleOnly);
    const people = within(screen.getByTestId('funding.group-spending')).getAllByRole('listitem');
    expect(people.map((row) => row.textContent)).toEqual(['Payments to people: $23,100.']);

    // The reports filed with the state about the person: after the period's groups.
    draw(fixtures.fundingLobbying);
    const lobbying = screen.getByTestId('funding.group-lobbying');
    expect(within(lobbying).getByRole('heading', { level: 3 }).textContent).toBe(
      'Reported by lobbyists to Washington State',
    );
    expect(screen.getByTestId('funding.group-state').compareDocumentPosition(lobbying)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(lobbying.compareDocumentPosition(screen.getByTestId('funding.footer'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(within(lobbying).getAllByRole('listitem').map(saidBy)).toEqual([
      'Fixture Growers Council reported spending $480 related to Dana Fixture in 2025.',
      'Fixture Utility Company reported spending related to Dana Fixture in 2025.',
    ]);
    // One tap behind a report: the organisation, the sentence, where it is and when it was read.
    fireEvent.click(screen.getByTestId('funding.group-lobbying-row-0-receipt'));
    const report = screen.getByTestId(DETAIL);
    expect(within(report).getByRole('heading').textContent).toBe('Fixture Growers Council');
    expect(report.textContent).toContain('disclosure.example.org. Checked Oct 30.');
    expect(screen.getByTestId('funding.detail-link-0').getAttribute('href')).toBe(
      'https://disclosure.example.org/lobbying/lobby-1',
    );
    // No group where nothing is sent: a heading never stands over nothing.
    draw(fixtures.fundingReady);
    expect(screen.queryByTestId('funding.group-spending')).toBeNull();
    expect(screen.queryByTestId('funding.group-lobbying')).toBeNull();
  });

  it('lobbying reports stand where no campaign money is known, and the page still says so', () => {
    const uncovered = readyOf(fixtures.fundingNotCovered);
    const { lobbying } = readyOf(fixtures.fundingLobbying).data.money;
    const money = { ...uncovered.data.money, lobbying };
    draw({ ...uncovered, data: { ...uncovered.data, money } });
    expect(
      within(screen.getByTestId('funding.group-lobbying')).getAllByRole('listitem'),
    ).toHaveLength(lobbying.length);
    const said = screen.getByTestId('funding.section-screen').textContent;
    draw(fixtures.fundingNotCovered);
    const alone = screen.getByTestId('funding.section-screen').textContent;
    // The coverage line that opens the section is the same with the reports and without them.
    expect(said.slice(0, 60)).toBe(alone.slice(0, 60));
    expect(screen.queryByTestId('funding.group-lobbying')).toBeNull();
    // Under it stands the way to the places that are covered, a page of the app.
    const link = screen.getByTestId('funding.coverage-link');
    expect(link.textContent).toBe('Where campaign money is covered');
    expect(link.getAttribute('href')).toBe('/how-we-count#places');
    expect(link.getAttribute('target')).toBeNull();
  });

  it('where the money comes from', () => {
    setViewport(...COMPACT);
    draw(fixtures.fundingSources);
    const section = screen.getByTestId(SECTION);
    const block = within(section).getByTestId('funding.sources');
    // Under the period's totals and before its groups.
    expect(screen.getByTestId('funding.raised').compareDocumentPosition(block)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(block.compareDocumentPosition(screen.getByTestId('funding.group-campaign'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(within(block).getByRole('heading', { level: 3 }).textContent).toBe(
      'Where the money comes from',
    );
    expect(block.textContent).toContain('72.0% of itemized receipts could be classified.');
    // The sum of the named gifts stands once, in the period's own sentence.
    expect(block.textContent).not.toContain('$1,842,200');
    // The shares as sent, largest first as sent, the not-classified share last.
    const table = within(block).getByRole('table', { name: 'Where the money comes from' });
    const rows = within(table)
      .getAllByRole('row')
      .map((row) =>
        within(row)
          .queryAllByRole('cell')
          .map((cell) => cell.textContent),
      );
    expect(rows).toEqual([
      [],
      ['Health care', '22.0%'],
      ['Education', '17.0%'],
      ['Real estate', '13.0%'],
      ['Environmental groups', '10.0%'],
      ['Not classified', '28.0%'],
    ]);
    // How the groups were made, and the way to the rule.
    expect(block.textContent).toContain(
      'Grouped by employer and occupation; some with an AI model.',
    );
    const method = screen.getByTestId('funding.sources-method');
    expect(method.textContent).toBe('How donors are grouped');
    expect(method.getAttribute('href')).toBe('/how-we-count#sources');
    // The filing the breakdown was read from, with the date it was checked.
    const receipt = screen.getByTestId('funding.sources-receipt');
    expect(receipt.textContent).toBe('docquery.fec.gov. Checked Oct 30.');
    expect(receipt.getAttribute('href')).toBe(
      'https://docquery.fec.gov/cgi-bin/forms/C00000099/1234567/',
    );
    expect(receipt.getAttribute('target')).toBe('_blank');

    // Few could be classified: the same table, and the not-classified share is the largest row
    // and still the last.
    draw(fixtures.fundingSourcesFewClassified);
    const few = screen.getByTestId('funding.sources');
    expect(few.textContent).toContain('18.0% of itemized receipts could be classified.');
    expect(
      within(few)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent),
    ).toEqual(['Agriculture11.0%', 'Construction7.0%', 'Not classified82.0%']);

    // No breakdown sent: no block, no heading and no "none".
    draw(fixtures.fundingReady);
    expect(screen.queryByTestId('funding.sources')).toBeNull();
    expect(screen.getByTestId(SECTION).textContent).not.toContain('Where the money comes from');

    // Nor from an answer that does not have the field.
    const ready = fixtures.fundingReady;
    if (ready?.status !== 'ready') throw new Error('the fixture is ready');
    const money = structuredClone(ready.data.money);
    for (const period of money.periods) {
      Reflect.deleteProperty(period, 'sourceLines');
    }
    draw({ ...ready, data: { ...ready.data, money } });
    expect(screen.queryByTestId('funding.sources')).toBeNull();
  });

  it('a Washington section', () => {
    draw(fixtures.fundingState);
    const scope = screen.getByTestId('funding.scope');
    expect(within(scope).getAllByRole('radio')).toHaveLength(2);
    expect(within(scope).getByRole('radio', { name: 'Washington', checked: true })).toBe(
      screen.getByTestId('funding.scope-WA'),
    );
    expect(within(scope).getByRole('radio', { name: 'Federal', checked: false })).toBe(
      screen.getByTestId('funding.scope-federal'),
    );
    const period = screen.getByTestId('funding.section-period');
    // What was reported to the state leads under its own words, and is never called raised.
    expect(
      words(period)
        .slice(0, 2)
        .map((node) => node.textContent),
    ).toEqual(['Contributions reported', '$184,500']);
    openAmounts();
    expect(screen.getByTestId('funding.raised-detail').textContent).toContain(
      '$184,500 in contributions to the Fixture Disclosure Commission',
    );
    expect(screen.getByTestId('funding.raised').textContent).not.toMatch(/raised/iu);
    // What others spent stands in a group of its own, never among the contributions.
    const others = within(screen.getByTestId('funding.group-others')).getAllByRole('listitem');
    expect(others.map(saidBy)).toEqual([
      expect.stringContaining(
        'Fixture Voters Alliance reported spending $25,000 supporting Dana Fixture',
      ),
    ]);
    expect(period.textContent).not.toContain('Totals for this state are shown as filed.');
    expect(period.textContent).not.toContain('Matched to this person');
    const state = screen.getByTestId('funding.group-state');
    const said = () => within(state).getAllByRole('listitem').map(saidBy);
    const three = [
      'Fixture Builders Association $12,500 (6 contributions)',
      'Fixture Growers Council $8,000 (5 contributions)',
      'Fixture Nurses Union $15,000 (9 contributions)',
    ];
    expect(said()).toEqual(three);
    fireEvent.click(within(state).getByTestId('funding.show-all-state'));
    expect(said()).toEqual([...three, 'Fixture Utility Company $5,500 (5 contributions)']);
    const link = within(state).getByTestId('funding.state-see-all');
    expect(link.textContent).toContain('disclosure.example.org');
    expect(link.getAttribute('href')).toBe('https://disclosure.example.org/search');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    fireEvent.click(screen.getByTestId('funding.group-state-row-0-receipt'));
    const detail = screen.getByTestId(DETAIL);
    expect(detail.textContent).toContain(
      'The report as filed with the Fixture Disclosure Commission.',
    );
    expect(detail.textContent).toContain('disclosure.example.org');
  });

  it.each([
    ['a Louisiana section', 'fundingStateAsFiled'],
    ['a Louisiana section with no summary', 'fundingStateAsFiledNoSummary'],
  ] as const)('%s', (_title, name) => {
    draw(FIXTURES[name] ?? null);
    const summary = name === 'fundingStateAsFiled';
    expect(screen.queryByTestId('funding.scope')).toBeNull();
    const period = screen.getByTestId('funding.section-period');
    const asFiled = within(period).getByText('Totals for this state are shown as filed.');
    if (summary) {
      const lead = screen.getByTestId('funding.raised');
      expect(lead.compareDocumentPosition(asFiled)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      openAmounts();
      expect(screen.getByTestId('funding.raised-detail').textContent).toContain(
        '$98,700 in contributions',
      );
    } else {
      expect(words(period)[0]).toBe(asFiled);
      expect(period.textContent).not.toContain('$98,700 in contributions');
    }
    if (!summary) expect(period.textContent).not.toContain('by the categories the campaign filed');
    const rows = within(screen.getByTestId('funding.group-state')).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(words(row).at(-2)?.textContent).toBe(
        'Matched to this person by name, office and district.',
      );
      expect(words(row).at(-1)?.textContent).toContain('Filings');
    }
    const site = screen.getByTestId('funding.state-see-all');
    expect(site.textContent).toContain('ethics.example.org');
    expect(site.getAttribute('href')).toBe('https://ethics.example.org/search');
  });

  it('a platform total', () => {
    draw(fixtures.fundingPlatformTotal);
    const period = screen.getByTestId('funding.section-period');
    const total = within(period).getByText(/Fixture Pay Platform/u);
    expect(total.textContent).toBe(
      "Donors' contributions passed on through Fixture Pay Platform, a payment platform, as the campaign reported them: $48,150 in 2025-26.",
    );
    const individuals = within(period).getByText(/^Individuals gave .*in itemized contributions/u);
    expect(individuals.compareDocumentPosition(total)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const groups = within(period).getAllByTestId(/^funding\.group-/u);
    expect(groups[0]).toBe(screen.getByTestId('funding.group-campaign'));
    for (const group of groups) {
      expect(total.compareDocumentPosition(group)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(group.textContent).not.toContain('Fixture Pay Platform');
    }
  });

  it('Form 3L rows', () => {
    draw(fixtures.fundingBundled);
    const campaign = screen.getByTestId('funding.group-campaign');
    const group = screen.getByTestId('funding.group-bundled');
    expect(campaign.compareDocumentPosition(group)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(group).getByRole('heading', { name: 'Reported on FEC Form 3L' })).toBeTruthy();
    const rows = within(group).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    rows.forEach((row, index) => {
      expect(within(row).getByRole('button', { name: /Filings/u })).toBe(
        screen.getByTestId(`funding.group-bundled-row-${String(index)}-receipt`),
      );
    });
    expect(rows[1]?.textContent).toContain('7 registered lobbyists');
    expect(rows[2]?.textContent).toContain('fewer than 5 registered lobbyists');
    expect(rows[2]?.textContent).not.toContain('$');
    fireEvent.click(screen.getByTestId('funding.group-bundled-row-0-receipt'));
    const detail = screen.getByTestId(DETAIL);
    expect(detail.textContent).toContain('The Form 3L');
    expect(detail.textContent).toContain('docquery.fec.gov');
  });

  it('a switch keeps the control', () => {
    const vm = readyOf(fixtures.fundingState);
    const onSelect = vi.fn<(value: string) => void>();
    const scope = { value: 'federal', options: vm.data.money.scopes, onSelect };
    const washington = withData(vm, { scope: { ...scope, value: 'WA' } });
    const view = renderWithProviders(<FundingSectionScreenView vm={washington} />);
    const heading = screen.getByRole('heading', { name: 'Funding', level: 2 });
    const control = screen.getByTestId('funding.scope');
    const footer = screen.getByTestId('funding.footer');
    const federal = screen.getByTestId('funding.scope-federal');
    act(() => {
      federal.focus();
    });
    fireEvent.click(federal);
    expect(onSelect.mock.calls).toEqual([['federal']]);
    onSelect.mockClear();
    view.rerender(<FundingSectionScreenView vm={withData(vm, { scope })} />);
    expect(screen.getByRole('heading', { name: 'Funding', level: 2 })).toBe(heading);
    expect(screen.getByTestId('funding.scope')).toBe(control);
    expect(screen.getByTestId('funding.footer')).toBe(footer);
    expect(document.activeElement).toBe(federal);
    expect(within(control).getByRole('radio', { name: 'Federal', checked: true })).toBeTruthy();
    expect(screen.getAllByRole('progressbar')).toHaveLength(3);
    expect(screen.queryByTestId('funding.section-period')).toBeNull();
    expect(screen.queryByTestId('funding.group-state')).toBeNull();
    fireEvent.click(screen.getByTestId('funding.scope-WA'));
    expect(onSelect.mock.calls).toEqual([['WA']]);
    fireEvent.keyDown(screen.getByTestId('funding.scope-federal'), { key: 'ArrowRight' });
    expect(onSelect.mock.calls).toEqual([['WA'], ['WA']]);
    expect(document.activeElement).toBe(screen.getByTestId('funding.scope-WA'));
    onSelect.mockClear();
    view.rerender(<FundingSectionScreenView vm={washington} />);
    expect(document.activeElement).toBe(screen.getByTestId('funding.scope-WA'));
    fireEvent.keyDown(screen.getByTestId('funding.scope-WA'), { key: 'ArrowLeft' });
    expect(onSelect.mock.calls).toEqual([['federal']]);
    expect(document.activeElement).toBe(screen.getByTestId('funding.scope-federal'));
  });

  it('shows cached Federal and Washington rows immediately when switching offline', async () => {
    const state = fixtures.fundingState.data.money;
    const federal = { ...readyOf(fixtures.fundingReady).data.money, scopes: state.scopes };
    configureTestApiClient();
    const api = installApiStub([
      {
        method: 'GET',
        path: `/v1/people/${state.personId}/money`,
        reply: ({ query }) => json(200, query.scope === 'WA' ? state : federal),
      },
    ]);
    const { result } = renderHookWithClient(() =>
      useFundingSection({ personId: state.personId, shown: true, focus: null, cycle: null }),
    );
    await waitFor(() => {
      expect(readyOf(result.current).data.money.scope).toBe('federal');
    });
    const frame = () => <FundingSectionScreenView vm={result.current} />;
    const view = renderWithProviders(frame());
    const control = screen.getByTestId('funding.scope');
    const footer = screen.getByTestId('funding.footer');
    fireEvent.click(screen.getByTestId('funding.scope-WA'));
    await waitFor(() => {
      expect(readyOf(result.current).data.money.scope).toBe('WA');
    });
    act(() => {
      queryClientFake.setOnline(false);
    });
    view.rerender(frame());
    const rows = screen.getByTestId('funding.group-state').textContent;
    expect(rows).toContain('Fixture Builders Association');

    fireEvent.click(screen.getByTestId('funding.scope-federal'));
    view.rerender(frame());
    expect(screen.queryByTestId('funding.group-state')).toBeNull();
    expect(screen.getByTestId('funding.group-campaign')).toBeTruthy();
    fireEvent.click(screen.getByTestId('funding.scope-WA'));
    view.rerender(frame());
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByTestId('funding.group-campaign')).toBeNull();
    expect(screen.getByTestId('funding.group-state').textContent).toBe(rows);
    expect(screen.getByTestId('funding.scope')).toBe(control);
    expect(screen.getByTestId('funding.footer')).toBe(footer);
    expect(api.requests.map(({ query }) => query)).toEqual([{}, { scope: 'WA' }]);
  });

  it('starts with the short list when switching between cached people in the same cycle', async () => {
    const { money, all } = readyOf(fixtures.fundingUnderFloor).data;
    const campaign = all['2026:campaign'];
    if (campaign === undefined) throw new Error('missing campaign rows');
    // A shared receipt key makes a leaked detail visible even after the person changes.
    const shortList = moneyGroup('campaign', campaign.rows.slice(0, 2), {
      rowCount: campaign.rows.length,
      showAll: true,
    });
    const other = personMoney({
      personId: FIXTURE_LEE.id,
      name: FIXTURE_LEE.name,
      itemUrl: `/c/${FIXTURE_LEE.slug}/funding`,
      periods: [moneyPeriod({ groups: [shortList] })],
    });
    configureTestApiClient();
    const path = `/v1/people/${money.personId}/money`;
    const otherPath = `/v1/people/${other.personId}/money`;
    const api = installApiStub([
      { method: 'GET', path, reply: json(200, money) },
      {
        method: 'GET',
        path: `${path}/rows`,
        reply: json(200, { items: campaign.rows, nextCursor: null }),
      },
      {
        method: 'GET',
        path: otherPath,
        reply: (_, call) => (call === 0 ? json(200, other) : { kind: 'network_error' }),
      },
    ]);
    const hook = renderHookWithClient(
      (personId: string) => useFundingSection({ personId, shown: true, focus: null, cycle: null }),
      { initialProps: other.personId },
    );
    await waitFor(() => {
      expect(readyOf(hook.result.current).data.money).toEqual(other);
    });
    hook.rerender(money.personId);
    await waitFor(() => {
      expect(readyOf(hook.result.current).data.money).toEqual(money);
    });
    const frame = () => <FundingSectionScreenView vm={hook.result.current} />;
    const view = renderWithProviders(frame());
    fireEvent.click(screen.getByTestId('funding.show-all-campaign'));
    await waitFor(() => {
      expect(readyOf(hook.result.current).data.all['2026:campaign']?.status).toBe('end');
    });
    view.rerender(frame());
    const rows = () =>
      within(screen.getByTestId('funding.group-campaign')).getAllByRole('listitem');
    expect(rows()).toHaveLength(7);
    expect(screen.getByTestId('funding.show-fewer-campaign')).toBeTruthy();
    fireEvent.click(screen.getByTestId('funding.group-campaign-row-0-receipt'));
    expect(screen.getByTestId(DETAIL)).toBeTruthy();

    hook.rerender(other.personId);
    expect(readyOf(hook.result.current).refreshing).toBe(true);
    expect(readyOf(hook.result.current).data).toMatchObject({ money: other, selectedCycle: 2026 });
    expect(readyOf(hook.result.current).data.all).toEqual({});
    view.rerender(frame());
    expect(screen.queryByTestId('funding.show-fewer-campaign')).toBeNull();
    expect(screen.getByTestId('funding.show-all-campaign')).toBeTruthy();
    expect(screen.queryAllByRole('progressbar')).toHaveLength(0);
    expect(screen.queryByTestId(DETAIL)).toBeNull();
    expect(rows()).toHaveLength(2);

    await waitFor(() => {
      expect(readyOf(hook.result.current).refreshing).toBe(false);
    });
    view.rerender(frame());
    expect(rows()).toHaveLength(2);
    expect(screen.getByTestId('funding.show-all-campaign')).toBeTruthy();
    expect(api.requests.map((request) => request.path)).toEqual([
      otherPath,
      path,
      `${path}/rows`,
      otherPath,
    ]);
  });

  it('resets expanded groups and the open detail when a different scope arrives', () => {
    const federal = readyOf(fixtures.fundingUnderFloor);
    const view = renderWithProviders(<FundingSectionScreenView vm={federal} />);
    expect(screen.getByTestId('funding.show-fewer-campaign')).toBeTruthy();
    fireEvent.click(screen.getByTestId('funding.group-campaign-row-0-receipt'));
    expect(screen.getByTestId(DETAIL)).toBeTruthy();
    view.rerender(<FundingSectionScreenView vm={fixtures.fundingState} />);
    expect(screen.queryByTestId(DETAIL)).toBeNull();
    view.rerender(<FundingSectionScreenView vm={federal} />);
    expect(screen.getByTestId('funding.show-all-campaign')).toBeTruthy();
    expect(screen.queryByTestId(DETAIL)).toBeNull();
  });

  it('restores Show all when returning to Federal before Washington answers', () => {
    const { money, all } = readyOf(fixtures.fundingUnderFloor).data;
    const campaign = all['2026:campaign'];
    if (campaign === undefined) throw new Error('missing campaign rows');
    const scopes = fixtures.fundingState.data.money.scopes;
    const onSelect = vi.fn<(value: string) => void>();
    const onShowAll = vi.fn<FundingSectionData['onShowAll']>();
    const federal = sectionReady(
      { ...money, scopes },
      { scope: { value: 'federal', options: scopes, onSelect }, onShowAll },
    );
    const view = renderWithProviders(<FundingSectionScreenView vm={federal} />);
    fireEvent.click(screen.getByTestId('funding.show-all-campaign'));
    const expanded = withData(federal, { all: { '2026:campaign': campaign } });
    view.rerender(<FundingSectionScreenView vm={expanded} />);
    expect(screen.getByTestId('funding.show-fewer-campaign')).toBeTruthy();
    expect(screen.queryAllByRole('progressbar')).toHaveLength(0);

    fireEvent.click(screen.getByTestId('funding.scope-WA'));
    const pending = withData(federal, { scope: { value: 'WA', options: scopes, onSelect } });
    view.rerender(<FundingSectionScreenView vm={{ ...pending, refreshing: true }} />);
    expect(screen.queryByTestId('funding.section-period')).toBeNull();
    fireEvent.click(screen.getByTestId('funding.scope-federal'));
    expect(onSelect.mock.calls).toEqual([['WA'], ['federal']]);
    view.rerender(<FundingSectionScreenView vm={federal} />);

    expect(screen.queryAllByRole('progressbar')).toHaveLength(0);
    expect(screen.queryByTestId('funding.show-fewer-campaign')).toBeNull();
    const campaignRows = (): HTMLElement[] =>
      within(screen.getByTestId('funding.group-campaign')).getAllByRole('listitem');
    expect(campaignRows()).toHaveLength(3);
    fireEvent.click(screen.getByTestId('funding.show-all-campaign'));
    expect(onShowAll.mock.calls).toEqual([
      [2026, 'campaign'],
      [2026, 'campaign'],
    ]);
    view.rerender(<FundingSectionScreenView vm={expanded} />);
    expect(campaignRows()).toHaveLength(7);
  });

  it('keeps keyboard focus on the scope control when returning to a linked receipt', () => {
    vi.useFakeTimers();
    setViewport(...COMPACT);
    const state = fixtures.fundingState.data.money;
    const row = state.periods[0]?.groups.find((group) => group.group === 'state')?.rows[0];
    if (row === undefined) throw new Error('missing state receipt');
    const federal = { ...readyOf(fixtures.fundingReady).data.money, scopes: state.scopes };
    const onSelect = vi.fn<(value: string) => void>();
    const frame = (money: PersonMoney, value = money.scope): JSX.Element => (
      <FundingSectionScreenView
        vm={sectionReady(
          money,
          {
            focus: { param: 'row', value: row.key },
            scope: { value, options: state.scopes, onSelect },
          },
          { refreshing: value !== money.scope },
        )}
      />
    );
    const view = renderWithProviders(frame(federal), { reducedMotion: true });
    expect(screen.queryByTestId(DETAIL)).toBeNull();
    view.rerender(frame(federal, 'WA'));
    view.rerender(frame(state));
    expect(screen.getByTestId(DETAIL).textContent).toContain(row.committee.name);
    fireEvent.click(screen.getByTestId(`${DETAIL}-scrim`));
    settle();
    expect(screen.queryByTestId(DETAIL)).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('funding.group-state-row-0'));

    const washingtonCell = screen.getByTestId('funding.scope-WA');
    const federalCell = screen.getByTestId('funding.scope-federal');
    act(() => {
      washingtonCell.focus();
    });
    fireEvent.keyDown(washingtonCell, { key: 'ArrowLeft' });
    view.rerender(frame(state, 'federal'));
    view.rerender(frame(federal));
    expect(document.activeElement).toBe(federalCell);
    fireEvent.keyDown(federalCell, { key: 'ArrowRight' });
    expect(onSelect.mock.calls).toEqual([['federal'], ['WA']]);
    view.rerender(frame(federal, 'WA'));
    expect(document.activeElement).toBe(washingtonCell);
    view.rerender(frame(state));
    expect(screen.getByTestId('funding.group-state-row-0').textContent).toContain(
      row.committee.name,
    );
    expect(screen.queryByTestId(DETAIL)).toBeNull();
    expect(document.activeElement).toBe(washingtonCell);
  });

  it('a state period of an odd year', () => {
    const vm = readyOf(fixtures.fundingState);
    const { money } = vm.data;
    const period = money.periods[0];
    if (period === undefined) throw new Error('missing period');
    const periods = [2025, 2023].map((cycle) => ({ ...period, cycle, soFar: false }));
    draw(withData(vm, { selectedCycle: 2025, money: { ...money, periods, defaultCycle: 2025 } }));
    // With no days sent the control has the election year: two years are the federal periods' only.
    const control = screen.getByTestId('funding.period');
    expect(within(control).getByText('2025 election year')).toBeTruthy();
    expect(screen.getByTestId(SECTION).textContent).not.toMatch(/2024-25|2022-23/u);
  });

  it("a state's period is named by its own days wherever it is named", () => {
    const days = 'Jan 1, 2021 to Dec 31, 2024';
    draw(fixtures.fundingFourYears);
    expect(within(screen.getByTestId('funding.period')).getByText(days)).toBeTruthy();
    const section = screen.getByTestId(SECTION);
    expect(section.textContent).not.toMatch(/\b20\d\d-\d\d\b/u);
    const [shown, older] = within(screen.getByTestId('funding.history')).getAllByRole('listitem');
    expect(shown?.textContent).toContain(`${days} · Louisiana`);
    expect(shown?.textContent).toContain('Shown above');
    expect(older?.textContent).toContain('Jan 1, 2017 to Dec 31, 2020 · Louisiana');
    expect(older?.textContent).not.toContain('Shown above');

    draw(fixtures.fundingOddYears);
    expect(
      within(screen.getByTestId('funding.period')).getByText('Jan 1, 2026 to Dec 31, 2027 so far'),
    ).toBeTruthy();
    expect(screen.getByTestId(SECTION).textContent).not.toMatch(/\b20\d\d-\d\d\b/u);
  });

  it("a state's earlier period has its own total over its short entry, and its conflict once", () => {
    draw(fixtures.fundingEarlierPeriod);
    const section = screen.getByTestId(SECTION);
    const lead = screen.getByTestId('funding.raised');
    expect(lead.textContent).toContain('$98,700');
    expect(lead.textContent).toContain('$99,900');
    const entries = within(screen.getByTestId('funding.history')).getAllByRole('listitem');
    expect(entries.map((each) => each.textContent.includes('Shown above'))).toEqual([false, true]);
    expect(entries[1]?.textContent).toContain('$98,700');
    expect(section.textContent).not.toContain(
      "The reports' own summary pages state another total.",
    );
  });

  it("an earlier state period says its own total, and that the reports' summaries agree", () => {
    draw(fixtures.fundingEarlierAgrees);
    const lead = screen.getByTestId('funding.raised');
    expect(lead.textContent).toContain('$98,700');
    openAmounts();
    expect(lead.textContent).toContain('From Sunday, January 1, 2017');
    const agrees = screen.getByTestId('funding.period-agrees');
    expect(agrees.textContent).toContain("The reports' summary pages agree with this total");
    expect(agrees.getAttribute('href')).toMatch(/\/summary$/u);
    draw(fixtures.fundingEarlierPeriod);
    expect(screen.queryByTestId('funding.period-agrees')).toBeNull();
  });

  it('says what the campaign spent, what it had left and what the person put in, each apart', () => {
    draw(fixtures.fundingCampaignMoney);
    const lead = screen.getByTestId('funding.raised');
    // No summary was sent, so what was spent is what the itemized payments add up to, and says so.
    expect(lead.textContent).toMatch(/Spent, itemized\s*\$1,887,510/u);
    expect(lead.textContent).toMatch(/Cash on hand\s*\$512,300/u);
    expect(lead.textContent.match(/Sep 30, 2026/gu)).toHaveLength(1);
    openAmounts();
    const detail = screen.getByTestId('funding.raised-detail');
    expect(detail.textContent).toMatch(/Own money\s*Gifts\s*\$25,000\s*Loans\s*\$150,000/u);
    expect(detail.textContent).toContain('A further $84,120 appears');
    expect(screen.getByTestId('funding.raised-cash-source')).toBeTruthy();
    fireEvent.click(screen.getByTestId('funding.campaign-money-purposes'));
    const table = screen.getByTestId('funding.campaign-money-purposes-table');
    expect(table.textContent).toContain('Advertising');
    // What fewer than five people were paid stands in one sum with others, and names no purpose.
    expect(table.textContent).toContain('Other purposes together');
    expect(table.textContent).not.toContain('Travel');
  });

  it("leads with the campaign's own totals, and groups the rest by what a person asks", () => {
    draw(fixtures.fundingCampaignTotals);
    const lead = screen.getByTestId('funding.raised');
    // The campaign's own total, not what its itemized payments add up to.
    expect(lead.textContent).toMatch(/Spent\s*\$1,971,630/u);
    expect(lead.textContent).not.toContain('itemized');
    expect(lead.textContent).toContain('The campaign owes $120,000.');
    openAmounts();
    const detail = screen.getByTestId('funding.raised-detail').textContent;
    expect(detail).toMatch(
      /From their state\s*Of the named gifts with the giver's state on file\s*64%/u,
    );
    expect(detail).toMatch(/From their district.*the district is not known for 4\.5%\s*38%/u);
    expect(detail).toMatch(/Loans paid back\s*\$30,000/u);
    expect(detail).toContain('The amounts begin on Jan 1, 2025.');
    // What it was spent on says which sum its rows are of.
    fireEvent.click(screen.getByTestId('funding.campaign-money-purposes'));
    expect(screen.getByTestId('funding.campaign-money').textContent).toContain('$1,887,510');
  });

  it('gives the cash of today to the period the section opens on, and to no other', () => {
    const { fundingCampaignMoney: model } = fixtures;
    if (model?.status !== 'ready') throw new Error('not ready');
    const [period] = model.data.money.periods;
    if (period === undefined) throw new Error('no period');
    draw({
      ...model,
      data: {
        ...model.data,
        selectedCycle: 2024,
        money: { ...model.data.money, periods: [period, { ...period, cycle: 2024 }] },
      },
    });
    const lead = screen.getByTestId('funding.raised');
    expect(lead.textContent).toContain('Spent, itemized');
    expect(lead.textContent).toMatch(/Cash on hand\s*not known yet/iu);
    expect(lead.textContent).not.toContain('$512,300');
  });

  it('gives one sum of the named gifts, and the other behind a control', () => {
    draw(fixtures.fundingCampaignMoney);
    const sources = screen.getByTestId('funding.sources');
    expect(screen.getByTestId(SECTION).textContent).not.toContain('$1,900,050');
    fireEvent.click(screen.getByTestId('funding.sources-basis'));
    expect(sources.textContent).toContain(
      "The shares are of $1,900,050 in named gifts, added up from the gifts the campaign's reports list. The campaign's own summary gives $1,842,200.",
    );
    expect(screen.getByTestId(SECTION).textContent).not.toMatch(/gave \$[\d,]+ in total/u);
    // The committees that gave are a block of their own, behind a control.
    expect(sources.textContent).not.toContain('Labor unions');
    fireEvent.click(screen.getByTestId('funding.sources-committees'));
    const committees = screen.getByTestId('funding.sources-of-committees');
    expect(committees.textContent).toContain('Labor unions');
    expect(committees.textContent).toContain('Contributions from committees: $964,000.');
  });

  it('says why no industries are shown, and that the person put nothing in', () => {
    draw(fixtures.fundingFewGivers);
    const sources = screen.getByTestId('funding.sources');
    expect(sources.textContent).toContain('Too few donors in any one industry to show this.');
    expect(within(sources).queryByTestId('funding.sources-table')).toBeNull();
    openAmounts();
    expect(screen.getByTestId('funding.raised-detail').textContent).toContain(
      'Dana Fixture reported putting in no money of their own.',
    );
  });

  it('a period with no report still leads to every campaign on record', () => {
    draw(fixtures.fundingNoReport);
    fireEvent.click(screen.getByTestId('funding.history-link'));
    expect(screen.getByTestId('funding.history').contains(document.activeElement)).toBe(true);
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
    const inks = [color.light.text, color.dark.text].map(written);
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
        // Number type stands on an amount alone, in the text's own ink, and on nothing else; in the
        // gift figures and the campaigns on record it stands on a share and a count too.
        const figures = node.closest(
          '[data-testid="funding.gifts"], [data-testid="funding.history"]',
        );
        const figure = figures === null ? /^\$[\d,.]+$/u : /^(?:\$[\d,.]+|[\d,.]+%?)$/u;
        if (figure.test(node.textContent)) {
          expect(numerals, `${name}: ${node.textContent}`).toContain(style);
          expect(inks, `${name}: ${node.textContent}`).toContain(node.style.color);
          continue;
        }
        expect(allowed, `${name}: ${node.textContent}`).toContain(style);
        expect(numerals, `${name}: ${node.textContent}`).not.toContain(style);
        if (style === bodyStrong && SCOPE_FIXTURES.some((fixture) => fixture === name)) {
          expect(
            within(section).queryAllByRole('heading', { level: 3 }),
            `${name}: ${node.textContent}`,
          ).toContain(node);
          expect(node.closest('[data-testid]')?.getAttribute('data-testid')).toBe(
            'funding.group-others',
          );
        }
        // The strong weight stands on headings and on a figure's label only, a column's heading
        // among them: never on a sentence, a name or a share.
        if (node.style.textTransform === 'uppercase') continue;
        if (style === bodyStrong || /-(?:Bold|ExtraBold)$/u.test(node.style.fontFamily)) {
          expect(
            node.closest(
              '[role="heading"], [role="columnheader"], [role="button"], [role="radio"], [role="tab"]',
            ),
            `${name}: ${node.textContent}`,
          ).not.toBeNull();
        }
      }
      // No meter, ring or picture: a row's bar says what its sentence says, and is hidden.
      if (vm?.status === 'ready') {
        expect(section.querySelector('img, [role="meter"]'), name).toBeNull();
        // The only drawings are the chevron of something to press and the mark of a notice: a
        // held item, or pages that did not load.
        for (const drawing of section.querySelectorAll<HTMLElement>('svg')) {
          expect(
            inControl(drawing) ||
              drawing.closest('[role="status"], [role="alert"]') !== null ||
              // The ground of the raised amount.
              (drawing.closest('[data-testid="funding.raised"]') !== null &&
                drawing.closest('[aria-hidden="true"]') !== null),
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

  it('a line is never built here', () => {
    setViewport(...COMPACT);
    const MARKER = '‹line›';
    const i18n = createI18n();
    const catalog: unknown = i18n.getResourceBundle('en', 'funding');
    if (
      typeof catalog !== 'object' ||
      catalog === null ||
      !('money' in catalog) ||
      !('ui' in catalog)
    ) {
      throw new Error('the funding catalog has no money lines');
    }
    const uiMarker = '‹label›';
    const labels = new Set([
      uiMarker,
      ...stringsOf(i18n.getResourceBundle('en', 'record')),
      ...stringsOf(i18n.getResourceBundle('en', 'common')),
    ]);
    // The catalogs are one object for every instance, so the lines are put back afterwards.
    const saved = structuredClone({ money: catalog.money, ui: catalog.ui });
    i18n.addResourceBundle(
      'en',
      'funding',
      { money: marked(catalog.money, MARKER), ui: marked(catalog.ui, uiMarker) },
      true,
      true,
    );
    try {
      drawMarked(i18n, MARKER, labels);
    } finally {
      i18n.addResourceBundle('en', 'funding', saved, true, true);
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
      ...SCOPE_FIXTURES,
      'fundingLocalScope',
      'fundingCampaignSpending',
      'fundingLobbying',
      'fundingSources',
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
        // What is left is a fixed label: the heading, or the words of something to press; or what a
        // row leads with, its name and its amount as they were sent.
        const row = node.closest('[role="group"]');
        const leads = row !== null && words(row as HTMLElement).indexOf(node) < 2;
        expect(
          labels.has(text) || inControl(node) || leads || /^\$[\d,.]+$/u.test(text),
          `${name}: ${text}`,
        ).toBe(true);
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
    expect(rows).toHaveLength(3);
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
      'fundingState',
    ]) {
      const vm = FIXTURES[name] ?? null;
      draw(vm);
      openAmounts();
      const first = screen.getByTestId(SECTION).outerHTML;
      draw(renamed(vm));
      openAmounts();
      const second = screen.getByTestId(SECTION).outerHTML;
      expect(first, name).toContain(FIXTURE_PERSON.name);
      expect(second, name).not.toContain(FIXTURE_PERSON.name);
      // The two trees differ in the name and in nothing else.
      expect(second.replaceAll(other, FIXTURE_PERSON.name), name).toBe(first);
    }
  });

  it('money and votes never meet', { timeout: 30_000 }, () => {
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

  it('every depth part at 130% text', () => {
    setViewport(...SMALL);
    draw(fixtures.fundingDepthTextScale, { textScale: 1.3 });
    const section = screen.getByTestId(SECTION);
    // The scope control, where the money comes from, how the campaign spent and the reports filed
    // with the state stand together, in the page's order.
    const parts = [
      'funding.scope',
      'funding.sources',
      'funding.group-spending',
      'funding.group-lobbying',
    ];
    const drawn = idsIn(section).filter((id) => parts.includes(id));
    expect(drawn).toEqual(parts);
    for (const node of words(section)) {
      if (inControl(node)) {
        continue;
      }
      // A share is a figure in a column of its own and keeps one line; every sentence wraps.
      if (node.closest('[role="cell"]') !== null && /^[\d.,]+%$/u.test(node.textContent)) {
        continue;
      }
      expect(node.style.height, node.textContent).toBe('');
      expect(node.style.webkitLineClamp, node.textContent).toBe('');
      expect(node.style.whiteSpace, node.textContent).not.toBe('nowrap');
    }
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

describe("sharing a period's money", () => {
  it('one icon stands in the head of the period and shares it', () => {
    openSharing();
    draw(fixtures.fundingDepth);
    const { money } = readyOf(fixtures.fundingDepth).data;
    fireEvent.click(screen.getByTestId('funding.share'));
    const target = takeShared();
    expect(target?.type).toBe('money');
    const [personId, scope, cycle] = target?.key.split('|') ?? [];
    expect([personId, scope]).toEqual([money.personId, money.scope]);
    expect(target?.key).toBe(
      moneyShareKey({ personId: money.personId, scope: money.scope, cycle: Number(cycle) }),
    );
  });

  it('no icon stands while sharing is closed', () => {
    draw(fixtures.fundingDepth);
    expect(screen.queryByTestId('funding.share')).toBeNull();
  });
});

describe('what of a period can be shared', () => {
  it('a total with the day it runs through, which no two reports disagree on', () => {
    expect(canShareMoney({ cents: 100, conflict: false }, '2026-09-30')).toBe(true);
    expect(canShareMoney({ cents: null, conflict: false }, '2026-09-30')).toBe(false);
    expect(canShareMoney({ cents: 100, conflict: true }, '2026-09-30')).toBe(false);
    expect(canShareMoney({ cents: 100, conflict: false }, null)).toBe(false);
  });

  it('no total of a person with several campaigns, which may leave some of them out', () => {
    openSharing();
    draw(fixtures.fundingSeveralCampaigns);
    expect(screen.queryByTestId('funding.share')).toBeNull();
  });
});
