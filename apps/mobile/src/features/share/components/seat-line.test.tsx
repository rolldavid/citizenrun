import { act, fireEvent, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { renderWithProviders } from '@/test/render';
import { openSharing, takeShared } from '@/test/shares';

import { endSeatLine, offerSeat } from '../view-models/seat-line';

import { SeatLine, useSeatOffered } from './seat-line';

// react-native-svg names its CommonJS build as `main`, which loads the phone files; the module build
// draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (asset: unknown) => asset,
}));

const OFFICE = fixtureOfficeSummary();
const LINE = 'share.seat-line';

function Page(): JSX.Element | null {
  return useSeatOffered(OFFICE.id) ? <SeatLine office={OFFICE} /> : null;
}

const follow = (id = OFFICE.id): void => {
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
  it('offers the seat, and its button opens the share window on the office', () => {
    openSharing();
    renderWithProviders(<Page />);
    expect(screen.queryByTestId(LINE)).toBeNull();
    follow();
    expect(screen.getByTestId(LINE).textContent).toContain('Know someone who should run?');
    fireEvent.click(screen.getByRole('button', { name: 'Share this seat' }));
    expect(takeShared()).toMatchObject({ type: 'office', key: OFFICE.id });
    expect(screen.queryByTestId(LINE)).toBeNull();
  });

  it('stands once in a visit: a second follow does not bring it back', async () => {
    openSharing();
    const page = renderWithProviders(<Page />);
    follow();
    await leave(page);
    renderWithProviders(<Page />);
    follow();
    expect(screen.queryByTestId(LINE)).toBeNull();
  });

  it('goes when the office is no longer followed', () => {
    openSharing();
    renderWithProviders(<Page />);
    follow();
    act(endSeatLine);
    expect(screen.queryByTestId(LINE)).toBeNull();
  });

  it('stands on the page of the office followed alone', () => {
    openSharing();
    renderWithProviders(<Page />);
    follow('another-office');
    expect(screen.queryByTestId(LINE)).toBeNull();
  });

  it('never stands while sharing is closed', () => {
    renderWithProviders(<Page />);
    follow();
    expect(screen.queryByTestId(LINE)).toBeNull();
  });
});
