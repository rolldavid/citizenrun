import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';

import { DANA, TOPIC_A, quote } from '../view-models/record-fixture-builders';
import type { RecordSectionData } from '../view-models/record-section.types';
import * as reportFlowStates from '../view-models/report-flow-states';
import type { RecordReportFlow } from '../view-models/shared.types';

import { QuoteHistorySheet } from './quote-history-sheet';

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

type History = RecordSectionData['quoteHistory'];

const NOW = new Date('2026-11-15T17:00:00.000Z');
const SHEET = 'record.quote-history';
const EARLIER_KEY = `${DANA.key}|${TOPIC_A.issueId}|fedcba9876543210`;

const CURRENT = quote({ topic: TOPIC_A });
const EARLIER = quote({
  topic: TOPIC_A,
  id: '01890000-0000-7000-8000-0000000000a2',
  quote: 'Fixture program A needs a second look.',
  sourceDomain: 'campaign.example.org',
  pageDate: '2024-03-12',
  current: false,
  reportTarget: { targetType: 'person_quote', targetKey: EARLIER_KEY },
});
const HELD = quote({
  topic: TOPIC_A,
  id: '01890000-0000-7000-8000-0000000000a3',
  underReview: true,
  current: false,
  reportTarget: {
    targetType: 'person_quote',
    targetKey: `${DANA.key}|${TOPIC_A.issueId}|0000000000000000`,
  },
});

/** A topic's history, open with two statements and nothing more to load unless stated. */
function history(over: Partial<History['quotes']> = {}, open = true): History {
  return {
    issueId: open ? TOPIC_A.issueId : null,
    quotes: {
      items: [CURRENT, EARLIER],
      status: 'end',
      onEndReached: vi.fn<() => void>(),
      onRetryMore: vi.fn<() => void>(),
      ...over,
    },
    onOpen: vi.fn<(issueId: string) => void>(),
    onClose: vi.fn<() => void>(),
  };
}

function frame(
  state: History,
  over: {
    report?: RecordReportFlow;
    offline?: boolean;
    focusKey?: string | null;
    onOpenLink?: (url: string) => void;
  } = {},
): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <QuoteHistorySheet
        history={state}
        topicName={TOPIC_A.name}
        report={over.report ?? reportFlowStates.reportIdleSignedIn}
        offline={over.offline ?? false}
        focusKey={over.focusKey ?? null}
        onOpenLink={over.onOpenLink ?? ((): void => undefined)}
      />
    </NowOverrideContext.Provider>
  );
}

/** Lets the sheet finish opening or closing. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(2_000);
  });
}

function draw(element: JSX.Element): HTMLElement {
  cleanup();
  renderWithProviders(element);
  settle();
  return screen.getByTestId(SHEET);
}

beforeEach(() => {
  setViewport(390, 844);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('QuoteHistorySheet', () => {
  it('is closed until a topic is opened', () => {
    cleanup();
    renderWithProviders(frame(history({}, false)));
    settle();
    expect(screen.queryByTestId(SHEET)).toBeNull();
  });

  it('lists the statements as sent, the current one first', () => {
    const sheet = draw(frame(history()));
    expect(screen.getByRole('dialog', { name: 'Statements on this topic' })).toBe(sheet);
    const first = screen.getByTestId(`${SHEET}-0`);
    const second = screen.getByTestId(`${SHEET}-1`);
    expect(first.textContent).toContain('We will keep fixture program A open.');
    expect(second.textContent).toContain('Fixture program A needs a second look.');
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Each with the page it is from, and none with a history of its own.
    expect(screen.getByTestId(`${SHEET}-0-source`).getAttribute('href')).toBe(CURRENT.sourceUrl);
    expect(screen.getByTestId(`${SHEET}-1-source`).getAttribute('href')).toBe(EARLIER.sourceUrl);
    expect(screen.queryByTestId(`${SHEET}-0-history`)).toBeNull();
    // No statement is marked as better or worse than another: both read in one type.
    const said = [CURRENT, EARLIER].map(
      (each, index) =>
        within(screen.getByTestId(`${SHEET}-${String(index)}`)).getByText((text) =>
          text.includes(each.quote),
        ).style.cssText,
    );
    expect(new Set(said).size).toBe(1);
  });

  it('a held statement is the notice in its place', () => {
    draw(frame(history({ items: [CURRENT, HELD, EARLIER] })));
    const held = screen.getByTestId(`${SHEET}-1`);
    expect(within(held).getByRole('status').textContent).toBe('Under review');
    expect(held.textContent).not.toContain('We will keep');
    expect(screen.queryByTestId(`${SHEET}-1-source`)).toBeNull();
    // The statements round it keep their places.
    expect(screen.getByTestId(`${SHEET}-2`).textContent).toContain('needs a second look');
  });

  it('reports one statement, after closing the history', () => {
    const calls: string[] = [];
    const state = history();
    const onClose = vi.fn<() => void>(() => calls.push('close'));
    const onOpen = vi.fn<RecordReportFlow['onOpen']>(() => calls.push('report'));
    draw(
      frame({ ...state, onClose }, { report: { ...reportFlowStates.reportIdleSignedIn, onOpen } }),
    );
    fireEvent.click(screen.getByTestId(`${SHEET}-1-report`));
    // One overlay at a time: the history closes first, then the report sheet opens for the item.
    expect(calls).toEqual(['close', 'report']);
    expect(onOpen).toHaveBeenCalledWith({
      targetType: 'person_quote',
      targetKey: EARLIER_KEY,
      subject: TOPIC_A.name,
    });
    // With no session the control is the correction form's link, and offline it cannot be used.
    draw(frame(history(), { report: reportFlowStates.reportLoggedOut }));
    const link = screen.getByTestId(`${SHEET}-0-report`);
    expect(link.getAttribute('href')).toBe(reportFlowStates.reportLoggedOut.supportHref);
    expect(link.textContent).toBe('Report a problem with the correction form');
    draw(frame(history(), { offline: true }));
    const off = screen.getByTestId(`${SHEET}-0-report`);
    expect(off.getAttribute('aria-disabled')).toBe('true');
    expect(off.textContent).toBe('Needs a connection');
  });

  it('loading, more on the way, and a page that failed', () => {
    // The first page: two groups of lines and no statement.
    const loading = draw(frame(history({ items: [], status: 'loading' })));
    expect(loading.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByTestId(`${SHEET}-0`)).toBeNull();
    // A further page on its way: the statements stay, with one more group after the last.
    draw(frame(history({ status: 'loadingMore' })));
    expect(screen.getByTestId(`${SHEET}-1`)).toBeDefined();
    expect(screen.queryByTestId(`${SHEET}-error`)).toBeNull();
    // A page that failed: the statements stay, with a notice and another try.
    const state = history({ status: 'moreFailed' });
    draw(frame(state));
    expect(screen.getByTestId(`${SHEET}-1`)).toBeDefined();
    expect(screen.getByTestId(`${SHEET}-error`)).toBeDefined();
    const retry = screen.getByTestId(`${SHEET}-retry`);
    expect(retry.textContent).toBe('Try again');
    fireEvent.click(retry);
    expect(state.quotes.onRetryMore).toHaveBeenCalledTimes(1);
  });

  it('asks for the next page at the end of the list', () => {
    const state = history({ status: 'ready' });
    draw(frame(state));
    // The list's own scroll area, measured as a page would measure it.
    const area = screen.getByTestId(`${SHEET}-list`);
    Object.defineProperty(area, 'scrollHeight', { configurable: true, value: 1_000 });
    Object.defineProperty(area, 'offsetHeight', { configurable: true, value: 400 });
    // Far from the end nothing is asked for.
    area.scrollTop = 0;
    fireEvent.scroll(area);
    expect(state.quotes.onEndReached).not.toHaveBeenCalled();
    // A later scroll, past the list's own pause between two readings.
    settle();
    area.scrollTop = 600;
    fireEvent.scroll(area);
    expect(state.quotes.onEndReached).toHaveBeenCalled();
    // With nothing more to load the end asks for nothing.
    const done = history({ status: 'end' });
    draw(frame(done));
    expect(done.quotes.onEndReached).not.toHaveBeenCalled();
  });

  it('a link that names a statement lands on it once', () => {
    cleanup();
    const state = history();
    const view = renderWithProviders(frame(state, { focusKey: EARLIER_KEY }));
    settle();
    const named = screen.getByTestId(`${SHEET}-1`);
    const landing = named.parentElement;
    expect(landing?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(landing);
    // Once: after the reader moves on, a new answer does not take the focus back.
    const elsewhere = screen.getByTestId(`${SHEET}-0-source`);
    act(() => {
      elsewhere.focus();
    });
    view.rerender(frame({ ...state, quotes: { ...state.quotes } }, { focusKey: EARLIER_KEY }));
    expect(document.activeElement).toBe(elsewhere);
    // With no statement named nothing can take the focus from code.
    draw(frame(history()));
    expect(screen.getByTestId(`${SHEET}-1`).parentElement?.getAttribute('tabindex')).toBeNull();
  });
});
