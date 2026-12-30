import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadOfficePage } from '@/features/office/components/office-page-loader';
import * as fixtures from '@/features/office/view-models/office.fixtures';
import type * as OnDemand from '@/lib/on-demand';
import { askedCodeSettles, forgetLoadedCode } from '@/test/on-demand';
import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';

import { OfficeScreenView } from './office-screen';

// The page stands before the code of what is behind its links has come. The test holds that code.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    Link: TestLink,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
  };
});
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div', { 'data-stand-in': 'photo' }),
}));
const bodies = vi.hoisted(() => ({
  asked: 0,
  fails: false,
  come: (): void => undefined,
  waiting: Promise.resolve(),
}));
vi.mock('@/lib/on-demand', async (importOriginal) => {
  const { onDemandAnew } = await import('@/test/on-demand');
  const real = onDemandAnew(await importOriginal<typeof OnDemand>());
  return {
    ...real,
    onDemand: <P,>(fetchParts: () => Promise<P>) =>
      real.onDemand(async () => {
        if (!String(fetchParts).includes('office-part-bodies')) return fetchParts();
        bodies.asked += 1;
        await bodies.waiting;
        if (bodies.fails) throw new Error('the code of the parts did not arrive');
        return fetchParts();
      }),
  };
});
vi.mock('@/platform/links', () => import('@/test/platform/links'));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const LINK = 'office.detail-results';
const link = (): HTMLElement => screen.getByTestId(LINK);
const isOpen = (): boolean => link().getAttribute('aria-expanded') === 'true';
/** The block round a section link: its head, and what stands under it while it is open. */
const block = (): HTMLElement => {
  const around = link().closest('h3, [role="heading"]')?.parentElement;
  if (around === null || around === undefined) throw new Error('the link has no block');
  return around;
};

function hold(): void {
  bodies.waiting = new Promise<void>((resolve) => {
    bodies.come = resolve;
  });
}
async function come(): Promise<void> {
  await act(async () => {
    bodies.come();
    await askedCodeSettles();
  });
}

beforeAll(async () => {
  await loadOfficePage();
});
beforeEach(() => {
  forgetLoadedCode();
  setViewport(390, 844);
  Object.assign(bodies, { asked: 0, fails: false });
  linksFake.reset();
  hold();
});
afterEach(cleanup);

describe('what stands behind the section links of an office', () => {
  it('is asked for once the page stands and is quiet, and opens at once from then on', async () => {
    renderWithProviders(<OfficeScreenView vm={fixtures.officeReady} />);
    expect(link()).toBeTruthy();
    expect(bodies.asked).toBe(0);
    act(() => {
      linksFake.beQuiet();
    });
    expect(bodies.asked).toBe(1);
    await come();
    fireEvent.click(link());
    expect(isOpen()).toBe(true);
    expect(within(block()).queryByRole('progressbar')).toBeNull();
    expect(block().textContent.length).toBeGreaterThan(link().textContent.length);
    expect(bodies.asked).toBe(1);
  });

  it('is asked for by a press before that, which shows the part open and waiting, never nothing', async () => {
    renderWithProviders(<OfficeScreenView vm={fixtures.officeReady} />);
    fireEvent.click(link());
    expect(isOpen()).toBe(true);
    expect(within(block()).getByRole('progressbar')).toBeTruthy();
    expect(bodies.asked).toBe(1);
    await come();
    expect(within(block()).queryByRole('progressbar')).toBeNull();
    expect(block().textContent.length).toBeGreaterThan(link().textContent.length);
  });

  it('says in the part that its code did not come, and draws it after another try', async () => {
    renderWithProviders(<OfficeScreenView vm={fixtures.officeReady} />);
    bodies.fails = true;
    fireEvent.click(link());
    await come();
    const retry = within(block()).getByRole('button', { name: 'Try again' });
    bodies.fails = false;
    hold();
    fireEvent.click(retry);
    expect(document.activeElement).toBe(link());
    await come();
    expect(within(block()).queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(block().textContent.length).toBeGreaterThan(link().textContent.length);
  });

  it('comes with the page where the address opens at a part of it', async () => {
    renderWithProviders(<OfficeScreenView vm={fixtures.officeReady} section="results" />);
    expect(bodies.asked).toBe(1);
    expect(screen.getByTestId('office.loading')).toBeTruthy();
    await come();
    expect(screen.queryByTestId('office.loading')).toBeNull();
    expect(screen.getByTestId('office.detail-results').getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps no page back whose parts did not come', async () => {
    bodies.fails = true;
    renderWithProviders(<OfficeScreenView vm={fixtures.officeReady} section="results" />);
    await come();
    expect(screen.queryByTestId('office.loading')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Try again' }).length).toBeGreaterThan(0);
  });
});
