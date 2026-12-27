import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { publicPageVisitor, reportFlowStates } from '@/features/record/fixtures';
import type { RecordReportFlow, ReportSheetTarget } from '@/features/record';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';

import * as fixtures from '../view-models/committee.fixtures';
import type { CommitteeReadyData, CommitteeViewModel } from '../view-models/committee.types';

import { CommitteeScreenView } from './committee-screen';
import { loadCommitteePage } from '../components/committee-page-loader';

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

const FIXTURES: Readonly<Record<string, CommitteeViewModel>> = fixtures;
const NOW = new Date('2026-11-02T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;
const REPORT_FORM = 'Report a problem with the correction form';

type ReadyModel = Extract<CommitteeViewModel, { status: 'ready' }>;

function frame(vm: CommitteeViewModel): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <CommitteeScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: CommitteeViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(frame(vm), options);
  return screen.getByTestId('committee.screen');
}

function readyOf(vm: CommitteeViewModel): ReadyModel {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

function withData(vm: CommitteeViewModel, over: Partial<CommitteeReadyData>): ReadyModel {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...over } };
}

/** A report flow that records what it is asked to open. */
function signedIn(onOpen: (target: ReportSheetTarget) => void): RecordReportFlow {
  return { ...reportFlowStates.reportIdleSignedIn, onOpen };
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

function controls(): HTMLElement[] {
  return [...screen.queryAllByRole('button'), ...screen.queryAllByRole('link')];
}

/** The ids inside `root`, in the order drawn. */
function idsIn(root: HTMLElement): string[] {
  return [...root.querySelectorAll('[data-testid]')].map(
    (part) => part.getAttribute('data-testid') ?? '',
  );
}

/** The blocks of the page, in the order the page draws them. */
const BLOCKS = [
  'committee.header',
  'committee.kind',
  'committee.topics',
  'committee.facts',
  'committee.totals',
  'committee.transfers',
  'committee.status',
  'committee.registrant',
  'committee.links',
  'committee.links-0',
  'committee.changes',
  'committee.report',
] as const;

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadCommitteePage();
}, 60_000);

describe('CommitteeScreenView', () => {
  it('renders every fixture', { timeout: 30_000 }, () => {
    const errors = vi.spyOn(console, 'error');
    expect(Object.keys(FIXTURES)).toHaveLength(20);
    for (const [viewport, theme] of [
      [COMPACT, 'light'],
      [EXPANDED, 'dark'],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm, { theme });
        for (const leak of ['{{', 'funding:', 'record:', 'errors:', 'common:', 'money.']) {
          expect(document.body.textContent, `${name}: ${leak}`).not.toContain(leak);
        }
        for (const control of controls()) {
          expect(nameOf(control), name).not.toBe('');
          expect(control.getAttribute('data-testid') ?? '', `${name}: ${nameOf(control)}`).toMatch(
            /^[a-z0-9-]+\.[a-z0-9-]+$/u,
          );
        }
        // One level 1 heading: the committee's name once it is known, the bar's words before.
        const headings = screen.getAllByRole('heading', { level: 1 });
        expect(headings, name).toHaveLength(1);
        if (vm.status === 'ready') {
          const { committee } = vm.data;
          expect(headings[0]?.textContent, name).toBe(committee.name);
          expect(
            within(screen.getByTestId('committee.header')).getByText(committee.fecId),
            name,
          ).toBeTruthy();
          // The bar still says what kind of page this is, as plain words.
          expect(screen.getAllByText('Committee').length, name).toBeGreaterThanOrEqual(1);
          // The blocks stand in one order, and a block with nothing to show is not drawn.
          const ids = idsIn(root);
          const drawn = BLOCKS.filter((id) => ids.includes(id));
          expect(
            drawn.map((id) => ids.indexOf(id)),
            name,
          ).toEqual(drawn.map((id) => ids.indexOf(id)).sort((a, b) => a - b));
          expect(ids.includes('committee.registrant'), name).toBe(committee.registrant !== null);
          expect(ids.includes('committee.topics'), name).toBe(committee.topics.length > 0);
          expect(ids.includes('committee.facts'), name).toBe(committee.facts.length > 0);
          expect(ids.includes('committee.transfers'), name).toBe(committee.transfers.length > 0);
          for (const id of [
            'committee.kind',
            'committee.totals',
            'committee.status',
            'committee.changes',
            'committee.report',
          ]) {
            expect(ids, `${name}: ${id}`).toContain(id);
          }
          expect(screen.getByTestId('committee.totals-reported'), name).toBeTruthy();
          expect(screen.getByTestId('committee.totals-shown'), name).toBeTruthy();
          expect(screen.getByTestId('committee.reach'), name).toBeTruthy();
        } else {
          expect(headings[0]?.textContent, name).toBe('Committee');
          expect(screen.queryByTestId('committee.header'), name).toBeNull();
        }
      }
    }
    setViewport(...COMPACT);
    expect(errors).not.toHaveBeenCalled();
  });

  it('loading, not found, error and offline', () => {
    setViewport(...COMPACT);
    const loading = draw(fixtures.committeeLoading);
    expect(loading.querySelectorAll('[role="progressbar"]').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByTestId('committee.report')).toBeNull();

    draw(fixtures.committeeNotFound);
    const missing = screen.getByTestId('committee.not-found');
    expect(within(missing).getByText('That page is not available.')).toBeTruthy();
    expect(screen.getByTestId('committee.not-found-action').getAttribute('href')).toBe('/explore');

    const onRetry = vi.fn<() => void>();
    draw({ status: 'error', code: 'internal', onRetry });
    expect(screen.getByText("This didn't load.")).toBeTruthy();
    fireEvent.click(screen.getByTestId('committee.screen-retry'));
    draw({ status: 'offline', onRetry });
    expect(screen.getByText('No connection.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('committee.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);

    draw(fixtures.committeeStale);
    expect(screen.getByText('No connection. This may be out of date.')).toBeTruthy();
    expect(screen.getByTestId('committee.header')).toBeTruthy();
  });

  it('the committee page names no person', { timeout: 30_000 }, () => {
    setViewport(...COMPACT);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      // No person row and no avatar.
      expect(root.querySelector('[role="img"]'), name).toBeNull();
      expect(root.querySelector('img'), name).toBeNull();
      for (const id of idsIn(root)) {
        expect(id, name).not.toMatch(/^(?:person|profile|office)\./u);
      }
      // No way from here to a person's or a user's page, but the one a campaign committee is of.
      const own =
        vm.status === 'ready' && vm.data.committee.campaignOf
          ? `/c/${vm.data.committee.campaignOf.slug}/funding`
          : null;
      for (const link of root.querySelectorAll('a[href]')) {
        const href = link.getAttribute('href') ?? '';
        if (href === own) {
          continue;
        }
        expect(href, name).not.toMatch(/^\/(?:c|u)\//u);
      }
      if (vm.status === 'ready') {
        // The counts of officeholders are counts: the note says so, and no name stands by them.
        expect(screen.getByTestId('committee.reach').textContent, name).not.toMatch(
          /Dana Fixture|Carol Wynn/u,
        );
      }
    }
  });

  it('says where the money comes from, one period at a time', () => {
    draw(fixtures.committeeSources);
    const block = screen.getByTestId('committee.sources');
    expect(within(block).getByRole('heading', { name: 'Where money comes from' })).toBeTruthy();
    expect(block.textContent).toContain('Named gifts to this committee: $4,150,000.');
    fireEvent.click(within(block).getByRole('radio', { name: '2023-24' }));
    const older = screen.getByTestId('committee.sources');
    expect(older.textContent).toContain('Named gifts to this committee: $3,880,000.');
    expect(older.textContent).not.toContain('$4,150,000');
  });

  it('gives the reason and no table where too few donors can be grouped, and no block without any', () => {
    draw(fixtures.committeeFewDonors);
    const block = screen.getByTestId('committee.sources');
    expect(block.textContent).toContain('Too few donors in any one industry to show this.');
    expect(screen.queryByTestId('committee.sources-table')).toBeNull();
    expect(screen.queryByTestId('committee.sources-period')).toBeNull();
    draw(fixtures.committeeReady);
    expect(screen.queryByTestId('committee.sources')).toBeNull();
    expect(screen.queryByTestId('committee.lobbying')).toBeNull();
  });

  it("says whose campaign committee it is in the place of the sources, and leads to that person's page", () => {
    draw(fixtures.committeeOwnCampaign);
    const block = screen.getByTestId('committee.campaign');
    expect(block.textContent).toBe(
      "Where money comes fromThis is a campaign committee of Dana Fixture. The whole campaign's money is shown together on their page.Dana Fixture's funding",
    );
    const link = within(block).getByRole('link', { name: "Dana Fixture's funding" });
    expect(link.getAttribute('href')).toBe('/c/dana-fixture/funding');
    expect(screen.queryByTestId('committee.sources')).toBeNull();
    // With a period that has sources the block is theirs.
    const sources = readyOf(fixtures.committeeSources);
    draw(
      withData(sources, {
        committee: {
          ...sources.data.committee,
          campaignOf: { name: 'Dana Fixture', slug: 'dana-fixture' },
        },
      }),
    );
    expect(screen.getByTestId('committee.sources')).toBeTruthy();
    expect(screen.queryByTestId('committee.campaign')).toBeNull();
  });

  it('shows pay and expenses to a state in two columns', () => {
    draw(fixtures.committeeSources);
    const table = screen.getByTestId('committee.lobbying-0-table');
    for (const name of ['Year', 'Pay to lobbyists', 'Expenses']) {
      expect(within(table).getByRole('columnheader', { name })).toBeTruthy();
    }
    expect(table.textContent).toContain('$182,500');
    expect(table.textContent).toContain('Not known yet');
  });

  it('opens with 20 transfers and brings more when asked, the first new one with the focus', () => {
    draw(fixtures.committeeSources);
    const rows = () => screen.getAllByText(/^Fixture Transfer Committee \d+$/u);
    expect(rows()).toHaveLength(20);
    const more = screen.getByRole('button', { name: 'Show more: Transfers to other committees' });
    fireEvent.click(more);
    expect(rows()).toHaveLength(40);
    expect(document.activeElement?.textContent).toBe('Fixture Transfer Committee 21 2025-26');
    fireEvent.click(screen.getByTestId('committee.transfers-more'));
    expect(rows()).toHaveLength(45);
    expect(screen.queryByTestId('committee.transfers-more')).toBeNull();
    draw(fixtures.committeeSuperPac);
    expect(screen.queryByTestId('committee.transfers-more')).toBeNull();
  });

  it('block 8 sits between status and links', () => {
    const ids = idsIn(draw(fixtures.committeeRegistrant));
    expect(ids).toContain('committee.status');
    expect(ids.indexOf('committee.registrant')).toBeGreaterThan(ids.indexOf('committee.status'));
    expect(ids.indexOf('committee.links')).toBeGreaterThan(ids.indexOf('committee.registrant'));
    const block = screen.getByTestId('committee.registrant');
    expect(within(block).getByRole('heading', { name: 'Lobbying registration' })).toBeTruthy();
    const name = within(block).getByTestId('committee.registrant-name');
    const codes = within(block).getByTestId('committee.registrant-codes');
    expect(name.textContent).toBe('Registrant Fixture Advocacy Group LLC');
    expect(codes.textContent).toBe('Issue codes it reported BUD, HCR, and TAX');
    expect(block.querySelector('a, svg, img')).toBeNull();
  });

  it('no block without a registrant', () => {
    draw(fixtures.committeeReady);
    expect(screen.queryByTestId('committee.registrant')).toBeNull();
    expect(screen.queryByText('Lobbying registration')).toBeNull();
  });

  it('shows an unknown tag when no issue codes were read', () => {
    const vm = readyOf(fixtures.committeeRegistrant);
    const { committee } = vm.data;
    if (committee.registrant === null) throw new Error('missing registrant');
    for (const issueCodes of [null, []]) {
      draw(
        withData(vm, {
          committee: { ...committee, registrant: { ...committee.registrant, issueCodes } },
        }),
      );
      expect(
        within(screen.getByTestId('committee.registrant-codes')).getByText('not known yet'),
      ).toBeTruthy();
    }
  });

  it('transfers lead to committees that have a page', () => {
    setViewport(...COMPACT);
    draw(fixtures.committeeSuperPac);
    const table = screen.getByTestId('committee.transfers');
    const transfers = readyOf(fixtures.committeeSuperPac).data.committee.transfers;
    const paged = transfers[0];
    const plain = transfers[1];
    const link = within(table).getByTestId('committee.transfers-to-0');
    expect(link.textContent).toBe(paged?.to.name);
    expect(link.getAttribute('href')).toBe(`/committees/${paged?.to.fecId ?? ''}`);
    // A committee with no page is plain words.
    expect(
      within(table)
        .getByText(plain?.to.name ?? '')
        .closest('a'),
    ).toBeNull();
    expect(within(table).queryByTestId('committee.transfers-to-1')).toBeNull();
    // In the order sent.
    expect(table.textContent.indexOf(paged?.to.name ?? '')).toBeLessThan(
      table.textContent.indexOf(plain?.to.name ?? ''),
    );
  });

  it('all unknown', () => {
    setViewport(...COMPACT);
    draw(fixtures.committeeAllUnknown);
    const kind = screen.getByTestId('committee.kind');
    // Each value with no source says so, and nothing is put in its place.
    expect(within(kind).getAllByText('not known yet')).toHaveLength(6);
    expect(kind.textContent).not.toMatch(/\bNo\b|\bYes\b|\$0/u);
    const reported = screen.getByTestId('committee.totals-reported');
    // The day independent spending runs to is a column only where such spending is known.
    expect(within(reported).getAllByText('not known yet').length).toBeGreaterThanOrEqual(3);
    expect(reported.textContent).not.toContain('$0');
    // No fact, no transfer and no change: the first two are not drawn, the third says so.
    expect(screen.queryByTestId('committee.facts')).toBeNull();
    expect(screen.queryByTestId('committee.transfers')).toBeNull();
    expect(
      within(screen.getByTestId('committee.changes')).getByText('No changes recorded.'),
    ).toBeTruthy();
    expect(screen.queryByTestId('committee.change-0')).toBeNull();
  });

  it('reported totals stand in blocks on a wide window, each unknown value a whole tag', () => {
    setViewport(...EXPANDED);
    const ready = readyOf(fixtures.committeeReady);
    const [first, ...rest] = ready.data.committee.reported;
    if (first === undefined) throw new Error('the fixture has no period');
    draw(
      withData(ready, {
        committee: {
          ...ready.data.committee,
          reported: [{ ...first, ieCents: 1_250_000, ieThrough: null }, ...rest],
        },
      }),
    );
    // Five columns have no room for the unknown tag in each: the rows are blocks, as on a phone.
    const reported = screen.getByTestId('committee.totals-reported');
    expect(reported.getAttribute('role')).toBe('list');
    expect(within(reported).queryAllByRole('columnheader')).toHaveLength(0);
    const periods = readyOf(fixtures.committeeReady).data.committee.reported.length;
    expect(within(reported).getAllByRole('listitem')).toHaveLength(periods);
    expect(within(reported).getAllByText('not known yet').length).toBeGreaterThanOrEqual(2);
    // The tables of four columns stay tables.
    expect(screen.getByTestId('committee.totals-shown').getAttribute('role')).toBe('table');
    expect(screen.getByTestId('committee.reach').getAttribute('role')).toBe('table');
    setViewport(...COMPACT);
  });

  it('a line this build has no words for leaves one plain note', () => {
    setViewport(...COMPACT);
    const ready = readyOf(fixtures.committeeSuperPac);
    const [first, ...rest] = ready.data.committee.facts;
    if (first === undefined) {
      throw new Error('the fixture has no fact');
    }
    const newer = { ...first, line: { ...first.line, template: 'money.not_in_this_build' } };
    const note = 'Some lines need a newer version of the app.';
    draw(
      withData(ready, {
        committee: {
          ...ready.data.committee,
          facts: [newer, ...rest],
        } as typeof ready.data.committee,
      }),
    );
    // The fact is left out, and the note is a caption line in the secondary color: no notice box.
    expect(screen.getByTestId('committee.facts').textContent).not.toContain('not_in_this_build');
    const lines = screen.getAllByText(note);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.style.fontSize).toBe('13px');
    expect(lines[0]?.closest('[role="status"], [role="alert"], [role="note"]')).toBeNull();
    // A page with nothing left out carries no note.
    draw(fixtures.committeeSuperPac);
    expect(screen.queryByText(note)).toBeNull();
  });

  it('not shown', () => {
    setViewport(...COMPACT);
    draw(fixtures.committeeNotShown);
    const status = screen.getByTestId('committee.status');
    expect(status.textContent).toContain('not shown');
    // Each period is one entry, in the order sent.
    const periods = readyOf(fixtures.committeeNotShown).data.committee.filers.length;
    expect(within(status).getAllByRole('listitem')).toHaveLength(periods);
  });

  it('report targets', () => {
    setViewport(...COMPACT);
    const onOpen = vi.fn<(target: ReportSheetTarget) => void>();
    const vm = withData(fixtures.committeeSuperPac, { report: signedIn(onOpen) });
    draw(vm);
    const { committee } = vm.data;
    // Each fact with a target has its control; a fact with none has none.
    committee.facts.forEach((fact, index) => {
      const control = screen.queryByTestId(`committee.fact-report-${String(index)}`);
      if (fact.reportTarget === null) {
        expect(control).toBeNull();
        return;
      }
      if (control === null) {
        throw new Error(`fact ${String(index)} has a target and no control`);
      }
      expect(nameOf(control)).toBe('Report a problem');
      fireEvent.click(control);
      expect(onOpen).toHaveBeenLastCalledWith({
        targetType: fact.reportTarget.targetType,
        targetKey: fact.reportTarget.targetKey,
        subject: committee.name,
      });
    });
    expect(onOpen).toHaveBeenCalledTimes(
      committee.facts.filter((fact) => fact.reportTarget !== null).length,
    );
    // The page's own control reports the committee itself.
    fireEvent.click(screen.getByTestId('committee.report'));
    expect(onOpen).toHaveBeenLastCalledWith({
      targetType: committee.reportTarget.targetType,
      targetKey: committee.reportTarget.targetKey,
      subject: committee.name,
    });
    expect(committee.reportTarget.targetType).toBe('entity_platform');

    // No fact carries a target: no control on any fact, and the page's own stays.
    draw(fixtures.reportUnavailable);
    expect(screen.queryAllByTestId(/^committee\.fact-report-\d+$/u)).toHaveLength(0);
    expect(screen.getAllByTestId(/^committee\.fact-\d+$/u)).toHaveLength(3);
    expect(nameOf(screen.getByTestId('committee.report'))).toBe('Report a problem');
  });

  it('logged out', () => {
    setViewport(...COMPACT);
    const onReady = vi.fn<() => void>();
    const vm = withData(fixtures.committeeLoggedOut, {
      publicPage: { ...publicPageVisitor, onReady },
    });
    cleanup();
    const view = renderWithProviders(frame(vm));
    expect(onReady).toHaveBeenCalledTimes(1);
    view.rerender(frame({ ...vm, refreshing: true }));
    expect(onReady).toHaveBeenCalledTimes(1);
    // Every report control is the correction form's link, and no sheet is drawn.
    const reports = [
      ...screen.getAllByTestId(/^committee\.fact-report-\d+$/u),
      screen.getByTestId('committee.report'),
    ];
    expect(reports).toHaveLength(3);
    for (const control of reports) {
      expect(nameOf(control)).toBe(REPORT_FORM);
      expect(control.getAttribute('href')).toMatch(/\/support$/u);
    }
    expect(screen.queryByTestId('record.report-sheet')).toBeNull();
  });

  it('report sheet is drawn once', () => {
    setViewport(...COMPACT);
    draw(withData(fixtures.committeeSuperPac, { report: reportFlowStates.reportOpenPlatform }));
    const sheets = screen.getAllByTestId('record.report-sheet');
    expect(sheets).toHaveLength(1);
    expect(within(sheets[0] ?? document.body).getByTestId('record.report-sheet-send')).toBeTruthy();
  });

  it('a link into the page lands once', () => {
    setViewport(...COMPACT);
    const base = readyOf(fixtures.committeeSuperPac);
    const target = base.data.committee.facts[1]?.reportTarget;
    if (target === null || target === undefined) {
      throw new Error('the fixture has no fact that can be reported');
    }
    cleanup();
    const view = renderWithProviders(
      frame(withData(base, { focus: { param: 'fact', value: target.targetKey } })),
    );
    const facts = screen.getByTestId('committee.facts');
    expect(document.activeElement?.contains(facts)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    // A later answer does not move the reader back.
    screen.getByTestId('committee.report').focus();
    view.rerender(
      frame(
        withData(base, {
          focus: { param: 'fact', value: target.targetKey },
          committee: { ...base.data.committee },
        }),
      ),
    );
    expect(document.activeElement).toBe(screen.getByTestId('committee.report'));

    draw(withData(base, { focus: { param: 'platform', value: '' } }));
    expect(document.activeElement?.contains(screen.getByTestId('committee.report'))).toBe(true);
    expect(document.activeElement).not.toBe(document.body);

    // An item the page does not have is ignored.
    draw(withData(base, { focus: { param: 'fact', value: 'entity_link:none' } }));
    expect(screen.getByTestId('committee.facts')).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it('stale disables the report controls', () => {
    setViewport(...COMPACT);
    const onOpen = vi.fn<(target: ReportSheetTarget) => void>();
    const stale = readyOf(fixtures.committeeStale);
    draw({ ...stale, data: { ...stale.data, report: signedIn(onOpen) } });
    const staleOwn = screen.getByTestId('committee.report');
    expect(staleOwn.textContent).toBe('Needs a connection');
    expect(staleOwn.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(staleOwn);

    // Every fact report control on a committee with facts is also disabled while stale.
    const superPac = readyOf(fixtures.committeeSuperPac);
    draw({ ...superPac, stale: true, data: { ...superPac.data, report: signedIn(onOpen) } });
    const factReports = screen.getAllByTestId(/^committee\.fact-report-\d+$/u);
    expect(factReports.length).toBeGreaterThan(0);
    for (const control of factReports) {
      expect(control.textContent).toBe('Needs a connection');
      expect(control.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(control);
    }
    expect(onOpen).not.toHaveBeenCalled();

    // When fresh, the controls open the report flow as usual.
    draw(withData(fixtures.committeeSuperPac, { report: signedIn(onOpen) }));
    const freshOwn = screen.getByTestId('committee.report');
    expect(freshOwn.textContent).toBe('Report a problem');
    expect(freshOwn.getAttribute('aria-disabled')).toBeNull();
  });
  it('topic lists with each basis', () => {
    setViewport(...COMPACT);
    const onOpen = vi.fn<(target: ReportSheetTarget) => void>();
    const vm = withData(fixtures.committeeListed, { report: signedIn(onOpen) });
    const root = draw(vm);
    const { topics } = vm.data.committee;
    // The block stands between the registration and the totals, under its own head.
    const ids = idsIn(root);
    expect(ids.indexOf('committee.kind')).toBeLessThan(ids.indexOf('committee.topics'));
    expect(ids.indexOf('committee.topics')).toBeLessThan(ids.indexOf('committee.totals'));
    const block = screen.getByTestId('committee.topics');
    expect(within(block).getByRole('heading', { level: 2 }).textContent).toBe('Topic lists');
    // One entry per list, in the order sent, one per kind of basis.
    const entries = within(block).getAllByTestId(/^committee\.topic-\d+$/u);
    expect(entries).toHaveLength(3);
    expect(topics.map((topic) => topic.basis)).toEqual([
      'name',
      'own_statement',
      'connected_org_statement',
    ]);
    const bases = [
      "On this topic's list because its name includes 'fixture term one'.",
      "On this topic's list because its own description says: 'a committee that supports fixture program B in every fixture election' (fixture-committee-a.example, read Monday, March 1, 2027).",
      "On this topic's list because its FEC registration names Fixture Industries Group as its connected organization, whose own description says: 'we work for fixture program C' (fixture-industries-group.example, read Tuesday, March 2, 2027).",
    ];
    topics.forEach((topic, index) => {
      const place = String(index);
      const entry = entries[index] ?? root;
      // The topic's neutral name leads to its list on the page that says how things are counted.
      const link = within(entry).getByTestId(`committee.topic-link-${place}`);
      expect(link.textContent, place).toBe(topic.topicName);
      expect(link.getAttribute('href'), place).toBe(`/how-we-count#topic-${topic.issueId}`);
      expect(entry.textContent, place).toContain(bases[index]);
      // Its report names the topic: the page already names the committee.
      const control = within(entry).getByTestId(`committee.topic-report-${place}`);
      expect(nameOf(control), place).toBe('Report a problem');
      fireEvent.click(control);
      expect(onOpen).toHaveBeenLastCalledWith({
        targetType: 'entity_topic_link',
        targetKey: topic.reportTarget.targetKey,
        subject: topic.topicName,
      });
    });
    expect(onOpen).toHaveBeenCalledTimes(3);
    // Words only: nothing is drawn for a topic or for the committee.
    expect(block.querySelectorAll('svg, img')).toHaveLength(0);
  });

  it('a held placement', () => {
    setViewport(...COMPACT);
    // A held placement between two that are shown keeps its position.
    const listed = readyOf(fixtures.committeeListed);
    const [first, second, third] = listed.data.committee.topics;
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error('the fixture has fewer than three topics');
    }
    draw(
      withData(listed, {
        committee: {
          ...listed.data.committee,
          topics: [first, { ...second, underReview: true }, third],
        },
      }),
    );
    const entries = screen.getAllByTestId(/^committee\.topic-\d+$/u);
    expect(entries.map((entry) => entry.getAttribute('data-testid'))).toEqual([
      'committee.topic-0',
      'committee.topic-1',
      'committee.topic-2',
    ]);
    const held = entries[1] ?? document.body;
    expect(within(held).getByRole('status').textContent).toBe('Under review');
    expect(held.textContent).toBe(`${second.topicName}Under review`);
    // No link, basis or report control of the held placement is drawn.
    expect(within(held).queryByRole('link')).toBeNull();
    expect(within(held).queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('committee.topic-link-1')).toBeNull();
    expect(screen.queryByTestId('committee.topic-report-1')).toBeNull();
    expect(document.body.textContent).not.toContain('fixture program B');
    expect(screen.getByTestId('committee.topic-link-0')).toBeTruthy();
    expect(screen.getByTestId('committee.topic-link-2')).toBeTruthy();

    // The one placement of the fixture, held.
    draw(fixtures.committeeTopicUnderReview);
    const only = screen.getAllByTestId(/^committee\.topic-\d+$/u);
    expect(only).toHaveLength(1);
    expect(within(only[0] ?? document.body).getByRole('status').textContent).toBe('Under review');
    expect(screen.queryByTestId('committee.topic-link-0')).toBeNull();
    expect(screen.queryByTestId('committee.topic-report-0')).toBeNull();
    expect(document.body.textContent).not.toContain('fixture term one');
  });

  it('no list, no block', () => {
    setViewport(...COMPACT);
    draw(fixtures.committeeReady);
    expect(screen.queryByTestId('committee.topics')).toBeNull();
    expect(screen.queryByText('Topic lists')).toBeNull();
    expect(screen.queryAllByTestId(/^committee\.topic-/u)).toHaveLength(0);
  });

  it('focus a topic', () => {
    setViewport(...COMPACT);
    cleanup();
    const view = renderWithProviders(frame(fixtures.committeeTopicFocus));
    // The reader lands on the line of the second topic's link.
    const link = screen.getByTestId('committee.topic-link-1');
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(link)).toBe(true);
    expect(document.activeElement?.textContent).toBe('Fixture Topic B');
    // A later answer does not move the reader back.
    screen.getByTestId('committee.report').focus();
    const focused = readyOf(fixtures.committeeTopicFocus);
    view.rerender(frame(withData(focused, { committee: { ...focused.data.committee } })));
    expect(document.activeElement).toBe(screen.getByTestId('committee.report'));

    // A topic the committee is not on is ignored.
    draw(withData(focused, { focus: { param: 'topic', value: 'transit' } }));
    expect(screen.getByTestId('committee.topics')).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it('logged out, the topic report controls are links to the form', () => {
    setViewport(...COMPACT);
    draw(fixtures.committeeListedLoggedOut);
    const reports = screen.getAllByTestId(/^committee\.topic-report-\d+$/u);
    expect(reports).toHaveLength(3);
    for (const control of reports) {
      expect(control.getAttribute('role')).toBe('link');
      expect(nameOf(control)).toBe(REPORT_FORM);
      expect(control.getAttribute('href')).toMatch(/\/support$/u);
    }
    expect(screen.queryByTestId('record.report-sheet')).toBeNull();
  });

  it('stale disables the topic report controls', () => {
    setViewport(...COMPACT);
    const onOpen = vi.fn<(target: ReportSheetTarget) => void>();
    const listed = readyOf(fixtures.committeeListed);
    draw({ ...listed, stale: true, data: { ...listed.data, report: signedIn(onOpen) } });
    const reports = screen.getAllByTestId(/^committee\.topic-report-\d+$/u);
    expect(reports).toHaveLength(3);
    for (const control of reports) {
      expect(control.textContent).toBe('Needs a connection');
      expect(control.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(control);
    }
    expect(onOpen).not.toHaveBeenCalled();
    // The topics still lead to their lists.
    expect(screen.getByTestId('committee.topic-link-0').getAttribute('href')).toBe(
      '/how-we-count#topic-climate',
    );
  });

  it('a basis this build has no words for is left out and noted', () => {
    setViewport(...COMPACT);
    const listed = readyOf(fixtures.committeeListed);
    const [first] = listed.data.committee.topics;
    if (first === undefined) {
      throw new Error('the fixture has no topic');
    }
    draw(
      withData(listed, {
        committee: {
          ...listed.data.committee,
          topics: [
            {
              ...first,
              // A sentence a later release sends, which this build cannot word.
              line: { ...first.line, template: 'money.basis_not_in_this_build' },
            } as unknown as typeof first,
          ],
        },
      }),
    );
    const entry = screen.getByTestId('committee.topic-0');
    expect(entry.textContent).toBe(`${first.topicName}Report a problem`);
    expect(screen.getByText('Some lines need a newer version of the app.')).toBeTruthy();
  });
});
