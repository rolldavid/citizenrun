import { act, fireEvent, screen } from '@testing-library/react';
import { useContext } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import type * as Navigation from '@/lib/navigation';
import { hasAsked, noteAsked } from '@/lib/one-question';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { renderWithProviders } from '@/test/render';
import { openSharing, resetSharing, takeShared } from '@/test/shares';

import { endSeatLine, offerSeat } from '../view-models/seat-line';

import { SeatLine, useSeatOffer } from './seat-line';

// react-native-svg names its CommonJS build as `main`, which loads the phone files; the module build
// draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (asset: unknown) => asset,
}));

const focus = await vi.hoisted(async () => {
  const { createContext } = await import('react');
  return { FocusContext: createContext(true) };
});
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('@/lib/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof Navigation>();
  return {
    ...actual,
    useScreenFocused: (): boolean => useContext(focus.FocusContext),
  };
});
const { FocusContext } = focus;

const OFFICE = fixtureOfficeSummary();
const FOLLOWED = { ...OFFICE, id: '018f3a52-0000-7000-8000-00000000ffff' };
const LINE = 'share.seat-line';

/** An office's page: the line, or the app's own notice where the page asks for nothing yet. */
function Page({
  office = OFFICE,
  canRun = true,
}: {
  office?: typeof OFFICE;
  canRun?: boolean;
}): JSX.Element | null {
  const place = useSeatOffer(office.id, canRun);
  if (place === 'line') return <SeatLine office={office} />;
  return place === 'empty' ? null : <View testID="notice" />;
}

const follow = (id = FOLLOWED.id): void => {
  act(() => {
    offerSeat(id);
  });
};

/** The page goes from view; what its going asks for is done after it. */
async function leave(view: { unmount: () => void }): Promise<void> {
  view.unmount();
  await act(async () => {
    await new Promise((done) => {
      setTimeout(done, 1);
    });
  });
}

describe('the line after following an office', () => {
  it('waits for the page of another office, and its button opens the share window on that one', () => {
    openSharing();
    const page = renderWithProviders(<Page office={FOLLOWED} />);
    follow();
    // The page on which somebody followed asks for nothing, the app's own notice neither.
    expect(screen.queryByTestId(LINE)).toBeNull();
    expect(screen.queryByTestId('notice')).toBeNull();
    page.unmount();

    renderWithProviders(<Page />);
    expect(screen.getByTestId(LINE).textContent).toContain('Know someone who should run?');
    fireEvent.click(screen.getByRole('button', { name: 'Share this seat' }));
    expect(takeShared()).toMatchObject({ type: 'office', key: OFFICE.id });
    // It stays for the focus to come back to, and the page asks for nothing else there.
    expect(screen.queryByTestId(LINE)).not.toBeNull();
    expect(screen.queryByTestId('notice')).toBeNull();
  });

  it('the followed office asks for nothing when its page is opened again either', async () => {
    openSharing();
    const page = renderWithProviders(<Page office={FOLLOWED} />);
    follow();
    await leave(page);
    renderWithProviders(<Page office={FOLLOWED} />);
    expect(screen.queryByTestId(LINE)).toBeNull();
    expect(screen.queryByTestId('notice')).toBeNull();
  });

  it('stands once in a visit: a second follow does not bring it back, nor another notice', async () => {
    openSharing();
    follow();
    await leave(renderWithProviders(<Page />));
    follow('a-third-office');
    renderWithProviders(<Page />);
    expect(screen.queryByTestId(LINE)).toBeNull();
    expect(screen.queryByTestId('notice')).toBeNull();
  });

  it('goes when the office is no longer followed', () => {
    openSharing();
    follow();
    renderWithProviders(<Page />);
    expect(screen.queryByTestId(LINE)).not.toBeNull();
    act(endSeatLine);
    expect(screen.queryByTestId(LINE)).toBeNull();
    // Nothing takes its place on this page.
    expect(screen.queryByTestId('notice')).toBeNull();
  });

  it('an office nobody can file for leaves it to the next one, and the app its own notice', () => {
    openSharing();
    follow();
    const page = renderWithProviders(<Page canRun={false} />);
    expect(screen.queryByTestId(LINE)).toBeNull();
    expect(screen.queryByTestId('notice')).not.toBeNull();
    page.rerender(<Page />);
    expect(screen.queryByTestId(LINE)).not.toBeNull();
  });

  it('a page kept under another one draws no line', () => {
    openSharing();
    follow();
    renderWithProviders(
      <FocusContext.Provider value={false}>
        <Page />
      </FocusContext.Provider>,
    );
    expect(screen.queryByTestId(LINE)).toBeNull();
    expect(screen.queryByTestId('notice')).toBeNull();
  });

  it('never stands in a visit in which something else was asked, and counts as asked itself', () => {
    openSharing();
    follow();
    const page = renderWithProviders(<Page />);
    expect(screen.queryByTestId(LINE)).not.toBeNull();
    expect(hasAsked()).toBe(true);
    page.unmount();

    resetSharing();
    openSharing();
    act(noteAsked);
    follow();
    renderWithProviders(<Page />);
    expect(screen.queryByTestId(LINE)).toBeNull();
    expect(screen.queryByTestId('notice')).toBeNull();
  });

  it('never stands while sharing is closed', () => {
    follow();
    renderWithProviders(<Page />);
    expect(screen.queryByTestId(LINE)).toBeNull();
    expect(screen.queryByTestId('notice')).not.toBeNull();
  });
});
