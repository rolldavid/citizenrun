import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { publicPageVisitor, reportFlowStates } from '@/features/record';
import type { RecordReportFlow, ReportSheetTarget } from '@/features/record';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';

import * as fixtures from '../view-models/committee.fixtures';
import type { CommitteeReadyData, CommitteeViewModel } from '../view-models/committee.types';

import { CommitteeScreenView } from './committee-screen';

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
  'committee.facts',
  'committee.totals',
  'committee.transfers',
  'committee.status',
  'committee.links-0',
  'committee.changes',
  'committee.report',
] as const;

describe('CommitteeScreenView', () => {
  it('renders every fixture', { timeout: 30_000 }, () => {
    const errors = vi.spyOn(console, 'error');
    expect(Object.keys(FIXTURES)).toHaveLength(12);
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

  it('committee page names no person', { timeout: 30_000 }, () => {
    setViewport(...COMPACT);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      // No person row and no avatar.
      expect(root.querySelector('[role="img"]'), name).toBeNull();
      expect(root.querySelector('img'), name).toBeNull();
      for (const id of idsIn(root)) {
        expect(id, name).not.toMatch(/^(?:person|profile|office)\./u);
      }
      // No way from here to a person's or a user's page.
      for (const link of root.querySelectorAll('a[href]')) {
        const href = link.getAttribute('href') ?? '';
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
    expect(within(reported).getAllByText('not known yet').length).toBeGreaterThanOrEqual(4);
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
    draw(fixtures.committeeReady);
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
});
