import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';

import * as reportFlowStates from '../view-models/report-flow-states';
import type { RecordReportFlow } from '../view-models/shared.types';

import { ReportSheetHost } from './report-sheet-host';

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

const NOW = new Date('2026-11-15T17:00:00.000Z');
const SHEET = 'record.report-sheet';

function frame(flow: RecordReportFlow): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <ReportSheetHost flow={flow} testID={SHEET} />
    </NowOverrideContext.Provider>
  );
}

/** Lets the sheet finish opening or closing. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(2_000);
  });
}

/** The input of one of the sheet's fields. */
function input(part: 'source' | 'note'): HTMLInputElement | HTMLTextAreaElement {
  const root = screen.getByTestId(`${SHEET}-${part}`);
  const field =
    root instanceof HTMLInputElement || root instanceof HTMLTextAreaElement
      ? root
      : root.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  if (field === null) {
    throw new Error(`the sheet draws no ${part} field`);
  }
  return field;
}

beforeEach(() => {
  setViewport(390, 844);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ReportSheetHost', () => {
  it('draws no sheet for a reader with no session', () => {
    cleanup();
    const { container } = renderWithProviders(
      frame({ ...reportFlowStates.reportOpenClaim, signedIn: false }),
    );
    settle();
    expect(container.textContent).toBe('');
    expect(screen.queryByTestId(SHEET)).toBeNull();
    // Closed, a signed-in reader's page holds no sheet either.
    cleanup();
    renderWithProviders(frame(reportFlowStates.reportIdleSignedIn));
    settle();
    expect(screen.queryByTestId(SHEET)).toBeNull();
  });

  it('sends the one reason of an item that has one', () => {
    const onSubmit = vi.fn<RecordReportFlow['onSubmit']>();
    cleanup();
    renderWithProviders(frame({ ...reportFlowStates.reportOpenClaim, onSubmit }));
    settle();
    const sheet = screen.getByTestId(SHEET);
    expect(within(sheet).queryByRole('radiogroup')).toBeNull();
    fireEvent.change(input('source'), { target: { value: 'https://www.example.org/a' } });
    fireEvent.change(input('note'), { target: { value: ' A note.' } });
    fireEvent.click(screen.getByTestId(`${SHEET}-send`));
    // As typed: the flow trims and checks.
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      reason: reportFlowStates.reportOpenClaim.reasons[0],
      sourceUrl: 'https://www.example.org/a',
      note: ' A note.',
    });
  });

  it('sends the reason chosen, and nothing before one is', () => {
    const onSubmit = vi.fn<RecordReportFlow['onSubmit']>();
    cleanup();
    renderWithProviders(frame({ ...reportFlowStates.reportOpenQuote, onSubmit }));
    settle();
    fireEvent.change(input('source'), { target: { value: 'https://www.example.org/b' } });
    fireEvent.click(screen.getByTestId(`${SHEET}-send`));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId(`${SHEET}-reason-newer_statement`));
    fireEvent.click(screen.getByTestId(`${SHEET}-send`));
    expect(onSubmit).toHaveBeenCalledWith({
      reason: 'newer_statement',
      sourceUrl: 'https://www.example.org/b',
      note: '',
    });
  });

  it('starts again for each item, and closes through the flow', () => {
    const onClose = vi.fn<() => void>();
    cleanup();
    const view = renderWithProviders(frame({ ...reportFlowStates.reportOpenQuote, onClose }));
    settle();
    fireEvent.change(input('note'), { target: { value: 'Typed for the quote.' } });
    expect(input('note').value).toBe('Typed for the quote.');
    // Another item: what was entered for the first is gone, and it was stored nowhere.
    view.rerender(frame({ ...reportFlowStates.reportOpenTopicLine, onClose }));
    settle();
    expect(input('note').value).toBe('');
    expect(input('source').value).toBe('');
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
