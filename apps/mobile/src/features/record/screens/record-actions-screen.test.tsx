import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';

import * as fixtures from '../view-models/record-actions.fixtures';
import type {
  RecordActionsReadyData,
  RecordActionsViewModel,
} from '../view-models/record-actions.types';

import { RecordActionsScreenView } from './record-actions-screen';
import { loadRecordActionsPage } from '../components/record-actions-page-loader';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const FIXTURES: Readonly<Record<string, RecordActionsViewModel>> = fixtures;
const NOW = new Date('2026-11-15T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;
const SCREEN = 'actions.screen';
const TITLE = 'Executive actions';
const NEWER = 'Some lines need a newer version of the app.';

type ReadyModel = Extract<RecordActionsViewModel, { status: 'ready' }>;

function frame(vm: RecordActionsViewModel): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <RecordActionsScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

/** Renders the screen from one model, in place of whatever was drawn before. */
function draw(vm: RecordActionsViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(frame(vm), options);
  return screen.getByTestId(SCREEN);
}

function readyOf(vm: RecordActionsViewModel): ReadyModel {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

function withData(vm: RecordActionsViewModel, over: Partial<RecordActionsReadyData>): ReadyModel {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...over } };
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

beforeEach(() => {
  setViewport(...COMPACT);
});
afterEach(() => {
  cleanup();
  setViewport(...COMPACT);
});

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadRecordActionsPage();
}, 60_000);

describe('RecordActionsScreenView', () => {
  it('renders every fixture', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    expect(Object.keys(fixtures)).toEqual([
      'recordActionsLoading',
      'recordActionsReady',
      'recordActionsEmpty',
      'recordActionsError',
      'recordActionsOffline',
      'recordActionsNotFound',
      'recordActionsByIssue',
    ]);
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const [name, vm] of Object.entries(FIXTURES)) {
          const root = draw(vm, { theme });
          const at = `${name} ${theme} ${String(viewport[0])}`;
          // The bar's title is the screen's one level 1 heading, in every state.
          expect(
            within(root)
              .getAllByRole('heading', { level: 1 })
              .map((node) => node.textContent),
            at,
          ).toEqual([TITLE]);
          expect(screen.getByTestId('shell.app-bar-back'), at).toBeDefined();
          for (const leak of ['{{', 'record:', 'errors:', 'common:', 'profile:']) {
            expect(document.body.textContent, `${at}: ${leak}`).not.toContain(leak);
          }
          // No state is the frame alone.
          expect(document.querySelector('[data-testid$="typed-shell"]'), at).toBeNull();
          expect(screen.queryByTestId('actions.list') !== null, at).toBe(vm.status === 'ready');
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('ready: every act as sent, newest first as sent, each with its date and its official pages', () => {
    const vm = readyOf(fixtures.recordActionsReady);
    const { items, person } = vm.data;
    draw(vm);
    // The person leads back to their record.
    const link = screen.getByTestId('actions.person');
    expect(link.textContent).toBe(person.name);
    expect(link.getAttribute('href')).toBe(person.recordHref);
    const rows = items.items.map((_row, n) => screen.getByTestId(`actions.row-${String(n)}`));
    expect(rows.map((row) => words(row)[0]?.textContent)).toEqual([
      'Signed ZZ 141, "An act concerning fixture program 141".',
      'Vetoed ZZ 139, "An act concerning fixture program 139".',
      'Vetoed parts of ZZ 130, "An act making fixture appropriations for the next two years", by line-item veto.',
      'Issued Executive Order 2026-07, "Fixture order on the state water plan".',
      'ZZ 118, "An act concerning fixture program 118", became law without a signature.',
      'Cast the deciding vote on the fixture budget motion (Thursday, January 29, 2026).',
    ]);
    // In the order sent: nothing is sorted here.
    rows.slice(1).forEach((row, n) => {
      const before = rows[n];
      expect(
        before !== undefined &&
          (before.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      ).toBe(true);
    });
    items.items.forEach((row, n) => {
      row.links.forEach((sent, at) => {
        const anchor = screen.getByTestId(`actions.row-${String(n)}-link-${String(at)}`);
        expect(anchor.getAttribute('href')).toBe(sent.url);
        expect(anchor.getAttribute('target')).toBe('_blank');
      });
    });
    // An order's own document is a second link, named as the document.
    expect(screen.getByTestId('actions.row-3-link-1').textContent).toBe('Open the document');
    // A page with no site name under it is its whole row, however its words wrap.
    const alone = screen.getByTestId('actions.row-0-link-0');
    expect(alone.querySelector<HTMLElement>('[style*="min-height"]')?.style.minHeight).toBe('44px');
    // 18 high, and 44 to press inside its own row: over the site's name, which lets a press through. The
    // small button under the row takes what it lacks on its other side.
    const first = screen.getByTestId('actions.row-3-link-1');
    const reach = first.firstElementChild as HTMLElement;
    expect([reach.style.top, reach.style.bottom]).toEqual(['-3px', '-23px']);
    const host = first.parentElement?.nextElementSibling as HTMLElement;
    expect(window.getComputedStyle(host).pointerEvents).toBe('none');
    const under = screen.getByTestId('actions.row-0-report').firstElementChild as HTMLElement;
    expect([under.style.top, under.style.bottom]).toEqual(['0px', '-8px']);
    // Every act is drawn alike: one type for a signature and a veto, and no mark on either.
    const [signed, vetoed] = rows.map((row) => words(row)[0]);
    expect(signed?.style.cssText).toBe(vetoed?.style.cssText);
    expect(screen.getByTestId('actions.list').querySelectorAll('svg, img, canvas')).toHaveLength(0);
    // Each act offers a report on its own target, and that is the only control in the list.
    items.items.forEach((_row, n) => {
      expect(screen.getByTestId(`actions.row-${String(n)}-report`).textContent).toBe(
        'Report a problem',
      );
    });
    expect(within(screen.getByTestId('actions.list')).getAllByRole('button')).toHaveLength(
      items.items.length,
    );
    expect(screen.queryByTestId('actions.empty')).toBeNull();
  });

  it('a report opens the sheet on the act it was pressed on', () => {
    const vm = readyOf(fixtures.recordActionsReady);
    const onOpen = vi.fn<RecordActionsReadyData['report']['onOpen']>();
    draw(withData(vm, { report: { ...vm.data.report, onOpen } }));
    fireEvent.click(screen.getByTestId('actions.row-1-report'));
    const sent = vm.data.items.items[1];
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith({
      targetType: 'executive_action',
      targetKey: sent?.key,
      subject: sent?.title,
    });
  });

  it('a held act is the notice alone, with no report control', () => {
    const vm = readyOf(fixtures.recordActionsReady);
    const [first, ...rest] = vm.data.items.items;
    if (first === undefined) {
      throw new Error('the fixture has no act');
    }
    const held: typeof first = {
      ...first,
      underReview: true,
      line: { template: 'record.under_review', values: {} },
    };
    draw(withData(vm, { items: { ...vm.data.items, items: [held, ...rest] } }));
    const row = screen.getByTestId('actions.row-0');
    expect(row.textContent).toBe('Under review');
    expect(screen.getByTestId('actions.row-0-under-review')).toBeDefined();
    expect(screen.queryByTestId('actions.row-0-report')).toBeNull();
    expect(screen.getByTestId('actions.row-1-report')).toBeDefined();
  });

  it('the list asks for more at its end, and offers another try when that fails', () => {
    const onRetryMore = vi.fn<() => void>();
    const vm = readyOf(fixtures.recordActionsReady);
    draw(withData(vm, { items: { ...vm.data.items, status: 'moreFailed', onRetryMore } }));
    fireEvent.click(within(screen.getByTestId(SCREEN)).getByRole('button', { name: 'Try again' }));
    expect(onRetryMore).toHaveBeenCalledTimes(1);
    // The rows loaded so far stay.
    expect(screen.getByTestId('actions.row-0')).toBeDefined();
  });

  it('empty: one sentence, and no row', () => {
    draw(fixtures.recordActionsEmpty);
    expect(screen.getByTestId('actions.empty').textContent).toBe(
      'No executive actions are listed for this person yet.',
    );
    expect(screen.queryByTestId('actions.row-0')).toBeNull();
    // The person still leads back to their record.
    expect(screen.getByTestId('actions.person')).toBeDefined();
  });

  it('an issue named in the address changes nothing of the list', () => {
    const named = readyOf(fixtures.recordActionsByIssue);
    expect(named.data.issueId).not.toBeNull();
    draw(named);
    expect(
      named.data.items.items.map(
        (_row, n) => words(screen.getByTestId(`actions.row-${String(n)}`))[0]?.textContent,
      ),
    ).toHaveLength(6);
    expect(screen.queryByTestId('actions.empty')).toBeNull();
  });

  it('loading, error, offline and not found', () => {
    const loading = draw(fixtures.recordActionsLoading);
    expect(loading.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByTestId('actions.person')).toBeNull();

    const onRetry = vi.fn<() => void>();
    draw({ status: 'error', code: 'internal', onRetry });
    fireEvent.click(screen.getByTestId('actions.retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    draw({ status: 'offline', onRetry });
    fireEvent.click(screen.getByTestId('actions.retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);

    draw(fixtures.recordActionsNotFound);
    expect(
      within(screen.getByTestId('actions.not-found')).getByText('That page is not available.'),
    );
    expect(screen.getByTestId('actions.not-found-action').getAttribute('href')).toBe('/explore');
  });

  it('an act this build has no words for is left out and the list says so once', () => {
    const vm = readyOf(fixtures.recordActionsReady);
    const [first, ...others] = vm.data.items.items;
    if (first === undefined) {
      throw new Error('the fixture holds an act');
    }
    const newer = { ...first, line: { ...first.line, template: 'record.exec_newer' } };
    draw(vm);
    expect(screen.queryByTestId('actions.newer-lines')).toBeNull();
    draw(
      withData(vm, {
        items: { ...vm.data.items, status: 'end', items: [newer as typeof first, ...others] },
      }),
    );
    // The act keeps its place and draws nothing; the others stand as they were.
    expect(screen.queryByTestId('actions.row-0')).toBeNull();
    expect(words(screen.getByTestId('actions.row-1'))[0]?.textContent).toBe(
      'Vetoed ZZ 139, "An act concerning fixture program 139".',
    );
    expect(screen.getByTestId('actions.newer-lines').textContent).toBe(NEWER);
  });

  it('a held act is the notice in its place', () => {
    const vm = readyOf(fixtures.recordActionsReady);
    const [first, ...others] = vm.data.items.items;
    if (first === undefined) {
      throw new Error('the fixture holds an act');
    }
    const held = { ...first, line: { template: 'record.under_review' as const, values: {} } };
    draw(withData(vm, { items: { ...vm.data.items, items: [held, ...others] } }));
    const row = screen.getByTestId('actions.row-0');
    expect(row.textContent).toBe('Under review');
    expect(within(row).queryByRole('link')).toBeNull();
    // The act after it keeps its place.
    expect(words(screen.getByTestId('actions.row-1'))[0]?.textContent).toBe(
      'Vetoed ZZ 139, "An act concerning fixture program 139".',
    );
  });
});
